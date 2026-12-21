import type { AttendanceRecord, AttendanceSession } from '../types/attendance';

export type AttendanceStatus = 'PRESENT' | 'ABSENT' | 'EXCUSED';

export interface AttendanceRatio {
  present: number;
  excused: number;
  absent: number;
  total: number;
  /** Exact percentage rounded to 1 decimal place (e.g. 66.7). */
  percentage: number;
  /** Rounded integer percentage matching StudentPortal / API summary cards. */
  roundedPercentage: number;
}

export interface SubjectAttendanceSummary extends AttendanceRatio {
  subjectId: string;
}

export interface StudentAttendanceSummary {
  overall: AttendanceRatio;
  bySubject: Map<string, SubjectAttendanceSummary>;
}

export interface AttendanceImpactPreview {
  sessionId: string;
  subjectId: string;
  previousStatus: AttendanceStatus;
  nextStatus: AttendanceStatus;
  overallBefore: AttendanceRatio;
  overallAfter: AttendanceRatio;
  overallDelta: number;
  overallRoundedDelta: number;
  subjectBefore: AttendanceRatio;
  subjectAfter: AttendanceRatio;
  subjectDelta: number;
  subjectRoundedDelta: number;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function buildRatio(present: number, excused: number, total: number): AttendanceRatio {
  const safeTotal = Math.max(0, total);
  const safePresent = Math.max(0, Math.min(safeTotal, present));
  const safeExcused = Math.max(0, Math.min(safeTotal - safePresent, excused));
  const absent = Math.max(0, safeTotal - safePresent - safeExcused);
  const rawPct = safeTotal > 0 ? (safePresent / safeTotal) * 100 : 0;
  return {
    present: safePresent,
    excused: safeExcused,
    absent,
    total: safeTotal,
    percentage: round1(rawPct),
    roundedPercentage: Math.round(rawPct),
  };
}

/**
 * Formats a percentage value cleanly: shows 1 decimal when fractional (e.g. 66.7%),
 * otherwise integer (e.g. 75%).
 */
export function formatPercent(value: number): string {
  const rounded = round1(value);
  return Number.isInteger(rounded) ? `${rounded}%` : `${rounded.toFixed(1)}%`;
}

/**
 * Formats a signed percentage delta (e.g. "+12.5%", "-10%", "0%").
 */
export function formatPercentDelta(delta: number): string {
  const rounded = round1(delta);
  if (rounded === 0) return '0%';
  const prefix = rounded > 0 ? '+' : '';
  return Number.isInteger(rounded) ? `${prefix}${rounded}%` : `${prefix}${rounded.toFixed(1)}%`;
}

/**
 * Computes a student's overall and subject-wise attendance stats across conducted
 * (non-CANCELLED) sessions for the student's class. Counts PRESENT as attended,
 * matching StudentPortal and /api/student/attendance/percentage.
 */
export function computeStudentAttendanceSummary(
  classId: string,
  sessions: AttendanceSession[],
  records: AttendanceRecord[],
): StudentAttendanceSummary {
  const conducted = sessions.filter((s) => s.classId === classId && s.status !== 'CANCELLED');
  const recordBySessionId = new Map<string, AttendanceRecord>();
  for (const r of records) {
    recordBySessionId.set(r.sessionId, r);
  }

  let totalPresent = 0;
  let totalExcused = 0;
  const subjectCounts = new Map<string, { present: number; excused: number; total: number }>();

  for (const ses of conducted) {
    if (!subjectCounts.has(ses.subjectId)) {
      subjectCounts.set(ses.subjectId, { present: 0, excused: 0, total: 0 });
    }
    const bucket = subjectCounts.get(ses.subjectId)!;
    bucket.total += 1;

    const status = recordBySessionId.get(ses.id)?.status || 'ABSENT';
    if (status === 'PRESENT') {
      totalPresent += 1;
      bucket.present += 1;
    } else if (status === 'EXCUSED') {
      totalExcused += 1;
      bucket.excused += 1;
    }
  }

  const bySubject = new Map<string, SubjectAttendanceSummary>();
  for (const [subjectId, counts] of subjectCounts.entries()) {
    bySubject.set(subjectId, {
      subjectId,
      ...buildRatio(counts.present, counts.excused, counts.total),
    });
  }

  return {
    overall: buildRatio(totalPresent, totalExcused, conducted.length),
    bySubject,
  };
}

/**
 * Computes exact before -> after overall & subject attendance percentages when
 * altering a student's status for a single session.
 */
export function computeAttendanceImpact(params: {
  classId: string;
  sessions: AttendanceSession[];
  records: AttendanceRecord[];
  studentId: string;
  session: AttendanceSession;
  nextStatus: AttendanceStatus;
}): AttendanceImpactPreview {
  const { classId, sessions, records, studentId, session, nextStatus } = params;
  const existing = records.find((r) => r.sessionId === session.id);
  const previousStatus: AttendanceStatus = existing?.status || 'ABSENT';

  const beforeSummary = computeStudentAttendanceSummary(classId, sessions, records);
  const syntheticRecord: AttendanceRecord = existing
    ? { ...existing, status: nextStatus }
    : {
        id: `${session.id}_${studentId}`,
        studentId,
        uid: '',
        sessionId: session.id,
        classId: session.classId,
        subjectId: session.subjectId,
        status: nextStatus,
        verificationStatus: 'MANUAL_OVERRIDE',
      };
  const updatedRecords = existing
    ? records.map((r) => (r.sessionId === session.id ? syntheticRecord : r))
    : [...records, syntheticRecord];

  const afterSummary = computeStudentAttendanceSummary(classId, sessions, updatedRecords);

  const subjectBefore =
    beforeSummary.bySubject.get(session.subjectId) || buildRatio(0, 0, 0);
  const subjectAfter =
    afterSummary.bySubject.get(session.subjectId) || buildRatio(0, 0, 0);

  return {
    sessionId: session.id,
    subjectId: session.subjectId,
    previousStatus,
    nextStatus,
    overallBefore: beforeSummary.overall,
    overallAfter: afterSummary.overall,
    overallDelta: round1(afterSummary.overall.percentage - beforeSummary.overall.percentage),
    overallRoundedDelta:
      afterSummary.overall.roundedPercentage - beforeSummary.overall.roundedPercentage,
    subjectBefore,
    subjectAfter,
    subjectDelta: round1(subjectAfter.percentage - subjectBefore.percentage),
    subjectRoundedDelta:
      subjectAfter.roundedPercentage - subjectBefore.roundedPercentage,
  };
}
