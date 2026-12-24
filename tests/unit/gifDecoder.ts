/**
 * A strict GIF89a reader for the tests, written from the specification and sharing no code with
 * the encoder. It throws on anything the specification does not allow the app to write.
 */
export type DecodedFrame = {
  width: number;
  height: number;
  palette: [number, number, number][];
  index: Uint8Array;
  delay: number;
  disposal: number;
  transparentIndex: number | null;
  minCodeSize: number;
  /** Clear codes after the first, each of which restarts a full string table. */
  resets: number;
};

function check(ok: boolean, message: string): asserts ok {
  if (!ok) throw new Error(`Invalid GIF: ${message}`);
}

export function decodeGif(bytes: Uint8Array) {
  let at = 0;
  const byte = () => {
    check(at < bytes.length, 'file ends early');
    return bytes[at++]!;
  };
  const uint16 = () => byte() + byte() * 256;
  const text = (length: number) =>
    Array.from({ length }, () => String.fromCharCode(byte())).join('');
  const subBlocks = () => {
    const data: number[] = [];
    for (let length = byte(); length > 0; length = byte())
      for (let i = 0; i < length; i++) data.push(byte());
    return data;
  };
  const colourTable = (packed: number) =>
    Array.from({ length: 2 ** ((packed & 7) + 1) }, (): [number, number, number] => [
      byte(),
      byte(),
      byte(),
    ]);

  check(text(6) === 'GIF89a', 'signature');
  const width = uint16();
  const height = uint16();
  const screen = byte();
  at += 2;
  const globalTable = screen & 0x80 ? colourTable(screen) : null;
  const frames: DecodedFrame[] = [];
  let loopCount: number | null = null;
  let control: Pick<DecodedFrame, 'delay' | 'disposal' | 'transparentIndex'> | null = null;
  for (;;) {
    const block = byte();
    if (block === 0x3b) break;
    if (block === 0x21) {
      const label = byte();
      if (label === 0xf9) {
        check(byte() === 4, 'graphic control size');
        const packed = byte();
        const delay = uint16();
        const transparent = byte();
        check(byte() === 0, 'graphic control terminator');
        check((packed & 0xe0) === 0, 'reserved graphic control bits');
        control = {
          delay,
          disposal: (packed >> 2) & 7,
          transparentIndex: packed & 1 ? transparent : null,
        };
      } else {
        check(label === 0xff && byte() === 11, 'extension');
        check(text(11) === 'NETSCAPE2.0', 'application');
        check(frames.length === 0, 'loop extension after a frame');
        const data = subBlocks();
        check(data.length === 3 && data[0] === 1, 'loop extension data');
        loopCount = data[1]! + data[2]! * 256;
      }
      continue;
    }
    check(block === 0x2c, `block ${block}`);
    check(uint16() === 0 && uint16() === 0, 'frame offset');
    const frameWidth = uint16();
    const frameHeight = uint16();
    check(frameWidth <= width && frameHeight <= height, 'frame larger than the screen');
    const packed = byte();
    check((packed & 0x58) === 0, 'interlace or reserved bits');
    const palette = packed & 0x80 ? colourTable(packed) : globalTable;
    check(palette !== null, 'no colour table');
    check(control !== null, 'no graphic control');
    const minCodeSize = byte();
    check(minCodeSize >= 2 && minCodeSize <= 8, 'minimum code size');
    const { index, resets } = unpack(subBlocks(), minCodeSize, frameWidth * frameHeight);
    check(
      index.every((i) => i < palette.length),
      'index outside the colour table',
    );
    frames.push({
      width: frameWidth,
      height: frameHeight,
      palette,
      index,
      minCodeSize,
      resets,
      ...control,
    });
    control = null;
  }
  check(at === bytes.length, 'data after the trailer');
  return { width, height, loopCount, frames };
}

function unpack(data: number[], minCodeSize: number, pixels: number) {
  const clear = 2 ** minCodeSize;
  const literals = Array.from({ length: clear + 2 }, (_, i) => (i < clear ? [i] : []));
  let strings = [...literals];
  let codeSize = minCodeSize + 1;
  let bit = 0;
  const read = () => {
    let code = 0;
    for (let i = 0; i < codeSize; i++, bit++) {
      check(bit < data.length * 8, 'image data ends early');
      code += ((data[bit >> 3]! >> (bit & 7)) & 1) * 2 ** i;
    }
    return code;
  };
  const index: number[] = [];
  let previous: number[] | null = null;
  let resets = -1;
  check(read() === clear, 'image data does not start with a clear code');
  bit = 0;
  for (;;) {
    const code = read();
    if (code === clear) {
      strings = [...literals];
      codeSize = minCodeSize + 1;
      previous = null;
      resets++;
      continue;
    }
    if (code === clear + 1) break;
    check(code < strings.length || (code === strings.length && previous !== null), 'LZW code');
    const string: number[] = strings[code] ?? [...previous!, previous![0]!];
    if (previous && strings.length < 4096) {
      strings.push([...previous, string[0]!]);
      if (strings.length === 2 ** codeSize && codeSize < 12) codeSize++;
    }
    for (const value of string) index.push(value);
    previous = string;
  }
  check(Math.ceil(bit / 8) === data.length, 'bytes after the end code');
  check(index.length === pixels, `${index.length} pixels instead of ${pixels}`);
  return { index: Uint8Array.from(index), resets };
}

/** The RGB image on screen after each frame, keeping earlier pixels under transparent ones. */
export function shownFrames({ frames }: ReturnType<typeof decodeGif>): Uint8Array[] {
  const screen = new Uint8Array(frames[0]!.index.length * 3);
  return frames.map(({ index, palette, transparentIndex }) => {
    index.forEach((value, p) => {
      if (value !== transparentIndex) screen.set(palette[value]!, p * 3);
    });
    return screen.slice();
  });
}
