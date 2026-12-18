import type {CaptureConfig, FrameShape} from '../types';

const SESSION_STORAGE_KEY = 'selfieqr_active_session';

export function generateSessionId(): string {
  const chars = 'abcdefghijkmnpqrstuvwxyz23456789';
  const bytes = new Uint8Array(10);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function getOrCreateSessionId(): string {
  try {
    const existing = window.localStorage.getItem(SESSION_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{4,48}$/.test(existing)) {
      return existing;
    }
  } catch {
    // Ignore storage access errors
  }
  const fresh = generateSessionId();
  saveSessionId(fresh);
  return fresh;
}

export function saveSessionId(sessionId: string): void {
  try {
    window.localStorage.setItem(SESSION_STORAGE_KEY, sessionId);
  } catch {
    // Ignore storage access errors
  }
}

export function parseCaptureFromUrl(): CaptureConfig | null {
  const params = new URLSearchParams(window.location.search);
  const rawSession = params.get('session') || '';
  const isCaptureFlag = params.get('captura') === '1';

  if (!rawSession && !isCaptureFlag) {
    return null;
  }

  const sessionId = /^[a-zA-Z0-9_-]{4,48}$/.test(rawSession)
    ? rawSession
    : getOrCreateSessionId();

  const rawShape = (params.get('shape') || 'oval').toLowerCase();
  const shape: FrameShape = rawShape === 'circle' ? 'circle' : 'oval';

  const rawDur = Number(params.get('dur') || '10');
  const durationSec = Number.isFinite(rawDur)
    ? Math.max(5, Math.min(30, Math.round(rawDur)))
    : 10;

  return {sessionId, shape, durationSec};
}

export function buildCaptureUrl(
  baseOrigin: string,
  sessionId: string,
  shape: FrameShape,
  durationSec: number
): string {
  const cleanOrigin = baseOrigin.trim().replace(/\/+$/, '');
  let url: URL;
  try {
    const candidate = new URL(cleanOrigin || window.location.origin);
    url =
      candidate.protocol === 'http:' || candidate.protocol === 'https:'
        ? candidate
        : new URL(window.location.origin);
  } catch {
    url = new URL(window.location.origin);
  }
  url.searchParams.set('session', sessionId);
  url.searchParams.set('shape', shape);
  url.searchParams.set('dur', String(durationSec));
  return url.toString();
}

export function pickSupportedMimeType(): string {
  if (typeof MediaRecorder === 'undefined') {
    return '';
  }
  const candidates = [
    'video/mp4;codecs=avc1,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm;codecs=h264',
    'video/webm',
  ];
  for (const type of candidates) {
    try {
      if (MediaRecorder.isTypeSupported(type)) {
        return type;
      }
    } catch {
      // Continue checking fallbacks
    }
  }
  return '';
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 KB';
  }
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) {
    return `${mb.toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

export function formatTimeEs(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleTimeString('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function formatDateShortEs(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) {
    return '';
  }
  return date.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
  });
}

export function extensionFromMime(mimeType: string): string {
  const base = mimeType.split(';')[0].trim().toLowerCase();
  if (base === 'video/mp4') return 'mp4';
  if (base === 'video/quicktime') return 'mov';
  if (base === 'video/x-matroska') return 'mkv';
  return 'webm';
}
