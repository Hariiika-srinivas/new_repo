import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Edit3,
  Loader2,
  RefreshCw,
  Search,
  TrendingDown,
  TrendingUp,
  UserCheck,
} from 'lucide-react';
import {
  computeStudentAttendanceSummary,
  formatPercent,
  formatPercentDelta,
  type AttendanceImpactPreview,
} from '../utils/attendanceStats';
import type {
  AttendanceRecord,
  AttendanceSession,
  ClassSection,
  Classroom,
  StudentRecord,
  SubjectRecord,
} from '../types/attendance';

export interface AttendanceChangeSummary {
  studentName: string;
  usn: string;
  subjectLabel: string;
  sessionDate: string;
  sessionTime: string;
  reason: string;
  impact: AttendanceImpactPreview;
}

interface StudentAttendanceEditorProps {
  students: StudentRecord[];
  classes: ClassSection[];
  classrooms: Classroom[];
  subjects: SubjectRecord[];
  sessions: AttendanceSession[];
  selectedStudentId: string;
  studentRecords: AttendanceRecord[];
  loadingRecords: boolean;
  lastChange: AttendanceChangeSummary | null;
  onSelectStudent: (student: StudentRecord) => void;
  onRefreshRecords: () => void;
  onOpenAlterModal: (student: StudentRecord, session: AttendanceSession) => void;
}

export function StudentAttendanceEditor({
  students,
  classes,
  classrooms,
  subjects,
  sessions,
  selectedStudentId,
  studentRecords,
  loadingRecords,
  lastChange,
  onSelectStudent,
  onRefreshRecords,
  onOpenAlterModal,
}: StudentAttendanceEditorProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'ABSENT' | 'PRESENT' | 'EXCUSED'>('ALL');
  const [subjectFilter, setSubjectFilter] = useState<string>('ALL');

  const sortedStudents = useMemo(
    () => students.slice().sort((a, b) => a.usn.localeCompare(b.usn)),
    [students],
  );

  const matchingStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sortedStudents.slice(0, 12);
    return sortedStudents.filter(
      (s) =>
        s.usn.toLowerCase().includes(q) ||
        s.fullName.toLowerCase().includes(q),
    );
  }, [sortedStudents, searchQuery]);

  const selectedStudent = useMemo(
    () => students.find((s) => s.id === selectedStudentId) || null,
    [students, selectedStudentId],
  );

  const studentClassSessions = useMemo(() => {
    if (!selectedStudent) return [];
    return sessions
      .filter((s) => s.classId === selectedStudent.classId && s.status !== 'CANCELLED')
      .sort(
        (a, b) =>
          b.sessionDate.localeCompare(a.sessionDate) || b.startTime.localeCompare(a.startTime),
      );
  }, [sessions, selectedStudent]);

  const summary = useMemo(() => {
    if (!selectedStudent) return null;
    return computeStudentAttendanceSummary(selectedStudent.classId, sessions, studentRecords);
  }, [selectedStudent, sessions, studentRecords]);

  const studentSubjects = useMemo(() => {
    const ids = new Set(studentClassSessions.map((s) => s.subjectId));
    return subjects.filter((s) => ids.has(s.id));
  }, [studentClassSessions, subjects]);

  const filteredSessions = useMemo(() => {
    const recMap = new Map(studentRecords.map((r) => [r.sessionId, r]));
    return studentClassSessions.filter((ses) => {
      if (subjectFilter !== 'ALL' && ses.subjectId !== subjectFilter) return false;
      const status = recMap.get(ses.id)?.status || 'ABSENT';
      if (statusFilter !== 'ALL' && status !== statusFilter) return false;
      return true;
    });
  }, [studentClassSessions, studentRecords, statusFilter, subjectFilter]);

  const getClassLabel = (classId: string) => {
    const cls = classes.find((c) => c.id === classId);
    return cls ? `Year ${cls.year} · Sem ${cls.semester} · Sec ${cls.section}` : classId;
  };

  return (
    <div className="space-y-6">
      {/* Search Student Panel */}
      <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-white flex items-center gap-2">
              <UserCheck className="w-4 h-4 text-blue-400" />
              Find Student by USN &amp; Alter Attendance
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Search a student (e.g. <span className="font-mono text-slate-300">3BR24CS076</span>) to review past classes, alter absent records with a letter/reason, and track exact attendance % increment.
            </p>
          </div>
          <span className="text-xs font-mono text-slate-400 shrink-0">
            {students.length} students loaded
          </span>
        </div>

        <div className="relative">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by USN (e.g. 3BR24CS076) or student name..."
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white placeholder:text-slate-500"
          />
        </div>

        {matchingStudents.length === 0 ? (
          <p className="text-xs text-slate-400 py-3">
            No registered students match &ldquo;{searchQuery.trim()}&rdquo;.
          </p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {matchingStudents.slice(0, 12).map((stu) => {
              const active = stu.id === selectedStudentId;
              return (
                <button
                  key={stu.id}
                  type="button"
                  onClick={() => {
                    onSelectStudent(stu);
                    setSubjectFilter('ALL');
                    setStatusFilter('ALL');
                  }}
                  className={`text-left p-3 rounded-xl border transition-colors ${
                    active
                      ? 'bg-blue-600/15 border-blue-500/60'
                      : 'bg-[#0B1325] border-slate-800 hover:border-slate-600'
                  }`}
                >
                  <p className="font-mono text-xs font-semibold text-blue-300">{stu.usn}</p>
                  <p className="text-sm font-medium text-white truncate mt-0.5">{stu.fullName}</p>
                  <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                    {getClassLabel(stu.classId)}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Selected Student Attendance Summary & Alteration Table */}
      {selectedStudent && summary && (
        <div className="space-y-6">
          {/* Last Alteration Result Card */}
          {lastChange && lastChange.usn === selectedStudent.usn && (
            <div className="rounded-2xl bg-emerald-500/10 border border-emerald-500/35 p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-emerald-300">
                  Attendance Updated — {lastChange.usn} ({lastChange.studentName})
                </p>
                <p className="text-xs text-slate-200">
                  {lastChange.subjectLabel} · {lastChange.sessionDate} ({lastChange.sessionTime} IST):{' '}
                  <strong className="text-white">
                    {lastChange.impact.previousStatus} → {lastChange.impact.nextStatus}
                  </strong>
                </p>
                <p className="text-[11px] text-slate-300">Reason: {lastChange.reason}</p>
              </div>
              <div className="flex flex-wrap gap-3 shrink-0 font-mono tabular-nums text-xs">
                <div className="rounded-xl bg-[#0B1325]/90 border border-emerald-500/30 px-3 py-2">
                  <span className="text-[10px] text-slate-400 block">Subject %</span>
                  <span className="inline-flex items-center gap-1 text-white font-semibold">
                    {formatPercent(lastChange.impact.subjectBefore.percentage)}
                    <ArrowRight className="w-3 h-3 text-slate-500" />
                    {formatPercent(lastChange.impact.subjectAfter.percentage)}
                  </span>
                  <span
                    className={`ml-2 font-bold ${
                      lastChange.impact.subjectDelta > 0
                        ? 'text-emerald-400'
                        : lastChange.impact.subjectDelta < 0
                          ? 'text-rose-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {formatPercentDelta(lastChange.impact.subjectDelta)}
                  </span>
                </div>
                <div className="rounded-xl bg-[#0B1325]/90 border border-emerald-500/30 px-3 py-2">
                  <span className="text-[10px] text-slate-400 block">Overall %</span>
                  <span className="inline-flex items-center gap-1 text-white font-semibold">
                    {formatPercent(lastChange.impact.overallBefore.percentage)}
                    <ArrowRight className="w-3 h-3 text-slate-500" />
                    {formatPercent(lastChange.impact.overallAfter.percentage)}
                  </span>
                  <span
                    className={`ml-2 font-bold ${
                      lastChange.impact.overallDelta > 0
                        ? 'text-emerald-400'
                        : lastChange.impact.overallDelta < 0
                          ? 'text-rose-400'
                          : 'text-slate-400'
                    }`}
                  >
                    {lastChange.impact.overallDelta > 0 && (
                      <TrendingUp className="w-3 h-3 inline mr-0.5" />
                    )}
                    {lastChange.impact.overallDelta < 0 && (
                      <TrendingDown className="w-3 h-3 inline mr-0.5" />
                    )}
                    {formatPercentDelta(lastChange.impact.overallDelta)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {/* Student Overview KPIs + Subject Breakdown */}
          <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-4">
              <div>
                <h3 className="text-lg font-bold text-white">
                  {selectedStudent.fullName}{' '}
                  <span className="font-mono text-sm text-blue-400">
                    ({selectedStudent.usn})
                  </span>
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  {getClassLabel(selectedStudent.classId)}
                </p>
              </div>
              <button
                type="button"
                disabled={loadingRecords}
                onClick={onRefreshRecords}
                className="min-h-[36px] px-3 py-1.5 rounded-xl bg-[#0B1325] border border-slate-700 hover:bg-slate-800 text-xs text-slate-200 inline-flex items-center gap-1.5"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loadingRecords ? 'animate-spin' : ''}`} />
                Refresh History
              </button>
            </div>

            {loadingRecords ? (
              <div className="py-8 flex items-center justify-center gap-2 text-xs text-slate-300">
                <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                Loading attendance records for {selectedStudent.usn}...
              </div>
            ) : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                  <div>
                    <span className="text-slate-400 block">Overall Attendance</span>
                    <span
                      className={`text-2xl font-bold font-mono tabular-nums ${
                        summary.overall.percentage >= 75
                          ? 'text-emerald-400'
                          : summary.overall.percentage >= 50
                            ? 'text-amber-300'
                            : 'text-rose-400'
                      }`}
                    >
                      {formatPercent(summary.overall.percentage)}
                    </span>
                    <span className="block text-[11px] font-mono text-slate-400">
                      {summary.overall.present}/{summary.overall.total} classes
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Present</span>
                    <span className="text-2xl font-bold font-mono tabular-nums text-emerald-400">
                      {summary.overall.present}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Absent / Missed</span>
                    <span className="text-2xl font-bold font-mono tabular-nums text-rose-400">
                      {summary.overall.absent}
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block">Excused</span>
                    <span className="text-2xl font-bold font-mono tabular-nums text-amber-300">
                      {summary.overall.excused}
                    </span>
                  </div>
                </div>

                {summary.bySubject.size > 0 && (
                  <div className="pt-3 border-t border-slate-800 space-y-2.5">
                    <p className="text-xs font-medium text-slate-400">Subject-wise Breakdown</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {Array.from(summary.bySubject.values()).map((item) => {
                        const sub = subjects.find((s) => s.id === item.subjectId);
                        const barColor =
                          item.percentage >= 75
                            ? 'bg-emerald-500'
                            : item.percentage >= 50
                              ? 'bg-amber-400'
                              : 'bg-rose-500';
                        return (
                          <div
                            key={item.subjectId}
                            className="rounded-xl bg-[#0B1325] border border-slate-800 p-3 space-y-1.5"
                          >
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="text-white font-medium truncate">
                                {sub?.subjectName || item.subjectId}{' '}
                                <span className="font-mono text-slate-400">
                                  ({sub?.subjectCode || '—'})
                                </span>
                              </span>
                              <span className="font-mono tabular-nums text-slate-200 shrink-0">
                                {item.present}/{item.total} ({formatPercent(item.percentage)})
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                              <div
                                className={`h-full rounded-full transition-all ${barColor}`}
                                style={{ width: `${Math.min(100, Math.max(0, item.percentage))}%` }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {/* Conducted Classes Table */}
          <div className="rounded-2xl bg-[#111C33] border border-slate-800 p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-white">
                  Class-by-Class Attendance History
                </h3>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Click <strong>Alter</strong> on any class to change status and view exact before/after % increment.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={subjectFilter}
                  onChange={(e) => setSubjectFilter(e.target.value)}
                  className="min-h-[36px] px-2.5 rounded-xl bg-[#0B1325] border border-slate-700 text-xs text-white"
                  aria-label="Filter by subject"
                >
                  <option value="ALL">All Subjects</option>
                  {studentSubjects.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.subjectName} ({s.subjectCode})
                    </option>
                  ))}
                </select>
                <div className="flex rounded-xl bg-[#0B1325] border border-slate-800 p-0.5 text-[11px] font-medium">
                  {(['ALL', 'ABSENT', 'PRESENT', 'EXCUSED'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setStatusFilter(f)}
                      className={`px-2.5 py-1 rounded-lg transition-colors ${
                        statusFilter === f
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {f === 'ALL' ? 'All' : f.charAt(0) + f.slice(1).toLowerCase()}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {filteredSessions.length === 0 ? (
              <p className="text-sm text-slate-400 py-8 text-center">
                {studentClassSessions.length === 0
                  ? 'No conducted sessions found for this student’s class yet.'
                  : 'No classes match the selected filter.'}
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-800 text-slate-400">
                    <tr>
                      <th className="py-2.5 pr-3 font-medium">Date</th>
                      <th className="py-2.5 pr-3 font-medium">Time (IST)</th>
                      <th className="py-2.5 pr-3 font-medium">Subject</th>
                      <th className="py-2.5 pr-3 font-medium">Room</th>
                      <th className="py-2.5 pr-3 font-medium">Status</th>
                      <th className="py-2.5 pr-3 font-medium">Details / Reason</th>
                      <th className="py-2.5 font-medium text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {filteredSessions.map((ses) => {
                      const rec = studentRecords.find((r) => r.sessionId === ses.id);
                      const status = rec?.status || 'ABSENT';
                      const sub = subjects.find((s) => s.id === ses.subjectId);
                      const rm = classrooms.find((c) => c.id === ses.classroomId);
                      return (
                        <tr key={ses.id}>
                          <td className="py-3 pr-3 font-mono text-slate-300 whitespace-nowrap">
                            {ses.sessionDate}
                          </td>
                          <td className="py-3 pr-3 font-mono text-slate-400 whitespace-nowrap">
                            {ses.startTime}–{ses.endTime}
                          </td>
                          <td className="py-3 pr-3 text-white font-medium">
                            {sub?.subjectName || ses.subjectId}{' '}
                            <span className="font-mono text-slate-400 text-[11px]">
                              ({sub?.subjectCode || '—'})
                            </span>
                          </td>
                          <td className="py-3 pr-3 text-slate-300">
                            {rm?.roomName || ses.classroomId}
                          </td>
                          <td
                            className={`py-3 pr-3 font-semibold whitespace-nowrap ${
                              status === 'PRESENT'
                                ? 'text-emerald-400'
                                : status === 'EXCUSED'
                                  ? 'text-amber-300'
                                  : 'text-rose-400'
                            }`}
                          >
                            {status}
                          </td>
                          <td className="py-3 pr-3 text-slate-400 max-w-xs">
                            {rec?.verificationStatus || 'Not Marked'}
                            {rec?.correctionReason ? ` · ${rec.correctionReason}` : ''}
                          </td>
                          <td className="py-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => onOpenAlterModal(selectedStudent, ses)}
                              className="min-h-[32px] px-3 py-1 rounded-lg bg-blue-600/20 border border-blue-500/40 hover:bg-blue-600/35 text-blue-200 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                            >
                              <Edit3 className="w-3 h-3" />
                              Alter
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
        </div>
      )}
    </div>
  );
}
