import { paint } from './gifDelta';
import { quantize } from './gifPalette';

self.onmessage = (
  event: MessageEvent<{
    rgba: Uint8ClampedArray;
    width: number;
    height: number;
    colors: number;
    version: number;
  }>,
) => {
  const { rgba, width, height, colors, version } = event.data;
  // shortcut: delta-frame trails are not simulated; add disposal tracking if previews need them.
  const { index, palette } = quantize(rgba, colors);
  for (let i = 0; i < index.length; i++) paint(rgba, i * 4, palette[index[i]!]!);
  self.postMessage({ rgba, width, height, version }, { transfer: [rgba.buffer] });
};
