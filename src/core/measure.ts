import type { PacketStats } from 'mediabunny';
import type { Measurement } from './packetStats';

function valid(stats: PacketStats) {
  return (
    typeof stats?.packetCount === 'number' &&
    typeof stats.averagePacketRate === 'number' &&
    typeof stats.averageBitrate === 'number'
  );
}

export async function measureFile(file: File, signal: AbortSignal): Promise<Measurement> {
  signal.throwIfAborted();
  const worker = new Worker(new URL('./measureWorker.ts', import.meta.url), { type: 'module' });
  let abort!: () => void;
  try {
    return await new Promise<Measurement>((resolve, reject) => {
      const fail = () => reject(new Error('Video measurement failed'));
      abort = fail;
      signal.addEventListener('abort', fail);
      worker.onerror = fail;
      worker.onmessageerror = fail;
      worker.onmessage = ({ data }: MessageEvent<Measurement>) => {
        if (
          data &&
          (data.video === null || valid(data.video)) &&
          (data.audio === null || valid(data.audio)) &&
          (data.metrics === null ||
            data.metrics?.underlyingFrameRate === null ||
            typeof data.metrics?.underlyingFrameRate === 'number') &&
          Array.isArray(data.other) &&
          data.other.every(valid)
        )
          resolve(data);
        else fail();
      };
      worker.postMessage(file);
    });
  } finally {
    signal.removeEventListener('abort', abort);
    worker.terminate();
  }
}
