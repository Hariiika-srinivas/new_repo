import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  AlertTriangle,
  Ban,
  BookOpen,
  CalendarClock,
  ClipboardCheck,
  Download,
  Edit3,
  Loader2,
  LogIn,
  LogOut,
  Play,
  QrCode,
  RefreshCw,
  Search,
  Square,
  Trash2,
  TrendingDown,
  TrendingUp,
  UserCheck,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { FacultyAuthCard } from '../components/FacultyAuthCard';
import { QrCodeDisplayModal } from '../components/QrCodeDisplayModal';
import { AlterAttendanceModal } from '../components/AlterAttendanceModal';
import {
  StudentAttendanceEditor,
  type AttendanceChangeSummary,
} from '../components/StudentAttendanceEditor';
import {
  generateQrApi,
  getFacultyLiveAttendanceApi,
  regenerateQrApi,
  revokeQrApi,
  type GeneratedQrPayload,
} from '../services/apiClient';
import {
  createAttendanceSession,
  deleteAttendanceSession,
  getSecurityConfig,
  listAttendanceSessions,
  listAuditLogs,
  listClasses,
  listClassrooms,
  listSessionAttendanceRecords,
  listStudentAttendanceRecordsByStudent,
  listStudents,
  listSubjects,
  listTimetable,
  listVerificationLogs,
  manualCorrectAttendance,
  updateAttendanceSessionStatus,
} from '../services/firestoreService';
import {
  computeAttendanceImpact,
  formatPercent,
  formatPercentDelta,
  type AttendanceImpactPreview,
  type AttendanceStatus,
} from '../utils/attendanceStats';
import type {
  AttendanceRecord,
  AttendanceSession,
  AuditLog,
  ClassSection,
  Classroom,
  FacultyMember,
  StudentRecord,
  SubjectRecord,
  TimetableSlot,
  VerificationLog,
} from '../types/attendance';

type FacultyTab = 'sessions' | 'alter' | 'audit';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function addMinutes(hhmm: string, mins: number): string {
  const [h, m] = hhmm.split(':').map(Number);
  const total = Math.min(23 * 60 + 59, h * 60 + m + mins);
  const nh = String(Math.floor(total / 60)).padStart(2, '0');
  const nm = String(total % 60).padStart(2, '0');
  return `${nh}:${nm}`;
}

function formatError(err: unknown, fallback: string): string {
  const raw = err instanceof Error ? err.message : fallback;
  try {
    const parsed = JSON.parse(raw) as { error?: string; path?: string };
    if (parsed.error) return `${parsed.error}${parsed.path ? ` (${parsed.path})` : ''}`;
  } catch {
    // plain text
  }
  return raw || fallback;
}

export function FacultyDashboard() {
  const {
    user,
    facultyId,
    facultyProfile,
    studentProfile,
    isAdmin,
    facultySessionUnlocked,
    facultyAuthPending,
    facultyAuthMode,
    setFacultyAuthMode,
    serverTime,
    refreshProfile,
    refreshServerTime,
    activateFacultySession,
    lockFacultySession,
  } = useAuth();

  const [showFacultyAuth, setShowFacultyAuth] = useState(false);
  const [tab, setTab] = useState<FacultyTab>('sessions');

  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [classes, setClasses] = useState<ClassSection[]>([]);
  const [classrooms, setClassrooms] = useState<Classroom[]>([]);
  const [subjects, setSubjects] = useState<SubjectRecord[]>([]);
  const [allSubjects, setAllSubjects] = useState<SubjectRecord[]>([]);
  const [timetable, setTimetable] = useState<TimetableSlot[]>([]);
  const [sessions, setSessions] = useState<AttendanceSession[]>([]);
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const [sessionRecords, setSessionRecords] = useState<AttendanceRecord[]>([]);
  const [verificationLogs, setVerificationLogs] = useState<VerificationLog[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);

  // Create session form
  const [newSubjectId, setNewSubjectId] = useState('');
  const [newClassroomId, setNewClassroomId] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newStart, setNewStart] = useState('');
  const [newEnd, setNewEnd] = useState('');
  const [creating, setCreating] = useState(false);

  // Dynamic QR state
  const [activeQr, setActiveQr] = useState<GeneratedQrPayload | null>(null);
  const [qrValidityChoice, setQrValidityChoice] = useState<10 | 30>(30);
  const [qrBusy, setQrBusy] = useState(false);

  // Roster search & filter state
  const [rosterSearch, setRosterSearch] = useState('');
  const [rosterFilter, setRosterFilter] = useState<'ALL' | 'PRESENT' | 'ABSENT' | 'EXCUSED'>('ALL');

  // Student attendance alteration state (Edit Attendance tab + modal)
  const [editorStudentId, setEditorStudentId] = useState<string>('');
  const [editorRecords, setEditorRecords] = useState<AttendanceRecord[]>([]);
  const [loadingEditorRecords, setLoadingEditorRecords] = useState(false);
  const [alterTarget, setAlterTarget] = useState<{
    student: StudentRecord;
    session: AttendanceSession;
  } | null>(null);
  const [modalRecords, setModalRecords] = useState<AttendanceRecord[]>([]);
  const [loadingModalRecords, setLoadingModalRecords] = useState(false);
  const [savingOverride, setSavingOverride] = useState(false);
  const [lastChange, setLastChange] = useState<AttendanceChangeSummary | null>(null);

  const canEnterConsole = Boolean(
    !facultyAuthPending && facultyProfile && facultySessionUnlocked,
  );

  const loadAll = useCallback(async () => {
    if (!canEnterConsole) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [cls, rms, subs, tt, ses, stus, logs, audits, secCfg] = await Promise.all([
        listClasses(),
        listClassrooms(),
        listSubjects(),
        listTimetable(),
        listAttendanceSessions(),
        listStudents(),
        listVerificationLogs(),
        listAuditLogs().catch(() => []),
        getSecurityConfig().catch(() => null),
      ]);
      if (secCfg?.qrValiditySeconds === 10 || secCfg?.qrValiditySeconds === 30) {
        setQrValidityChoice(secCfg.qrValiditySeconds);
      }
      setClasses(cls);
      setClassrooms(rms);
      setAllSubjects(subs);
      const activeFacId = facultyProfile?.id || facultyId;
      const visibleSubs = activeFacId
        ? subs.filter((s) => s.facultyId === activeFacId)
        : subs;
      const effectiveSubs = visibleSubs.length ? visibleSubs : subs;
      setSubjects(effectiveSubs);
      setTimetable(tt);
      const sortedSes = ses.sort(
        (a, b) =>
          b.sessionDate.localeCompare(a.sessionDate) || b.startTime.localeCompare(a.startTime),
      );
      setSessions(sortedSes);
      setStudents(stus);
      setVerificationLogs(logs);
      setAuditLogs(audits);

      setNewSubjectId((prev) =>
        prev && effectiveSubs.some((s) => s.id === prev) ? prev : effectiveSubs[0]?.id || '',
      );
      setNewClassroomId((prev) =>
        prev && rms.some((r) => r.id === prev) ? prev : rms[0]?.id || '',
      );
      setSelectedSessionId((prev) =>
        prev && sortedSes.some((s) => s.id === prev) ? prev : sortedSes[0]?.id || '',
      );
    } catch (err) {
      setError(formatError(err, 'Unable to load faculty dashboard.'));
    } finally {
      setLoading(false);
    }
  }, [canEnterConsole, facultyProfile?.id, facultyId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (serverTime && !newDate) {
      setNewDate(serverTime.date);
      setNewStart(serverTime.time);
      setNewEnd(addMinutes(serverTime.time, 60));
    }
  }, [serverTime, newDate]);

  const loadSessionRoster = useCallback(async (sessionId: string) => {
    if (!sessionId) {
      setSessionRecords([]);
      return;
    }
    try {
      const recs = await listSessionAttendanceRecords(sessionId);
      setSessionRecords(recs);
    } catch (err) {
      setError(formatError(err, 'Unable to fetch session attendance.'));
    }
  }, []);

  useEffect(() => {
    void loadSessionRoster(selectedSessionId);
  }, [selectedSessionId, loadSessionRoster]);

  const selectedSession = sessions.find((s) => s.id === selectedSessionId) || null;

  // Controlled live polling while viewing an OPEN session
  useEffect(() => {
    if (!canEnterConsole || !selectedSession || selectedSession.status !== 'OPEN') return;
    const poll = window.setInterval(() => {
      void getFacultyLiveAttendanceApi(selectedSession.id)
        .then((live) => {
          setSessionRecords(live.records);
          setVerificationLogs((prev) => {
            const others = prev.filter((l) => l.sessionId !== selectedSession.id);
            return [...live.verificationLogs, ...others];
          });
        })
        .catch(() => {
          // keep current view on transient poll errors
        });
    }, 5000);
    return () => window.clearInterval(poll);
  }, [canEnterConsole, selectedSession?.id, selectedSession?.status]);

  const classRoster = useMemo(() => {
    if (!selectedSession) return [];
    return students
      .filter((st) => st.classId === selectedSession.classId)
      .sort((a, b) => a.usn.localeCompare(b.usn));
  }, [students, selectedSession]);

  const filteredRoster = useMemo(() => {
    const q = rosterSearch.trim().toLowerCase();
    return classRoster.filter((stu) => {
      const rec = sessionRecords.find((r) => r.studentId === stu.id);
      const status = rec?.status || 'ABSENT';
      if (rosterFilter !== 'ALL' && status !== rosterFilter) return false;
      if (q && !stu.fullName.toLowerCase().includes(q) && !stu.usn.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [classRoster, sessionRecords, rosterFilter, rosterSearch]);

  const sessionFailedLogs = useMemo(() => {
    if (!selectedSession) return [];
    return verificationLogs.filter(
      (l) =>
        l.sessionId === selectedSession.id &&
        (l.result === 'FAILED' ||
          l.qrStatus === 'FAILED' ||
          l.qrStatus === 'EXPIRED' ||
          l.qrStatus === 'REVOKED' ||
          l.locationStatus === 'FAILED' ||
          l.livenessStatus === 'FAILED' ||
          l.faceMatchStatus === 'FAILED'),
    );
  }, [verificationLogs, selectedSession]);

  const stats = useMemo(() => {
    const total = classRoster.length;
    const present = sessionRecords.filter((r) => r.status === 'PRESENT').length;
    const excused = sessionRecords.filter((r) => r.status === 'EXCUSED').length;
    const absent = Math.max(0, total - present - excused);
    const pct = total > 0 ? Math.round((present / total) * 100) : 0;
    return {
      total,
      present,
      excused,
      absent,
      pct,
      failedAttempts: sessionFailedLogs.length,
    };
  }, [classRoster, sessionRecords, sessionFailedLogs]);

  const facultyTimetable = useMemo(() => {
    const activeFacId = facultyProfile?.id || facultyId;
    const list = activeFacId
      ? timetable.filter((t) => t.facultyId === activeFacId)
      : timetable;
    const effective = list.length ? list : timetable;
    return effective
      .slice()
      .sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startTime.localeCompare(b.startTime));
  }, [timetable, facultyProfile?.id, facultyId]);

  if (!user) return null;

  if (!canEnterConsole || showFacultyAuth) {
    return (
      <div className="py-4 space-y-4">
        {canEnterConsole && showFacultyAuth && (
          <div className="max-w-xl mx-auto flex justify-end">
            <button
              type="button"
              onClick={() => setShowFacultyAuth(false)}
              className="text-xs text-slate-300 hover:text-white underline"
            >
              Back to Faculty Console
            </button>
          </div>
        )}
        <FacultyAuthCard
          uid={user.uid}
          defaultEmail={user.email || ''}
          defaultName={user.displayName || ''}
          isAdmin={isAdmin}
          hasStudentProfile={Boolean(studentProfile)}
          defaultFacultyCode={facultyProfile?.facultyCode || ''}
          initialMode={facultyAuthMode}
          onSignedIn={async (fac: FacultyMember) => {
            activateFacultySession(fac);
            setShowFacultyAuth(false);
            setMessage(`Signed in as ${fac.fullName}${fac.facultyCode ? ` (${fac.facultyCode})` : ''}.`);
          }}
          onSignedUp={async () => {
            await refreshProfile();
          }}
        />
      </div>
    );
  }

  const handleCreateAndLaunchQrSession = async (e: React.FormEvent) => {
    e.preventDefault();
    const subject = subjects.find((s) => s.id === newSubjectId);
    if (!subject || !newClassroomId) {
      setError('Select a subject and classroom before generating an attendance QR.');
      return;
    }
    const dateVal = serverTime?.date || newDate;
    const startVal = newStart || serverTime?.time || '';
    const endVal =
      newEnd && startVal && newEnd > startVal
        ? newEnd
        : startVal
          ? addMinutes(startVal, 60)
          : '';

    if (!dateVal || !startVal || !endVal || endVal <= startVal) {
      setError('End time must be after start time.');
      return;
    }

    setCreating(true);
    setQrBusy(true);
    setError(null);
    setMessage(null);
    try {
      const id = await createAttendanceSession({
        subjectId: subject.id,
        classroomId: newClassroomId,
        facultyId: facultyProfile?.id || facultyId || subject.facultyId,
        classId: subject.classId,
        sessionDate: dateVal,
        startTime: startVal,
        endTime: endVal,
        status: 'OPEN',
      });
      await loadAll();
      setSelectedSessionId(id);
      const qrPayload = await generateQrApi(id, qrValidityChoice);
      setActiveQr(qrPayload);
      setMessage(
        `Live QR started for ${subject.subjectName} (valid for ${qrPayload.validitySeconds}s). Students must scan QR, pass GPS geofence, and verify face.`,
      );
    } catch (err) {
      setError(formatError(err, 'Failed to start QR attendance session.'));
    } finally {
      setCreating(false);
      setQrBusy(false);
    }
  };

  const handleLaunchFromTimetable = async (slot: TimetableSlot) => {
    if (!serverTime) {
      setError('Server clock is still syncing. Try again in a moment.');
      return;
    }
    setCreating(true);
    setQrBusy(true);
    setError(null);
    setMessage(null);
    try {
      const useSlotWindow =
        slot.startTime && slot.endTime && slot.endTime > slot.startTime;
      const startVal = useSlotWindow ? slot.startTime : serverTime.time;
      const endVal = useSlotWindow ? slot.endTime : addMinutes(serverTime.time, 60);
      const id = await createAttendanceSession({
        timetableId: slot.id,
        subjectId: slot.subjectId,
        classroomId: slot.classroomId,
        facultyId: facultyProfile?.id || facultyId || slot.facultyId,
        classId: slot.classId,
        sessionDate: serverTime.date,
        startTime: startVal,
        endTime: endVal,
        status: 'OPEN',
      });
      await loadAll();
      setSelectedSessionId(id);
      setTab('sessions');
      const qrPayload = await generateQrApi(id, qrValidityChoice);
      setActiveQr(qrPayload);
      const sub = allSubjects.find((s) => s.id === slot.subjectId);
      setMessage(
        `Live Attendance QR started for ${sub?.subjectName || slot.subjectId} (valid for ${qrPayload.validitySeconds}s).`,
      );
    } catch (err) {
      setError(formatError(err, 'Could not launch QR session from timetable.'));
    } finally {
      setCreating(false);
      setQrBusy(false);
    }
  };

  const handleSessionStatus = async (status: 'OPEN' | 'CLOSED' | 'CANCELLED') => {
    if (!selectedSession) return;
    setBusyAction(true);
    setError(null);
    setMessage(null);
    try {
      await updateAttendanceSessionStatus(selectedSession.id, status);
      await loadAll();
      setMessage(`Session status updated to ${status}.`);
    } catch (err) {
      setError(formatError(err, 'Could not update session status.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleGenerateQr = async (isRegenerate = false) => {
    if (!selectedSession) return;
    if (selectedSession.status !== 'OPEN') {
      setError('Open the attendance session before generating a QR code.');
      return;
    }
    setQrBusy(true);
    setError(null);
    setMessage(null);
    try {
      const payload = isRegenerate
        ? await regenerateQrApi(selectedSession.id, qrValidityChoice)
        : await generateQrApi(selectedSession.id, qrValidityChoice);
      setActiveQr(payload);
      setMessage(
        isRegenerate
          ? 'Regenerated QR code. The previous QR is now revoked.'
          : `Attendance QR generated (valid for ${payload.validitySeconds} seconds).`,
      );
    } catch (err) {
      setError(formatError(err, 'Could not generate attendance QR code.'));
    } finally {
      setQrBusy(false);
    }
  };

  const handleRevokeQr = async () => {
    if (!selectedSession) return;
    setQrBusy(true);
    setError(null);
    try {
      await revokeQrApi(selectedSession.id, activeQr?.qrSessionId);
      setActiveQr((prev) => (prev ? { ...prev, isActive: false } : null));
      setMessage('Active attendance QR code revoked.');
    } catch (err) {
      setError(formatError(err, 'Could not revoke attendance QR code.'));
    } finally {
      setQrBusy(false);
    }
  };

  const handleDeleteSession = async () => {
    if (!selectedSession || !isAdmin) return;
    setBusyAction(true);
    setError(null);
    setMessage(null);
    try {
      await deleteAttendanceSession(selectedSession.id);
      setSelectedSessionId('');
      setActiveQr(null);
      await loadAll();
      setMessage('Attendance session deleted.');
    } catch (err) {
      setError(formatError(err, 'Could not delete session.'));
    } finally {
      setBusyAction(false);
    }
  };

  const loadEditorStudentRecords = useCallback(async (studentId: string) => {
    if (!studentId) {
      setEditorRecords([]);
      return;
    }
    setLoadingEditorRecords(true);
    try {
      const recs = await listStudentAttendanceRecordsByStudent(studentId);
      setEditorRecords(recs);
    } catch (err) {
      setError(formatError(err, 'Unable to load student attendance history.'));
    } finally {
      setLoadingEditorRecords(false);
    }
  }, []);

  const openAlterModal = useCallback(
    async (student: StudentRecord, session: AttendanceSession) => {
      setAlterTarget({ student, session });
      if (student.id === editorStudentId && editorRecords.length > 0 && !loadingEditorRecords) {
        setModalRecords(editorRecords);
        setLoadingModalRecords(false);
        return;
      }
      setLoadingModalRecords(true);
      setModalRecords([]);
      try {
        const recs = await listStudentAttendanceRecordsByStudent(student.id);
        setModalRecords(recs);
        if (student.id === editorStudentId) {
          setEditorRecords(recs);
        }
      } catch (err) {
        setError(formatError(err, 'Could not load student attendance history for % calculation.'));
      } finally {
        setLoadingModalRecords(false);
      }
    },
    [editorStudentId, editorRecords, loadingEditorRecords],
  );

  const buildAuditSummary = (
    student: StudentRecord,
    session: AttendanceSession,
    reason: string,
    impact: AttendanceImpactPreview,
  ) => {
    const sub = allSubjects.find((s) => s.id === session.subjectId);
    const subCode = sub?.subjectCode || session.subjectId;
    return `${student.usn} | ${subCode} ${session.sessionDate} | ${impact.previousStatus}→${impact.nextStatus} | ${reason.trim()} | Subject: ${formatPercent(impact.subjectBefore.percentage)}→${formatPercent(impact.subjectAfter.percentage)} (${formatPercentDelta(impact.subjectDelta)}) | Overall: ${formatPercent(impact.overallBefore.percentage)}→${formatPercent(impact.overallAfter.percentage)} (${formatPercentDelta(impact.overallDelta)})`;
  };

  const applyAttendanceAlteration = async (params: {
    student: StudentRecord;
    session: AttendanceSession;
    status: AttendanceStatus;
    reason: string;
    impact: AttendanceImpactPreview;
  }) => {
    const { student, session, status, reason, impact } = params;
    const sub = allSubjects.find((s) => s.id === session.subjectId);
    const subjectLabel = sub ? `${sub.subjectName} (${sub.subjectCode})` : session.subjectId;
    const auditReason = buildAuditSummary(student, session, reason, impact);

    await manualCorrectAttendance({
      studentId: student.id,
      studentUid: student.uid || '',
      sessionId: session.id,
      classId: session.classId,
      subjectId: session.subjectId,
      status,
      reason,
      auditReason,
    });

    const change: AttendanceChangeSummary = {
      studentName: student.fullName,
      usn: student.usn,
      subjectLabel,
      sessionDate: session.sessionDate,
      sessionTime: `${session.startTime}–${session.endTime}`,
      reason: reason.trim(),
      impact,
    };
    setLastChange(change);

    const refreshes: Array<Promise<unknown>> = [
      listAuditLogs().then(setAuditLogs).catch(() => {}),
    ];
    if (selectedSessionId === session.id) {
      refreshes.push(loadSessionRoster(session.id));
    }
    if (editorStudentId === student.id) {
      refreshes.push(loadEditorStudentRecords(student.id));
    }
    await Promise.all(refreshes);
  };

  const handleQuickMarkStudent = async (
    stu: StudentRecord,
    nextStatus: AttendanceStatus,
  ) => {
    if (!selectedSession) return;
    setBusyAction(true);
    setError(null);
    setMessage(null);
    try {
      const stuRecords = await listStudentAttendanceRecordsByStudent(stu.id).catch(() =>
        sessionRecords.filter((r) => r.studentId === stu.id),
      );
      const impact = computeAttendanceImpact({
        classId: stu.classId,
        sessions,
        records: stuRecords,
        studentId: stu.id,
        session: selectedSession,
        nextStatus,
      });
      await applyAttendanceAlteration({
        student: stu,
        session: selectedSession,
        status: nextStatus,
        reason: `Faculty roll call entry (${facultyProfile?.facultyCode || facultyProfile?.fullName || 'Faculty'})`,
        impact,
      });
    } catch (err) {
      setError(formatError(err, 'Could not note attendance.'));
    } finally {
      setBusyAction(false);
    }
  };

  const handleAlterModalSave = async (payload: {
    status: AttendanceStatus;
    reason: string;
    impact: AttendanceImpactPreview;
  }) => {
    if (!alterTarget) return;
    setSavingOverride(true);
    setError(null);
    setMessage(null);
    try {
      await applyAttendanceAlteration({
        student: alterTarget.student,
        session: alterTarget.session,
        status: payload.status,
        reason: payload.reason,
        impact: payload.impact,
      });
      setAlterTarget(null);
    } catch (err) {
      setError(formatError(err, 'Manual attendance alteration failed.'));
    } finally {
      setSavingOverride(false);
    }
  };

  const handleExportCsv = () => {
    if (!selectedSession) return;
    const sub = allSubjects.find((s) => s.id === selectedSession.subjectId);
    const rm = classrooms.find((c) => c.id === selectedSession.classroomId);
    const rows = [
      [
        'USN',
        'Full Name',
        'Subject',
        'Room',
        'Date',
        'Window',
        'Status',
        'Verification',
        'Correction Reason',
      ],
      ...classRoster.map((stu) => {
        const rec = sessionRecords.find((r) => r.studentId === stu.id);
        return [
          stu.usn,
          stu.fullName,
          sub?.subjectName || selectedSession.subjectId,
          rm?.roomName || selectedSession.classroomId,
          selectedSession.sessionDate,
          `${selectedSession.startTime}-${selectedSession.endTime}`,
          rec?.status || 'ABSENT',
          rec?.verificationStatus || 'NONE',
          rec?.correctionReason || '',
        ];
      }),
    ];
    const csv = rows
      .map((r) => r.map((cell) => `"${String(cell).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `attendance_${sub?.subjectCode || 'session'}_${selectedSession.sessionDate}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  if (loading) {
    return (
      <div className="py-16 flex items-center justify-center gap-3 text-sm text-slate-300">
        <Loader2 className="w-5 h-5 animate-spin text-blue-400" />
        <span>Loading faculty console...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-slate-800 pb-4">
        <div>
          <h1 className="text-2xl font-bold text-white">
            {facultyProfile ? facultyProfile.fullName : 'Faculty Console'}
            {facultyProfile?.facultyCode && (
              <span className="ml-2 text-sm font-mono text-blue-400">
                ({facultyProfile.facultyCode})
              </span>
            )}
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Session control, direct roll-call attendance, class &amp; period audits, and CSV exports
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-xl bg-[#111C33] border border-slate-800 p-1">
            <button
              type="button"
              onClick={() => setTab('sessions')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                tab === 'sessions' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              Sessions &amp; Roll Call
            </button>
            <button
              type="button"
              onClick={() => setTab('alter')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                tab === 'alter' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <UserCheck className="w-3.5 h-3.5" />
              Edit Attendance
            </button>
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors ${
                tab === 'audit' ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
              }`}
            >
              <CalendarClock className="w-3.5 h-3.5" />
              Audit Classes &amp; Periods
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              setFacultyAuthMode('signin');
              setShowFacultyAuth(true);
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-700 text-slate-200 hover:text-white text-xs font-medium flex items-center gap-1.5"
          >
            <LogIn className="w-3.5 h-3.5" />
            Sign In
          </button>

          <button
            type="button"
            onClick={() => {
              setFacultyAuthMode('signup');
              setShowFacultyAuth(true);
            }}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-700 text-slate-200 hover:text-white text-xs font-medium flex items-center gap-1.5"
          >
            <UserPlus className="w-3.5 h-3.5" />
            Sign Up
          </button>

          <button
            type="button"
            onClick={() => lockFacultySession()}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-700 text-rose-300 hover:text-rose-200 text-xs font-medium flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>

          <button
            type="button"
            onClick={() => void Promise.all([refreshServerTime(), loadAll()])}
            disabled={loading || busyAction}
            className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#111C33] border border-slate-800 text-slate-300 hover:text-white text-xs font-medium flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </button>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>
          Assigned Subjects: <strong className="text-slate-200">{subjects.length}</strong> · Scheduled Periods:{' '}
          <strong className="text-slate-200">{facultyTimetable.length}</strong>
        </span>
        <span className="font-mono tabular-nums">
          Server Clock:{' '}
          {serverTime ? `${serverTime.date} · ${serverTime.timeWithSeconds} IST` : 'Syncing...'}
        </span>
      </div>

      {lastChange && tab === 'sessions' && (
        <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/35 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="space-y-0.5 text-xs">
            <p className="font-semibold text-emerald-300">
              Attendance Altered: {lastChange.studentName}{' '}
              <span className="font-mono">({lastChange.usn})</span>
            </p>
            <p className="text-slate-200">
              {lastChange.subjectLabel} · {lastChange.sessionDate}:{' '}
              <strong>
                {lastChange.impact.previousStatus} → {lastChange.impact.nextStatus}
              </strong>{' '}
              · <span className="text-slate-300">{lastChange.reason}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0 font-mono tabular-nums text-xs">
            <span className="px-2.5 py-1.5 rounded-lg bg-[#0B1325] border border-emerald-500/30 text-white">
              Subject: {formatPercent(lastChange.impact.subjectBefore.percentage)}{' '}
              <ArrowRight className="w-3 h-3 inline text-slate-500" />{' '}
              {formatPercent(lastChange.impact.subjectAfter.percentage)}{' '}
              <strong
                className={
                  lastChange.impact.subjectDelta > 0
                    ? 'text-emerald-400'
                    : lastChange.impact.subjectDelta < 0
                      ? 'text-rose-400'
                      : 'text-slate-400'
                }
              >
                ({formatPercentDelta(lastChange.impact.subjectDelta)})
              </strong>
            </span>
            <span className="px-2.5 py-1.5 rounded-lg bg-[#0B1325] border border-emerald-500/30 text-white">
              Overall: {formatPercent(lastChange.impact.overallBefore.percentage)}{' '}
              <ArrowRight className="w-3 h-3 inline text-slate-500" />{' '}
              {formatPercent(lastChange.impact.overallAfter.percentage)}{' '}
              <strong
                className={
                  lastChange.impact.overallDelta > 0
                    ? 'text-emerald-400'
                    : lastChange.impact.overallDelta < 0
                      ? 'text-rose-400'
                      : 'text-slate-400'
                }
              >
                {lastChange.impact.overallDelta > 0 && (
                  <TrendingUp className="w-3 h-3 inline mr-0.5" />
                )}
                {lastChange.impact.overallDelta < 0 && (
                  <TrendingDown className="w-3 h-3 inline mr-0.5" />
                )}
                ({formatPercentDelta(lastChange.impact.overallDelta)})
              </strong>
            </span>
            <button
              type="button"
              onClick={() => setLastChange(null)}
              aria-label="Dismiss attendance change summary"
              className="text-emerald-300 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}
      {message && (
        <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-200 flex items-center justify-between gap-3">
          <span>{message}</span>
          <button
            type="button"
            onClick={() => setMessage(null)}
            className="text-emerald-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => setError(null)}
            className="text-rose-300 hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {(subjects.length === 0 || classrooms.length === 0) && (
        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-200">
          {subjects.length === 0 && classrooms.length === 0
            ? 'No subjects or classrooms exist yet. Open Admin → Overview → Initialize Campus Catalog (or add them in Admin) to enable session creation.'
            : subjects.length === 0
              ? 'No subjects configured yet. Create a subject in Admin → Subjects & Timetable first.'
              : 'No classrooms configured yet. Register a classroom in Admin → Classrooms & Geofence first.'}
        </div>
      )}

      {tab === 'sessions' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Start QR Attendance Panel */}
          <form
            onSubmit={(e) => void handleCreateAndLaunchQrSession(e)}
            className="lg:col-span-4 rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4"
          >
            <div>
              <h2 className="text-base font-semibold text-white flex items-center gap-2">
                <QrCode className="w-4 h-4 text-blue-400" />
                Start QR Attendance
              </h2>
              <p className="text-[11px] text-slate-400 mt-1">
                Students scan this QR, verify classroom GPS geofence, and pass live face authentication to mark present.
              </p>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Subject &amp; Class</span>
              <select
                value={newSubjectId}
                onChange={(e) => setNewSubjectId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white"
              >
                {subjects.map((sub) => {
                  const cls = classes.find((c) => c.id === sub.classId);
                  return (
                    <option key={sub.id} value={sub.id}>
                      {sub.subjectName} ({sub.subjectCode}){' '}
                      {cls ? `· Sem ${cls.semester} ${cls.section}` : ''}
                    </option>
                  );
                })}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Classroom (GPS Geofence)</span>
              <select
                value={newClassroomId}
                onChange={(e) => setNewClassroomId(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white"
              >
                {classrooms.map((rm) => (
                  <option key={rm.id} value={rm.id}>
                    {rm.roomName} · {rm.floor} (Geofence ±{rm.allowedRadiusMeters ?? 50}m)
                  </option>
                ))}
              </select>
            </label>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-300 font-medium">Lecture Date (IST)</span>
              <input
                type="date"
                required
                value={newDate}
                onChange={(e) => setNewDate(e.target.value)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white font-mono"
              />
            </label>

            <div className="grid grid-cols-2 gap-3">
              <label className="block space-y-1 text-xs">
                <span className="text-slate-300 font-medium">Start Time</span>
                <input
                  type="time"
                  required
                  value={newStart}
                  onChange={(e) => setNewStart(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white font-mono"
                />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="text-slate-300 font-medium">End Time</span>
                <input
                  type="time"
                  required
                  value={newEnd}
                  onChange={(e) => setNewEnd(e.target.value)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white font-mono"
                />
              </label>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="text-slate-300 font-medium">QR Code Validity</span>
              <select
                value={qrValidityChoice}
                onChange={(e) => setQrValidityChoice(Number(e.target.value) === 10 ? 10 : 30)}
                className="w-full min-h-[44px] px-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white font-mono"
              >
                <option value={30}>30 seconds (Recommended)</option>
                <option value={10}>10 seconds (High Security)</option>
              </select>
            </label>

            <button
              type="submit"
              disabled={creating || qrBusy || subjects.length === 0 || classrooms.length === 0}
              className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-2"
            >
              {creating || qrBusy ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <QrCode className="w-4 h-4" />
              )}
              Generate Attendance QR
            </button>

            {facultyTimetable.length > 0 && (
              <div className="pt-3 border-t border-slate-800 space-y-2">
                <p className="text-xs font-medium text-slate-400">
                  Assigned Timetable (Quick QR Launch)
                </p>
                <div className="space-y-2 max-h-56 overflow-y-auto">
                  {facultyTimetable.slice(0, 8).map((tt) => {
                    const sub = allSubjects.find((s) => s.id === tt.subjectId);
                    const rm = classrooms.find((c) => c.id === tt.classroomId);
                    return (
                      <div
                        key={tt.id}
                        className="text-xs text-slate-300 flex items-center justify-between gap-2 py-1.5 border-b border-slate-800/60"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-medium text-white">
                            {DAYS[tt.dayOfWeek].slice(0, 3)} · {sub?.subjectName || tt.subjectId}
                          </p>
                          <p className="font-mono text-[11px] text-slate-400">
                            Room {rm?.roomName || tt.classroomId} · {tt.startTime}–{tt.endTime}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={creating || qrBusy || !serverTime}
                          onClick={() => void handleLaunchFromTimetable(tt)}
                          className="shrink-0 min-h-[32px] px-2.5 py-1 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-200 hover:bg-blue-600/35 text-[11px] font-medium inline-flex items-center gap-1"
                        >
                          <QrCode className="w-3 h-3" />
                          Start QR
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </form>

          {/* Live Session Monitor */}
          <div className="lg:col-span-8 space-y-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <select
                  value={selectedSessionId}
                  onChange={(e) => setSelectedSessionId(e.target.value)}
                  className="min-h-[44px] px-3.5 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white flex-1"
                >
                  {sessions.length === 0 && <option value="">No sessions created yet</option>}
                  {sessions.map((s) => {
                    const sub = allSubjects.find((x) => x.id === s.subjectId);
                    const rm = classrooms.find((x) => x.id === s.classroomId);
                    return (
                      <option key={s.id} value={s.id}>
                        {s.sessionDate} · {s.startTime}–{s.endTime} · {sub?.subjectName || s.subjectId} · Room{' '}
                        {rm?.roomName || s.classroomId} ({s.status})
                      </option>
                    );
                  })}
                </select>

                {selectedSession && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {selectedSession.status === 'OPEN' ? (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleSessionStatus('CLOSED')}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-xs font-medium flex items-center gap-1.5"
                      >
                        <Square className="w-3.5 h-3.5" />
                        Close Session
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleSessionStatus('OPEN')}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/10 text-xs font-medium flex items-center gap-1.5"
                      >
                        <Play className="w-3.5 h-3.5" />
                        Reopen
                      </button>
                    )}
                    {selectedSession.status !== 'CANCELLED' && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleSessionStatus('CANCELLED')}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-amber-500/40 text-amber-300 hover:bg-amber-500/10 text-xs font-medium flex items-center gap-1.5"
                      >
                        <Ban className="w-3.5 h-3.5" />
                        Cancel
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleExportCsv}
                      className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      CSV
                    </button>
                    {isAdmin && (
                      <button
                        type="button"
                        disabled={busyAction}
                        onClick={() => void handleDeleteSession()}
                        title="Delete session"
                        className="min-h-[40px] px-2.5 py-1.5 rounded-xl border border-rose-500/40 text-rose-300 hover:bg-rose-500/10 text-xs font-medium flex items-center gap-1"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {selectedSession && (
                <div className="space-y-4 pt-3 border-t border-slate-800">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl bg-[#0B1325] border border-blue-500/30 p-3.5">
                    <div className="space-y-0.5">
                      <p className="text-xs font-semibold text-white flex items-center gap-1.5">
                        <QrCode className="w-4 h-4 text-blue-400" />
                        Dynamic Attendance QR
                      </p>
                      <p className="text-[11px] text-slate-400">
                        Generates a single-session expiring QR requiring student login, classroom GPS geofence, and live face authentication.
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <select
                        value={qrValidityChoice}
                        onChange={(e) => setQrValidityChoice(Number(e.target.value) === 10 ? 10 : 30)}
                        className="min-h-[40px] px-2.5 rounded-xl bg-[#111C33] border border-slate-700 text-xs font-mono text-white"
                        aria-label="QR validity duration"
                      >
                        <option value={30}>30s validity</option>
                        <option value={10}>10s validity</option>
                      </select>
                      <button
                        type="button"
                        disabled={qrBusy || selectedSession.status !== 'OPEN'}
                        onClick={() => void handleGenerateQr(Boolean(activeQr && activeQr.attendanceSessionId === selectedSession.id))}
                        className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                      >
                        {qrBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <QrCode className="w-3.5 h-3.5" />}
                        {activeQr && activeQr.attendanceSessionId === selectedSession.id
                          ? 'Regenerate QR'
                          : 'Generate Attendance QR'}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 text-xs">
                    <div>
                      <span className="text-slate-400 block">Total Enrolled</span>
                      <span className="text-xl font-bold text-white font-mono tabular-nums">
                        {stats.total}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Present</span>
                      <span className="text-xl font-bold text-emerald-400 font-mono tabular-nums">
                        {stats.present}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Not Yet Marked</span>
                      <span className="text-xl font-bold text-rose-400 font-mono tabular-nums">
                        {stats.absent}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Completion %</span>
                      <span className="text-xl font-bold text-blue-400 font-mono tabular-nums">
                        {stats.pct}%
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-400 block">Failures</span>
                      <span className="text-xl font-bold text-amber-300 font-mono tabular-nums">
                        {stats.failedAttempts}
                      </span>
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Student Roster with Quick Roll Call & Audit Override */}
            {selectedSession && (
              <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold text-white flex items-center gap-2">
                      <Users className="w-4 h-4 text-blue-400" />
                      Class Attendance Roster &amp; Roll Call
                    </h3>
                    <p className="text-[11px] text-slate-400 mt-0.5">
                      Use quick roll-call buttons (P / A / E) to note attendance directly or click Audit Note for custom reason.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void loadSessionRoster(selectedSession.id)}
                    className="text-xs text-blue-400 hover:underline"
                  >
                    Refresh Roster
                  </button>
                </div>

                <div className="flex flex-col sm:flex-row gap-2.5">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="search"
                      value={rosterSearch}
                      onChange={(e) => setRosterSearch(e.target.value)}
                      placeholder="Search student name or USN..."
                      className="w-full min-h-[38px] pl-9 pr-3 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
                    />
                  </div>
                  <div className="flex rounded-xl bg-[#0B1325] border border-slate-800 p-0.5 text-[11px] font-medium">
                    {(['ALL', 'PRESENT', 'ABSENT', 'EXCUSED'] as const).map((f) => (
                      <button
                        key={f}
                        type="button"
                        onClick={() => setRosterFilter(f)}
                        className={`px-2.5 py-1.5 rounded-lg transition-colors ${
                          rosterFilter === f
                            ? 'bg-blue-600 text-white'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase()}
                      </button>
                    ))}
                  </div>
                </div>

                {filteredRoster.length === 0 ? (
                  <p className="text-sm text-slate-400 py-6 text-center">
                    {classRoster.length === 0
                      ? 'No students enrolled in this class section yet.'
                      : 'No students match the current search or filter.'}
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-800 text-slate-400">
                        <tr>
                          <th className="py-2.5 pr-3 font-medium">USN</th>
                          <th className="py-2.5 pr-3 font-medium">Student Name</th>
                          <th className="py-2.5 pr-3 font-medium">Subject</th>
                          <th className="py-2.5 pr-3 font-medium">Attendance Status</th>
                          <th className="py-2.5 pr-3 font-medium">Marked At</th>
                          <th className="py-2.5 pr-3 font-medium">Verification</th>
                          <th className="py-2.5 font-medium text-right">Note Attendance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-800/70">
                        {filteredRoster.map((stu) => {
                          const rec = sessionRecords.find((r) => r.studentId === stu.id);
                          const status = rec?.status || 'ABSENT';
                          const sub = allSubjects.find((s) => s.id === selectedSession.subjectId);
                          const markedAtLabel =
                            typeof rec?.markedAt === 'string'
                              ? new Date(rec.markedAt).toLocaleTimeString('en-IN', {
                                  timeZone: 'Asia/Kolkata',
                                  hour: '2-digit',
                                  minute: '2-digit',
                                })
                              : rec?.markedAt && typeof (rec.markedAt as { toDate?: () => Date }).toDate === 'function'
                                ? (rec.markedAt as { toDate: () => Date }).toDate().toLocaleTimeString('en-IN', {
                                    timeZone: 'Asia/Kolkata',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })
                                : '—';
                          return (
                            <tr key={stu.id}>
                              <td className="py-3 pr-3 font-mono text-slate-300">{stu.usn}</td>
                              <td className="py-3 pr-3 font-medium text-white">{stu.fullName}</td>
                              <td className="py-3 pr-3 text-slate-300">
                                {sub?.subjectCode || selectedSession.subjectId}
                              </td>
                              <td
                                className={`py-3 pr-3 font-semibold ${
                                  status === 'PRESENT'
                                    ? 'text-emerald-400'
                                    : status === 'EXCUSED'
                                      ? 'text-amber-300'
                                      : 'text-rose-400'
                                }`}
                              >
                                {status}
                              </td>
                              <td className="py-3 pr-3 font-mono text-[11px] text-slate-400 tabular-nums">
                                {markedAtLabel}
                              </td>
                              <td className="py-3 pr-3 text-slate-400">
                                {rec?.verificationStatus || 'Not Marked'}
                                {typeof rec?.distanceFromClassroomMeters === 'number'
                                  ? ` (${rec.distanceFromClassroomMeters.toFixed(0)}m)`
                                  : ''}
                                {rec?.correctionReason ? ` · ${rec.correctionReason}` : ''}
                              </td>
                              <td className="py-3 text-right whitespace-nowrap space-x-1">
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleQuickMarkStudent(stu, 'PRESENT')}
                                  className={`px-2 py-1 rounded-md border text-[11px] font-semibold ${
                                    status === 'PRESENT'
                                      ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                                      : 'border-slate-700 text-slate-300 hover:bg-emerald-500/10'
                                  }`}
                                  title="Mark Present"
                                >
                                  P
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleQuickMarkStudent(stu, 'ABSENT')}
                                  className={`px-2 py-1 rounded-md border text-[11px] font-semibold ${
                                    status === 'ABSENT' && rec
                                      ? 'bg-rose-500/20 border-rose-500/50 text-rose-300'
                                      : 'border-slate-700 text-slate-300 hover:bg-rose-500/10'
                                  }`}
                                  title="Mark Absent"
                                >
                                  A
                                </button>
                                <button
                                  type="button"
                                  disabled={busyAction}
                                  onClick={() => void handleQuickMarkStudent(stu, 'EXCUSED')}
                                  className={`px-2 py-1 rounded-md border text-[11px] font-semibold ${
                                    status === 'EXCUSED'
                                      ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                                      : 'border-slate-700 text-slate-300 hover:bg-amber-500/10'
                                  }`}
                                  title="Mark Excused"
                                >
                                  E
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    void openAlterModal(stu, selectedSession);
                                  }}
                                  className="px-2.5 py-1 rounded-md border border-blue-500/40 bg-blue-600/15 hover:bg-blue-600/30 text-blue-200 inline-flex items-center gap-1"
                                  title="Alter attendance & view % increment"
                                >
                                  <Edit3 className="w-3 h-3" />
                                  Edit
                                </button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* Failed Verification Attempts */}
            {selectedSession && sessionFailedLogs.length > 0 && (
              <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
                <h3 className="text-base font-semibold text-white flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400" />
                  Failed Verification Attempts
                </h3>
                <div className="divide-y divide-slate-800 text-xs">
                  {sessionFailedLogs.map((log) => {
                    const stu = students.find((s) => s.id === log.studentId);
                    return (
                      <div key={log.id} className="py-3 space-y-1">
                        <div className="flex flex-wrap justify-between gap-2">
                          <span className="font-medium text-white">
                            {stu?.fullName || log.studentId} ({stu?.usn || '—'})
                          </span>
                          <span className="font-mono text-slate-400">
                            QR: {log.qrStatus || '—'} · GPS: {log.locationStatus || '—'}
                            {typeof log.distanceMeters === 'number'
                              ? ` · ${log.distanceMeters.toFixed(0)}m`
                              : ''}
                            {typeof log.gpsAccuracyMeters === 'number'
                              ? ` (±${Math.round(log.gpsAccuracyMeters)}m)`
                              : ''}
                          </span>
                        </div>
                        {log.failureReason && (
                          <p className="text-rose-300">{log.failureReason}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {tab === 'alter' && (
        <StudentAttendanceEditor
          students={students}
          classes={classes}
          classrooms={classrooms}
          subjects={allSubjects}
          sessions={sessions}
          selectedStudentId={editorStudentId}
          studentRecords={editorRecords}
          loadingRecords={loadingEditorRecords}
          lastChange={lastChange}
          onSelectStudent={(stu) => {
            setEditorStudentId(stu.id);
            void loadEditorStudentRecords(stu.id);
          }}
          onRefreshRecords={() => {
            if (editorStudentId) void loadEditorStudentRecords(editorStudentId);
          }}
          onOpenAlterModal={(stu, ses) => {
            void openAlterModal(stu, ses);
          }}
        />
      )}

      {tab === 'audit' && (
        <div className="space-y-6">
          {/* Assigned Subjects & Class Cohorts */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-blue-400" />
                  Assigned Classes &amp; Subjects
                </h2>
                <span className="text-xs font-mono text-slate-400">{subjects.length} subjects</span>
              </div>
              {subjects.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">No subjects assigned yet.</p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs">
                  {subjects.map((sub) => {
                    const cls = classes.find((c) => c.id === sub.classId);
                    const cohortStudents = students.filter((s) => s.classId === sub.classId);
                    const enrolledCount = cohortStudents.filter(
                      (s) => s.enrollmentStatus === 'ENROLLED',
                    ).length;
                    const conductedCount = sessions.filter((s) => s.subjectId === sub.id).length;
                    return (
                      <div key={sub.id} className="py-3 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-semibold text-white">
                            {sub.subjectName}{' '}
                            <span className="font-mono text-blue-300">({sub.subjectCode})</span>
                          </p>
                          <p className="text-slate-400 mt-0.5">
                            {cls
                              ? `Year ${cls.year} · Sem ${cls.semester} · Sec ${cls.section}`
                              : sub.classId}{' '}
                            · {cohortStudents.length} students ({enrolledCount} face enrolled)
                          </p>
                        </div>
                        <span className="font-mono text-slate-300 shrink-0">
                          {conductedCount} sessions
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Timetable Periods Audit */}
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-base font-semibold text-white flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-blue-400" />
                  Scheduled Periods Audit
                </h2>
                <span className="text-xs font-mono text-slate-400">
                  {facultyTimetable.length} periods
                </span>
              </div>
              {facultyTimetable.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">
                  No timetable periods scheduled yet. Admin can schedule periods under Subjects &amp; Timetable.
                </p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs">
                  {facultyTimetable.map((slot) => {
                    const sub = allSubjects.find((s) => s.id === slot.subjectId);
                    const rm = classrooms.find((c) => c.id === slot.classroomId);
                    const cls = classes.find((c) => c.id === slot.classId);
                    return (
                      <div
                        key={slot.id}
                        className="py-3 flex items-center justify-between gap-3"
                      >
                        <div>
                          <p className="font-semibold text-white">
                            {DAYS[slot.dayOfWeek]} · {sub?.subjectName || slot.subjectId}{' '}
                            <span className="font-mono text-blue-300">
                              ({sub?.subjectCode || ''})
                            </span>
                          </p>
                          <p className="text-slate-400 font-mono text-[11px] mt-0.5">
                            {slot.startTime}–{slot.endTime} IST · Room {rm?.roomName || slot.classroomId}{' '}
                            {cls ? `· Sem ${cls.semester} ${cls.section}` : ''}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={creating || qrBusy || !serverTime}
                          onClick={() => void handleLaunchFromTimetable(slot)}
                          className="shrink-0 px-3 py-1.5 rounded-lg bg-blue-600/20 border border-blue-500/40 text-blue-200 hover:bg-blue-600/35 text-[11px] font-medium inline-flex items-center gap-1.5"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          Start QR Attendance
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Session History & Roll Call Audit Log */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
              <h3 className="text-base font-semibold text-white">Session Audit History</h3>
              {sessions.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">No sessions conducted yet.</p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs max-h-80 overflow-y-auto">
                  {sessions.map((ses) => {
                    const sub = allSubjects.find((s) => s.id === ses.subjectId);
                    const rm = classrooms.find((r) => r.id === ses.classroomId);
                    return (
                      <div key={ses.id} className="py-2.5 flex items-center justify-between gap-3">
                        <div>
                          <p className="font-medium text-white">
                            {sub?.subjectName || ses.subjectId} · Room {rm?.roomName || ses.classroomId}
                          </p>
                          <p className="font-mono text-[11px] text-slate-400">
                            {ses.sessionDate} · {ses.startTime}–{ses.endTime} IST ({ses.status})
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedSessionId(ses.id);
                            setTab('sessions');
                          }}
                          className="px-2.5 py-1 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200"
                        >
                          Inspect / Roll Call
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-3">
              <h3 className="text-base font-semibold text-white">Manual Attendance Audit Trail</h3>
              {auditLogs.length === 0 ? (
                <p className="text-xs text-slate-400 py-4">No attendance audit entries yet.</p>
              ) : (
                <div className="divide-y divide-slate-800 text-xs max-h-80 overflow-y-auto">
                  {auditLogs.slice(0, 30).map((aud) => (
                    <div key={aud.id} className="py-2.5 space-y-0.5">
                      <div className="flex justify-between gap-2">
                        <span className="font-mono text-blue-300 font-medium">{aud.action}</span>
                        <span className="font-mono text-[11px] text-slate-500">
                          {aud.actorEmail || aud.actorUid}
                        </span>
                      </div>
                      <p className="text-slate-300">{aud.reason}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Alter Attendance Modal with Live Before -> After % Preview */}
      {alterTarget && (
        <AlterAttendanceModal
          student={alterTarget.student}
          session={alterTarget.session}
          subject={allSubjects.find((s) => s.id === alterTarget.session.subjectId)}
          classroom={classrooms.find((c) => c.id === alterTarget.session.classroomId)}
          sessions={sessions}
          records={modalRecords}
          loadingRecords={loadingModalRecords}
          saving={savingOverride}
          onClose={() => setAlterTarget(null)}
          onSave={handleAlterModalSave}
        />
      )}
      {activeQr && selectedSession && (
        <QrCodeDisplayModal
          qr={activeQr}
          session={selectedSession}
          subject={allSubjects.find((s) => s.id === selectedSession.subjectId)}
          classLabel={(() => {
            const cls = classes.find((c) => c.id === selectedSession.classId);
            return cls ? `Year ${cls.year} · Sem ${cls.semester} · Sec ${cls.section}` : selectedSession.classId;
          })()}
          facultyName={facultyProfile?.fullName || 'Faculty'}
          classroom={classrooms.find((c) => c.id === selectedSession.classroomId)}
          busy={qrBusy}
          onRegenerate={() => handleGenerateQr(true)}
          onRevoke={handleRevokeQr}
          onClose={() => setActiveQr(null)}
        />
      )}
    </div>
  );
}
