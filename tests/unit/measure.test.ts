import { afterEach, expect, test, vi } from 'vitest';
import { measureFile } from '../../src/core/measure';

afterEach(() => vi.unstubAllGlobals());

test.each(['success', 'error', 'messageerror', 'abort', 'invalid', 'throw'])(
  'terminates after %s',
  async (outcome) => {
    const terminate = vi.fn();
    const controller = new AbortController();
    vi.stubGlobal(
      'Worker',
      class {
        terminate = terminate;
        onmessage!: (event: { data: unknown }) => void;
        onerror!: () => void;
        onmessageerror!: () => void;
        postMessage() {
          switch (outcome) {
            case 'abort':
              controller.abort();
              break;
            case 'error':
              this.onerror();
              break;
            case 'messageerror':
              this.onmessageerror();
              break;
            case 'throw':
              throw new Error('send failed');
            default:
              this.onmessage({
                data:
                  outcome === 'success'
                    ? { video: null, metrics: null, audio: null, other: [] }
                    : null,
              });
          }
        }
      },
    );
    const result = measureFile(new File([], 'test.mkv'), controller.signal);
    if (outcome === 'success')
      await expect(result).resolves.toEqual({ video: null, metrics: null, audio: null, other: [] });
    else await expect(result).rejects.toThrow();
    expect(terminate).toHaveBeenCalledOnce();
  },
);
