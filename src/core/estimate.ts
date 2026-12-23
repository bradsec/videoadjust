import type { Settings, SourceInfo } from './types';
import { hasAudioProcessing } from './audioProcess';
import { hasAudioMix } from './audioMix';
import { keptDuration, normalizeCuts } from './cuts';

export const CONTAINER_OVERHEAD = 1.01;
const LOW_FACTOR = 0.85;
const HIGH_FACTOR = 1.15;

/**
 * Combined bitrate of the exported tracks besides the primary one. A re-encode or copy keeps
 * every audio track; a mix or a cut writes a single track.
 */
export function otherAudioBitrate(s: Settings, others: SourceInfo['otherAudio'] = []): number {
  const audio = s.audio;
  if (!audio || hasAudioMix(s.mix) || normalizeCuts(s.cuts, s.trim).length) return 0;
  const processed = hasAudioProcessing(s.audioProcessing);
  return others.reduce((sum, track) => {
    const copied = !processed && (s.passthrough || (audio.copy && track.codec === audio.codec));
    if (copied) return sum + (track.bitrate ?? audio.bitrate);
    return sum + (track.decodable ? audio.bitrate : 0);
  }, 0);
}

export function estimateBytes(
  s: Settings,
  source?: {
    video?: Pick<NonNullable<SourceInfo['video']>, 'bitrate'> | null;
    audio?: Pick<NonNullable<SourceInfo['audio']>, 'bitrate'> | null;
    otherAudio?: SourceInfo['otherAudio'];
  },
): { low: number; high: number; mid: number } {
  const seconds = keptDuration(s.trim, s.cuts);
  const videoBitrate = s.video
    ? s.passthrough
      ? (source?.video?.bitrate ?? s.video.bitrate)
      : s.video.bitrate
    : 0;
  const audioBitrate = s.audio
    ? s.passthrough && !hasAudioProcessing(s.audioProcessing) && !hasAudioMix(s.mix)
      ? (source?.audio?.bitrate ?? s.audio.bitrate)
      : s.audio.bitrate
    : 0;
  const bps = videoBitrate + audioBitrate + otherAudioBitrate(s, source?.otherAudio);
  const mid = ((bps * seconds) / 8) * CONTAINER_OVERHEAD;
  return { low: mid * LOW_FACTOR, high: mid * HIGH_FACTOR, mid };
}
