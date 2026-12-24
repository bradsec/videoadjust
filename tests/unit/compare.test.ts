import { describe, expect, it } from 'vitest';
import type { SourceInfo } from '../../src/core/types';
import { compareLayout, compareByDefault } from '../../src/ui/compare';

const source = (width: number, height: number): SourceInfo => ({
  name: 'clip.mp4',
  sizeBytes: 100,
  durationSec: 2,
  containerMime: 'video/mp4',
  video: {
    codec: 'avc',
    decodable: true,
    displayWidth: width,
    displayHeight: height,
    rotation: 0,
    fps: 30,
    bitrate: 1_000_000,
  },
  audio: null,
});

describe('compareByDefault', () => {
  it('compares up to 1080p on either edge', () => {
    expect(compareByDefault(source(1920, 1080), false)).toBe(true);
    expect(compareByDefault(source(1080, 1920), false)).toBe(true);
  });
  it('starts without comparison above 1080p', () => {
    expect(compareByDefault(source(2560, 1440), false)).toBe(false);
    expect(compareByDefault(source(2160, 3840), false)).toBe(false);
  });
  it('starts without comparison when the preview used a copy', () => {
    expect(compareByDefault(source(1280, 720), true)).toBe(false);
  });
});

describe('compareLayout', () => {
  const src = { width: 640, height: 360 };
  const square = { width: 360, height: 360 };
  for (const rotate of [0, 90, 180, 270] as const)
    for (const flip of [false, true]) {
      it(`aligns square crop at ${rotate} degrees, flip ${flip}`, () => {
        const layout = compareLayout(src, square, { rotate, flip, crop: 'square' }, false);
        const sideways = rotate === 90 || rotate === 270;
        expect(layout.stage).toEqual(sideways ? { width: 360, height: 640 } : src);
        expect(layout.output).toEqual({
          ...square,
          left: sideways ? 0 : 140,
          top: sideways ? 140 : 0,
        });
        expect(layout.transform).toBe(`scaleX(${flip ? -1 : 1}) rotate(${rotate}deg)`);
      });
    }
  it('keeps an offset crop when the output rounds to even dimensions', () => {
    const rect = { left: 20, top: 60, width: 400, height: 266 };
    const layout = compareLayout(
      src,
      { width: 200, height: 132 },
      { rotate: 0, flip: true, crop: 'free', rect },
      false,
    );
    expect(layout.output).toEqual(rect);
  });
  it('extends the frame for fit', () => {
    const layout = compareLayout(src, { width: 640, height: 640 }, undefined, true);
    expect(layout.original.top).toBe(140);
    expect(layout.stage).toEqual({ width: 640, height: 640 });
  });
  it('unites a rotated mirrored crop and a fitted background', () => {
    const layout = compareLayout(
      src,
      { width: 360, height: 180 },
      { rotate: 90, flip: true, crop: 'square' },
      true,
    );
    expect(layout.stage).toEqual({ width: 720, height: 640 });
    expect(layout.output).toEqual({ left: 0, top: 140, width: 720, height: 360 });
    expect(layout.original).toEqual({ left: 40, top: 140, ...src });
  });
});
