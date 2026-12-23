import { expect, test, type Page } from '@playwright/test';
import type { ConvertResult, GifResult } from './harness';
import type { AudioExtractSettings } from '../src/core/audioExtract';
import type { Cut } from '../src/core/cuts';
import type { GifSettings } from '../src/core/gifExport';
import type { Settings } from '../src/core/types';

const fixture = new URL('../tests/fixtures/land-1080p30-aac.mp4', import.meta.url).pathname;
const cuts = [
  { start: 0.5, end: 1 },
  { start: 1.5, end: 2 },
];

function ok<T extends ConvertResult | GifResult>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(`${r.error.name}: ${r.error.message}`);
  return r as Extract<T, { ok: true }>;
}

test.describe('cut export', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/e2e/harness.html');
    await page.setInputFiles('#file', fixture);
  });

  test('Shrink joins the kept ranges with video and audio', async ({ page }) => {
    const canAvc = await page.evaluate(() => window.vrHarness.canEncodeVideo('avc', 640, 360));
    test.skip(!canAvc, 'This browser build has no H.264 WebCodecs encoder');
    const settings: Settings = {
      container: 'mp4',
      passthrough: false,
      trim: { start: 0, end: 3 },
      cuts,
      video: { codec: 'avc', width: 640, height: 360, fps: 30, bitrate: 1_000_000 },
      audio: { codec: 'aac', bitrate: 128_000, channels: 2, copy: false },
    };
    const r = ok(await page.evaluate((s) => window.vrHarness.convertToMemory(s), settings));
    expect(Math.abs(r.output.durationSec - 2)).toBeLessThanOrEqual(0.1);
    expect(r.output.video).not.toBeNull();
    expect(r.output.audio).not.toBeNull();
  });

  test('Fade through black darkens the picture at the join only', async ({ page }) => {
    const canAvc = await page.evaluate(() => window.vrHarness.canEncodeVideo('avc', 640, 360));
    test.skip(!canAvc, 'This browser build has no H.264 WebCodecs encoder');
    const settings: Settings = {
      container: 'mp4',
      passthrough: false,
      trim: { start: 0, end: 3 },
      cuts: [{ start: 1, end: 2 }],
      cutFade: 1,
      video: { codec: 'avc', width: 640, height: 360, fps: 30, bitrate: 1_000_000 },
      audio: { codec: 'aac', bitrate: 128_000, channels: 2, copy: false },
    };
    const brightness = async (at: number) => {
      const r = ok(
        await page.evaluate(
          ([s, t]) => window.vrHarness.convertToMemory(s, 'never', true, undefined, t),
          [settings, at] as const,
        ),
      );
      expect(Math.abs(r.output.durationSec - 2)).toBeLessThanOrEqual(0.1);
      return Math.max(...r.pixelSamples!.flat());
    };
    expect(await brightness(0.2)).toBeGreaterThan(120);
    expect(await brightness(1.0)).toBeLessThan(40);
  });

  test('Extract audio exports only the kept duration', async ({ page }) => {
    const settings: AudioExtractSettings = {
      format: 'wav',
      trim: { start: 0, end: 3 },
      cuts,
      bitrate: 128_000,
      channels: 2,
      copy: false,
    };
    const r = ok(
      await page.evaluate((s) => {
        const file = (document.getElementById('file') as HTMLInputElement).files![0]!;
        return window.vrHarness.extractAudio(file, s, 'memory');
      }, settings),
    );
    expect(Math.abs(r.output.durationSec - 2)).toBeLessThanOrEqual(0.05);
  });

  test('GIF samples frames from the kept ranges only', async ({ page }) => {
    const settings: GifSettings = {
      trim: { start: 0, end: 3 },
      cuts,
      size: 320,
      fps: 5,
      loop: 'forever',
      colors: 256,
      compression: 'balanced',
    };
    const r = ok(await page.evaluate((s) => window.vrHarness.exportGif(s), settings));
    expect(r.frames).toBe(10);
  });
});

test.describe('cut boundaries', () => {
  const load = async (page: Page, name: string) => {
    await page.goto('/e2e/harness.html');
    await page.setInputFiles(
      '#file',
      new URL(`../tests/fixtures/${name}`, import.meta.url).pathname,
    );
    const canAvc = await page.evaluate(() => window.vrHarness.canEncodeVideo('avc', 640, 360));
    test.skip(!canAvc, 'This browser build has no H.264 WebCodecs encoder');
    const read = await page.evaluate(() => window.vrHarness.readSource());
    if (!read.ok || !read.info.video) throw new Error('fixture did not read');
    return { fps: read.info.video.fps, end: read.info.durationSec };
  };

  for (const { name, cut, frames, title } of [
    {
      title: '30 fps',
      name: 'counter-30fps-ms.mkv',
      cut: { start: 1, end: 2 },
      frames: [28, 29, 60, 61],
    },
    {
      title: '29.97 fps cut on whole seconds',
      name: 'counter-2997fps-ms.mkv',
      cut: { start: 1, end: 2 },
      frames: [28, 29, 60, 61],
    },
    {
      title: '29.97 fps cut on exact frame times',
      name: 'counter-2997fps-ms.mkv',
      cut: { start: (31 * 1001) / 30000, end: (61 * 1001) / 30000 },
      frames: [29, 30, 61, 62],
    },
  ])
    test(`a cut removes exactly its own frames: ${title}`, async ({ page }) => {
      const { fps, end } = await load(page, name);
      const settings: Settings = {
        container: 'mp4',
        passthrough: false,
        trim: { start: 0, end },
        cuts: [cut],
        video: { codec: 'avc', width: 640, height: 360, fps, bitrate: 1_000_000 },
        audio: null,
      };
      const r = await page.evaluate((s) => window.vrHarness.convertFrameCounters(s, 10), settings);
      if (!r.ok) throw new Error(r.error.message);
      const join = r.counters.findIndex((n) => n > frames[1]!);
      expect(r.counters.slice(join - 2, join + 2)).toEqual(frames);
    });

  test('a held frame that lasts past a cut is shown after it, with or without a fade', async ({
    page,
  }) => {
    // Red to 2 s, one green frame held from 2 to 7 s, then blue.
    const { fps, end } = await load(page, 'held-frame.mp4');
    const greenAt = async (at: number, cut: Cut, cutFade: number) => {
      const settings: Settings = {
        container: 'mp4',
        passthrough: false,
        trim: { start: 0, end },
        cuts: [cut],
        cutFade,
        video: { codec: 'avc', width: 320, height: 180, fps, bitrate: 500_000 },
        audio: null,
      };
      const r = ok(
        await page.evaluate(
          ([s, t]) => window.vrHarness.convertToMemory(s, 'never', true, undefined, t),
          [settings, at] as const,
        ),
      );
      const [red, green, blue] = r.pixelSamples![1]!;
      return green > 180 && red < 80 && blue < 80;
    };
    // The join is at 1.5 s and the green frame lasts to 4.5 s.
    expect(await greenAt(3, { start: 1.5, end: 4 }, 0)).toBe(true);
    expect(await greenAt(3, { start: 1.5, end: 4 }, 1)).toBe(true);
    // The green frame spans this whole cut and lasts to 5 s.
    expect(await greenAt(4, { start: 3, end: 5 }, 1)).toBe(true);
  });
});

test('Cut sections update the kept duration and Reset all clears them', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#file', fixture);
  const kept = page.locator('.trim-kept');
  await expect(kept).toContainText('kept');
  const fullKept = await kept.textContent();
  const section = page.getByRole('region', { name: 'Cut sections' });
  await section.getByRole('button', { name: 'Add cut' }).click();
  const start = section.getByLabel('Cut 1 start', { exact: true });
  const end = section.getByLabel('Cut 1 end', { exact: true });
  await end.fill('2');
  await end.press('Enter');
  await start.fill('1');
  await start.press('Enter');
  await expect(start).toHaveValue('0:01.0');
  await expect(end).toHaveValue('0:02.0');
  await expect(kept).toHaveText(/^0:02\.0 of 0:03\.0 kept$/);
  await expect(page.locator('.trim-cut-mark')).toHaveCount(1);

  await section.getByLabel('Cut transition').selectOption('fade');
  await expect(section.getByLabel('Fade duration')).toHaveValue('0.5');
  await expect(kept).toHaveText(/^0:02\.0 of 0:03\.0 kept$/);
  await page.locator('video').evaluate(async (video: HTMLVideoElement) => {
    video.pause();
    video.currentTime = 0.9;
    await new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }));
  });
  // Half of the 0.5 s fade ends at the 1 s join, so 0.9 s is 60% dark.
  await expect
    .poll(() =>
      page.locator('.live-preview-fade').evaluate((node) => getComputedStyle(node).opacity),
    )
    .toBe('0.6');
  // Inside the cut, before playback skips past it, the picture stays black.
  await page.locator('video').evaluate(async (video: HTMLVideoElement) => {
    video.currentTime = 1.5;
    await new Promise((resolve) => video.addEventListener('seeked', resolve, { once: true }));
  });
  await expect
    .poll(() =>
      page.locator('.live-preview-fade').evaluate((node) => getComputedStyle(node).opacity),
    )
    .toBe('1');

  await page.getByRole('button', { name: 'Reset all' }).first().click();
  await page.getByRole('button', { name: 'Confirm reset' }).click();
  await expect(section.getByLabel('Cut 1 start', { exact: true })).toHaveCount(0);
  await expect(kept).toHaveText(fullKept!);
  await expect(section.getByLabel('Cut transition')).toBeHidden();
});

test('setting a new cut Start past its End carries the cut along', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#file', fixture);
  const section = page.getByRole('region', { name: 'Cut sections' });
  await section.getByRole('button', { name: 'Add cut' }).click();
  const start = section.getByLabel('Cut 1 start', { exact: true });
  await start.fill('0:02');
  await start.press('Enter');
  await expect(start).toHaveValue('0:02.0');
  await expect(section.getByLabel('Cut 1 end', { exact: true })).toHaveValue('0:03.0');
  await expect(start).not.toHaveAttribute('aria-invalid', 'true');
  await expect(section.locator('.trim-error')).toBeHidden();
});
