import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deriveVideoDiagnostics, readSource, UnsupportedSourceError } from '../../src/core/source';

const mock = vi.hoisted(() => ({
  video: null as null | Record<string, unknown>,
  audio: null as null | Record<string, unknown>,
  otherAudio: [] as Record<string, unknown>[],
  matroska: false,
  dispose: vi.fn(),
}));

vi.mock('mediabunny', async (importOriginal) => ({
  ...(await importOriginal<typeof import('mediabunny')>()),
  Input: class {
    dispose = mock.dispose;
    getPrimaryVideoTrack = async () => mock.video;
    getPrimaryAudioTrack = async () => mock.audio;
    getAudioTracks = async () => [...mock.otherAudio, ...(mock.audio ? [mock.audio] : [])];
    getFormat = async () => (await import('mediabunny'))[mock.matroska ? 'MATROSKA' : 'MP4'];
    getDurationFromMetadata = async () => 3;
    getVideoTracks = async () => [mock.video];
    getFirstTimestamp = async () => 1;
    getMimeType = async () => 'video/mp4';
    computeDuration = async () => 3;
  },
}));

const audio = () => ({
  getCodec: async () => 'aac',
  canDecode: async () => true,
  getNumberOfChannels: async () => 2,
  getSampleRate: async () => 48000,
  computePacketStats: async () => ({ averageBitrate: 128_000 }),
});

beforeEach(() => {
  mock.matroska = false;
  mock.video = null;
  mock.audio = null;
  mock.otherAudio = [];
  mock.dispose.mockClear();
});

describe('readSource', () => {
  it('subtracts every audio track from the Matroska bitrate over the active span', async () => {
    mock.matroska = true;
    const stats = vi.fn(audio().computePacketStats);
    mock.audio = { ...audio(), computePacketStats: stats };
    mock.otherAudio = [{ ...audio(), computePacketStats: stats }];
    mock.video = {
      getCodec: async () => 'avc',
      getCodecParameterString: async () => 'avc1.640028',
      canDecode: async () => true,
      getDisplayWidth: async () => 1920,
      getDisplayHeight: async () => 1080,
      getRotation: async () => 0,
      computePacketStats: async () => ({
        packetCount: 256,
        averagePacketRate: 30,
        averageBitrate: 2e6,
      }),
      computeFrameRateMetrics: async () => ({ underlyingFrameRate: 30 }),
      hasHighDynamicRange: async () => false,
    };
    const { info } = await readSource(new File([new Uint8Array(500_000)], 'clip.mkv'));
    expect(stats.mock.calls).toEqual([[256], [256]]);
    expect(info.video?.bitrate).toBe(1_744_000);
  });

  it('derives VFR and HDR from bounded track probes', async () => {
    const frameMetrics = vi.fn(async () => ({ underlyingFrameRate: null }));
    mock.video = {
      getCodec: async () => 'avc',
      getCodecParameterString: async () => 'avc1.640028',
      canDecode: async () => true,
      getDisplayWidth: async () => 1920,
      getDisplayHeight: async () => 1080,
      getRotation: async () => 0,
      computePacketStats: async () => ({
        packetCount: 256,
        averagePacketRate: 30,
        averageBitrate: 2e6,
      }),
      computeFrameRateMetrics: frameMetrics,
      hasHighDynamicRange: async () => true,
    };
    const result = await readSource(new File([], 'clip.mp4'));
    expect(frameMetrics).toHaveBeenCalledWith({ targetPacketCount: 256 });
    expect(result.info.video).toMatchObject({
      codecString: 'avc1.640028',
      variableFrameRate: true,
      hdr: true,
    });
    expect(deriveVideoDiagnostics({ underlyingFrameRate: 30 }, 256, false)).toEqual({
      variableFrameRate: false,
      hdr: false,
    });
    expect(deriveVideoDiagnostics({ underlyingFrameRate: null }, 2, null)).toEqual({
      variableFrameRate: null,
      hdr: null,
    });
  });

  it('keeps source loading when diagnostics are unavailable', async () => {
    mock.video = {
      getCodec: async () => 'avc',
      getCodecParameterString: async () => 'avc1.640028',
      canDecode: async () => true,
      getDisplayWidth: async () => 1920,
      getDisplayHeight: async () => 1080,
      getRotation: async () => 0,
      computePacketStats: async () => ({
        packetCount: 256,
        averagePacketRate: 30,
        averageBitrate: 2e6,
      }),
      computeFrameRateMetrics: async () => {
        throw new Error('No timestamps');
      },
      hasHighDynamicRange: async () => {
        throw new Error('No colour metadata');
      },
    };
    const result = await readSource(new File([], 'clip.mp4'));
    expect(result.info.video).toMatchObject({ variableFrameRate: null, hdr: null });
  });
  it('rejects an undecodable primary video even when audio decodes', async () => {
    mock.video = {
      getCodec: async () => 'hevc',
      getCodecParameterString: async () => 'hvc1.1.6.L93.B0',
      canDecode: async () => false,
      getDisplayWidth: async () => 1920,
      getDisplayHeight: async () => 1080,
      getRotation: async () => 0,
      computePacketStats: async () => ({ averagePacketRate: 30, averageBitrate: 2e6 }),
      computeFrameRateMetrics: async () => ({ underlyingFrameRate: 30 }),
      hasHighDynamicRange: async () => false,
    };
    mock.audio = audio();
    await expect(readSource(new File([], 'clip.mov'))).rejects.toMatchObject({
      name: 'UnsupportedSourceError',
      codec: 'hevc',
      message: expect.stringContaining('hevc'),
    } satisfies Partial<UnsupportedSourceError>);
    expect(mock.dispose).toHaveBeenCalledOnce();
  });

  it('accepts an audio-only file', async () => {
    mock.audio = audio();
    const result = await readSource(new File([], 'voice.m4a'));
    expect(result.info.video).toBeNull();
    expect(result.info.audio?.codec).toBe('aac');
  });

  it('describes the audio tracks besides the primary one', async () => {
    mock.audio = audio();
    expect((await readSource(new File([], 'one.m4a'))).info.otherAudio).toBeUndefined();
    mock.otherAudio = [{ ...audio(), getCodec: async () => 'dts', canDecode: async () => false }];
    const { info } = await readSource(new File([], 'two.mkv'));
    expect(info.audio?.codec).toBe('aac');
    expect(info.otherAudio).toEqual([{ codec: 'dts', decodable: false, bitrate: 128_000 }]);
  });
});
