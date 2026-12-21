import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  MapPin,
  QrCode,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  markAttendanceApi,
  startLivenessApi,
  validateQrApi,
  verifyFaceApi,
  verifyLivenessApi,
  verifyLocationApi,
  type ValidateQrResponse,
} from '../services/apiClient';
import {
  analyzeVideoFrame,
  averageAndNormalizeEmbeddings,
  drawFaceLandmarksOverlay,
  extractBiometricEmbedding,
  getFaceLandmarker,
  getFaceVisionStatus,
  reloadFaceLandmarker,
  type FaceAnalysisResult,
} from '../services/faceVision';
import { getStudentFaceEmbedding } from '../services/firestoreService';
import {
  getFreshGpsReading,
  LOCATION_SECURITY_NOTE,
} from '../services/geoService';
import { QrScannerPanel } from './QrScannerPanel';
import type {
  AttendanceSession,
  Classroom,
  FaceEmbeddingDoc,
  LivenessChallengeStepResult,
  LivenessChallengeType,
  StudentRecord,
  SubjectRecord,
} from '../types/attendance';

interface Props {
  student: StudentRecord;
  uid: string;
  session?: AttendanceSession | null;
  subject?: SubjectRecord | undefined;
  classroom?: Classroom | undefined;
  initialQrToken?: string | null;
  onOpenEnrollment?: () => void;
  onClose: () => void;
  onMarked: () => Promise<void>;
}

type FlowStage =
  | 'SCAN_QR'
  | 'GPS_VERIFY'
  | 'FACE_AUTH'
  | 'MARKING'
  | 'SUCCESS'
  | 'ALREADY_MARKED'
  | 'FAILED';

const CHALLENGE_LABELS: Record<LivenessChallengeType, string> = {
  BLINK_EYES: 'Blink both eyes naturally',
  TURN_LEFT: 'Turn your head slightly left',
  TURN_RIGHT: 'Turn your head slightly right',
  LOOK_STRAIGHT: 'Look straight at the camera',
};

function computeVariance(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  return values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / values.length;
}

export function AttendanceVerificationFlow({
  student,
  session,
  subject,
  classroom,
  initialQrToken,
  onOpenEnrollment,
  onClose,
  onMarked,
}: Props) {
  const [stage, setStage] = useState<FlowStage>(initialQrToken ? 'GPS_VERIFY' : 'SCAN_QR');
  const [statusMessage, setStatusMessage] = useState<string>('Waiting for classroom QR scan...');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [failedStage, setFailedStage] = useState<string | null>(null);

  const [qrContext, setQrContext] = useState<ValidateQrResponse | null>(null);
  const [locationInfo, setLocationInfo] = useState<{
    distanceMeters?: number;
    allowedRadiusMeters?: number;
    accuracyMeters?: number;
    message?: string;
    locationToken?: string;
  } | null>(null);
  const [storedTemplate, setStoredTemplate] = useState<FaceEmbeddingDoc | null>(null);
  const [enrollmentMissing, setEnrollmentMissing] = useState(false);

  // Face authentication & liveness state (Step 3)
  const [faceModelReady, setFaceModelReady] = useState(false);
  const [faceReloading, setFaceReloading] = useState(false);
  const [faceReloadKey, setFaceReloadKey] = useState(0);
  const [faceDelegateLabel, setFaceDelegateLabel] = useState<'GPU' | 'CPU'>('GPU');
  const [faceError, setFaceError] = useState<string | null>(null);
  const [faceAnalysis, setFaceAnalysis] = useState<FaceAnalysisResult | null>(null);
  const [challengeSeq, setChallengeSeq] = useState<LivenessChallengeType[]>([]);
  const [challengeIdx, setChallengeIdx] = useState(0);
  const [faceVerifying, setFaceVerifying] = useState(false);

  const [markedResult, setMarkedResult] = useState<{
    message: string;
    date?: string;
    time?: string;
    distanceMeters?: number;
    accuracyMeters?: number;
    similarityScore?: number;
    subjectId?: string;
    classroomName?: string;
  } | null>(null);

  const processingRef = useRef(false);
  const submittingFaceRef = useRef(false);
  const onMarkedRef = useRef(onMarked);
  onMarkedRef.current = onMarked;

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const offscreenRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const challengeStateRef = useRef<{
    challengeId: string;
    challengeToken: string | null;
    sequence: LivenessChallengeType[];
    currentIndex: number;
    stepStartedAt: number;
    stepResults: LivenessChallengeStepResult[];
    earSamples: number[];
    yawSamples: number[];
    qualitySamples: number[];
    depthSamples: number[];
    maxFacesDetected: number;
    stepEarMin: number;
    stepEarMax: number;
    stepYawPeak: number;
    blinkTriggered: boolean;
    straightHoldFrames: number;
    baselineEar: number;
    smoothYaw: number;
    lastFrontalCaptureAt: number;
    bestFrontalEmbeddings: Array<{ score: number; embedding: number[] }>;
  }>({
    challengeId: '',
    challengeToken: null,
    sequence: [],
    currentIndex: 0,
    stepStartedAt: 0,
    stepResults: [],
    earSamples: [],
    yawSamples: [],
    qualitySamples: [],
    depthSamples: [],
    maxFacesDetected: 1,
    stepEarMin: 1,
    stepEarMax: 0,
    stepYawPeak: 0,
    blinkTriggered: false,
    straightHoldFrames: 0,
    baselineEar: 0.28,
    smoothYaw: 0,
    lastFrontalCaptureAt: 0,
    bestFrontalEmbeddings: [],
  });

  const stopFaceCamera = useCallback(() => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
  }, []);

  useEffect(() => stopFaceCamera, [stopFaceCamera]);

  // Step 1 -> Step 2 (QR scan -> Fresh GPS geofence -> ready for Step 3 Face Auth)
  const runQrAndGpsPipeline = useCallback(async (rawQrValue: string) => {
    if (processingRef.current) return;
    processingRef.current = true;
    setErrorMessage(null);
    setFailedStage(null);
    setEnrollmentMissing(false);
    setFaceError(null);
    setStage('GPS_VERIFY');
    setStatusMessage('Validating QR code with server clock...');

    try {
      // Step 1: Validate QR token on backend
      const qrRes = await validateQrApi(rawQrValue);
      if (!qrRes.valid || !qrRes.qrProofToken) {
        if (qrRes.alreadyMarked) {
          setErrorMessage('You have already marked attendance for this lecture.');
          setStage('ALREADY_MARKED');
          return;
        }
        setFailedStage(qrRes.failedStage || 'QR_INVALID');
        setErrorMessage(
          qrRes.error || 'Invalid Attendance QR. Please scan the QR displayed by your faculty.',
        );
        setStage('FAILED');
        return;
      }

      setQrContext(qrRes);

      // Step 2: Obtain fresh high-accuracy GPS reading (ONLY after QR scan succeeds!)
      setStatusMessage('QR verified. Requesting fresh GPS location permission...');
      const gps = await getFreshGpsReading(15_000);

      setStatusMessage('Checking distance from classroom geofence on server...');
      const locRes = await verifyLocationApi({
        qrProofToken: qrRes.qrProofToken,
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracy: gps.accuracy,
        timestamp: gps.timestamp,
      });

      if (!locRes.verified || !locRes.locationToken) {
        setLocationInfo({
          distanceMeters: locRes.distanceMeters,
          allowedRadiusMeters: locRes.allowedRadiusMeters ?? qrRes.allowedRadiusMeters,
          accuracyMeters: locRes.accuracyMeters ?? gps.accuracy,
          message: locRes.message,
        });
        setFailedStage(locRes.failedStage || 'OUTSIDE_GEOFENCE');
        setErrorMessage(
          locRes.error || 'Attendance Denied. You are outside the permitted classroom location.',
        );
        setStage('FAILED');
        return;
      }

      setLocationInfo({
        distanceMeters: locRes.distanceMeters,
        allowedRadiusMeters: locRes.allowedRadiusMeters ?? qrRes.allowedRadiusMeters,
        accuracyMeters: locRes.accuracyMeters ?? gps.accuracy,
        message: locRes.message,
        locationToken: locRes.locationToken,
      });

      // Load enrolled encrypted face template before starting Step 3 camera
      setStatusMessage('Location Verified. Checking enrolled face template...');
      const template = await getStudentFaceEmbedding(student.id);
      if (!template || template.enrollmentStatus !== 'ENROLLED') {
        setStoredTemplate(null);
        setEnrollmentMissing(true);
        setStage('FACE_AUTH');
        return;
      }

      setStoredTemplate(template);
      setEnrollmentMissing(false);
      submittingFaceRef.current = false;
      setStage('FACE_AUTH');
    } catch (err) {
      setFailedStage('LOCATION_OR_NETWORK');
      setErrorMessage(
        err instanceof Error
          ? err.message
          : 'Unable to verify your location accurately. Move to an open area and try again.',
      );
      setStage('FAILED');
    } finally {
      processingRef.current = false;
    }
  }, [student.id]);

  // If opened via WhatsApp shared ?qr= URL link, start validation immediately (still enforces login + GPS + Face!)
  useEffect(() => {
    if (initialQrToken) {
      void runQrAndGpsPipeline(initialQrToken);
    }
  }, [initialQrToken, runQrAndGpsPipeline]);

  // Step 3 -> Step 4: Verify liveness, 1:1 face match, then atomically commit attendance
  const finishFaceAuthAndMark = useCallback(
    async (liveEmbedding: number[]) => {
      if (submittingFaceRef.current) return;
      submittingFaceRef.current = true;
      setFaceVerifying(true);
      setFaceError(null);
      stopFaceCamera();

      const activeLocToken = locationInfo?.locationToken;
      const activeSessionId = qrContext?.sessionId || session?.id || '';
      const activeClassroomId = qrContext?.classroomId || session?.classroomId || '';
      const activeSession = qrContext?.session || session;

      if (!activeLocToken || !storedTemplate || !activeSessionId || !activeClassroomId || !activeSession) {
        setFailedStage('FACE_SESSION_MISSING');
        setErrorMessage('Verification session expired. Please scan the classroom QR again.');
        setStage('FAILED');
        setFaceVerifying(false);
        return;
      }

      try {
        const cs = challengeStateRef.current;
        const avgQuality =
          cs.qualitySamples.length > 0
            ? cs.qualitySamples.reduce((a, b) => a + b, 0) / cs.qualitySamples.length
            : 0;
        const depthScore =
          cs.depthSamples.length > 0
            ? Math.max(...cs.depthSamples)
            : 0;
        const temporalMotion = Number(
          Math.max(
            Math.sqrt(computeVariance(cs.yawSamples)),
            Math.sqrt(computeVariance(cs.earSamples)) * 2.2,
          ).toFixed(4),
        );

        setStatusMessage('Verifying liveness anti-spoofing metrics...');
        const liveRes = await verifyLivenessApi({
          challengeId: cs.challengeId,
          challengeToken: cs.challengeToken,
          studentId: student.id,
          sessionId: activeSessionId,
          classroomId: activeClassroomId,
          stepResults: cs.stepResults,
          maxFacesDetected: cs.maxFacesDetected,
          averageQualityScore: Number(avgQuality.toFixed(4)),
          temporalMotionScore: temporalMotion,
          depthParallaxScore: Number(depthScore.toFixed(4)),
        });

        if (!liveRes.verified || !liveRes.livenessToken) {
          setFailedStage(liveRes.failedStage || 'LIVENESS_FAILED');
          setErrorMessage(
            liveRes.error || 'Liveness verification failed. Ensure good lighting and try again.',
          );
          setStage('FAILED');
          return;
        }

        setStatusMessage('Matching live face with your enrolled biometric template...');
        const faceRes = await verifyFaceApi({
          studentId: student.id,
          session: {
            id: activeSession.id,
            classroomId: activeSession.classroomId,
            sessionDate: activeSession.sessionDate,
            startTime: activeSession.startTime,
            endTime: activeSession.endTime,
            status: activeSession.status,
          },
          livenessToken: liveRes.livenessToken,
          liveEmbedding,
          storedTemplate: {
            encryptedEmbedding: storedTemplate.encryptedEmbedding,
            iv: storedTemplate.iv,
            authTag: storedTemplate.authTag,
            modelVersion: storedTemplate.modelVersion,
          },
        });

        if (!faceRes.verified || !faceRes.verificationReceipt) {
          setFailedStage(faceRes.failedStage || 'FACE_MISMATCH');
          setErrorMessage(
            faceRes.error || 'Face authentication failed. Please retry in good lighting.',
          );
          setStage('FAILED');
          return;
        }

        // Step 4: Mark attendance ONLY after QR + GPS + Face Auth all pass!
        setStage('MARKING');
        setStatusMessage('QR, GPS, and Face verified! Recording your attendance...');
        const markRes = await markAttendanceApi(activeLocToken, faceRes.verificationReceipt);
        if (!markRes.marked) {
          if (markRes.alreadyMarked) {
            setErrorMessage('You have already marked attendance for this lecture.');
            setStage('ALREADY_MARKED');
            return;
          }
          setFailedStage(markRes.failedStage || 'ATTENDANCE_MARK_FAILED');
          setErrorMessage(
            markRes.error || 'Unable to mark attendance. Please scan the newly generated classroom QR.',
          );
          setStage('FAILED');
          return;
        }

        setMarkedResult({
          message: markRes.message || 'Attendance Successfully Marked!',
          date: markRes.date,
          time: markRes.time,
          distanceMeters: markRes.distanceMeters ?? locationInfo?.distanceMeters,
          accuracyMeters: markRes.accuracyMeters ?? locationInfo?.accuracyMeters,
          similarityScore: faceRes.similarityScore,
          subjectId: markRes.subjectId || qrContext?.subjectId,
          classroomName: qrContext?.classroomName || classroom?.roomName,
        });
        setStage('SUCCESS');
        await onMarkedRef.current();
      } catch (err) {
        setFailedStage('FACE_AUTH_ERROR');
        setErrorMessage(
          err instanceof Error
            ? err.message
            : 'Face authentication error. Please scan the QR and try again.',
        );
        setStage('FAILED');
      } finally {
        setFaceVerifying(false);
      }
    },
    [classroom?.roomName, locationInfo, qrContext, session, stopFaceCamera, storedTemplate, student.id],
  );

  // Step 3 Camera & MediaPipe Liveness Loop (runs ONLY when stage === 'FACE_AUTH' and enrolled)
  useEffect(() => {
    if (stage !== 'FACE_AUTH' || enrollmentMissing || !storedTemplate) return;
    let mounted = true;
    let fallbackAttempted = false;
    let recovering = false;

    const activeSessionId = qrContext?.sessionId || session?.id || '';
    const activeClassroomId = qrContext?.classroomId || session?.classroomId || '';

    const runFaceStage = async () => {
      setFaceError(null);
      setFaceModelReady(false);
      setFaceAnalysis(null);
      setChallengeIdx(0);
      submittingFaceRef.current = false;

      // 1. Fetch server-issued randomized liveness challenge sequence
      try {
        const startRes = await startLivenessApi({
          studentId: student.id,
          sessionId: activeSessionId,
          classroomId: activeClassroomId,
        });
        if (!mounted) return;
        const seq = startRes.sequence?.length
          ? startRes.sequence
          : (['BLINK_EYES', 'TURN_LEFT', 'TURN_RIGHT', 'LOOK_STRAIGHT'] as LivenessChallengeType[]);
        setChallengeSeq(seq);
        challengeStateRef.current = {
          challengeId: startRes.challengeId,
          challengeToken: startRes.challengeToken || null,
          sequence: seq,
          currentIndex: 0,
          stepStartedAt: Date.now(),
          stepResults: [],
          earSamples: [],
          yawSamples: [],
          qualitySamples: [],
          depthSamples: [],
          maxFacesDetected: 1,
          stepEarMin: 1,
          stepEarMax: 0,
          stepYawPeak: 0,
          blinkTriggered: false,
          straightHoldFrames: 0,
          baselineEar: 0.28,
          smoothYaw: 0,
          lastFrontalCaptureAt: 0,
          bestFrontalEmbeddings: [],
        };
      } catch (err) {
        if (!mounted) return;
        setFaceError(
          err instanceof Error
            ? err.message
            : 'Could not initialize face liveness challenge.',
        );
        return;
      }

      // 2. Open front-facing camera
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        });
        if (!mounted) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }
      } catch (err) {
        if (!mounted) return;
        setFaceError(
          err instanceof Error
            ? `Camera unavailable for face authentication: ${err.message}`
            : 'Camera permission is required for face authentication.',
        );
        return;
      }

      // 3. Load MediaPipe Face Landmarker
      let activeLandmarker: Awaited<ReturnType<typeof getFaceLandmarker>>;
      try {
        activeLandmarker = await getFaceLandmarker();
        if (!mounted) return;
        setFaceDelegateLabel(getFaceVisionStatus().delegate);
        setFaceModelReady(true);
      } catch (err) {
        if (!mounted) return;
        setFaceError(
          err instanceof Error
            ? `MediaPipe failed to initialize: ${err.message}`
            : 'MediaPipe Face Landmarker failed to load. Click Reload MediaPipe.',
        );
        return;
      }

      if (!offscreenRef.current) {
        offscreenRef.current = document.createElement('canvas');
      }

      // 4. Real-time frame loop driving the liveness challenges
      const loop = () => {
        if (!mounted || submittingFaceRef.current) return;
        if (recovering) {
          rafRef.current = requestAnimationFrame(loop);
          return;
        }
        const video = videoRef.current;
        if (
          video &&
          video.readyState >= 2 &&
          video.videoWidth > 0 &&
          video.videoHeight > 0 &&
          offscreenRef.current
        ) {
          try {
            const res = analyzeVideoFrame(
              activeLandmarker,
              video,
              performance.now(),
              offscreenRef.current,
            );
            setFaceAnalysis(res);
            if (overlayRef.current) {
              drawFaceLandmarksOverlay(
                overlayRef.current,
                video,
                res.landmarks,
                res.faceCount === 1 && res.alignedInOval,
              );
            }

            const cs = challengeStateRef.current;
            if (res.faceCount > 1) {
              cs.maxFacesDetected = Math.max(cs.maxFacesDetected, res.faceCount);
            }

            if (res.faceCount === 1 && res.landmarks && cs.currentIndex < cs.sequence.length) {
              cs.earSamples.push(res.ear);
              cs.yawSamples.push(res.yaw);
              cs.qualitySamples.push(res.qualityScore);
              cs.depthSamples.push(res.depthParallaxRatio);
              cs.stepEarMin = Math.min(cs.stepEarMin, res.ear);
              cs.stepEarMax = Math.max(cs.stepEarMax, res.ear);
              if (Math.abs(res.yaw) > Math.abs(cs.stepYawPeak)) {
                cs.stepYawPeak = res.yaw;
              }

              // Smooth yaw and keep a rolling open-eye EAR baseline for glasses/mobile stability
              cs.smoothYaw = cs.yawSamples.length === 1 ? res.yaw : 0.65 * cs.smoothYaw + 0.35 * res.yaw;
              if (res.blinkScore < 0.2 && res.ear > 0.17 && res.ear < 0.42) {
                cs.baselineEar = 0.9 * cs.baselineEar + 0.1 * res.ear;
              }

              // Continuously capture up to 5 high-quality FRONTAL frames so face matching never
              // compares a mid-head-turn or mid-blink frame against the enrolled template!
              const nowPerf = performance.now();
              if (
                Math.abs(cs.smoothYaw) < 0.14 &&
                res.alignedInOval &&
                res.lightingStatus === 'GOOD' &&
                res.qualityScore >= 0.25 &&
                res.blinkScore < 0.28 &&
                nowPerf - cs.lastFrontalCaptureAt >= 150
              ) {
                const candidateEmbedding = extractBiometricEmbedding(
                  video,
                  res.landmarks,
                  offscreenRef.current,
                );
                const frameScore = res.qualityScore - Math.abs(cs.smoothYaw) * 0.8 - res.blinkScore * 0.5;
                cs.bestFrontalEmbeddings.push({ score: frameScore, embedding: candidateEmbedding });
                cs.bestFrontalEmbeddings.sort((a, b) => b.score - a.score);
                if (cs.bestFrontalEmbeddings.length > 5) {
                  cs.bestFrontalEmbeddings.length = 5;
                }
                cs.lastFrontalCaptureAt = nowPerf;
              }

              const currentChallenge = cs.sequence[cs.currentIndex];
              let stepCompleted = false;

              if (currentChallenge === 'BLINK_EYES') {
                const eyeClosedThreshold = Math.min(0.21, cs.baselineEar * 0.78);
                const eyeOpenThreshold = Math.max(0.19, cs.baselineEar * 0.85);
                if (res.blinkScore > 0.35 || res.ear < eyeClosedThreshold) {
                  cs.blinkTriggered = true;
                } else if (cs.blinkTriggered && (res.blinkScore < 0.22 || res.ear > eyeOpenThreshold)) {
                  stepCompleted = true;
                }
              } else if (currentChallenge === 'TURN_LEFT') {
                if (cs.smoothYaw < -0.11 || res.yaw < -0.12) {
                  stepCompleted = true;
                }
              } else if (currentChallenge === 'TURN_RIGHT') {
                if (cs.smoothYaw > 0.11 || res.yaw > 0.12) {
                  stepCompleted = true;
                }
              } else if (currentChallenge === 'LOOK_STRAIGHT') {
                if (Math.abs(cs.smoothYaw) < 0.13 && res.alignedInOval && res.qualityScore >= 0.26) {
                  cs.straightHoldFrames += 1;
                  if (cs.straightHoldFrames >= 5) {
                    stepCompleted = true;
                  }
                } else {
                  cs.straightHoldFrames = 0;
                }
              }

              if (stepCompleted) {
                cs.stepResults.push({
                  challenge: currentChallenge,
                  startedAt: cs.stepStartedAt,
                  completedAt: Date.now(),
                  metrics: {
                    earMin: Number(cs.stepEarMin.toFixed(3)),
                    earMax: Number(cs.stepEarMax.toFixed(3)),
                    yawPeak: Number(cs.stepYawPeak.toFixed(3)),
                    depthParallaxRatio: Number(res.depthParallaxRatio.toFixed(4)),
                    qualityScore: Number(res.qualityScore.toFixed(3)),
                  },
                });
                cs.currentIndex += 1;
                cs.stepStartedAt = Date.now();
                cs.stepEarMin = 1;
                cs.stepEarMax = 0;
                cs.stepYawPeak = 0;
                cs.blinkTriggered = false;
                cs.straightHoldFrames = 0;
                setChallengeIdx(cs.currentIndex);

                if (cs.currentIndex >= cs.sequence.length) {
                  const embedding =
                    cs.bestFrontalEmbeddings.length > 0
                      ? averageAndNormalizeEmbeddings(
                          cs.bestFrontalEmbeddings.map((item) => item.embedding),
                        )
                      : extractBiometricEmbedding(
                          video,
                          res.landmarks,
                          offscreenRef.current,
                        );
                  void finishFaceAuthAndMark(embedding);
                  return;
                }
              }
            }
          } catch (frameErr) {
            if (!fallbackAttempted) {
              fallbackAttempted = true;
              recovering = true;
              setFaceModelReady(false);
              void reloadFaceLandmarker({ forceCpu: true })
                .then((cpuLandmarker) => {
                  if (!mounted) return;
                  activeLandmarker = cpuLandmarker;
                  setFaceDelegateLabel(getFaceVisionStatus().delegate);
                  setFaceModelReady(true);
                  setFaceError(null);
                  recovering = false;
                })
                .catch((reloadErr) => {
                  if (!mounted) return;
                  recovering = false;
                  setFaceError(
                    reloadErr instanceof Error
                      ? `MediaPipe frame tracking failed: ${reloadErr.message}`
                      : 'MediaPipe frame tracking failed. Click Reload MediaPipe.',
                  );
                });
            } else {
              setFaceError(
                frameErr instanceof Error
                  ? `MediaPipe tracking error: ${frameErr.message}`
                  : 'MediaPipe tracking stopped unexpectedly.',
              );
              return;
            }
          }
        }
        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    };

    void runFaceStage();

    return () => {
      mounted = false;
      stopFaceCamera();
    };
  }, [
    enrollmentMissing,
    faceReloadKey,
    finishFaceAuthAndMark,
    qrContext?.classroomId,
    qrContext?.sessionId,
    session?.classroomId,
    session?.id,
    stage,
    stopFaceCamera,
    storedTemplate,
    student.id,
  ]);

  const handleReloadFaceMediaPipe = async () => {
    setFaceReloading(true);
    setFaceError(null);
    setFaceModelReady(false);
    try {
      await reloadFaceLandmarker({ forceCpu: true });
      setFaceDelegateLabel(getFaceVisionStatus().delegate);
      setFaceReloadKey((k) => k + 1);
    } catch (err) {
      setFaceError(
        err instanceof Error
          ? `Could not reload MediaPipe: ${err.message}`
          : 'Could not reload MediaPipe runtime.',
      );
    } finally {
      setFaceReloading(false);
    }
  };

  const resetAndScanAgain = () => {
    stopFaceCamera();
    setErrorMessage(null);
    setFailedStage(null);
    setFaceError(null);
    setLocationInfo(null);
    setQrContext(null);
    setStoredTemplate(null);
    setEnrollmentMissing(false);
    setChallengeSeq([]);
    setChallengeIdx(0);
    submittingFaceRef.current = false;
    setStage('SCAN_QR');
  };

  const headerRoom = qrContext?.classroomName || classroom?.roomName || session?.classroomId || 'Classroom';
  const headerSubject =
    subject?.subjectName || session?.subjectId || qrContext?.subjectId || 'Scan QR to Identify Session';
  const activeChallenge = challengeSeq[challengeIdx];

  return (
    <div className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg rounded-2xl bg-[#0F192E] border border-slate-800 p-5 sm:p-6 space-y-5 my-auto">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Mark Attendance</h2>
            <p className="text-xs text-slate-400 mt-0.5">
              {headerSubject}
              {session ? ` · Room ${headerRoom} · ${session.startTime}–${session.endTime} IST` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              stopFaceCamera();
              onClose();
            }}
            aria-label="Close attendance verification"
            className="min-h-[40px] min-w-[40px] rounded-xl flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Strict 4-Step Pipeline Indicator: QR -> GPS -> Face -> Mark Present */}
        <div className="grid grid-cols-4 gap-1.5 text-[11px]">
          {[
            { id: 'SCAN_QR', label: '1. QR' },
            { id: 'GPS_VERIFY', label: '2. GPS' },
            { id: 'FACE_AUTH', label: '3. Face' },
            { id: 'MARKING', label: '4. Mark' },
          ].map((item, idx) => {
            const stageOrder =
              stage === 'SCAN_QR'
                ? 0
                : stage === 'GPS_VERIFY'
                  ? 1
                  : stage === 'FACE_AUTH'
                    ? 2
                    : stage === 'MARKING'
                      ? 3
                      : stage === 'SUCCESS'
                        ? 4
                        : -1;
            const isActive = stageOrder === idx;
            const isPassed = stageOrder > idx;
            return (
              <div
                key={item.id}
                className={`px-2 py-2 rounded-xl border text-center font-medium whitespace-nowrap ${
                  isPassed
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : isActive
                      ? 'bg-blue-600/20 border-blue-500/60 text-blue-200'
                      : 'bg-[#0B1325] border-slate-800 text-slate-500'
                }`}
              >
                {item.label}
              </div>
            );
          })}
        </div>

        {/* STEP 1: SCAN QR */}
        {stage === 'SCAN_QR' && (
          <div className="space-y-4">
            <QrScannerPanel
              active={stage === 'SCAN_QR'}
              onDecoded={(rawText) => {
                void runQrAndGpsPipeline(rawText);
              }}
            />

            <div className="rounded-xl bg-[#15223D] border border-slate-800 p-3.5 text-xs text-slate-300 space-y-1.5">
              <p className="font-medium text-blue-300 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5" />
                After QR Scan: GPS Geofence &amp; Face Authentication
              </p>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                First scan your faculty&apos;s live classroom QR. Next, the app will verify your GPS location inside the classroom radius, scan your face with live liveness check, and then mark you present.
              </p>
            </div>
          </div>
        )}

        {/* STEP 2: GPS VERIFICATION (or STEP 4: MARKING) */}
        {(stage === 'GPS_VERIFY' || stage === 'MARKING') && (
          <div className="py-10 flex flex-col items-center justify-center gap-4 text-center">
            <Loader2 className="w-10 h-10 animate-spin text-blue-400" />
            <div className="space-y-1.5 max-w-sm">
              <p className="text-sm font-semibold text-white">
                {stage === 'GPS_VERIFY'
                  ? 'Verifying QR & Classroom GPS...'
                  : 'Recording Verified Attendance...'}
              </p>
              <p className="text-xs text-slate-300 leading-relaxed">{statusMessage}</p>
              {qrContext?.classroomName && (
                <p className="text-[11px] font-mono text-blue-300 pt-1">
                  Room {qrContext.classroomName}
                  {qrContext.buildingName ? ` · ${qrContext.buildingName}` : ''} · Permitted radius{' '}
                  {qrContext.allowedRadiusMeters ?? 50}m
                </p>
              )}
              {locationInfo?.message && (
                <p className="text-xs text-emerald-300 pt-1 font-medium">
                  {locationInfo.message}
                </p>
              )}
            </div>
          </div>
        )}

        {/* STEP 3: FACE AUTHENTICATION & LIVENESS (ONLY after QR + GPS succeed!) */}
        {stage === 'FACE_AUTH' && (
          <div className="space-y-4">
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-3 text-xs text-emerald-200 flex items-center justify-between gap-2">
              <span className="font-medium flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                QR &amp; GPS Location Verified
              </span>
              {typeof locationInfo?.distanceMeters === 'number' && (
                <span className="font-mono text-[11px] text-emerald-300 tabular-nums">
                  {locationInfo.distanceMeters.toFixed(1)}m away
                </span>
              )}
            </div>

            {enrollmentMissing ? (
              <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 p-5 text-center space-y-3">
                <ScanFace className="w-10 h-10 text-amber-400 mx-auto" />
                <div className="space-y-1">
                  <h3 className="text-sm font-semibold text-white">
                    Face Enrollment Required
                  </h3>
                  <p className="text-xs text-amber-100/90 leading-relaxed">
                    Your QR and GPS location passed! Please enroll your 3-angle face template once so we can verify your identity and mark you present.
                  </p>
                </div>
                <div className="flex gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      stopFaceCamera();
                      onClose();
                    }}
                    className="flex-1 min-h-[42px] px-3 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-medium"
                  >
                    Cancel
                  </button>
                  {onOpenEnrollment && (
                    <button
                      type="button"
                      onClick={() => {
                        stopFaceCamera();
                        onOpenEnrollment();
                      }}
                      className="flex-1 min-h-[42px] px-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                    >
                      Enroll Face Template
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="relative rounded-2xl overflow-hidden bg-black aspect-[4/3] border border-slate-800">
                  <video
                    ref={videoRef}
                    autoPlay
                    muted
                    playsInline
                    className="w-full h-full object-cover -scale-x-100"
                  />
                  <canvas
                    ref={overlayRef}
                    className="pointer-events-none absolute inset-0 w-full h-full object-cover -scale-x-100"
                  />
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <div
                      className={`w-40 h-52 rounded-[50%] border-2 transition-colors ${
                        faceAnalysis?.faceCount === 1 && faceAnalysis.alignedInOval
                          ? 'border-emerald-400 shadow-[0_0_0_9999px_rgba(7,13,26,0.4)]'
                          : 'border-blue-400/70 shadow-[0_0_0_9999px_rgba(7,13,26,0.5)]'
                      }`}
                    />
                  </div>

                  {faceModelReady && !faceVerifying && (
                    <div className="pointer-events-none absolute top-2.5 left-2.5 right-2.5 flex items-center justify-between text-[10px] font-mono">
                      <span className="px-2 py-1 rounded-md bg-black/65 text-emerald-300 border border-emerald-500/30">
                        FACE AUTH · {faceDelegateLabel}
                      </span>
                      <span className="px-2 py-1 rounded-md bg-black/65 text-slate-200 border border-slate-700">
                        STEP {Math.min(challengeIdx + 1, Math.max(1, challengeSeq.length))}/
                        {Math.max(1, challengeSeq.length)}
                      </span>
                    </div>
                  )}

                  {(!faceModelReady || faceVerifying) && !faceError && (
                    <div className="absolute inset-0 bg-[#070D1A]/85 flex flex-col items-center justify-center gap-2 text-xs text-slate-300 px-4 text-center">
                      <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
                      <span>
                        {faceVerifying
                          ? statusMessage
                          : 'Initializing MediaPipe Face Authentication...'}
                      </span>
                    </div>
                  )}
                </div>

                {activeChallenge && !faceVerifying && (
                  <div className="rounded-xl bg-[#15223D] border border-blue-500/35 p-3.5 text-center space-y-1">
                    <p className="text-[11px] font-mono text-blue-300">
                      Liveness Challenge {challengeIdx + 1} of {challengeSeq.length}
                    </p>
                    <p className="text-sm font-semibold text-white">
                      {CHALLENGE_LABELS[activeChallenge]}
                    </p>
                    {faceAnalysis?.guidanceMessage && (
                      <p className="text-[11px] text-slate-300">{faceAnalysis.guidanceMessage}</p>
                    )}
                    <div className="pt-1.5 flex gap-1.5">
                      {challengeSeq.map((ch, idx) => (
                        <div
                          key={`${ch}_${idx}`}
                          className={`h-1.5 flex-1 rounded-full ${
                            idx < challengeIdx
                              ? 'bg-emerald-400'
                              : idx === challengeIdx
                                ? 'bg-blue-400'
                                : 'bg-slate-700'
                          }`}
                        />
                      ))}
                    </div>
                  </div>
                )}

                {faceError && (
                  <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex flex-col gap-2">
                    <span>{faceError}</span>
                    <button
                      type="button"
                      disabled={faceReloading}
                      onClick={() => void handleReloadFaceMediaPipe()}
                      className="self-start px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-100 font-medium inline-flex items-center gap-1.5"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${faceReloading ? 'animate-spin' : ''}`} />
                      Reload MediaPipe (CPU Mode)
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* SUCCESS */}
        {stage === 'SUCCESS' && markedResult && (
          <div className="space-y-4">
            <div className="p-5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-center space-y-2">
              <ShieldCheck className="w-10 h-10 text-emerald-400 mx-auto" />
              <h3 className="text-base font-bold text-white">{markedResult.message}</h3>
              <p className="text-xs text-emerald-200">
                QR Code, GPS Geofence, and Face Authentication all passed.
              </p>
            </div>

            <div className="rounded-xl bg-[#15223D] border border-slate-800 divide-y divide-slate-800 text-xs">
              <div className="flex justify-between p-3">
                <span className="text-slate-400">Student</span>
                <span className="text-white font-medium">
                  {student.fullName} (<span className="font-mono">{student.usn}</span>)
                </span>
              </div>
              <div className="flex justify-between p-3">
                <span className="text-slate-400">Classroom</span>
                <span className="text-white font-mono">
                  {markedResult.classroomName || headerRoom}
                </span>
              </div>
              <div className="flex justify-between p-3">
                <span className="text-slate-400">Status</span>
                <span className="text-emerald-400 font-semibold">PRESENT · VERIFIED</span>
              </div>
              {typeof markedResult.distanceMeters === 'number' && (
                <div className="flex justify-between p-3">
                  <span className="text-slate-400">GPS Distance / Accuracy</span>
                  <span className="text-slate-200 font-mono tabular-nums">
                    {markedResult.distanceMeters.toFixed(1)}m away (±
                    {Math.round(markedResult.accuracyMeters ?? 0)}m)
                  </span>
                </div>
              )}
              {typeof markedResult.similarityScore === 'number' && (
                <div className="flex justify-between p-3">
                  <span className="text-slate-400">Face Match Score</span>
                  <span className="text-emerald-300 font-mono tabular-nums">
                    {(markedResult.similarityScore * 100).toFixed(1)}%
                  </span>
                </div>
              )}
              {markedResult.date && (
                <div className="flex justify-between p-3">
                  <span className="text-slate-400">Server Timestamp (IST)</span>
                  <span className="text-slate-200 font-mono tabular-nums">
                    {markedResult.date} · {markedResult.time}
                  </span>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium transition-colors"
            >
              Done
            </button>
          </div>
        )}

        {/* ALREADY MARKED */}
        {stage === 'ALREADY_MARKED' && (
          <div className="space-y-4">
            <div className="p-5 rounded-xl bg-blue-500/10 border border-blue-500/35 text-center space-y-2">
              <CheckCircle2 className="w-10 h-10 text-blue-400 mx-auto" />
              <h3 className="text-base font-semibold text-white">
                You have already marked attendance for this lecture.
              </h3>
              <p className="text-xs text-slate-300">
                Duplicate attendance submissions for the same session are automatically blocked.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium"
            >
              Close
            </button>
          </div>
        )}

        {/* FAILED */}
        {stage === 'FAILED' && (
          <div className="space-y-4">
            <div className="p-5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-center space-y-2">
              <ShieldAlert className="w-10 h-10 text-rose-400 mx-auto" />
              <h3 className="text-base font-semibold text-white">Attendance Not Marked</h3>
              {failedStage && (
                <p className="text-[11px] font-mono text-rose-300">Stage: {failedStage}</p>
              )}
              <p className="text-xs sm:text-sm text-rose-200 leading-relaxed">
                {errorMessage || 'Verification failed. Please scan the newly generated classroom QR.'}
              </p>
              {typeof locationInfo?.distanceMeters === 'number' && (
                <p className="text-xs font-mono text-slate-300 pt-1 tabular-nums">
                  Measured distance: {locationInfo.distanceMeters.toFixed(1)}m · Allowed:{' '}
                  {locationInfo.allowedRadiusMeters ?? 50}m · Accuracy: ±
                  {Math.round(locationInfo.accuracyMeters ?? 0)}m
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={onClose}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 hover:bg-slate-800 text-sm font-medium"
              >
                Close
              </button>
              {failedStage === 'FACE_MISMATCH' && onOpenEnrollment && (
                <button
                  type="button"
                  onClick={() => {
                    stopFaceCamera();
                    onOpenEnrollment();
                  }}
                  className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl border border-amber-500/40 bg-amber-500/15 hover:bg-amber-500/25 text-amber-100 text-sm font-medium inline-flex items-center justify-center gap-1.5"
                >
                  <ScanFace className="w-4 h-4" />
                  Re-enroll Face
                </button>
              )}
              <button
                type="button"
                onClick={resetAndScanAgain}
                className="flex-1 min-h-[44px] px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5"
              >
                <QrCode className="w-4 h-4" />
                Scan Again
              </button>
            </div>
          </div>
        )}

        <p className="text-[11px] text-slate-400 flex items-start gap-1.5 leading-relaxed pt-1 border-t border-slate-800/80">
          <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span>{LOCATION_SECURITY_NOTE}</span>
        </p>
      </div>
    </div>
  );
}
