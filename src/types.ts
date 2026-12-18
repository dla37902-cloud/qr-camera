export type FrameShape = 'oval' | 'circle';

export interface VideoItem {
  id: string;
  sessionId: string;
  mimeType: string;
  sizeBytes: number;
  durationSec: number;
  shape: FrameShape;
  createdAt: string;
  streamUrl: string;
  downloadUrl: string;
}

export interface CaptureConfig {
  sessionId: string;
  shape: FrameShape;
  durationSec: number;
}
