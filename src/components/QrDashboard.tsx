import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import QRCode from 'qrcode';
import {
  AlertCircle,
  Camera,
  Check,
  Copy,
  Download,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import type {FrameShape, VideoItem} from '../types';
import {
  buildCaptureUrl,
  formatBytes,
  formatTimeEs,
} from '../utils/session';

interface QrDashboardProps {
  sessionId: string;
  shape: FrameShape;
  onChangeShape: (shape: FrameShape) => void;
  onNewSession: () => void;
  onOpenCamera: () => void;
}

const DURATION_SEC = 10;

export default function QrDashboard({
  sessionId,
  shape,
  onChangeShape,
  onNewSession,
  onOpenCamera,
}: QrDashboardProps) {
  const [baseOrigin, setBaseOrigin] = useState<string>(() => window.location.origin);
  const [showUrlEdit, setShowUrlEdit] = useState(false);
  const [copied, setCopied] = useState(false);
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [videos, setVideos] = useState<VideoItem[]>([]);

  const qrCanvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/config')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data?.appUrl || typeof data.appUrl !== 'string') {
          return;
        }
        const isLocal =
          window.location.hostname === 'localhost' ||
          window.location.hostname === '127.0.0.1';
        if (isLocal) {
          setBaseOrigin(data.appUrl);
        }
      })
      .catch(() => {
        // Keep current origin
      });
    return () => {
      active = false;
    };
  }, []);

  const captureUrl = useMemo(
    () => buildCaptureUrl(baseOrigin, sessionId, shape, DURATION_SEC),
    [baseOrigin, sessionId, shape]
  );

  const isPrivateUrl = useMemo(() => {
    try {
      const host = new URL(captureUrl).hostname;
      return (
        host.startsWith('ais-dev-') ||
        host === 'localhost' ||
        host === '127.0.0.1'
      );
    } catch {
      return false;
    }
  }, [captureUrl]);

  useEffect(() => {
    let cancelled = false;
    const canvas = qrCanvasRef.current;
    if (canvas) {
      QRCode.toCanvas(
        canvas,
        captureUrl,
        {
          width: 260,
          margin: 2,
          errorCorrectionLevel: 'M',
          color: {dark: '#0A0A0C', light: '#FFFFFF'},
        },
        () => {}
      );
    }
    QRCode.toDataURL(captureUrl, {
      width: 900,
      margin: 3,
      errorCorrectionLevel: 'M',
      color: {dark: '#0A0A0C', light: '#FFFFFF'},
    })
      .then((url) => {
        if (!cancelled) setQrDataUrl(url);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [captureUrl]);

  const loadVideos = useCallback(async () => {
    try {
      const res = await fetch(
        `/api/sessions/${encodeURIComponent(sessionId)}/videos`,
        {cache: 'no-store'}
      );
      if (!res.ok) return;
      const data = await res.json();
      setVideos(Array.isArray(data?.videos) ? data.videos : []);
    } catch {
      // Silent retry on next poll
    }
  }, [sessionId]);

  useEffect(() => {
    void loadVideos();
    const id = window.setInterval(() => {
      void loadVideos();
    }, 3500);
    return () => window.clearInterval(id);
  }, [loadVideos]);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(captureUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      const input = document.createElement('input');
      input.value = captureUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDownloadQr = () => {
    if (!qrDataUrl) return;
    const link = document.createElement('a');
    link.href = qrDataUrl;
    link.download = `qr-selfie-${sessionId}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleDelete = async (videoId: string) => {
    try {
      const res = await fetch(`/api/videos/${encodeURIComponent(videoId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setVideos((prev) => prev.filter((v) => v.id !== videoId));
      }
    } catch {
      // Ignore delete error
    }
  };

  return (
    <div className="min-h-screen bg-[#F5F5F7] text-[#111113] flex flex-col">
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-5 py-10 sm:py-14">
        <div className="text-center">
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#111113] [text-wrap:balance]">
            Video selfie por QR
          </h1>
          <p className="mt-2.5 text-sm sm:text-base text-[#52525B]">
            Escanea el código para grabar un video de 10 segundos centrando el rostro.
          </p>
        </div>

        {/* Main Simple QR Card */}
        <div className="mt-8 w-full max-w-md rounded-3xl bg-white p-6 sm:p-8 shadow-[0_2px_8px_rgba(0,0,0,0.04),0_16px_40px_rgba(0,0,0,0.06)] flex flex-col items-center">
          <div className="rounded-2xl border border-black/8 bg-white p-3">
            <canvas
              ref={qrCanvasRef}
              width={260}
              height={260}
              aria-label="Código QR para grabar video selfie de 10 segundos"
              className="block h-[220px] w-[220px] sm:h-[240px] sm:w-[240px]"
            />
          </div>

          {/* Simple Oval / Circle Switch */}
          <div className="mt-5 inline-flex w-full max-w-[240px] rounded-xl bg-[#F4F4F5] p-1">
            <button
              type="button"
              onClick={() => onChangeShape('oval')}
              className={`flex-1 h-9 rounded-lg text-sm font-medium transition-colors ${
                shape === 'oval'
                  ? 'bg-white text-[#111113] shadow-sm'
                  : 'text-[#52525B] hover:text-[#111113]'
              }`}
            >
              Óvalo
            </button>
            <button
              type="button"
              onClick={() => onChangeShape('circle')}
              className={`flex-1 h-9 rounded-lg text-sm font-medium transition-colors ${
                shape === 'circle'
                  ? 'bg-white text-[#111113] shadow-sm'
                  : 'text-[#52525B] hover:text-[#111113]'
              }`}
            >
              Círculo
            </button>
          </div>

          {/* Core Actions */}
          <div className="mt-5 flex w-full flex-col gap-2.5">
            <button
              type="button"
              onClick={onOpenCamera}
              className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#111113] text-sm font-semibold text-white transition-transform hover:bg-black active:scale-[0.98]"
            >
              <Camera className="h-4 w-4" />
              Abrir cámara ahora
            </button>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleCopy}
                className="flex h-11 items-center justify-center gap-2 rounded-xl border border-black/12 bg-white text-sm font-medium text-[#111113] transition-colors hover:bg-[#F4F4F5] active:scale-[0.98]"
              >
                {copied ? (
                  <>
                    <Check className="h-4 w-4 text-emerald-600" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="h-4 w-4" />
                    Copiar enlace
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownloadQr}
                disabled={!qrDataUrl}
                className="flex h-11 items-center justify-center gap-2 rounded-xl border border-black/12 bg-white text-sm font-medium text-[#111113] transition-colors hover:bg-[#F4F4F5] active:scale-[0.98] disabled:opacity-50"
              >
                <Download className="h-4 w-4" />
                Descargar QR
              </button>
            </div>
          </div>

          {/* Quiet Utility Row */}
          <div className="mt-5 flex w-full items-center justify-between border-t border-black/8 pt-4 text-xs text-[#71717A]">
            <button
              type="button"
              onClick={onNewSession}
              className="flex items-center gap-1.5 hover:text-[#111113] transition-colors"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Nuevo QR
            </button>
            <button
              type="button"
              onClick={() => setShowUrlEdit((v) => !v)}
              className="underline decoration-black/25 underline-offset-4 hover:text-[#111113] transition-colors"
            >
              {showUrlEdit ? 'Ocultar enlace' : 'Cambiar enlace'}
            </button>
          </div>

          {showUrlEdit && (
            <input
              type="url"
              value={baseOrigin}
              onChange={(e) => setBaseOrigin(e.target.value)}
              placeholder="https://tu-enlace-publico.com"
              aria-label="Enlace base para el código QR"
              className="mt-3 h-10 w-full rounded-xl border border-black/15 bg-[#FAFAFA] px-3 text-xs text-[#111113] outline-none focus:border-[#111113] focus:bg-white"
            />
          )}

          {isPrivateUrl && (
            <div className="mt-4 flex w-full items-start gap-2 rounded-xl bg-amber-50 border border-amber-200/80 px-3 py-2.5 text-xs leading-relaxed text-amber-950">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
              <p>
                Para escanearlo desde otro móvil sin pantalla de cookies, publica la app y usa el enlace público.
              </p>
            </div>
          )}
        </div>

        {/* Simple Received Videos List (shown cleanly below) */}
        <section className="mt-10 w-full max-w-3xl">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-lg font-semibold text-[#111113]">
              Videos recibidos
            </h2>
            <span className="text-xs text-[#71717A] tabular-nums">
              {videos.length === 0 ? 'Esperando video' : `${videos.length} ${videos.length === 1 ? 'video' : 'videos'}`}
            </span>
          </div>

          {videos.length > 0 && (
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
              {videos.map((video) => (
                <article
                  key={video.id}
                  className="overflow-hidden rounded-2xl bg-white shadow-[0_1px_3px_rgba(0,0,0,0.06)]"
                >
                  <div className="aspect-[3/4] w-full bg-black">
                    <video
                      src={video.streamUrl}
                      controls
                      playsInline
                      preload="metadata"
                      className="h-full w-full object-cover"
                    />
                  </div>
                  <div className="flex items-center justify-between px-3.5 py-2.5">
                    <span className="text-xs text-[#52525B] tabular-nums">
                      {video.durationSec} s · {formatBytes(video.sizeBytes)} · {formatTimeEs(video.createdAt)}
                    </span>
                    <div className="flex items-center gap-0.5">
                      <a
                        href={video.downloadUrl}
                        download
                        aria-label="Descargar video"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-[#111113] hover:bg-[#F4F4F5]"
                      >
                        <Download className="h-4 w-4" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleDelete(video.id)}
                        aria-label="Eliminar video"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-[#71717A] hover:bg-red-50 hover:text-red-600"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                </article>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
