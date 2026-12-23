import type { Overlays } from './overlays';
import type { StyleSettings } from './style';
import type { AudioProcessing } from './audioProcess';
import type { AudioMix } from './audioMix';
import type { FitSettings } from './fit';
import type { Cut } from './cuts';
import type { CaptionSettings } from './captions';

export type Container = 'mp4' | 'webm';
export type VideoCodecId = 'avc' | 'hevc' | 'av1' | 'vp9';
export type AudioCodecId = 'aac' | 'opus';
export type Rotation = 0 | 90 | 180 | 270;
export type CropPreset = 'free' | 'original' | 'square' | '4:5' | 'portrait' | 'landscape';
export type CropRect = { left: number; top: number; width: number; height: number };

export interface SourceInfo {
  name: string;
  sizeBytes: number;
  durationSec: number;
  containerMime: string;
  video: null | {
    codec: string | null; // Mediabunny codec id, null if unknown
    codecString?: string | null; // e.g. av01.0.12M.10.0.110.09.16.09.0, for canPlayType
    decodable: boolean;
    displayWidth: number; // after rotation
    displayHeight: number;
    rotation: 0 | 90 | 180 | 270;
    fps: number;
    bitrate: number | null; // bits/s, estimated from packet stats
    variableFrameRate?: boolean | null;
    hdr?: boolean | null;
  };
  audio: null | {
    codec: string | null;
    decodable: boolean;
    channels: number;
    sampleRate: number;
    bitrate: number | null;
  };
  /** Audio tracks besides the primary one, which a video export keeps. Absent when there are none. */
  otherAudio?: { codec: string | null; decodable: boolean; bitrate: number | null }[];
}

export interface Capabilities {
  video: Record<VideoCodecId, boolean>; // probed at 1280x720 30fps
  audio: Record<AudioCodecId, boolean>; // native or via fallback
  aacViaFallback: boolean;
  fileStreamSave: boolean; // window.showSaveFilePicker
  shareFiles: boolean; // navigator.canShare({files})
}

export interface Settings {
  fit?: FitSettings;
  mix?: AudioMix;
  audioProcessing?: Partial<AudioProcessing>;
  overlays?: Overlays;
  style?: StyleSettings;
  container: Container;
  passthrough: boolean;
  /** Decimal megabytes; absent or null disables the target. */
  targetSizeMB?: number | null;
  /** The user's own choices, kept while a target size lowers `video` and `audio`. */
  targetBase?: Pick<Settings, 'video' | 'audio' | 'passthrough'>;
  /** Additional video budget reduction after an oversized export. */
  targetRetryScale?: number;
  trim: { start: number; end: number };
  cuts?: Cut[];
  /** Fade through black at each cut, in seconds; 0 or absent for a hard cut. */
  cutFade?: number;
  captions?: CaptionSettings;
  trimPrecision?: 'fast' | 'exact';
  keyFrameInterval?: 1 | 2 | null;
  transform?: { rotate: Rotation; flip: boolean; crop: CropPreset; rect?: CropRect | null };
  metadata?: { title: string; strip: boolean };
  video: null | {
    codec: VideoCodecId;
    width: number;
    height: number;
    fps: number;
    bitrate: number;
  };
  audio: null | { codec: AudioCodecId; bitrate: number; channels: number; copy: boolean };
}

export interface AutoResult {
  settings: Settings;
  alreadyOptimal: boolean; // spec rule 5
  sizeSteps: number[]; // long-edge options <= source, e.g. [1920, 1280, 854]
  notes: string[]; // user-facing reasons, e.g. "No H.264 encoder in this browser"
}
