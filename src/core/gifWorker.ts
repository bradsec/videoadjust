import { createDeltaEncoder } from './gifDelta';
import { createGifWriter, type GifFrame } from './gifWriter';

let gif: ReturnType<typeof createGifWriter> | undefined;
let encode: ((rgba: Uint8ClampedArray) => GifFrame) | undefined;

self.onmessage = (
  event: MessageEvent<
    | {
        type: 'frame';
        rgba: Uint8ClampedArray;
        width: number;
        height: number;
        colors: number;
        threshold: number | null;
        delay: number;
        repeat: number;
      }
    | { type: 'finish' }
  >,
) => {
  try {
    if (event.data.type === 'finish') {
      if (!gif) throw new Error('A GIF needs at least one frame.');
      const bytes = gif.finish();
      self.postMessage({ type: 'done', bytes }, { transfer: [bytes.buffer] });
      return;
    }
    const { rgba, width, height, colors, threshold, delay, repeat } = event.data;
    encode ??= createDeltaEncoder(colors, threshold);
    gif ??= createGifWriter(width, height, repeat < 0 ? 'once' : 'forever');
    gif.writeFrame(encode(rgba), delay);
    self.postMessage({ type: 'frame' });
  } catch (error) {
    self.postMessage({
      type: 'error',
      message: error instanceof Error ? error.message : String(error),
    });
  }
};
