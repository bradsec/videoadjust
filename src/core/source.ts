import {
  ALL_FORMATS,
  BlobSource,
  EncodedPacketSink,
  type InputTrack,
  type InputFormat,
  Input,
  MATROSKA,
  WEBM,
  MPEG_TS,
  type FrameRateMetrics,
} from 'mediabunny';
import { canDecodeAudioTrack } from './capabilities';
import type { SourceInfo } from './types';

const SAMPLE_PACKET_COUNT = 256;

async function packetStats(track: InputTrack, format: InputFormat) {
  if (format !== MPEG_TS) {
    if (format !== MATROSKA && format !== WEBM) return track.computePacketStats();
    // Mediabunny 1.66 has no public cue query. If the backing changes, prefer a sequential scan.
    const { _backing } = track as InputTrack & {
      _backing?: { internalTrack?: { cuePoints?: unknown[] } };
    };
    if (!_backing?.internalTrack?.cuePoints?.length) return track.computePacketStats();
  }
  const start = await track.getFirstTimestamp();
  const span = (await track.computeDuration()) - start;
  const windows = 5;
  const width = 1;
  if (span <= 2 * windows * width) return track.computePacketStats();

  const sink = new EncodedPacketSink(track);
  const options = { metadataOnly: true };
  const tick = 1 / (await track.getTimeResolution());
  let packetCount = 0,
    bytes = 0,
    seconds = 0;
  let minRate = 0,
    maxRate = Infinity;
  let minBytesPerSecond = Infinity,
    maxBytesPerSecond = 0;
  for (let i = 0; i < windows; i++) {
    // Sample the centre of each equal time interval so each window has the same weight.
    const centre = start + (span * (i + 0.5)) / windows;
    const first = await sink.getPacket(centre - width / 2, options);
    if (!first) return track.computePacketStats();
    let count = 0,
      size = 0;
    const from = first.timestamp;
    let to = from;
    for await (const packet of sink.packets(first, undefined, options)) {
      // A seek into reordered frames can miss part of the presentation interval.
      if (Math.abs(packet.timestamp - to) > tick) return track.computePacketStats();
      if (packet.timestamp >= from + width) break;
      to = packet.timestamp + packet.duration;
      count++;
      size += packet.byteLength;
    }
    const elapsed = to - from;
    if (elapsed <= tick) return track.computePacketStats();
    // Disjoint rate intervals mean timestamp rounding cannot explain the change.
    minRate = Math.max(minRate, count / (elapsed + tick));
    maxRate = Math.min(maxRate, count / (elapsed - tick));
    minBytesPerSecond = Math.min(minBytesPerSecond, size / (elapsed - tick));
    maxBytesPerSecond = Math.max(maxBytesPerSecond, size / (elapsed + tick));
    // A twofold swing can signal silence or an unusually expensive opening.
    if (maxBytesPerSecond > 2 * minBytesPerSecond) return track.computePacketStats();
    if (minRate > maxRate + 1e-8) return track.computePacketStats();
    packetCount += count;
    seconds += elapsed;
    bytes += size;
  }
  const rate = packetCount / seconds;
  const integer = Math.round(rate);
  const fractional = (integer * 1000) / 1001;
  const nominal = Math.abs(rate - integer) < Math.abs(rate - fractional) ? integer : fractional;
  return {
    packetCount,
    averagePacketRate: nominal >= minRate && nominal <= maxRate ? nominal : rate,
    averageBitrate: (bytes * 8) / seconds,
  };
}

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
          packetStats(videoTrack, format),
          videoTrack
            .computeFrameRateMetrics({ targetPacketCount: SAMPLE_PACKET_COUNT })
            .catch(() => null),
          videoTrack.hasHighDynamicRange().catch(() => null),
        ]);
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
          packetStats(audioTrack, format),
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
        packetStats(track, format),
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
