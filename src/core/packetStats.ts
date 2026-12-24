import type { InputAudioTrack, InputVideoTrack } from 'mediabunny';

export async function packetStats(
  video: InputVideoTrack | null,
  audio: InputAudioTrack | null,
  other: InputAudioTrack[],
) {
  const [stats, metrics] = await Promise.all([
    video?.computePacketStats() ?? null,
    video?.computeFrameRateMetrics({ targetPacketCount: 256 }).catch(() => null) ?? null,
  ]);
  return {
    video: stats,
    metrics,
    audio: (await audio?.computePacketStats()) ?? null,
    other: await Promise.all(other.map((track) => track.computePacketStats())),
  };
}

export type Measurement = Awaited<ReturnType<typeof packetStats>>;
