import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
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
  Classroom,
  StudentRecord,
  SubjectRecord,
} from '../types/attendance';

const QUICK_REASONS = [
  'Medical fever — letter submitted',
  'Approved OD / college event',
  'QR / GPS issue — verified in person',
  'Present in class — faculty roll call',
];

interface AlterAttendanceModalProps {
  student: StudentRecord;
  session: AttendanceSession;
  subject?: SubjectRecord;
  classroom?: Classroom;
  sessions: AttendanceSession[];
  records: AttendanceRecord[];
  loadingRecords: boolean;
  initialStatus?: AttendanceStatus;
  initialReason?: string;
  saving: boolean;
  onClose: () => void;
  onSave: (payload: {
    status: AttendanceStatus;
    reason: string;
    impact: AttendanceImpactPreview;
  }) => Promise<void>;
}

function statusColorClass(status: AttendanceStatus): string {
  if (status === 'PRESENT') return 'text-emerald-400';
  if (status === 'EXCUSED') return 'text-amber-300';
  return 'text-rose-400';
}

function deltaColorClass(delta: number): string {
  if (delta > 0) return 'text-emerald-400';
  if (delta < 0) return 'text-rose-400';
  return 'text-slate-400';
}

export function AlterAttendanceModal({
  student,
  session,
  subject,
  classroom,
  sessions,
  records,
  loadingRecords,
  initialStatus,
  initialReason = '',
  saving,
  onClose,
  onSave,
}: AlterAttendanceModalProps) {
  const existingRecord = useMemo(
    () => records.find((r) => r.sessionId === session.id),
    [records, session.id],
  );
  const currentStatus: AttendanceStatus = existingRecord?.status || 'ABSENT';
  const [nextStatus, setNextStatus] = useState<AttendanceStatus>(
    initialStatus || (currentStatus === 'PRESENT' ? 'ABSENT' : 'PRESENT'),
  );
  const [reason, setReason] = useState(initialReason);

  const impact = useMemo(
    () =>
      computeAttendanceImpact({
        classId: student.classId,
        sessions,
        records,
        studentId: student.id,
        session,
        nextStatus,
      }),
    [student.classId, student.id, sessions, records, session, nextStatus],
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason.trim() || reason.trim().length < 4) return;
    await onSave({ status: nextStatus, reason: reason.trim(), impact });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="w-full max-w-lg rounded-2xl bg-[#0F192E] border border-slate-800 p-6 space-y-5 shadow-2xl my-auto"
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-white">
              Alter Student Attendance
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              <span className="text-slate-200 font-medium">{student.fullName}</span> ·{' '}
              <span className="font-mono text-blue-300">{student.usn}</span>
            </p>
            <p className="text-[11px] font-mono text-slate-400 mt-0.5">
              {subject?.subjectName || session.subjectId} ({subject?.subjectCode || '—'}) ·{' '}
              {session.sessionDate} · {session.startTime}–{session.endTime} IST
              {classroom ? ` · Room ${classroom.roomName}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Status Selection */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-300 font-medium">New Attendance Status</span>
            <span className="text-slate-400">
              Current:{' '}
              <strong className={statusColorClass(currentStatus)}>{currentStatus}</strong>
            </span>
          </div>
          <div className="grid grid-cols-3 gap-2">
            {(['PRESENT', 'ABSENT', 'EXCUSED'] as const).map((opt) => {
              const selected = nextStatus === opt;
              const style =
                opt === 'PRESENT'
                  ? selected
                    ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-200'
                    : 'bg-[#0B1325] border-slate-700 text-slate-300 hover:border-emerald-500/40'
                  : opt === 'EXCUSED'
                    ? selected
                      ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                      : 'bg-[#0B1325] border-slate-700 text-slate-300 hover:border-amber-500/40'
                    : selected
                      ? 'bg-rose-500/20 border-rose-500/60 text-rose-200'
                      : 'bg-[#0B1325] border-slate-700 text-slate-300 hover:border-rose-500/40';
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => setNextStatus(opt)}
                  className={`min-h-[42px] rounded-xl border text-xs font-semibold transition-colors ${style}`}
                >
                  {opt}
                </button>
              );
            })}
          </div>
        </div>

        {/* Live Before -> After Attendance Percentage Impact */}
        <div className="rounded-xl bg-[#0B1325] border border-slate-800 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-white">
              Attendance Percentage Impact
            </span>
            <span className="text-[11px] font-mono inline-flex items-center gap-1">
              <span className={statusColorClass(currentStatus)}>{currentStatus}</span>
              <ArrowRight className="w-3 h-3 text-slate-500" />
              <span className={statusColorClass(nextStatus)}>{nextStatus}</span>
            </span>
          </div>

          {loadingRecords ? (
            <div className="py-3 flex items-center gap-2 text-xs text-slate-400">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
              Calculating student attendance history...
            </div>
          ) : session.status === 'CANCELLED' ? (
            <p className="text-xs text-amber-300">
              This session is marked CANCELLED and is excluded from attendance percentage totals.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="rounded-lg bg-[#111C33] border border-slate-800/90 p-3 space-y-1">
                <p className="text-[11px] text-slate-400">
                  {subject?.subjectCode || 'Subject'} Attendance
                </p>
                <div className="flex items-baseline gap-1.5 font-mono tabular-nums text-sm">
                  <span className="text-slate-300">
                    {formatPercent(impact.subjectBefore.percentage)}
                  </span>
                  <ArrowRight className="w-3 h-3 text-slate-500 shrink-0" />
                  <span className="text-white font-bold">
                    {formatPercent(impact.subjectAfter.percentage)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-slate-400">
                    {impact.subjectBefore.present}/{impact.subjectBefore.total} →{' '}
                    {impact.subjectAfter.present}/{impact.subjectAfter.total}
                  </span>
                  <span
                    className={`font-semibold inline-flex items-center gap-0.5 ${deltaColorClass(impact.subjectDelta)}`}
                  >
                    {impact.subjectDelta > 0 && <TrendingUp className="w-3 h-3" />}
                    {impact.subjectDelta < 0 && <TrendingDown className="w-3 h-3" />}
                    {formatPercentDelta(impact.subjectDelta)}
                  </span>
                </div>
              </div>

              <div className="rounded-lg bg-[#111C33] border border-slate-800/90 p-3 space-y-1">
                <p className="text-[11px] text-slate-400">Overall Attendance</p>
                <div className="flex items-baseline gap-1.5 font-mono tabular-nums text-sm">
                  <span className="text-slate-300">
                    {formatPercent(impact.overallBefore.percentage)}
                  </span>
                  <ArrowRight className="w-3 h-3 text-slate-500 shrink-0" />
                  <span className="text-white font-bold">
                    {formatPercent(impact.overallAfter.percentage)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                  <span className="text-slate-400">
                    {impact.overallBefore.present}/{impact.overallBefore.total} →{' '}
                    {impact.overallAfter.present}/{impact.overallAfter.total}
                  </span>
                  <span
                    className={`font-semibold inline-flex items-center gap-0.5 ${deltaColorClass(impact.overallDelta)}`}
                  >
                    {impact.overallDelta > 0 && <TrendingUp className="w-3 h-3" />}
                    {impact.overallDelta < 0 && <TrendingDown className="w-3 h-3" />}
                    {formatPercentDelta(impact.overallDelta)}
                  </span>
                </div>
              </div>
            </div>
          )}

          {nextStatus === 'EXCUSED' && (
            <p className="text-[11px] text-amber-200/90">
              Note: Excused absences are tracked separately in the student portal. Select{' '}
              <strong>PRESENT</strong> if the letter grants attendance credit and should increment
              their attendance percentage.
            </p>
          )}
        </div>

        {/* Reason Input with Quick Templates */}
        <div className="space-y-2">
          <span className="text-xs text-slate-300 font-medium block">
            Mandatory Audit Note / Reason
          </span>
          <div className="flex flex-wrap gap-1.5">
            {QUICK_REASONS.map((tpl) => (
              <button
                key={tpl}
                type="button"
                onClick={() => setReason(tpl)}
                className="px-2.5 py-1 rounded-lg bg-[#0B1325] border border-slate-700 hover:border-blue-500/50 text-[11px] text-slate-300 hover:text-white transition-colors"
              >
                {tpl}
              </button>
            ))}
          </div>
          <textarea
            required
            minLength={4}
            maxLength={280}
            rows={3}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g., Had fever on lecture date; medical letter submitted to faculty."
            className="w-full p-3 rounded-xl bg-[#0B1325] border border-slate-700 text-sm text-white placeholder:text-slate-500"
          />
        </div>

        <div className="flex gap-3 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="flex-1 min-h-[44px] rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-300 text-sm font-medium transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || loadingRecords || reason.trim().length < 4}
            className="flex-1 min-h-[44px] rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            {saving ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <CheckCircle2 className="w-4 h-4" />
            )}
            Save &amp; Update %
          </button>
        </div>
      </form>
    </div>
  );
}
