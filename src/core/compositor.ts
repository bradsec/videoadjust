import { paintFit, type FitGeometry, type FitSettings } from './fit';
import { createStyleRenderer, hasStyleEffects } from './style';
import type { Settings } from './types';

type Context = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export function createCompositor(style: Settings['style'], warning?: string) {
  let canvas: OffscreenCanvas | undefined;
  let renderer: ReturnType<typeof createStyleRenderer> | undefined;
  let dropped = false;
  return {
    get styleDropped() {
      return dropped;
    },
    destroy() {
      renderer?.destroy();
    },
    async draw(
      content: Context,
      frame: {
        canvas: HTMLCanvasElement | OffscreenCanvas;
        time: number;
        width: number;
        height: number;
        fit?: { geometry: FitGeometry; settings: FitSettings; target: () => Context };
        level: number;
        overlay: CanvasImageSource | null | (() => Promise<CanvasImageSource | null>);
        captions?: (time: number) => Promise<CanvasImageSource | null>;
      },
    ) {
      if (style && hasStyleEffects(style) && !dropped) {
        try {
          canvas ??= new OffscreenCanvas(frame.width, frame.height);
          renderer ??= createStyleRenderer(canvas);
          renderer.draw(frame.canvas, frame.width, frame.height, frame.time, style);
          content.drawImage(canvas, 0, 0);
        } catch (error) {
          if (!warning) throw error;
          dropped = true;
          console.warn(warning, error);
        }
      }
      const target = frame.fit?.target() ?? content;
      if (frame.fit) paintFit(target, frame.canvas, frame.fit.geometry, frame.fit.settings);
      // Fade the picture through black at cuts; overlays and captions stay on top.
      if (frame.level < 1) {
        target.fillStyle = `rgba(0, 0, 0, ${1 - frame.level})`;
        target.fillRect(
          0,
          0,
          frame.fit?.geometry.width ?? frame.width,
          frame.fit?.geometry.height ?? frame.height,
        );
      }
      const layer = typeof frame.overlay === 'function' ? await frame.overlay() : frame.overlay;
      if (layer) target.drawImage(layer, 0, 0);
      const captions = await frame.captions?.(frame.time);
      if (captions) target.drawImage(captions, 0, 0);
      return target;
    },
  };
}
