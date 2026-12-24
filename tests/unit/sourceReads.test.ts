import { expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import {
  ALL_FORMATS,
  AttachedFile,
  EncodedAudioPacketSource,
  InputAudioTrack,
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
    const exact = ((count + 300) * 4096 * 8) / (count * duration);
    expect(Math.abs(result.info.video!.bitrate! / exact - 1)).toBeLessThan(0.05);
    expect(result.info.video?.fps).toBeCloseTo(29.97, 2);
  } finally {
    decode.mockRestore();
  }
});

it.each([
  'silent opening',
  'still opening',
  '30 then 60',
  'long audio',
  'attachment',
  'truncated',
  'unindexed',
])('matches full packet stats for %s', async (scenario) => {
  const input = new Input({
    source: new BufferSource(await readFile('tests/fixtures/vp9-opus.webm')),
    formats: ALL_FORMATS,
  });
  const video = new EncodedVideoPacketSource('vp9');
  const audio = new EncodedAudioPacketSource('opus');
  const target = new BufferTarget();
  let cut = 0;
  const output = new Output({
    target,
    format: new MkvOutputFormat({
      appendOnly: scenario === 'unindexed',
      onCluster: (_, position, time) => {
        if (time >= 30 && !cut) cut = position;
      },
    }),
  });
  output.addVideoTrack(video);
  output.addAudioTrack(audio);
  if (scenario === 'attachment')
    output.setMetadataTags({
      raw: { font: new AttachedFile(new Uint8Array(2000000), 'font/ttf', 'file.ttf') },
    });
  await output.start();
  const v = { decoderConfig: (await (await input.getPrimaryVideoTrack())!.getDecoderConfig())! };
  const a = { decoderConfig: (await (await input.getPrimaryAudioTrack())!.getDecoderConfig())! };
  await Promise.all([
    (async () => {
      for (let sec = 0; sec < 80; sec++) {
        const fps =
          scenario === 'still opening' && sec < 20
            ? 1
            : scenario === '30 then 60' && sec >= 48
              ? 60
              : 30;
        for (let i = 0; i < fps; i++)
          await video.add(
            new EncodedPacket(
              new Uint8Array(scenario === 'unindexed' && sec < 4 ? 5000 : 500),
              'key',
              sec + i / fps,
              1 / fps,
            ),
            v,
          );
      }
      video.close();
    })(),
    (async () => {
      for (let i = 0; i < (scenario === 'long audio' ? 8000 : 4000); i++)
        await audio.add(
          new EncodedPacket(
            new Uint8Array(scenario === 'silent opening' && i < 500 ? 3 : 300),
            'key',
            i / 50,
            0.02,
          ),
          a,
        );
      audio.close();
    })(),
  ]);
  await output.finalize();
  input.dispose();
  const file = new File(
    [scenario === 'truncated' ? target.buffer!.slice(0, cut) : target.buffer!],
    'test.mkv',
  );
  const vd = vi.spyOn(InputVideoTrack.prototype, 'canDecode').mockResolvedValue(true);
  const ad = vi.spyOn(InputAudioTrack.prototype, 'canDecode').mockResolvedValue(true);
  try {
    const { info, input: probe } = await readSource(file);
    const exactVideo = await (await probe.getPrimaryVideoTrack())!.computePacketStats();
    const exactAudio = await (await probe.getPrimaryAudioTrack())!.computePacketStats();
    expect(info.durationSec).toBe(await probe.computeDuration());
    probe.dispose();
    expect(info.video?.fps).toBeCloseTo(exactVideo.averagePacketRate, 3);
    expect(Math.abs(info.audio!.bitrate! / exactAudio.averageBitrate - 1)).toBeLessThan(0.05);
    expect(Math.abs(info.video!.bitrate! / exactVideo.averageBitrate - 1)).toBeLessThan(0.05);
  } finally {
    vd.mockRestore();
    ad.mockRestore();
  }
});
