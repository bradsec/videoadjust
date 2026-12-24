import { expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import {
  ALL_FORMATS,
  BufferSource,
  BufferTarget,
  EncodedVideoPacketSource,
  EncodedPacket,
  Input,
  InputVideoTrack,
  MkvOutputFormat,
  Output,
} from 'mediabunny';
import { readSource } from '../../src/core/source';

let bytes = 0;
vi.mock('mediabunny', async (importOriginal) => {
  const lib = await importOriginal<typeof import('mediabunny')>();
  return {
    ...lib,
    BlobSource: class extends lib.BlobSource {
      constructor(file: File) {
        super(file);
        this.onread = (start, end) => {
          bytes += end - start;
        };
      }
    },
  };
});

it.each([2000, 8000])('bounds Matroska open reads for %i packets', async (count) => {
  const input = new Input({
    source: new BufferSource(await readFile('tests/fixtures/counter-2997fps-ms.mkv')),
    formats: ALL_FORMATS,
  });
  const track = (await input.getPrimaryVideoTrack())!;
  const target = new BufferTarget();
  const output = new Output({ format: new MkvOutputFormat(), target });
  const source = new EncodedVideoPacketSource((await track.getCodec())!);
  output.addVideoTrack(source);
  await output.start();
  const decoderConfig = (await track.getDecoderConfig())!;
  const duration = 1001 / 30000;
  for (let i = 0; i < count; i++) {
    await source.add(
      new EncodedPacket(new Uint8Array(i < 300 ? 8192 : 4096), 'key', 2 + i * duration, duration),
      { decoderConfig },
    );
  }
  await output.finalize();
  input.dispose();
  bytes = 0;
  // Node streams each Blob part as a chunk. Model a file with 64 KiB reads.
  const file = new File(
    Array.from({ length: Math.ceil(target.buffer!.byteLength / 65536) }, (_, i) =>
      target.buffer!.slice(i * 65536, (i + 1) * 65536),
    ),
    'large.mkv',
  );
  const decode = vi.spyOn(InputVideoTrack.prototype, 'canDecode').mockResolvedValue(true);
  try {
    const result = await readSource(file);
    result.input.dispose();
    expect(bytes).toBeGreaterThan(0);
    expect(bytes).toBeLessThan(5_000_000);
    expect(result.info.video?.bitrate).toBe(
      Math.round((file.size * 8) / (result.info.durationSec - 2)),
    );
    expect(result.info.video?.fps).toBeCloseTo(29.97, 2);
  } finally {
    decode.mockRestore();
  }
});
