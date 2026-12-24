import { describe, expect, it } from 'vitest';
import { quantize } from '../../src/core/gifPalette';

type Colour = [number, number, number];

function image(pixels: number, colour: (p: number) => Colour): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(pixels * 4).fill(255);
  for (let p = 0; p < pixels; p++) rgba.set(colour(p), p * 4);
  return rgba;
}

/** Mean squared error per channel. */
function error(rgba: Uint8ClampedArray, { index, palette }: ReturnType<typeof quantize>): number {
  let sum = 0;
  index.forEach((slot, p) =>
    palette[slot]!.forEach((value, c) => (sum += (value - rgba[p * 4 + c]!) ** 2)),
  );
  return sum / index.length / 3;
}

describe('GIF palette', () => {
  it('keeps a single colour, including a single pixel', () => {
    for (const pixels of [1, 64])
      expect(
        quantize(
          image(pixels, () => [12, 200, 77]),
          64,
        ),
      ).toEqual({
        index: new Uint8Array(pixels),
        palette: [[12, 200, 77]],
      });
  });

  it('uses only as many entries as there are colours', () => {
    const rgba = image(400, (p) => [(p % 5) * 60, 0, 255]);
    const out = quantize(rgba, 256);
    expect(out.palette).toHaveLength(5);
    expect(error(rgba, out)).toBe(0);
  });

  it('keeps 256 colours exactly when they are far enough apart', () => {
    const rgba = image(4096, (p) => [(p & 15) * 17, ((p >> 4) & 15) * 17, 90]);
    const out = quantize(rgba, 256);
    expect(out.palette).toHaveLength(256);
    expect(error(rgba, out)).toBe(0);
  });

  it('averages colours that differ too little to see', () => {
    const out = quantize(
      image(64, (p) => (p % 2 ? [7, 3, 7] : [0, 0, 0])),
      64,
    );
    expect(out.palette).toEqual([[4, 2, 4]]);
  });

  it('keeps small details beside a large area of slight noise', () => {
    const details: Colour[] = [
      [255, 0, 0],
      [0, 255, 0],
      [0, 0, 255],
      [255, 255, 0],
      [0, 255, 255],
    ];
    const rgba = image(10_000, (p) => details[p - 5000] ?? [80 + (p % 32), 80 + (p % 31), 90]);
    const out = quantize(rgba, 8);
    expect(details.map((_, i) => out.palette[out.index[5000 + i]!])).toEqual(details);
  });

  it.each([32, 63, 64, 128, 255, 256])('limits a gradient to %i colours', (colors) => {
    const rgba = image(128 * 128, (p) => [(p % 128) * 2, (p >> 7) * 2, 128]);
    const out = quantize(rgba, colors);
    expect(out.palette).toHaveLength(colors);
    expect(out.palette.flat().every((v) => Number.isInteger(v) && v >= 0 && v <= 255)).toBe(true);
    expect(Math.max(...out.index)).toBeLessThan(colors);
    // An even grid of square cells has an error of 2 * (256 / sqrt(colors))^2 / 12 / 3, and one
    // of 2:1 cells, the best that repeated halving gives for 32 and 128, a quarter more.
    expect(error(rgba, out)).toBeLessThan(((256 * 256) / colors / 18) * 1.3);
  });

  it('spreads noise over the whole palette', () => {
    let seed = 1;
    const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
    const rgba = image(20_000, () => [random(), random(), random()]);
    const out = quantize(rgba, 256);
    expect(new Set(out.index).size).toBe(256);
    expect(error(rgba, out)).toBeLessThan(170);
  });

  it('ignores alpha', () => {
    const rgba = image(16, (p) => [p * 16, 0, 0]);
    const clear = rgba.map((value, i) => (i % 4 === 3 ? 0 : value));
    expect(quantize(clear, 64)).toEqual(quantize(rgba, 64));
  });
});
