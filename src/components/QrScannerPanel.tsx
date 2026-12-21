import { useEffect, useRef, useState } from 'react';
import jsQR from 'jsqr';
import { AlertTriangle, Camera, Loader2, RefreshCw, SwitchCamera } from 'lucide-react';

interface Props {
  active: boolean;
  onDecoded: (rawText: string) => void;
}

export function QrScannerPanel({ active, onDecoded }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);
  const decodedOnceRef = useRef(false);
  const onDecodedRef = useRef(onDecoded);
  onDecodedRef.current = onDecoded;

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [starting, setStarting] = useState(true);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    decodedOnceRef.current = false;

    const stopStream = () => {
      if (rafRef.current) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };

    const start = async () => {
      setStarting(true);
      setCameraError(null);
      try {
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: facingMode },
              width: { ideal: 1280 },
              height: { ideal: 720 },
            },
            audio: false,
          });
        } catch {
          // Fallback if device lacks requested camera facing mode (e.g. desktop webcam)
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }

        if (cancelled) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
        setStarting(false);

        const scanFrame = () => {
          if (cancelled || decodedOnceRef.current) return;
          const video = videoRef.current;
          const canvas = canvasRef.current;
          if (
            video &&
            canvas &&
            video.readyState >= 2 &&
            video.videoWidth > 0 &&
            video.videoHeight > 0
          ) {
            const w = Math.min(640, video.videoWidth);
            const scale = w / video.videoWidth;
            const h = Math.round(video.videoHeight * scale);
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d', { willReadFrequently: true });
            if (ctx) {
              ctx.drawImage(video, 0, 0, w, h);
              const imageData = ctx.getImageData(0, 0, w, h);
              const code = jsQR(imageData.data, w, h, { inversionAttempts: 'attemptBoth' });
              if (code && code.data && code.data.trim().length > 0) {
                decodedOnceRef.current = true;
                stopStream();
                onDecodedRef.current(code.data.trim());
                return;
              }
            }
          }
          rafRef.current = requestAnimationFrame(scanFrame);
        };

        rafRef.current = requestAnimationFrame(scanFrame);
      } catch (err) {
        if (cancelled) return;
        setStarting(false);
        const msg =
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Camera permission is required to scan the attendance QR. Allow camera access and tap Retry.'
            : err instanceof Error
              ? `Camera unavailable: ${err.message}`
              : 'Unable to open device camera for QR scanning.';
        setCameraError(msg);
      }
    };

    void start();
    return () => {
      cancelled = true;
      stopStream();
    };
  }, [active, facingMode, retryKey]);

  return (
    <div className="space-y-3">
      <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] border border-slate-800">
        <video
          ref={videoRef}
          muted
          playsInline
          className={`w-full h-full object-cover ${facingMode === 'user' ? '-scale-x-100' : ''}`}
        />
        <canvas ref={canvasRef} className="hidden" />

        {/* Viewfinder target box */}
        {!cameraError && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <div className="w-52 h-52 sm:w-60 sm:h-60 rounded-2xl border-2 border-blue-400/90 shadow-[0_0_0_9999px_rgba(7,13,26,0.48)]" />
          </div>
        )}

        {starting && !cameraError && (
          <div className="absolute inset-0 bg-[#070D1A]/85 flex flex-col items-center justify-center gap-2 text-xs text-slate-300">
            <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
            <span>Opening camera QR scanner...</span>
          </div>
        )}

        {cameraError && (
          <div className="absolute inset-0 bg-[#070D1A]/95 p-6 flex flex-col items-center justify-center gap-3 text-center">
            <AlertTriangle className="w-8 h-8 text-amber-400" />
            <p className="text-xs sm:text-sm text-slate-200 max-w-xs leading-relaxed">
              {cameraError}
            </p>
            <button
              type="button"
              onClick={() => setRetryKey((k) => k + 1)}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry Camera
            </button>
          </div>
        )}
      </div>

      <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
        <span className="inline-flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-blue-400" />
          Point camera at the faculty classroom QR code.
        </span>
        <button
          type="button"
          onClick={() => setFacingMode((m) => (m === 'environment' ? 'user' : 'environment'))}
          className="min-h-[36px] px-3 rounded-lg border border-slate-700 hover:bg-slate-800 text-slate-200 inline-flex items-center gap-1.5 shrink-0"
        >
          <SwitchCamera className="w-3.5 h-3.5" />
          Switch Camera
        </button>
      </div>
    </div>
  );
}
