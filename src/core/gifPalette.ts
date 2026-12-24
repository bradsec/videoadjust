export type GifPalette = number[][];

// Pixels are grouped into cells of 5 red, 6 green and 5 blue bits before clustering, so colours
// this close share one palette entry.
const CELLS = 1 << 16;
// Lloyd passes after the splits. More passes cost time and barely lower the error.
const REFINE_PASSES = 3;

/** Occupied cells: the RGB grid position, mean colour and pixel count of each. */
type Cells = { grid: Uint8Array; mean: Float64Array; count: Float64Array };
/** A run of cells in the split order, with its best split and how much error that removes. */
type Box = { start: number; end: number; gain: number; axis: number; cut: number };

/**
 * Picks up to `maxColors` colours for the image and maps every pixel to one of them. Alpha is
 * ignored.
 */
export function quantize(
  rgba: Uint8ClampedArray,
  maxColors: number,
): { index: Uint8Array; palette: GifPalette } {
  const pixels = rgba.length / 4;
  const cellAt = new Int32Array(CELLS).fill(-1);
  const cellOf = new Uint16Array(pixels);
  const limit = Math.min(pixels, CELLS);
  const mean = new Float64Array(limit * 3);
  const count = new Float64Array(limit);
  const grid = new Uint8Array(limit * 3);
  let total = 0;
  for (let p = 0, o = 0; p < pixels; p++, o += 4) {
    const r = rgba[o]!;
    const g = rgba[o + 1]!;
    const b = rgba[o + 2]!;
    const key = ((r >> 3) << 11) | ((g >> 2) << 5) | (b >> 3);
    let cell = cellAt[key]!;
    if (cell < 0) {
      cell = cellAt[key] = total++;
      grid[cell * 3] = r >> 3;
      grid[cell * 3 + 1] = g >> 2;
      grid[cell * 3 + 2] = b >> 3;
    }
    cellOf[p] = cell;
    count[cell]!++;
    mean[cell * 3]! += r;
    mean[cell * 3 + 1]! += g;
    mean[cell * 3 + 2]! += b;
  }
  for (let i = 0; i < total * 3; i++) mean[i]! /= count[(i / 3) | 0]!;

  const cells = { grid, mean, count: count.subarray(0, total) };
  const { centres, nearest } = refine(cells, splitCells(cells, maxColors));
  const palette: GifPalette = [];
  for (let c = 0; c < centres.length; c += 3)
    palette.push(Array.from(centres.subarray(c, c + 3), Math.round));
  const index = new Uint8Array(pixels);
  for (let p = 0; p < pixels; p++) index[p] = nearest[cellOf[p]!]!;
  return { index, palette };
}

/**
 * Splits the box whose best cut removes the most squared error until there are `maxColors`
 * boxes: the variance criterion of Wu, "Efficient Statistical Computations for Optimal Color
 * Quantization" (Graphics Gems II, 1991). Returns the box number of each cell.
 */
function splitCells(cells: Cells, maxColors: number): { boxOf: Uint8Array; boxes: number } {
  const { grid, count } = cells;
  const order = Uint32Array.from(count, (_, i) => i);
  const boxes = [bestCut(cells, order, 0, order.length)];
  while (boxes.length < maxColors) {
    const box = boxes.reduce((a, b) => (b.gain > a.gain ? b : a));
    if (box.gain <= 0) break;
    let left = box.start;
    for (let i = box.start; i < box.end; i++) {
      const cell = order[i]!;
      if (grid[cell * 3 + box.axis]! > box.cut) continue;
      order[i] = order[left]!;
      order[left++] = cell;
    }
    boxes[boxes.indexOf(box)] = bestCut(cells, order, box.start, left);
    boxes.push(bestCut(cells, order, left, box.end));
  }
  const boxOf = new Uint8Array(count.length);
  boxes.forEach((box, b) => {
    for (let i = box.start; i < box.end; i++) boxOf[order[i]!] = b;
  });
  return { boxOf, boxes: boxes.length };
}

// Weight and colour sums for each of up to 64 grid steps along each axis.
const steps = new Float64Array(3 * 64 * 4);

function bestCut({ grid, mean, count }: Cells, order: Uint32Array, start: number, end: number) {
  const best: Box = { start, end, gain: 0, axis: 0, cut: 0 };
  if (end - start < 2) return best;
  steps.fill(0);
  let n = 0;
  let r = 0;
  let g = 0;
  let b = 0;
  const top = [0, 0, 0];
  for (let i = start; i < end; i++) {
    const cell = order[i]!;
    // The square root keeps large, slightly noisy areas from taking most of the palette, which
    // costs file size and starves small details.
    const weight = Math.sqrt(count[cell]!);
    const cr = mean[cell * 3]! * weight;
    const cg = mean[cell * 3 + 1]! * weight;
    const cb = mean[cell * 3 + 2]! * weight;
    n += weight;
    r += cr;
    g += cg;
    b += cb;
    for (let axis = 0; axis < 3; axis++) {
      const step = grid[cell * 3 + axis]!;
      if (step > top[axis]!) top[axis] = step;
      const s = (axis * 64 + step) * 4;
      steps[s]! += weight;
      steps[s + 1]! += cr;
      steps[s + 2]! += cg;
      steps[s + 3]! += cb;
    }
  }
  const whole = (r * r + g * g + b * b) / n;
  for (let axis = 0; axis < 3; axis++) {
    let ln = 0;
    let lr = 0;
    let lg = 0;
    let lb = 0;
    for (let cut = 0; cut < top[axis]!; cut++) {
      const s = (axis * 64 + cut) * 4;
      if (!steps[s]) continue;
      ln += steps[s]!;
      lr += steps[s + 1]!;
      lg += steps[s + 2]!;
      lb += steps[s + 3]!;
      const gain =
        (lr * lr + lg * lg + lb * lb) / ln +
        ((r - lr) ** 2 + (g - lg) ** 2 + (b - lb) ** 2) / (n - ln) -
        whole;
      if (gain > best.gain) Object.assign(best, { gain, axis, cut });
    }
  }
  return best;
}

/**
 * Moves each colour to the mean of its cells and each cell to its nearest colour, in turn:
 * Lloyd, "Least Squares Quantization in PCM" (1982).
 */
function refine(
  { mean, count }: Cells,
  { boxOf: nearest, boxes: colours }: ReturnType<typeof splitCells>,
) {
  const centres = new Float64Array(colours * 3);
  for (let pass = 0; pass <= REFINE_PASSES; pass++) {
    const sums = new Float64Array(colours * 4);
    for (let cell = 0; cell < count.length; cell++) {
      const s = nearest[cell]! * 4;
      const weight = count[cell]!;
      sums[s]! += weight;
      sums[s + 1]! += mean[cell * 3]! * weight;
      sums[s + 2]! += mean[cell * 3 + 1]! * weight;
      sums[s + 3]! += mean[cell * 3 + 2]! * weight;
    }
    // A colour that lost all its cells stays where it was.
    for (let c = 0; c < colours; c++)
      if (sums[c * 4])
        for (let i = 0; i < 3; i++) centres[c * 3 + i] = sums[c * 4 + i + 1]! / sums[c * 4]!;
    if (pass === REFINE_PASSES) break;
    for (let cell = 0; cell < count.length; cell++) {
      const r = mean[cell * 3]!;
      const g = mean[cell * 3 + 1]!;
      const b = mean[cell * 3 + 2]!;
      let closest = Infinity;
      for (let c = 0; c < colours; c++) {
        const dr = centres[c * 3]! - r;
        const dg = centres[c * 3 + 1]! - g;
        const db = centres[c * 3 + 2]! - b;
        const distance = dr * dr + dg * dg + db * db;
        if (distance < closest) {
          closest = distance;
          nearest[cell] = c;
        }
      }
    }
  }
  return { centres, nearest };
}
