import {useCallback, useEffect, useRef, useState} from 'react';
import {
  CameraOff,
  Check,
  Download,
  RefreshCw,
  RotateCcw,
  Send,
  SwitchCamera,
  Upload,
  X,
} from 'lucide-react';
import type {FrameShape} from '../types';
import {extensionFromMime, formatBytes, pickSupportedMimeType} from '../utils/session';

type CapturePhase =
  | 'loading'
  | 'ready'
  | 'recording'
  | 'review'
  | 'uploading'
  | 'sent'
  | 'error';

interface SelfieCaptureProps {
  sessionId: string;
  initialShape: FrameShape;
  durationSec: number;
  onExit: () => void;
}

export default function SelfieCapture({
  sessionId,
  initialShape,
  durationSec,
  onExit,
}: SelfieCaptureProps) {
  const [phase, setPhase] = useState<CapturePhase>('loading');
  const [facingMode, setFacingMode] = useState<'user' | 'environment'>('user');
  const [hasMultipleCameras, setHasMultipleCameras] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [uploadError, setUploadError] = useState('');
  const [uploadProgress, setUploadProgress] = useState(0);
  const [remainingMs, setRemainingMs] = useState(durationSec * 1000);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedUrl, setRecordedUrl] = useState('');
  const [actualDurationSec, setActualDurationSec] = useState(durationSec);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const rafRef = useRef<number | null>(null);
  const startTimeRef = useRef<number>(0);
  const autoStopRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recordedUrlRef = useRef<string>('');

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (autoStopRef.current !== null) {
      window.clearTimeout(autoStopRef.current);
      autoStopRef.current = null;
    }
  }, []);

  const startCamera = useCallback(
    async (mode: 'user' | 'environment') => {
      clearTimers();
      stopStream();
      setPhase('loading');
      setErrorMessage('');

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setErrorMessage('No se pudo abrir la cámara en este navegador. Puedes subir o grabar un video.');
        setPhase('error');
        return;
      }

      const constraints: MediaTrackConstraints = {
        facingMode: mode,
        width: {ideal: 720},
        height: {ideal: 960},
      };

      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: constraints,
          audio: true,
        });
      } catch (firstErr) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: constraints,
            audio: false,
          });
        } catch {
          const domErr = firstErr as DOMException;
          if (domErr?.name === 'NotAllowedError' || domErr?.name === 'PermissionDeniedError') {
            setErrorMessage('Activa el permiso de cámara en tu navegador y vuelve a intentar.');
          } else {
            setErrorMessage('No encontramos una cámara disponible. Puedes grabar o subir un video.');
          }
          setPhase('error');
          return;
        }
      }

      streamRef.current = stream;

      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        setHasMultipleCameras(devices.filter((d) => d.kind === 'videoinput').length > 1);
      } catch {
        setHasMultipleCameras(false);
      }

      const videoEl = videoRef.current;
      if (videoEl) {
        videoEl.srcObject = stream;
        videoEl.onloadedmetadata = () => {
          void videoEl.play().catch(() => {});
        };
        try {
          await videoEl.play();
        } catch {
          // Will play on loadedmetadata
        }
      }

      setRemainingMs(durationSec * 1000);
      setPhase('ready');
    },
    [clearTimers, durationSec, stopStream]
  );

  useEffect(() => {
    void startCamera(facingMode);
    return () => {
      clearTimers();
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        try {
          recorderRef.current.stop();
        } catch {}
      }
      stopStream();
      if (recordedUrlRef.current) {
        URL.revokeObjectURL(recordedUrlRef.current);
        recordedUrlRef.current = '';
      }
    };
  }, [clearTimers, facingMode, startCamera, stopStream]);

  const saveRecordedBlob = useCallback((blob: Blob, dur: number) => {
    if (recordedUrlRef.current) {
      URL.revokeObjectURL(recordedUrlRef.current);
    }
    const nextUrl = URL.createObjectURL(blob);
    recordedUrlRef.current = nextUrl;
    setRecordedBlob(blob);
    setRecordedUrl(nextUrl);
    setActualDurationSec(dur);
  }, []);

  const stopRecording = useCallback(() => {
    clearTimers();
    const rec = recorderRef.current;
    if (rec && rec.state !== 'inactive') {
      try {
        rec.stop();
      } catch {}
    }
  }, [clearTimers]);

  const startRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream || phase !== 'ready') return;

    if (typeof MediaRecorder === 'undefined') {
      setErrorMessage('Tu navegador no permite grabar directo. Usa el botón para grabar o subir un video.');
      setPhase('error');
      return;
    }

    chunksRef.current = [];
    setUploadError('');
    setUploadProgress(0);

    const preferredMime = pickSupportedMimeType();
    let recorder: MediaRecorder;
    try {
      recorder = preferredMime
        ? new MediaRecorder(stream, {mimeType: preferredMime})
        : new MediaRecorder(stream);
    } catch {
      recorder = new MediaRecorder(stream);
    }

    const totalMs = durationSec * 1000;
    startTimeRef.current = performance.now();

    recorder.ondataavailable = (event: BlobEvent) => {
      if (event.data && event.data.size > 0) {
        chunksRef.current.push(event.data);
      }
    };

    recorder.onstop = () => {
      clearTimers();
      const elapsedSec = Math.max(
        1,
        Math.min(durationSec, Math.round((performance.now() - startTimeRef.current) / 1000))
      );
      const mime = recorder.mimeType || preferredMime || 'video/webm';
      const blob = new Blob(chunksRef.current, {type: mime});
      chunksRef.current = [];
      recorderRef.current = null;

      if (blob.size < 256) {
        setErrorMessage('La grabación salió vacía. Inténtalo de nuevo.');
        setPhase('error');
        return;
      }

      stopStream();
      saveRecordedBlob(blob, elapsedSec);
      setPhase('review');
    };

    recorderRef.current = recorder;
    recorder.start(250);
    setRemainingMs(totalMs);
    setPhase('recording');

    const tick = () => {
      const left = Math.max(0, totalMs - (performance.now() - startTimeRef.current));
      setRemainingMs(left);
      if (left > 0 && recorderRef.current?.state === 'recording') {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    };
    rafRef.current = window.requestAnimationFrame(tick);

    autoStopRef.current = window.setTimeout(() => {
      stopRecording();
    }, totalMs + 120);
  }, [clearTimers, durationSec, phase, saveRecordedBlob, stopRecording, stopStream]);

  const handleShutter = () => {
    if (phase === 'ready') startRecording();
    else if (phase === 'recording') stopRecording();
  };

  const handleRetake = () => {
    if (recordedUrlRef.current) {
      URL.revokeObjectURL(recordedUrlRef.current);
      recordedUrlRef.current = '';
    }
    setRecordedBlob(null);
    setRecordedUrl('');
    setUploadError('');
    setUploadProgress(0);
    void startCamera(facingMode);
  };

  const handleDownload = () => {
    if (!recordedBlob || !recordedUrl) return;
    const ext = extensionFromMime(recordedBlob.type);
    const link = document.createElement('a');
    link.href = recordedUrl;
    link.download = `selfie-${actualDurationSec}s.${ext}`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleUpload = () => {
    if (!recordedBlob) return;
    setPhase('uploading');
    setUploadError('');
    setUploadProgress(0);

    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/sessions/${encodeURIComponent(sessionId)}/videos`, true);
    const baseMime = (recordedBlob.type || 'video/webm').split(';')[0].trim().toLowerCase();
    xhr.setRequestHeader('Content-Type', baseMime || 'video/webm');
    xhr.setRequestHeader('X-Video-Duration', String(actualDurationSec));
    xhr.setRequestHeader('X-Video-Shape', initialShape);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) {
        setUploadProgress(Math.min(100, Math.round((e.loaded / e.total) * 100)));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        setUploadProgress(100);
        setPhase('sent');
      } else {
        setUploadError('No se pudo enviar. Puedes guardarlo en tu móvil.');
        setPhase('review');
      }
    };

    xhr.onerror = () => {
      setUploadError('Sin conexión. Puedes guardarlo en tu móvil.');
      setPhase('review');
    };

    xhr.send(recordedBlob);
  };

  const handleFallbackFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    stopStream();
    saveRecordedBlob(file, durationSec);
    setPhase('review');
    event.target.value = '';
  };

  const isCircle = initialShape === 'circle';
  const shapeWord = isCircle ? 'círculo' : 'óvalo';
  const progress =
    phase === 'recording'
      ? Math.max(0, Math.min(1, 1 - remainingMs / (durationSec * 1000)))
      : 0;
  const secondsLeft = Math.ceil(remainingMs / 1000);

  // Ellipse/circle progress ring geometry
  const svgW = isCircle ? 300 : 280;
  const svgH = isCircle ? 300 : 370;
  const rx = svgW / 2 - 4;
  const ry = svgH / 2 - 4;
  const h = Math.pow(rx - ry, 2) / Math.pow(rx + ry, 2);
  const perimeter =
    Math.PI * (rx + ry) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
  const dashOffset = perimeter * (1 - progress);

  const frameClass = isCircle
    ? 'w-[min(78vw,310px,46dvh)] h-[min(78vw,310px,46dvh)] rounded-full'
    : 'w-[min(74vw,290px,42dvh)] aspect-[3/4] rounded-[50%]';

  return (
    <div className="capture-viewport fixed inset-0 z-50 flex flex-col justify-between bg-black text-white select-none overflow-hidden safe-top safe-bottom">
      <input
        ref={fileInputRef}
        type="file"
        accept="video/*"
        capture="user"
        onChange={handleFallbackFile}
        className="hidden"
        aria-label="Grabar o subir video selfie"
      />

      {/* Minimal top strip */}
      <div className="flex items-center justify-between px-4 min-h-[44px] shrink-0">
        <button
          type="button"
          onClick={onExit}
          aria-label="Volver"
          className="flex h-11 w-11 items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white active:scale-95"
        >
          <X className="h-5 w-5" />
        </button>

        {phase === 'recording' ? (
          <div className="flex items-center gap-2 text-sm font-semibold tabular-nums text-white">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500 animate-pulse" aria-hidden="true" />
            <span>{secondsLeft} s</span>
          </div>
        ) : (
          <span className="text-xs text-white/40 tabular-nums">{durationSec} s</span>
        )}

        <div className="flex h-11 w-11 items-center justify-center">
          {hasMultipleCameras && phase === 'ready' && (
            <button
              type="button"
              onClick={() => setFacingMode((m) => (m === 'user' ? 'environment' : 'user'))}
              aria-label="Cambiar cámara"
              className="flex h-11 w-11 items-center justify-center rounded-full text-white/75 hover:bg-white/10 hover:text-white active:scale-95"
            >
              <SwitchCamera className="h-5 w-5" />
            </button>
          )}
        </div>
      </div>

      {phase === 'error' ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="mb-5 flex h-16 w-16 items-center justify-center rounded-full bg-white/10">
            <CameraOff className="h-7 w-7" />
          </div>
          <h1 className="font-display text-2xl font-bold">Cámara no disponible</h1>
          <p className="mt-2 max-w-xs text-sm text-white/70">{errorMessage}</p>
          <div className="mt-7 flex w-full max-w-xs flex-col gap-3">
            <button
              type="button"
              onClick={() => void startCamera(facingMode)}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white text-sm font-semibold text-black active:scale-[0.98]"
            >
              <RefreshCw className="h-4 w-4" />
              Reintentar
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full border border-white/25 text-sm font-medium text-white active:scale-[0.98]"
            >
              <Upload className="h-4 w-4" />
              Grabar o subir video
            </button>
          </div>
        </div>
      ) : phase === 'review' || phase === 'uploading' ? (
        <div className="flex flex-1 flex-col items-center justify-between px-6 py-4">
          <div className="text-center">
            <h1 className="font-display text-2xl font-bold">Listo</h1>
            <p className="mt-1 text-xs text-white/60 tabular-nums">
              {actualDurationSec} s{recordedBlob ? ` · ${formatBytes(recordedBlob.size)}` : ''}
            </p>
          </div>

          <div className={`overflow-hidden bg-neutral-900 ring-1 ring-white/15 ${frameClass}`}>
            {recordedUrl && (
              <video
                src={recordedUrl}
                controls
                playsInline
                autoPlay
                loop
                className="h-full w-full object-cover"
              />
            )}
          </div>

          <div className="w-full max-w-xs">
            {uploadError && (
              <p className="mb-3 text-center text-xs text-amber-300">{uploadError}</p>
            )}
            <div className="flex flex-col gap-2.5">
              <button
                type="button"
                onClick={handleUpload}
                disabled={phase === 'uploading'}
                className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white text-sm font-semibold text-black active:scale-[0.98] disabled:opacity-70"
              >
                {phase === 'uploading' ? (
                  <>
                    <span className="h-4 w-4 animate-spin rounded-full border-2 border-black/25 border-t-black" />
                    Enviando {uploadProgress}%
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    Enviar video
                  </>
                )}
              </button>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleRetake}
                  disabled={phase === 'uploading'}
                  className="flex h-11 items-center justify-center gap-2 rounded-full border border-white/25 text-sm font-medium text-white active:scale-[0.98] disabled:opacity-50"
                >
                  <RotateCcw className="h-4 w-4" />
                  Repetir
                </button>
                <button
                  type="button"
                  onClick={handleDownload}
                  disabled={phase === 'uploading'}
                  className="flex h-11 items-center justify-center gap-2 rounded-full border border-white/25 text-sm font-medium text-white active:scale-[0.98] disabled:opacity-50"
                >
                  <Download className="h-4 w-4" />
                  Guardar
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : phase === 'sent' ? (
        <div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
          <div className="mb-5 flex h-20 w-20 items-center justify-center rounded-full bg-emerald-500 text-black">
            <Check className="h-10 w-10 stroke-[2.75]" />
          </div>
          <h1 className="font-display text-2xl font-bold">Video enviado</h1>
          <p className="mt-2 max-w-xs text-sm text-white/70">
            Ya puedes cerrar esta pantalla.
          </p>
          <div className="mt-7 flex w-full max-w-xs flex-col gap-2.5">
            <button
              type="button"
              onClick={handleDownload}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-full bg-white text-sm font-semibold text-black active:scale-[0.98]"
            >
              <Download className="h-4 w-4" />
              Guardar copia
            </button>
            <button
              type="button"
              onClick={handleRetake}
              className="flex h-11 w-full items-center justify-center gap-2 rounded-full border border-white/25 text-sm font-medium text-white active:scale-[0.98]"
            >
              <RotateCcw className="h-4 w-4" />
              Grabar otro
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 flex-col items-center justify-evenly px-6">
          <h1 className="font-display text-[23px] font-bold tracking-tight text-white text-center">
            Hazte un selfie
          </h1>

          {/* Centered Oval or Circle Live Camera */}
          <div className={`relative flex items-center justify-center ${frameClass}`}>
            <div className={`relative h-full w-full overflow-hidden bg-[#141010] ${isCircle ? 'rounded-full' : 'rounded-[50%]'}`}>
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={`h-full w-full object-cover transition-opacity duration-300 ${
                  phase === 'loading' ? 'opacity-0' : 'opacity-100'
                } ${facingMode === 'user' ? '-scale-x-100' : ''}`}
              />
              {phase === 'loading' && (
                <div className="absolute inset-0 flex items-center justify-center">
                  <span className="h-8 w-8 animate-spin rounded-full border-2 border-white/20 border-t-white" />
                </div>
              )}
            </div>

            <svg
              viewBox={`0 0 ${svgW} ${svgH}`}
              preserveAspectRatio="none"
              aria-hidden="true"
              className="pointer-events-none absolute -inset-[4px] h-[calc(100%+8px)] w-[calc(100%+8px)]"
            >
              <ellipse
                cx={svgW / 2}
                cy={svgH / 2}
                rx={rx}
                ry={ry}
                fill="none"
                stroke={phase === 'recording' ? 'rgba(255,255,255,0.22)' : 'rgba(255,255,255,0.16)'}
                strokeWidth="3"
              />
              {phase === 'recording' && (
                <ellipse
                  cx={svgW / 2}
                  cy={svgH / 2}
                  rx={rx}
                  ry={ry}
                  fill="none"
                  stroke="#FFFFFF"
                  strokeWidth="4.5"
                  strokeLinecap="round"
                  strokeDasharray={perimeter}
                  strokeDashoffset={dashOffset}
                  transform={`rotate(-90 ${svgW / 2} ${svgH / 2})`}
                />
              )}
            </svg>
          </div>

          <div className="flex flex-col items-center gap-6 w-full max-w-xs text-center">
            <p className="text-[17px] font-semibold leading-snug text-white [text-wrap:balance]">
              {phase === 'recording'
                ? 'No te muevas, estamos grabando.'
                : `Coloca la cara en el centro del ${shapeWord} y no te muevas.`}
            </p>

            {/* Exact White Shutter Button */}
            <button
              type="button"
              onClick={handleShutter}
              disabled={phase === 'loading'}
              aria-label={
                phase === 'recording' ? 'Detener grabación' : `Grabar ${durationSec} segundos`
              }
              className="flex h-[78px] w-[78px] items-center justify-center rounded-full border-[3.5px] border-white transition-transform duration-150 active:scale-95 disabled:opacity-40"
            >
              <span
                className={`transition-all duration-200 ${
                  phase === 'recording'
                    ? 'h-[28px] w-[28px] rounded-[7px] bg-red-500'
                    : 'h-[62px] w-[62px] rounded-full bg-white'
                }`}
              />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
