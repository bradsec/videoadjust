import { describe, expect, it } from 'vitest';
import type { AudioExtractSettings } from '../../src/core/audioExtract';
import type { Settings, SourceInfo } from '../../src/core/types';
import { describeAudioWritten, describeWritten } from '../../src/ui/exportDescription';

const trim = { start: 0, end: 3 };
const cuts = [{ start: 1, end: 2 }];
const source: SourceInfo = {
  name: 'clip.mp4',
  sizeBytes: 500_000,
  durationSec: 3,
  containerMime: 'video/mp4',
  video: null,
  audio: { codec: 'aac', decodable: true, channels: 2, sampleRate: 44_100, bitrate: 96_000 },
};
const wav: AudioExtractSettings = {
  format: 'wav',
  trim,
  channels: 2,
  bitrate: 128_000,
  copy: false,
};

describe('audio description of a file that cannot be read back', () => {
  it('uses the mixer rate when tracks are mixed or sections are cut', () => {
    const mix = { original: { include: true, volumeDb: 3 } };
    for (const settings of [
      { ...wav, cuts },
      { ...wav, mix },
    ])
      expect(describeAudioWritten('a.wav', 1, settings, source).audio).toMatchObject({
        sampleRate: 48_000,
        bitrate: 1_536_000,
      });
    expect(describeAudioWritten('a.wav', 1, wav, source).audio).toMatchObject({
      sampleRate: 44_100,
      bitrate: 1_411_200,
    });
  });

  it('describes re-encoded video audio, not the copied source, when sections are cut', () => {
    const settings: Settings = {
      container: 'mp4',
      passthrough: true,
      trim,
      cuts,
      video: null,
      audio: { codec: 'aac', bitrate: 128_000, channels: 2, copy: true },
    };
    expect(describeWritten('a.mp4', 1, settings, source, 'video/mp4').audio).toMatchObject({
      sampleRate: 48_000,
      bitrate: 128_000,
    });
    expect(
      describeWritten('a.mp4', 1, { ...settings, cuts: undefined }, source, 'video/mp4').audio,
    ).toBe(source.audio);
  });
});
