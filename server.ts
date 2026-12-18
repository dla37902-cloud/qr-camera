import 'dotenv/config';
import express, {type Request, type Response} from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import {createServer as createViteServer} from 'vite';

interface VideoRecord {
  id: string;
  sessionId: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  shape: 'oval' | 'circle';
  createdAt: string;
}

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ROOT_DIR = process.cwd();
const UPLOAD_DIR = path.resolve(ROOT_DIR, 'uploads');
const INDEX_FILE = path.resolve(UPLOAD_DIR, 'metadata.json');
const MAX_VIDEO_BYTES = 35 * 1024 * 1024; // 35 MB
const MAX_STORED_VIDEOS = 40;

const SESSION_ID_RE = /^[a-zA-Z0-9_-]{4,48}$/;
const VIDEO_ID_RE = /^[a-f0-9-]{8,40}$/;

const ALLOWED_MIME_EXT: Record<string, string> = {
  'video/webm': 'webm',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/x-matroska': 'mkv',
};

if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, {recursive: true});
}

function resolveInsideUploads(filename: string): string | null {
  const safeBase = path.basename(filename);
  const resolved = path.resolve(UPLOAD_DIR, safeBase);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function loadRecords(): VideoRecord[] {
  try {
    if (!fs.existsSync(INDEX_FILE)) {
      return [];
    }
    const raw = fs.readFileSync(INDEX_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }
    return parsed.filter((item): item is VideoRecord => {
      if (!item || typeof item.id !== 'string' || typeof item.filename !== 'string') {
        return false;
      }
      const target = resolveInsideUploads(item.filename);
      return target !== null && fs.existsSync(target);
    });
  } catch {
    return [];
  }
}

function saveRecords(records: VideoRecord[]): void {
  const tmpFile = path.resolve(UPLOAD_DIR, `metadata.${crypto.randomBytes(6).toString('hex')}.tmp`);
  fs.writeFileSync(tmpFile, JSON.stringify(records, null, 2), 'utf8');
  fs.renameSync(tmpFile, INDEX_FILE);
}

let videoRecords: VideoRecord[] = loadRecords();

function pruneOldVideos(): void {
  if (videoRecords.length <= MAX_STORED_VIDEOS) {
    return;
  }
  const sorted = [...videoRecords].sort(
    (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
  );
  const keep = sorted.slice(0, MAX_STORED_VIDEOS);
  const remove = sorted.slice(MAX_STORED_VIDEOS);

  for (const rec of remove) {
    const target = resolveInsideUploads(rec.filename);
    if (target && fs.existsSync(target)) {
      try {
        fs.unlinkSync(target);
      } catch {
        // Ignore cleanup errors
      }
    }
  }
  videoRecords = keep;
  saveRecords(videoRecords);
}

function normalizeMimeType(rawHeader: string | undefined): string | null {
  if (!rawHeader) {
    return null;
  }
  const base = rawHeader.split(';')[0].trim().toLowerCase();
  if (base in ALLOWED_MIME_EXT) {
    return base;
  }
  return null;
}

function toPublicRecord(rec: VideoRecord) {
  return {
    id: rec.id,
    sessionId: rec.sessionId,
    mimeType: rec.mimeType,
    sizeBytes: rec.sizeBytes,
    durationSec: rec.durationSec,
    shape: rec.shape,
    createdAt: rec.createdAt,
    streamUrl: `/api/videos/${rec.id}/stream`,
    downloadUrl: `/api/videos/${rec.id}/download`,
  };
}

function isValidHttpUrl(value: string | undefined): string | null {
  if (!value) {
    return null;
  }
  try {
    const parsed = new URL(value);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.origin;
    }
    return null;
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.get('/api/config', (_req: Request, res: Response) => {
    const appUrl = isValidHttpUrl(process.env.APP_URL);
    res.json({appUrl});
  });

  app.get('/api/sessions/:sessionId/videos', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId || '');
    if (!SESSION_ID_RE.test(sessionId)) {
      res.status(400).json({error: 'Identificador de sesión no válido.'});
      return;
    }
    const items = videoRecords
      .filter((r) => r.sessionId === sessionId)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
      .map(toPublicRecord);
    res.json({videos: items});
  });

  app.post('/api/sessions/:sessionId/videos', (req: Request, res: Response) => {
    const sessionId = String(req.params.sessionId || '');
    if (!SESSION_ID_RE.test(sessionId)) {
      res.status(400).json({error: 'Identificador de sesión no válido.'});
      return;
    }

    const mimeType = normalizeMimeType(req.header('content-type'));
    if (!mimeType) {
      res.status(415).json({error: 'Formato de video no compatible.'});
      return;
    }

    const ext = ALLOWED_MIME_EXT[mimeType];
    const id = crypto.randomUUID();
    const filename = `${id}.${ext}`;
    const targetPath = resolveInsideUploads(filename);
    if (!targetPath) {
      res.status(500).json({error: 'No se pudo preparar el archivo.'});
      return;
    }

    const rawDuration = Number(req.header('x-video-duration') || '10');
    const durationSec = Number.isFinite(rawDuration)
      ? Math.max(1, Math.min(60, Math.round(rawDuration)))
      : 10;

    const rawShape = String(req.header('x-video-shape') || 'oval').toLowerCase();
    const shape: 'oval' | 'circle' = rawShape === 'circle' ? 'circle' : 'oval';

    let receivedBytes = 0;
    let aborted = false;
    const writeStream = fs.createWriteStream(targetPath, {flags: 'wx'});

    const fail = (status: number, message: string) => {
      if (aborted) {
        return;
      }
      aborted = true;
      writeStream.destroy();
      if (fs.existsSync(targetPath)) {
        try {
          fs.unlinkSync(targetPath);
        } catch {
          // Ignore cleanup error
        }
      }
      if (!res.headersSent) {
        res.status(status).json({error: message});
      }
    };

    req.on('data', (chunk: Buffer) => {
      if (aborted) {
        return;
      }
      receivedBytes += chunk.length;
      if (receivedBytes > MAX_VIDEO_BYTES) {
        fail(413, 'El video supera el tamaño máximo permitido (35 MB).');
        req.destroy();
        return;
      }
      writeStream.write(chunk);
    });

    req.on('error', () => {
      fail(400, 'Error al recibir el video.');
    });

    req.on('end', () => {
      if (aborted) {
        return;
      }
      if (receivedBytes < 256) {
        fail(400, 'El archivo de video está vacío o incompleto.');
        return;
      }
      writeStream.end(() => {
        const record: VideoRecord = {
          id,
          sessionId,
          filename,
          mimeType,
          sizeBytes: receivedBytes,
          durationSec,
          shape,
          createdAt: new Date().toISOString(),
        };
        videoRecords.unshift(record);
        saveRecords(videoRecords);
        pruneOldVideos();
        res.status(201).json({video: toPublicRecord(record)});
      });
    });

    writeStream.on('error', () => {
      fail(500, 'No se pudo guardar el video.');
    });
  });

  app.get('/api/videos/:videoId/stream', (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '');
    if (!VIDEO_ID_RE.test(videoId)) {
      res.status(400).json({error: 'Identificador de video no válido.'});
      return;
    }
    const record = videoRecords.find((r) => r.id === videoId);
    if (!record) {
      res.status(404).json({error: 'Video no encontrado.'});
      return;
    }
    const filePath = resolveInsideUploads(record.filename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({error: 'Archivo de video no disponible.'});
      return;
    }

    const stat = fs.statSync(filePath);
    const total = stat.size;
    const range = req.headers.range;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', record.mimeType);

    if (range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(range);
      if (!match) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? parseInt(match[2], 10) : total - 1;
      if (start >= total || end >= total || start > end) {
        res.status(416).setHeader('Content-Range', `bytes */${total}`).end();
        return;
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
      res.setHeader('Content-Length', String(end - start + 1));
      fs.createReadStream(filePath, {start, end}).pipe(res);
      return;
    }

    res.setHeader('Content-Length', String(total));
    fs.createReadStream(filePath).pipe(res);
  });

  app.get('/api/videos/:videoId/download', (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '');
    if (!VIDEO_ID_RE.test(videoId)) {
      res.status(400).json({error: 'Identificador de video no válido.'});
      return;
    }
    const record = videoRecords.find((r) => r.id === videoId);
    if (!record) {
      res.status(404).json({error: 'Video no encontrado.'});
      return;
    }
    const filePath = resolveInsideUploads(record.filename);
    if (!filePath || !fs.existsSync(filePath)) {
      res.status(404).json({error: 'Archivo de video no disponible.'});
      return;
    }

    const ext = ALLOWED_MIME_EXT[record.mimeType] || 'webm';
    const downloadName = `selfie-${record.sessionId}-${record.durationSec}s.${ext}`;
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', record.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${downloadName}"`);
    fs.createReadStream(filePath).pipe(res);
  });

  app.delete('/api/videos/:videoId', (req: Request, res: Response) => {
    const videoId = String(req.params.videoId || '');
    if (!VIDEO_ID_RE.test(videoId)) {
      res.status(400).json({error: 'Identificador de video no válido.'});
      return;
    }
    const idx = videoRecords.findIndex((r) => r.id === videoId);
    if (idx === -1) {
      res.status(404).json({error: 'Video no encontrado.'});
      return;
    }
    const [removed] = videoRecords.splice(idx, 1);
    const filePath = resolveInsideUploads(removed.filename);
    if (filePath && fs.existsSync(filePath)) {
      try {
        fs.unlinkSync(filePath);
      } catch {
        // Ignore deletion error
      }
    }
    saveRecords(videoRecords);
    res.json({ok: true});
  });

  if (IS_PROD) {
    const distDir = path.resolve(ROOT_DIR, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
