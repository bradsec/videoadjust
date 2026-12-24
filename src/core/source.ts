import {
  ALL_FORMATS,
  MATROSKA,
  WEBM,
  MPEG_TS,
  BlobSource,
  Input,
  type FrameRateMetrics,
} from 'mediabunny';
import { canDecodeAudioTrack } from './capabilities';
import type { SourceInfo } from './types';

import { measureFile } from './measure';
import { packetStats, type Measurement } from './packetStats';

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

function unsupportedFormat(err: unknown): never {
  // Mediabunny throws when no known container matches the bytes.
  throw new UnsupportedSourceError(null, 'This file is not a video this browser can read.', {
    cause: err,
  });
}

export async function readSource(
  file: File,
  background = false,
): Promise<{
  info: SourceInfo;
  input: Input;
  measure?: (signal: AbortSignal) => Promise<SourceInfo>;
}> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const inputFormat = background ? await input.getFormat().catch(unsupportedFormat) : null;
    const defer = inputFormat === MATROSKA || inputFormat === WEBM || inputFormat === MPEG_TS;
    const info = await describe(file, input, defer);
    return defer
      ? {
          info,
          input,
          measure: async (signal) => describe(file, input, false, await measureFile(file, signal)),
        }
      : { info, input };
  } catch (err) {
    input.dispose();
    throw err;
  }
}

async function describe(
  file: File,
  input: Input,
  defer = false,
  measured?: Measurement,
): Promise<SourceInfo> {
  let videoTrack, audioTrack;
  try {
    [videoTrack, audioTrack] = await Promise.all([
      input.getPrimaryVideoTrack(),
      input.getPrimaryAudioTrack(),
    ]);
  } catch (err) {
    return unsupportedFormat(err);
  }

  const otherTracks = audioTrack
    ? (await input.getAudioTracks()).filter((track) => track !== audioTrack)
    : [];
  const result = defer
    ? null
    : (measured ?? (await packetStats(videoTrack, audioTrack, otherTracks)));
  if (
    result &&
    (!!videoTrack !== !!result.video ||
      !!audioTrack !== !!result.audio ||
      otherTracks.length !== result.other.length)
  )
    throw new Error('Measurement tracks changed');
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
          result?.video ?? null,
          result?.metrics ?? null,
          videoTrack.hasHighDynamicRange().catch(() => null),
        ]);
        return {
          codec,
          codecString,
          decodable,
          displayWidth,
          displayHeight,
          rotation,
          // Zero denotes an unavailable rate while the output controls are locked.
          fps: stats?.averagePacketRate ?? 0,
          bitrate: stats && stats.averageBitrate > 0 ? stats.averageBitrate : null,
          ...deriveVideoDiagnostics(metrics, stats?.packetCount ?? 0, hdr),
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
          result?.audio ?? null,
        ]);
        return {
          codec,
          decodable,
          channels,
          sampleRate,
          bitrate: stats && stats.averageBitrate > 0 ? stats.averageBitrate : null,
        };
      })()
    : null;

  const otherAudio = await Promise.all(
    otherTracks.map(async (track, index) => {
      const [codec, decodable, stats] = await Promise.all([
        track.getCodec(),
        canDecodeAudioTrack(track),
        result?.other[index] ?? null,
      ]);
      return {
        codec,
        decodable,
        bitrate: stats && stats.averageBitrate > 0 ? stats.averageBitrate : null,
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
    input.computeDuration(),
  ]);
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
