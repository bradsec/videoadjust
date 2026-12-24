import {
  ALL_FORMATS,
  BlobSource,
  Input,
  MATROSKA,
  WEBM,
  MPEG_TS,
  type FrameRateMetrics,
} from 'mediabunny';
import { canDecodeAudioTrack } from './capabilities';
import type { SourceInfo } from './types';

const SAMPLE_PACKET_COUNT = 256;

export function deriveVideoDiagnostics(
  metrics: Pick<FrameRateMetrics, 'underlyingFrameRate'> | null,
  packetCount: number,
  hdr: boolean | null,
): { variableFrameRate: boolean | null; hdr: boolean | null } {
  return {
    variableFrameRate: metrics && packetCount >= 8 ? metrics.underlyingFrameRate === null : null,
    hdr,
  };
}

export class UnsupportedSourceError extends Error {
  constructor(
    public readonly codec: string | null,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'UnsupportedSourceError';
  }
}

function describeCodec(codec: string | null): string {
  return codec ? `the ${codec} codec` : 'an unrecognised codec';
}

export async function readSource(file: File): Promise<{ info: SourceInfo; input: Input }> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    return { info: await describe(file, input), input };
  } catch (err) {
    input.dispose();
    throw err;
  }
}

async function describe(file: File, input: Input): Promise<SourceInfo> {
  let videoTrack, audioTrack;
  try {
    [videoTrack, audioTrack] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
  } catch (err) {
    // Mediabunny throws when no known container matches the bytes.
    throw new UnsupportedSourceError(null, 'This file is not a video this browser can read.', {
      cause: err,
    });
  }

  const format = await input.getFormat();
  const sampled = format === MATROSKA || format === WEBM || format === MPEG_TS;
  const limit = sampled ? SAMPLE_PACKET_COUNT : undefined;
  let sampledVideo = false;
  const video = videoTrack
    ? await (async () => {
        const [
          codec,
          codecString,
          decodable,
          displayWidth,
          displayHeight,
          rotation,
          stats,
          metrics,
          hdr,
        ] = await Promise.all([
          videoTrack.getCodec(),
          videoTrack.getCodecParameterString(),
          videoTrack.canDecode(),
          videoTrack.getDisplayWidth(),
          videoTrack.getDisplayHeight(),
          videoTrack.getRotation(),
          videoTrack.computePacketStats(limit),
          videoTrack
            .computeFrameRateMetrics({ targetPacketCount: SAMPLE_PACKET_COUNT })
            .catch(() => null),
          videoTrack.hasHighDynamicRange().catch(() => null),
        ]);
        sampledVideo = sampled && stats.packetCount >= SAMPLE_PACKET_COUNT;
        return {
          codec,
          codecString,
          decodable,
          displayWidth,
          displayHeight,
          rotation,
          fps: stats.averagePacketRate,
          bitrate: stats.averageBitrate > 0 ? stats.averageBitrate : null,
          ...deriveVideoDiagnostics(metrics, stats.packetCount, hdr),
        };
      })()
    : null;

  const audio = audioTrack
    ? await (async () => {
        const [codec, decodable, channels, sampleRate, stats] = await Promise.all([
          audioTrack.getCodec(),
          canDecodeAudioTrack(audioTrack),
          audioTrack.getNumberOfChannels(),
          audioTrack.getSampleRate(),
          audioTrack.computePacketStats(limit),
        ]);
        return {
          codec,
          decodable,
          channels,
          sampleRate,
          bitrate: stats.averageBitrate > 0 ? stats.averageBitrate : null,
        };
      })()
    : null;

  const otherTracks = audioTrack
    ? (await input.getAudioTracks()).filter((track) => track !== audioTrack)
    : [];
  const otherAudio = await Promise.all(
    otherTracks.map(async (track) => {
      const [codec, decodable, stats] = await Promise.all([
        track.getCodec(),
        canDecodeAudioTrack(track),
        track.computePacketStats(limit),
      ]);
      return {
        codec,
        decodable,
        bitrate: stats.averageBitrate > 0 ? stats.averageBitrate : null,
      };
    }),
  );

  if (video && !video.decodable) {
    throw new UnsupportedSourceError(
      video.codec,
      `This browser cannot decode ${describeCodec(video.codec)} used by this video.`,
    );
  }

  if (!video && !audio?.decodable) {
    const codec = audio?.codec ?? null;
    throw new UnsupportedSourceError(
      codec,
      video || audio
        ? `This browser cannot decode ${describeCodec(codec)} used by this file.`
        : 'This file has no video or audio track.',
    );
  }

  const [containerMime, durationSec] = await Promise.all([
    input.getMimeType(),
    sampled
      ? input.getDurationFromMetadata().then((duration) => duration ?? input.computeDuration())
      : input.computeDuration(),
  ]);
  // Opening packets can be much larger than average. Use the whole file budget for long clips.
  if (video && sampledVideo && (await input.getVideoTracks()).length === 1) {
    const span = durationSec - (await input.getFirstTimestamp());
    const audioRate = otherAudio.reduce(
      (sum, track) => sum + (track.bitrate ?? 0),
      audio?.bitrate ?? 0,
    );
    const rate = Math.round((file.size * 8) / span - audioRate);
    if (Number.isFinite(rate) && rate > 0) video.bitrate = rate;
  }
  return {
    name: file.name,
    sizeBytes: file.size,
    durationSec,
    containerMime,
    video,
    audio,
    ...(otherAudio.length ? { otherAudio } : {}),
  };
}
