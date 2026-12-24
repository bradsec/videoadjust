import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { expect, test, vi } from 'vitest';

test('network navigation keeps precached HTML for offline use', async () => {
  const request = new Request('https://videoadjust.test/index.html');
  const html = new Map([[request.url, new Response('precached version')]]);
  const cache = {
    match: async (key: Request | string) => html.get(typeof key === 'string' ? key : key.url),
    put: async (key: Request, response: Response) => {
      html.set(key.url, response);
    },
  };
  const fetch = vi.fn().mockResolvedValue(new Response('new deploy'));
  const navigate = runInNewContext(
    `${readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')}\nnetworkFirst`,
    {
      self: { registration: { scope: 'https://videoadjust.test/' }, addEventListener: () => {} },
      caches: { open: async () => cache },
      fetch,
      URL,
      setTimeout: () => {},
    },
  ) as (request: Request) => Promise<Response>;

  expect(await (await navigate(request)).text()).toBe('new deploy');
  fetch.mockRejectedValue(new Error('offline'));
  expect(await (await navigate(request)).text()).toBe('precached version');
});

test.each([false, true])(
  'install preserves the old cache on failure (HTML fallback: %s)',
  async (html) => {
    const scope = 'https://videoadjust.test/';
    const asset = './assets/main-Abcd1234.js';
    const response = new Response('old', {
      headers: { 'Content-Type': html ? 'text/html; charset=utf-8' : 'text/javascript' },
    });
    const previous = { match: vi.fn(async () => response) };
    const fetch = vi.fn(async () => response);
    const cache = {
      put: vi.fn(),
      addAll: vi.fn<(requests: Request[]) => Promise<void>>().mockImplementation(async () => {
        if (!html) throw new Error('offline');
      }),
    };
    const caches = {
      keys: async () => ['videoadjust-old'],
      open: async (name: string) => (name === 'videoadjust-old' ? previous : cache),
      delete: vi.fn(),
    };
    const skipWaiting = vi.fn();
    let install!: (event: { waitUntil: (pending: Promise<void>) => void }) => void;
    runInNewContext(
      readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
        .replace(
          '__VA_PRECACHE__',
          [asset, './index.html', './assets/main-original.js'].join('\\n'),
        )
        .replace('__VA_HASHED__', asset),
      {
        self: {
          registration: { scope },
          skipWaiting,
          addEventListener: (name: string, listener: typeof install) => {
            if (name === 'install') install = listener;
          },
        },
        caches,
        fetch,
        URL,
        Request,
      },
    );
    let pending!: Promise<void>;
    install({
      waitUntil: (p) => {
        pending = p;
      },
    });
    await expect(pending).rejects.toThrow(html ? 'HTML' : 'offline');
    expect(skipWaiting).not.toHaveBeenCalled();
    expect(caches.delete).not.toHaveBeenCalled();
    if (html) {
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(cache.put).not.toHaveBeenCalled();
      return;
    }
    expect(cache.addAll.mock.calls[0]![0].map((r) => r.url)).toEqual([
      scope + 'index.html',
      scope + 'assets/main-original.js',
    ]);
    expect(cache.put).toHaveBeenCalledTimes(1);
  },
);
