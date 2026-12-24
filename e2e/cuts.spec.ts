import { expect, test, type Locator, type Page } from '@playwright/test';
import type { ConvertResult, GifResult } from './harness';
import type { AudioExtractSettings } from '../src/core/audioExtract';
import type { Cut } from '../src/core/cuts';
import type { GifSettings } from '../src/core/gifExport';
import type { Settings } from '../src/core/types';

const fixture = new URL('../tests/fixtures/land-1080p30-aac.mp4', import.meta.url).pathname;
const longFixture = new URL('../tests/fixtures/long-31s.mp4', import.meta.url).pathname;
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

async function openCuts(page: Page, file = fixture) {
  await page.goto('/');
  await page.setInputFiles('#file', file);
  const section = page.getByRole('region', { name: 'Cut sections' });
  await expect(section).toBeVisible();
  await expect
    .poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.readyState))
    .toBeGreaterThan(1);
  return section;
}
async function seek(page: Page, time: number) {
  await page.locator('video').evaluate(async (video: HTMLVideoElement, at) => {
    const seeked = new Promise((resolve) =>
      video.addEventListener('seeked', resolve, { once: true }),
    );
    video.currentTime = at;
    await seeked;
  }, time);
}
async function addCut(page: Page, section: Locator, row: number, start: string, end: string) {
  await seek(page, Number(start));
  await section.getByRole('button', { name: 'Add cut' }).click();
  const field = section.getByLabel(`Cut ${row} end`, { exact: true });
  await field.fill(end);
  await field.press('Enter');
}
const videoState = (page: Page) =>
  page.locator('video').evaluate((video: HTMLVideoElement) => ({
    paused: video.paused,
    seeking: video.seeking,
    time: Math.round(video.currentTime * 1000) / 1000,
  }));

test('an edit that would leave no footage is refused with a reason', async ({ page }) => {
  const section = await openCuts(page);
  await addCut(page, section, 1, '1', '2');
  const kept = page.locator('.trim-kept');
  await expect(kept).toHaveText('0:02.0 of 0:03.0 kept');
  const start = section.getByLabel('Cut 1 start', { exact: true });
  await start.fill('0');
  await start.press('Enter');
  await expect(kept).toHaveText('0:01.0 of 0:03.0 kept');
  const end = section.getByLabel('Cut 1 end', { exact: true });
  await end.fill('3');
  await end.press('Enter');
  await expect(section.locator('.trim-error')).toContainText('no footage');
  await expect(end).toHaveAccessibleDescription(/no footage/);
  await expect(kept).toHaveText('0:01.0 of 0:03.0 kept');
  await end.press('Escape');
  await expect(end).toHaveValue('0:02.0');
  await expect(section.locator('.trim-error')).toBeHidden();

  const trimEnd = page.getByLabel('Trim end', { exact: true });
  await trimEnd.fill('2');
  await trimEnd.press('Enter');
  await expect(trimEnd).toHaveAttribute('aria-invalid', 'true');
  await expect(kept).toHaveText('0:01.0 of 0:03.0 kept');
});

test('leaving a time field without editing it keeps the exact time', async ({ page }) => {
  const section = await openCuts(page);
  await seek(page, 0.567);
  await page.getByRole('button', { name: 'Set start to playhead' }).click();
  const handle = page.getByRole('slider', { name: 'Start', exact: true });
  await expect(handle).toHaveAttribute('aria-valuenow', /^0\.56/);
  const trimmed = (await handle.getAttribute('aria-valuenow'))!;
  await page.getByLabel('Trim start', { exact: true }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Trim start', { exact: true })).not.toBeFocused();
  await expect(handle).toHaveAttribute('aria-valuenow', trimmed);

  await seek(page, 1.234);
  await section.getByRole('button', { name: 'Add cut' }).click();
  const mark = page.locator('.trim-cut-mark');
  const before = (await mark.getAttribute('style'))!;
  await section.getByLabel('Cut 1 start', { exact: true }).focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(mark).toHaveAttribute('style', before);
});

test('editing cuts keeps focus and the first click', async ({ page }) => {
  const section = await openCuts(page);
  await addCut(page, section, 1, '0.2', '0.6');
  await addCut(page, section, 2, '1.5', '2');
  const end = section.getByLabel('Cut 1 end', { exact: true });
  await end.fill('0.7');
  await end.press('Enter');
  await expect(end).toHaveValue('0:00.7');
  await expect(end).toBeFocused();
  // Moving a row past another one keeps focus on the field being edited.
  const start = section.getByLabel('Cut 1 start', { exact: true });
  await start.fill('2.2');
  await start.press('Enter');
  await expect(section.getByLabel('Cut 2 start', { exact: true })).toBeFocused();
  await expect(section.getByLabel('Cut 2 start', { exact: true })).toHaveValue('0:02.2');

  await section.getByLabel('Cut 2 end', { exact: true }).fill('2.6');
  await section.getByRole('button', { name: 'Remove cut 1' }).click({ delay: 120 });
  await expect(section.locator('.cut-row')).toHaveCount(1);
  await expect(section.getByLabel('Cut 1 end', { exact: true })).toHaveValue('0:02.6');

  await section.getByRole('button', { name: 'Remove cut 1' }).focus();
  await page.keyboard.press('Enter');
  await expect(section.locator('.cut-row')).toHaveCount(0);
  await expect(section.getByRole('button', { name: 'Add cut' })).toBeFocused();
});

test('Add cut inside a cut extends it, then says when there is no room', async ({ page }) => {
  const section = await openCuts(page);
  const add = section.getByRole('button', { name: 'Add cut' });
  const kept = page.locator('.trim-kept');
  await add.click();
  await expect(kept).toHaveText('0:02.0 of 0:03.0 kept');
  await add.click();
  await expect(kept).toHaveText('0:01.0 of 0:03.0 kept');
  await expect(section.locator('.cut-row')).toHaveCount(1);
  await add.click();
  await expect(page.locator('.toast')).toContainText('No room for a cut');
  await expect(kept).toHaveText('0:01.0 of 0:03.0 kept');
  await expect(add).toBeEnabled();
});

test('the cut limit counts visible cuts and is stated', async ({ page }) => {
  const section = await openCuts(page, longFixture);
  const add = section.getByRole('button', { name: 'Add cut' });
  const limit = section.getByText('20 cuts maximum');
  for (let i = 0; i < 20; i++) {
    await expect(limit).toBeHidden();
    await expect(add).toBeEnabled();
    await seek(page, i * 1.5 + 0.1);
    await add.click();
    await expect(section.locator('.cut-row')).toHaveCount(i + 1);
  }
  await expect(add).toBeDisabled();
  await expect(limit).toBeVisible();
  // Cuts hidden by the trim still count, because they return when it widens.
  const trimEnd = page.getByLabel('Trim end', { exact: true });
  await trimEnd.fill('10');
  await trimEnd.press('Enter');
  await expect(section.locator('.cut-row')).toHaveCount(7);
  await expect(add).toBeDisabled();
  await expect(limit).toBeVisible();
});

test('cuts that merge count and are removed as one', async ({ page }) => {
  const section = await openCuts(page, longFixture);
  const add = section.getByRole('button', { name: 'Add cut' });
  for (let i = 0; i < 21; i++) await add.click();
  await expect(section.locator('.cut-row')).toHaveCount(1);
  await expect(section.getByLabel('Cut 1 end', { exact: true })).toHaveValue('0:21.0');
  await expect(add).toBeEnabled();
  await section.getByRole('button', { name: 'Remove cut 1' }).click();
  await expect(section.locator('.cut-row')).toHaveCount(0);
  await expect(page.locator('.trim-kept')).toHaveText('0:31.0 of 0:31.0 kept');
});

test('Before cut pauses one second ahead of the join and Play skips the cut', async ({
  page,
  browserName,
}) => {
  const section = await openCuts(page);
  await addCut(page, section, 1, '1.5', '2');
  await section.getByLabel('Cut transition').selectOption('fade');
  await page.locator('video').evaluate((video: HTMLVideoElement) => {
    video.muted = true;
    return video.play();
  });
  // WebKit on Linux can resume by itself when paused during a seek, so let the skip finish.
  await expect.poll(() => videoState(page)).toMatchObject({ paused: false, seeking: false });
  // Playwright's WebKit on Linux drops about one in ten seeks made right after a pause, so only
  // Chromium checks the jump during playback.
  if (browserName === 'webkit') {
    await page.locator('video').evaluate((video: HTMLVideoElement) => video.pause());
    await page.waitForTimeout(500);
  }
  const before = section.getByRole('button', { name: 'Before cut 1' });
  await before.focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 0.5 });
  await expect(before).toBeFocused();
  await expect(page.locator('.trim-kept')).toHaveText('0:02.5 of 0:03.0 kept');
  const inside = await page.locator('video').evaluate(async (video: HTMLVideoElement) => {
    let deepest = 0;
    await video.play();
    while (video.currentTime < 2 && video.currentTime >= 0.4) {
      deepest = Math.max(deepest, video.currentTime);
      await new Promise(requestAnimationFrame);
    }
    video.pause();
    return { deepest, landed: video.currentTime };
  });
  // Playback leaves the cut on the first timeupdate, which fires at least every 250 ms.
  expect(inside.deepest).toBeLessThan(1.9);
  expect(inside.landed).toBeGreaterThanOrEqual(1.99);
});

test(
  'Before cut stops after the previous cut and rows fit the screen',
  { tag: '@mobile' },
  async ({ page }) => {
    const section = await openCuts(page);
    await addCut(page, section, 1, '0.2', '0.6');
    await addCut(page, section, 2, '0.9', '1.3');
    const row = section.locator('.cut-row').nth(1);
    await row.getByRole('button', { name: 'Before cut 2' }).click();
    await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 0.6 });
    for (const control of [
      row.getByLabel('Cut 2 start', { exact: true }),
      row.getByLabel('Cut 2 end', { exact: true }),
      row.getByRole('button', { name: 'Remove cut 2' }),
    ])
      await expect(control).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  },
);

test('Before cut follows merging, trimming and Reset all', { tag: '@mobile' }, async ({ page }) => {
  const section = await openCuts(page);
  await addCut(page, section, 1, '1', '1.4');
  await addCut(page, section, 2, '1.6', '2');
  const before = section.getByRole('button', { name: /^Before cut/ });
  await expect(before).toHaveCount(2);
  const start = section.getByLabel('Cut 2 start', { exact: true });
  await start.fill('1.4');
  await start.press('Enter');
  await expect(before).toHaveCount(1);
  const trimStart = page.getByLabel('Trim start', { exact: true });
  await trimStart.fill('1');
  await trimStart.press('Enter');
  await expect(before).toHaveCount(0);
  await trimStart.fill('0.5');
  await trimStart.press('Enter');
  await expect(before).toHaveCount(1);
  await before.click();
  await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 0.5 });
  await page.getByRole('button', { name: 'Reset all' }).first().click();
  await page.getByRole('button', { name: 'Confirm reset' }).click();
  await expect(before).toHaveCount(0);
});

test('a cut of exactly 0.1 seconds keeps both typed times', async ({ page }) => {
  const section = await openCuts(page);
  const start = section.getByLabel('Cut 1 start', { exact: true });
  const end = section.getByLabel('Cut 1 end', { exact: true });
  await section.getByRole('button', { name: 'Add cut' }).click();
  await start.fill('0.2');
  await start.press('Enter');
  await end.fill('0.3');
  await end.press('Enter');
  await expect(start).toHaveValue('0:00.2');
  await expect(end).toHaveValue('0:00.3');
  // The other order: widen the end, then bring the start back to 0.1 seconds before it.
  await end.fill('0.8');
  await end.press('Enter');
  await start.fill('0.7');
  await start.press('Enter');
  await expect(start).toHaveValue('0:00.7');
  await expect(end).toHaveValue('0:00.8');
});
