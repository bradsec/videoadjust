import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import type { Capabilities } from '../src/core/types';

const fixture = (name: string) => new URL(`../tests/fixtures/${name}`, import.meta.url).pathname;

test('works offline after the first visit and converts a fixture', async ({ page, context }) => {
  test.setTimeout(90_000);
  // Memory sink: Playwright cannot drive the native save dialog.
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
  });
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  // Reload so the worker controls the page, which is what an owner's second visit looks like.
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect(page.getByRole('button', { name: 'Choose video' })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Choose video' })).toBeVisible();

  await page.setInputFiles('#file', fixture('land-1080p30-aac.mp4'));
  const card = page.getByRole('region', { name: 'Export summary' });
  await expect(card).toBeVisible();
  const caps = JSON.parse((await page.locator('html').getAttribute('data-caps'))!) as Capabilities;
  test.skip(
    !Object.values(caps.video).some(Boolean),
    'This browser has no WebCodecs video encoder',
  );
  const reencode = page.getByRole('checkbox', { name: 'Re-encode anyway' });
  if (await reencode.isVisible()) await reencode.check();
  await card.getByRole('button', { name: /^Export/ }).click();
  await expect(page.locator('.verdict .figure')).toBeVisible({ timeout: 60_000 });
});

test('extracts MP3 offline from the precached encoder chunk', async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
  });
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  await expect(page.getByRole('button', { name: 'Choose video' })).toBeVisible();

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Choose video' })).toBeVisible();

  await page.setInputFiles('#file', fixture('land-1080p30-aac.mp4'));
  await page.getByRole('tab', { name: 'Extract audio' }).click();
  const panel = page.getByRole('region', { name: 'Audio summary' });
  await expect(panel.locator('h2')).toContainText('MP3');
  await panel.getByRole('button', { name: 'Extract audio' }).click();
  await expect(page.locator('.verdict')).toContainText('is ready to save or share', {
    timeout: 60_000,
  });
  await expect(page.locator('.stats').locator('tbody tr', { hasText: 'Codec' })).toContainText(
    'MP3',
  );
});

test('precache list covers the build and excludes the e2e harness', async ({ request }) => {
  const sw = await (await request.get('/sw.js')).text();
  expect(sw).not.toContain('__VA_');
  expect(sw).not.toContain('harness');
  expect(sw).toContain('index.html');
  for (const crawlerOnly of ['robots.txt', 'sitemap.xml', 'og-image.png'])
    expect(sw).not.toContain(crawlerOnly);
  expect(sw).toContain("cache: 'no-cache'");
  expect(sw).toMatch(/assets\/(?:index|main)-[\w-]+\.js/);
  expect(sw).toMatch(/assets\/measureWorker-[\w-]+\.js/);
  expect(sw).toMatch(/aac-encoder[\w-]*\.js/);
  expect(sw).toMatch(/mp3-encoder[\w-]*\.js/);
});

test('offline navigation uses the current cache only, never an older version', async ({
  page,
  context,
}) => {
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  // An older version's cache sorts first in caches.match, so a lookup across caches would hit it.
  await page.evaluate(async () => {
    const stale = await caches.open('videoadjust-0.0.0-old');
    const body = () =>
      new Response('<!doctype html><title>STALE</title>', {
        headers: { 'content-type': 'text/html' },
      });
    for (const url of ['./', './index.html', location.href])
      await stale.put(new URL(url, location.href).href, body());
    const names = await caches.keys();
    // Put the stale cache first in creation order by recreating the current ones after it.
    for (const name of names.filter((n) => n !== 'videoadjust-0.0.0-old')) {
      const cache = await caches.open(name);
      const entries = await cache.keys();
      const saved = await Promise.all(entries.map(async (r) => [r, await cache.match(r)] as const));
      await caches.delete(name);
      const fresh = await caches.open(name);
      for (const [r, res] of saved) await fresh.put(r, res!);
    }
  });
  await context.setOffline(true);
  await page.reload();
  await expect(page).not.toHaveTitle('STALE');
  await expect(page.getByRole('button', { name: 'Choose video' })).toBeVisible();
});

test('activation deletes caches left by the old videoresize and videomate names', async ({
  page,
}) => {
  // Runs before the page registers the worker; install precaches the whole build, so the
  // legacy caches exist well before activate.
  await page.addInitScript(() => {
    void caches.open('videoresize-1.0.0');
    void caches.open('videomate-1.0.0');
  });
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await expect
    .poll(() =>
      page.evaluate(async () =>
        (await caches.keys()).some(
          (k) => k.startsWith('videoresize-') || k.startsWith('videomate-'),
        ),
      ),
    )
    .toBe(false);
  expect(
    await page.evaluate(async () =>
      (await caches.keys()).some((k) => k.startsWith('videoadjust-')),
    ),
  ).toBe(true);
});

// WebKit lost most of the cache here when a retried install wrote entries at the same time.
test('an update that failed once and is retried still works offline', async ({ page, context }) => {
  const dist = new URL('../dist/', import.meta.url);
  const types: Record<string, string> = {
    html: 'text/html',
    js: 'text/javascript',
    css: 'text/css',
  };
  let version = '';
  let failing = false;
  const server = createServer((request, response) => {
    void (async () => {
      const path = request.url === '/' ? 'index.html' : request.url!.slice(1);
      try {
        if (failing && path.includes('mp3-encoder')) throw new Error('offline');
        let body = await readFile(new URL(path, dist));
        if (path === 'sw.js')
          body = Buffer.from(body.toString().replace(/const VERSION = '/, `$&${version}`));
        const type = types[path.split('.').at(-1)!] ?? 'application/octet-stream';
        response.writeHead(200, { 'content-type': type }).end(body);
      } catch {
        response.writeHead(503).end();
      }
    })();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const update = () =>
    page.evaluate(async () => {
      const registration = (await navigator.serviceWorker.getRegistration())!;
      await registration.update().catch(() => {});
      const worker = registration.installing ?? registration.waiting;
      while (worker && worker.state !== 'activated' && worker.state !== 'redundant')
        await new Promise((resolve) => (worker.onstatechange = resolve));
      return worker?.state ?? 'redundant';
    });
  const entries = () =>
    page.evaluate(async () => {
      const names = (await caches.keys()).filter((name) => name.startsWith('videoadjust-'));
      return (await (await caches.open(names.at(-1)!)).keys()).length;
    });
  try {
    await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
    await page.evaluate(() => navigator.serviceWorker.ready);
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    const complete = await entries();
    // Empty the first cache so that the update downloads every file.
    await page.evaluate(async () => {
      const cache = await caches.open((await caches.keys())[0]!);
      for (const request of await cache.keys())
        if (request.url.includes('/assets/')) await cache.delete(request);
    });
    version = 'next-';
    failing = true;
    expect(await update()).toBe('redundant');
    failing = false;
    expect(await update()).toBe('activated');
    expect(await entries()).toBe(complete);
    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('button', { name: 'Choose video' })).toBeVisible();
  } finally {
    server.closeAllConnections();
    server.close();
  }
});
