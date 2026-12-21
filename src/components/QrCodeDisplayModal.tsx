import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Ban,
  Check,
  Clock,
  Copy,
  Maximize2,
  Minimize2,
  RefreshCw,
  Share2,
  ShieldCheck,
  X,
} from 'lucide-react';
import type { GeneratedQrPayload } from '../services/apiClient';
import type { AttendanceSession, Classroom, SubjectRecord } from '../types/attendance';

interface Props {
  qr: GeneratedQrPayload;
  session: AttendanceSession;
  subject: SubjectRecord | undefined;
  classLabel: string;
  facultyName: string;
  classroom: Classroom | undefined;
  busy: boolean;
  onRegenerate: () => Promise<void>;
  onRevoke: () => Promise<void>;
  onClose: () => void;
}

export function QrCodeDisplayModal({
  qr,
  session,
  subject,
  classLabel,
  facultyName,
  classroom,
  busy,
  onRegenerate,
  onRevoke,
  onClose,
}: Props) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [clockOffsetMs, setClockOffsetMs] = useState<number>(0);
  const [remainingMs, setRemainingMs] = useState<number>(Math.max(0, qr.expiresAtMs - qr.serverNowMs));
  const [copied, setCopied] = useState(false);
  const [fullscreen, setFullscreen] = useState(false);

  // Sync countdown offset to backend server clock (never trust device clock alone)
  useEffect(() => {
    setClockOffsetMs(qr.serverNowMs - Date.now());
    setRemainingMs(Math.max(0, qr.expiresAtMs - qr.serverNowMs));
  }, [qr.serverNowMs, qr.expiresAtMs, qr.qrSessionId]);

  useEffect(() => {
    let active = true;
    const payload = qr.shareUrl || qr.token;
    void QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'H',
      margin: 2,
      width: 520,
      color: {
        dark: '#070D1A',
        light: '#FFFFFF',
      },
    })
      .then((url) => {
        if (active) setQrDataUrl(url);
      })
      .catch(() => {
        if (active) setQrDataUrl('');
      });
    return () => {
      active = false;
    };
  }, [qr.shareUrl, qr.token]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      const estimatedServerNow = Date.now() + clockOffsetMs;
      setRemainingMs(Math.max(0, qr.expiresAtMs - estimatedServerNow));
    }, 200);
    return () => window.clearInterval(timer);
  }, [clockOffsetMs, qr.expiresAtMs]);

  const totalMs = Math.max(1000, qr.validitySeconds * 1000);
  const progressPct = Math.min(100, Math.max(0, (remainingMs / totalMs) * 100));
  const secondsLeft = Math.ceil(remainingMs / 1000);
  const isExpired = !qr.isActive || remainingMs <= 0;

  const shareText = `VeriCampus Attendance QR\nSubject: ${subject?.subjectName || session.subjectId}\nClass: ${classLabel}\nRoom: ${classroom?.roomName || session.classroomId}\nDate: ${session.sessionDate} (${session.startTime}–${session.endTime} IST)\nValid for ${qr.validitySeconds}s.\n\nOpen link (requires student login + classroom GPS verification):\n${qr.shareUrl || qr.token}`;
  const whatsappUrl = `https://wa.me/?text=${encodeURIComponent(shareText)}`;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(qr.shareUrl || qr.token);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // clipboard unavailable
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div
        className={`w-full rounded-2xl bg-[#0F192E] border border-slate-800 p-5 sm:p-7 space-y-5 my-auto transition-all ${
          fullscreen ? 'max-w-3xl' : 'max-w-xl'
        }`}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`px-2 py-0.5 rounded-md text-[11px] font-semibold font-mono ${
                  isExpired
                    ? 'bg-rose-500/20 text-rose-300 border border-rose-500/35'
                    : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/35'
                }`}
              >
                {isExpired ? 'QR EXPIRED' : 'QR ACTIVE'}
              </span>
              <span className="text-[11px] font-mono text-slate-400">
                SESSION {session.status}
              </span>
            </div>
            <h2 className="text-xl sm:text-2xl font-bold text-white leading-tight">
              {subject?.subjectName || session.subjectId}
            </h2>
            <p className="text-xs sm:text-sm text-slate-300">
              {classLabel} · {facultyName} · Room {classroom?.roomName || session.classroomId}
            </p>
            <p className="text-xs font-mono text-slate-400 tabular-nums">
              {session.sessionDate} · {session.startTime}–{session.endTime} IST · Geofence ±{classroom?.allowedRadiusMeters ?? 50}m
            </p>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setFullscreen((f) => !f)}
              aria-label={fullscreen ? 'Exit projector size' : 'Expand for projector'}
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800"
            >
              {fullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close QR display"
              className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Projector-friendly high-contrast QR container */}
        <div className="relative rounded-2xl bg-white p-5 sm:p-6 flex items-center justify-center mx-auto w-fit max-w-full">
          {qrDataUrl ? (
            <img
              src={qrDataUrl}
              alt="Dynamic Attendance QR Code"
              className={`block rounded-lg transition-all ${
                fullscreen ? 'w-72 h-72 sm:w-96 sm:h-96' : 'w-60 h-60 sm:w-72 sm:h-72'
              } ${isExpired ? 'opacity-15 blur-[2px]' : 'opacity-100'}`}
            />
          ) : (
            <div className="w-64 h-64 flex items-center justify-center text-slate-500 text-xs">
              Rendering QR...
            </div>
          )}

          {isExpired && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 p-4 text-center">
              <div className="rounded-xl bg-[#070D1A]/95 border border-rose-500/50 px-5 py-4 space-y-2">
                <p className="text-sm font-bold text-rose-300">QR Code Expired</p>
                <p className="text-xs text-slate-300 max-w-[230px]">
                  This token is disabled. Regenerate a fresh QR code so students can scan.
                </p>
              </div>
            </div>
          )}
        </div>

        {/* Countdown timer & progress bar */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs sm:text-sm">
            <span className="text-slate-300 flex items-center gap-1.5 font-medium">
              <Clock className="w-4 h-4 text-blue-400" />
              {isExpired ? 'Expired (auto-disabled)' : 'Server-time expiration countdown'}
            </span>
            <span
              className={`font-mono font-bold tabular-nums text-base ${
                isExpired
                  ? 'text-rose-400'
                  : secondsLeft <= 7
                    ? 'text-amber-300'
                    : 'text-emerald-300'
              }`}
            >
              {secondsLeft}s / {qr.validitySeconds}s
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className={`h-full transition-all duration-200 ${
                isExpired
                  ? 'bg-rose-500'
                  : secondsLeft <= 7
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
              }`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
        </div>

        {/* Actions */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <button
            type="button"
            disabled={busy}
            onClick={() => void onRegenerate()}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} />
            Regenerate QR
          </button>
          <button
            type="button"
            disabled={busy || isExpired}
            onClick={() => void onRevoke()}
            className="min-h-[44px] px-4 py-2.5 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-40 text-rose-200 text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Ban className="w-4 h-4" />
            Revoke QR
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-slate-800">
          <a
            href={whatsappUrl}
            target="_blank"
            rel="noreferrer"
            className="flex-1 min-h-[42px] px-3.5 py-2 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
          >
            <Share2 className="w-3.5 h-3.5" />
            Share via WhatsApp
          </a>
          <button
            type="button"
            onClick={() => void handleCopy()}
            className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-700 hover:bg-slate-800 text-slate-200 text-xs font-medium inline-flex items-center justify-center gap-1.5"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            {copied ? 'Copied' : 'Copy Link'}
          </button>
        </div>

        <p className="text-[11px] text-slate-400 flex items-start gap-2 leading-relaxed">
          <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
          <span>
            This QR contains only an opaque single-session token (no student passwords or personal data). Sharing the QR on WhatsApp never bypasses student sign-in or classroom GPS geofencing.
          </span>
        </p>
      </div>
    </div>
  );
}
