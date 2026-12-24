import type { GifPalette } from './gifPalette';

export type GifFrame = { index: Uint8Array; palette: GifPalette; transparentIndex: number | null };

const MAX_CODES = 4096;
const TABLE_BITS = 14;
const TRAILER = 0x3b;

/**
 * Builds a GIF89a file in memory, following the CompuServe GIF89a specification. Every frame
 * carries its own colour table and stays on screen under the next one (disposal method 1).
 */
export function createGifWriter(width: number, height: number, loop: 'forever' | 'once') {
  const parts = [header(width, height, loop)];
  return {
    writeFrame(frame: GifFrame, delayMs: number): void {
      parts.push(encodeFrame(frame, width, height, delayMs));
    },
    finish(): Uint8Array<ArrayBuffer> {
      parts.push(Uint8Array.of(TRAILER));
      const bytes = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
      let at = 0;
      for (const part of parts) {
        bytes.set(part, at);
        at += part.length;
      }
      return bytes;
    },
  };
}

const ascii = (text: string) => Array.from(text, (char) => char.charCodeAt(0));
const uint16 = (value: number) => [value & 0xff, value >> 8];

function header(width: number, height: number, loop: 'forever' | 'once'): Uint8Array {
  return Uint8Array.from([
    ...ascii('GIF89a'),
    ...uint16(width),
    ...uint16(height),
    // No global colour table, background colour or pixel aspect ratio.
    ...[0, 0, 0],
    // Without this Netscape extension a GIF plays once; a count of 0 repeats forever.
    ...(loop === 'forever' ? [0x21, 0xff, 11, ...ascii('NETSCAPE2.0'), 3, 1, 0, 0, 0] : []),
  ]);
}

function encodeFrame(
  { index, palette, transparentIndex }: GifFrame,
  width: number,
  height: number,
  delayMs: number,
): Uint8Array {
  // Colour tables hold a power of two from 2 to 256 colours; unused entries stay black.
  const depth = Math.max(1, 32 - Math.clz32(palette.length - 1));
  const table = new Uint8Array(3 << depth);
  palette.forEach((colour, i) => table.set(colour, i * 3));
  const prefix = [
    // Graphic control extension: disposal 1, transparency flag, delay in hundredths of a second.
    ...[0x21, 0xf9, 4, (1 << 2) | (transparentIndex === null ? 0 : 1)],
    ...uint16(Math.round(delayMs / 10)),
    ...[transparentIndex ?? 0, 0],
    // Image descriptor: the whole canvas, with a local colour table.
    ...[0x2c, 0, 0, 0, 0, ...uint16(width), ...uint16(height), 0x80 | (depth - 1)],
    ...table,
  ];
  // Worst case: a 12-bit code per pixel plus clear codes, and a length byte per 255 bytes.
  const out = new Uint8Array(prefix.length + Math.ceil(index.length * 1.52) + 64);
  out.set(prefix);
  return out.slice(0, writeImageData(index, Math.max(2, depth), out, prefix.length));
}

/**
 * Variable-width LZW as in appendix F of the GIF89a specification (Welch, "A Technique for
 * High-Performance Data Compression", 1984). Returns the offset after the block terminator.
 */
function writeImageData(
  index: Uint8Array,
  minCodeSize: number,
  out: Uint8Array,
  at: number,
): number {
  const clearCode = 1 << minCodeSize;
  // Open-addressed hash from (code of the string so far, next index) to the longer string's code.
  const keys = new Int32Array(1 << TABLE_BITS).fill(-1);
  const codes = new Uint16Array(1 << TABLE_BITS);
  let nextCode = clearCode + 2;
  let codeSize = minCodeSize + 1;
  let bits = 0;
  let bitCount = 0;

  out[at++] = minCodeSize;
  let block = at++;
  const writeByte = (byte: number) => {
    if (at - block > 255) {
      out[block] = 255;
      block = at++;
    }
    out[at++] = byte;
  };
  const writeCode = (code: number) => {
    bits |= code << bitCount;
    bitCount += codeSize;
    while (bitCount >= 8) {
      writeByte(bits & 0xff);
      bits >>= 8;
      bitCount -= 8;
    }
  };
  // The decoder adds one string per code, so both sides widen codes at the same point.
  const widen = () => {
    if (nextCode === 1 << codeSize && codeSize < 12) codeSize++;
  };

  writeCode(clearCode);
  let current = index[0]!;
  for (let p = 1; p < index.length; p++) {
    const key = (current << 8) | index[p]!;
    let slot = Math.imul(key, 0x9e3779b1) >>> (32 - TABLE_BITS);
    while (keys[slot] !== key && keys[slot] !== -1) slot = (slot + 1) & (keys.length - 1);
    if (keys[slot] === key) {
      current = codes[slot]!;
      continue;
    }
    writeCode(current);
    current = index[p]!;
    if (nextCode === MAX_CODES) {
      writeCode(clearCode);
      keys.fill(-1);
      nextCode = clearCode + 2;
      codeSize = minCodeSize + 1;
    } else {
      widen();
      keys[slot] = key;
      codes[slot] = nextCode++;
    }
  }
  writeCode(current);
  widen();
  writeCode(clearCode + 1);
  if (bitCount) writeByte(bits);
  out[block] = at - block - 1;
  out[at++] = 0;
  return at;
}
