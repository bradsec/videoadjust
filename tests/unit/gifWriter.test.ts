import { describe, expect, it } from 'vitest';
import { createDeltaEncoder } from '../../src/core/gifDelta';
import { gifFramePlan } from '../../src/core/gifExport';
import type { GifPalette } from '../../src/core/gifPalette';
import { createGifWriter } from '../../src/core/gifWriter';
import { decodeGif, shownFrames } from './gifDecoder';

const greys = (count: number): GifPalette =>
  Array.from({ length: count }, (_, i) => [i, 255 - i, i >> 1]);

function random(seed = 1) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;
}

function encode(index: Uint8Array, width: number, height: number, palette: GifPalette) {
  const gif = createGifWriter(width, height, 'forever');
  gif.writeFrame({ index, palette, transparentIndex: null }, 100);
  return gif.finish();
}

function expectRoundTrip(index: Uint8Array, width: number, height: number, colors: number) {
  const gif = decodeGif(encode(index, width, height, greys(colors)));
  expect(gif).toMatchObject({ width, height, frames: [{ width, height }] });
  expect(gif.frames[0]!.index).toEqual(index);
  expect(gif.frames[0]!.palette.slice(0, colors)).toEqual(greys(colors));
  return gif.frames[0]!;
}

describe('GIF writer', () => {
  it('writes the exact bytes of a 1x1 GIF', () => {
    const bytes = encode(Uint8Array.of(0), 1, 1, [[9, 8, 7]]);
    // prettier-ignore
    expect([...bytes]).toEqual([
      0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 1, 0, 1, 0, 0, 0, 0,
      0x21, 0xff, 11, 0x4e, 0x45, 0x54, 0x53, 0x43, 0x41, 0x50, 0x45, 0x32, 0x2e, 0x30, 3, 1, 0, 0, 0,
      0x21, 0xf9, 4, 0x04, 10, 0, 0, 0,
      0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x80, 9, 8, 7, 0, 0, 0,
      // Codes 4 (clear), 0 and 5 (end) in 3 bits each.
      2, 2, 0x44, 0x01, 0,
      0x3b,
    ]);
  });

  it.each([
    [1, 1],
    [1, 7],
    [7, 1],
    [2, 2],
    [3, 5],
  ])('round-trips a %ix%i frame', (width, height) => {
    expectRoundTrip(
      Uint8Array.from({ length: width * height }, (_, i) => i % 3),
      width,
      height,
      3,
    );
  });

  // Each length stops the code stream at a different point, so some end as the code size grows.
  it('round-trips every short length of runs and of noise', () => {
    const next = random();
    for (let length = 1; length <= 700; length++) {
      expectRoundTrip(new Uint8Array(length), length, 1, 1);
      expectRoundTrip(
        Uint8Array.from({ length }, () => next() * 4),
        length,
        1,
        4,
      );
    }
  });

  it.each([2, 3, 4, 5, 16, 17, 32, 64, 128, 129, 255, 256])(
    'round-trips noise in %i colours through full string tables',
    (colors) => {
      const next = random(colors);
      const index = Uint8Array.from({ length: 200 * 150 }, () => next() * colors);
      const frame = expectRoundTrip(index, 200, 150, colors);
      const depth = Math.max(1, Math.ceil(Math.log2(colors)));
      expect(frame.palette).toHaveLength(2 ** depth);
      expect(frame.minCodeSize).toBe(Math.max(2, depth));
      if (colors > 4) expect(frame.resets).toBeGreaterThan(0);
    },
  );

  // The run after the noise repeats the newest string at once, at every fill level near full.
  it('round-trips a run that starts as the string table fills', () => {
    const next = random(7);
    const noise = Uint8Array.from({ length: 4300 }, () => next() * 256);
    const resets = new Set<number>();
    for (let length = 3880; length < 4080; length++) {
      resets.add(expectRoundTrip(noise.slice(0, length), length, 1, 256).resets);
      const run = noise.slice(0, length + 40).fill(9, length);
      expectRoundTrip(run, run.length, 1, 256);
    }
    expect([...resets]).toEqual([0, 1]);
  });

  it('round-trips a long single-colour frame in few bytes', () => {
    expectRoundTrip(new Uint8Array(640 * 360), 640, 360, 1);
    expect(encode(new Uint8Array(640 * 360), 640, 360, [[0, 0, 0]]).length).toBeLessThan(1200);
  });

  it('writes the loop extension only for GIFs that repeat', () => {
    const loopCount = (loop: 'forever' | 'once') => {
      const gif = createGifWriter(1, 1, loop);
      gif.writeFrame({ index: Uint8Array.of(0), palette: [[0, 0, 0]], transparentIndex: null }, 50);
      return decodeGif(gif.finish()).loopCount;
    };
    expect(loopCount('forever')).toBe(0);
    expect(loopCount('once')).toBeNull();
  });

  it('writes delays in hundredths of a second, disposal 1 and the transparent index', () => {
    const gif = createGifWriter(2, 1, 'forever');
    const delays = [0, 4, 5, 14, 15, 60, 70, 2570, 30_000];
    delays.forEach((delay, i) =>
      gif.writeFrame(
        { index: Uint8Array.of(0, 1), palette: greys(2), transparentIndex: i % 2 ? 1 : null },
        delay,
      ),
    );
    const { frames } = decodeGif(gif.finish());
    expect(frames.map((frame) => frame.delay)).toEqual([0, 0, 1, 1, 2, 6, 7, 257, 3000]);
    expect(frames.every((frame) => frame.disposal === 1)).toBe(true);
    expect(frames.map((frame) => frame.transparentIndex)).toEqual(
      delays.map((_, i) => (i % 2 ? 1 : null)),
    );
  });

  it.each([64, 128, 256])('shows a Boomerang clip as encoded with %i colours', (colors) => {
    const width = 48;
    const height = 32;
    const clip = (time: number) => {
      const rgba = new Uint8ClampedArray(width * height * 4).fill(255);
      const next = random(3);
      for (let p = 0; p < width * height; p++) {
        const x = p % width;
        const lit = Math.abs(x - time * width) < 6;
        const y = Math.floor(p / width);
        rgba.set(lit ? [255, next() * 99, 0] : [(x >> 3) * 40, (y >> 3) * 60, 50], p * 4);
      }
      return rgba;
    };
    const plan = gifFramePlan({ start: 0, end: 1 }, 5, 'boomerang');
    const encodeFrame = createDeltaEncoder(colors, 0);
    const gif = createGifWriter(width, height, 'forever');
    const sources = plan.timestamps.map(clip);
    sources.forEach((rgba, i) => gif.writeFrame(encodeFrame(rgba), plan.delaysMs[i]!));
    const decoded = decodeGif(gif.finish());
    expect(decoded.frames.map((frame) => frame.delay * 10)).toEqual(plan.delaysMs);
    expect(decoded.frames.slice(1).every((frame) => frame.transparentIndex !== null)).toBe(true);
    shownFrames(decoded).forEach((shown, i) => {
      let worst = 0;
      for (let p = 0; p < width * height; p++)
        for (let c = 0; c < 3; c++)
          worst = Math.max(worst, Math.abs(shown[p * 3 + c]! - sources[i]![p * 4 + c]!));
      expect(worst).toBeLessThan(16);
    });
  });
});
