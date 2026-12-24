import { expect, test } from '@playwright/test';
import type { GifResult } from './harness';
import type { GifSettings } from '../src/core/gifExport';

const fixture = new URL('../tests/fixtures/crop-bands.mp4', import.meta.url).pathname;

function ok(result: GifResult): Extract<GifResult, { ok: true }> {
  if (!result.ok) throw new Error(`${result.error.name}: ${result.error.message}`);
  return result;
}

test('encodes a cropped GIF with the requested size, frames, and centre colour', async ({
  page,
}) => {
  await page.goto('/e2e/harness.html');
  await page.setInputFiles('#file', fixture);
  const settings: GifSettings = {
    trim: { start: 0, end: 1 },
    size: 320,
    fps: 5,
    loop: 'forever',
    colors: 256,
    compression: 'balanced',
  };
  const result = ok(
    await page.evaluate(
      (value) => window.vrHarness.exportGif(value, { rotate: 0, flip: false, crop: 'square' }),
      settings,
    ),
  );
  expect(result).toMatchObject({ width: 320, height: 320, frames: 5, lastProgress: 1 });
  expect(result.outputBytes).toBeGreaterThan(0);
  expect(result.pixelSamples).toHaveLength(3);
  for (const [red, green, blue] of result.pixelSamples) {
    expect(green).toBeGreaterThan(red + 35);
    expect(green).toBeGreaterThan(blue + 35);
  }
});

test('encodes a GIF when the video starts after the trim start', async ({ page }) => {
  await page.goto('/e2e/harness.html');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/late-video.mp4', import.meta.url).pathname,
  );
  const settings: GifSettings = {
    trim: { start: 0, end: 1 },
    size: 160,
    fps: 10,
    loop: 'forever',
    colors: 64,
    compression: 'quality',
  };
  const result = ok(await page.evaluate((value) => window.vrHarness.exportGif(value), settings));
  expect(result.frames).toBe(10);
  // The first frame of the video stands in until it starts, not a blank picture.
  expect(Math.max(...result.pixelSamples.flat())).toBeGreaterThan(100);
});

test('encodes a boomerang GIF with forward and reverse frames', async ({ page }) => {
  await page.goto('/e2e/harness.html');
  await page.setInputFiles('#file', fixture);
  const settings: GifSettings = {
    trim: { start: 0, end: 1 },
    size: 320,
    fps: 5,
    loop: 'boomerang',
    colors: 256,
    compression: 'balanced',
  };
  const result = ok(await page.evaluate((value) => window.vrHarness.exportGif(value), settings));
  expect(result).toMatchObject({ frames: 8, lastProgress: 1 });
});

// The clip is red until 2 s, then green. The frames between store no changed pixels, so the
// browser must keep the earlier picture under them, and the last one must stay.
test('a play-once GIF plays through to its last frame in the browser', async ({ page }) => {
  await page.goto('/e2e/harness.html');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/held-frame.mp4', import.meta.url).pathname,
  );
  const settings: GifSettings = {
    trim: { start: 1, end: 3 },
    size: 160,
    fps: 5,
    loop: 'once',
    colors: 64,
    compression: 'balanced',
  };
  const result = ok(await page.evaluate((value) => window.vrHarness.exportGif(value), settings));
  expect(result.frames).toBe(10);
  // Sampled from the first frame.
  const [red, green] = result.pixelSamples[0]!;
  expect(red).toBeGreaterThan(200);
  expect(green).toBeLessThan(50);
  await page.evaluate((url) => {
    const image = new Image();
    image.id = 'played';
    image.src = url;
    document.body.append(image);
  }, result.url);
  const image = page.locator('#played');
  const centre = async () => {
    const shot = (await image.screenshot()).toString('base64');
    return page.evaluate(async (data) => {
      const picture = new Image();
      picture.src = `data:image/png;base64,${data}`;
      await picture.decode();
      const context = new OffscreenCanvas(1, 1).getContext('2d')!;
      context.drawImage(picture, -picture.width / 2, -picture.height / 2);
      return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)];
    }, shot);
  };
  const isGreen = async () => {
    const [r, g] = await centre();
    return r! < 50 && g! > 200;
  };
  await expect.poll(isGreen).toBe(true);
  // Longer than the whole clip: a repeating GIF would be red again.
  for (let i = 0; i < 6; i++) {
    await page.waitForTimeout(400);
    expect(await isGreen()).toBe(true);
  }
});

test('GIF tab shows settings and exports an image result', { tag: '@mobile' }, async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    const windowWithPicker = window as unknown as Record<string, unknown>;
    delete windowWithPicker.showSaveFilePicker;
    delete (Window.prototype as unknown as Record<string, unknown>).showSaveFilePicker;
  });
  await page.goto('/');
  await page.setInputFiles('#file', fixture);
  const tab = page.getByRole('tab', { name: 'GIF' });
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
  const panel = page.getByRole('tabpanel');
  await expect(panel.getByRole('button', { name: 'Export GIF' })).toBeVisible();
  await panel.locator('summary').click();
  const size = panel.getByLabel('Size', { exact: true });
  const fps = panel.getByLabel('Frame rate', { exact: true });
  const loop = panel.getByLabel('Loop', { exact: true });
  await expect(size).toBeVisible();
  await expect(fps).toBeVisible();
  await size.selectOption('320');
  await fps.selectOption('5');
  await loop.selectOption('boomerang');
  await expect(loop).toHaveValue('boomerang');
  await expect(panel.locator('.export-sub')).toContainText('8 frames · 5 fps · 0:01.6');
  await panel.getByRole('button', { name: 'Export GIF' }).click();
  const result = page.getByRole('img', { name: /GIF preview/i });
  await expect(result).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole('row', { name: /Duration/ })).toContainText('0:01.6');
  await expect(page.getByRole('link', { name: /Download .*\.gif/i })).toBeVisible();
});

test('GIF preview stays muted and restores the mute state on other tools', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/land-1080p30-aac.mp4', import.meta.url).pathname,
  );
  const video = page.locator('video.preview-video');
  await video.evaluate((player: HTMLVideoElement) => {
    player.volume = 0.37;
    player.muted = false;
  });
  await page.getByRole('tab', { name: 'GIF', exact: true }).click();
  await expect(video).toHaveJSProperty('muted', true);
  await video.evaluate((player: HTMLVideoElement) => {
    player.muted = false;
    player.volume = 0.8;
  });
  await expect(video).toHaveJSProperty('muted', true);
  await page.getByRole('tab', { name: 'Extract audio', exact: true }).click();
  await expect(video).toHaveJSProperty('muted', false);

  await video.evaluate((player: HTMLVideoElement) => {
    player.muted = true;
    player.volume = 0.63;
  });
  await page.getByRole('tab', { name: 'GIF', exact: true }).click();
  await page.getByRole('tab', { name: 'Shrink video', exact: true }).click();
  await expect(video).toHaveJSProperty('muted', true);
});

test(
  'a blocked GIF export says why beside the docked action',
  { tag: '@mobile' },
  async ({ page, isMobile }) => {
    await page.goto('/');
    await page.setInputFiles(
      '#file',
      new URL('../tests/fixtures/long-31s.mp4', import.meta.url).pathname,
    );
    await page.getByRole('tab', { name: 'GIF' }).click();
    const panel = page.getByRole('tabpanel');
    await expect(panel.getByRole('button', { name: 'Export GIF' })).toBeDisabled();
    const warning = panel.locator('.export-warning');
    await expect(warning).toContainText('at most 30 seconds');
    const note = panel.locator('.dock-note');
    if (!isMobile) return;
    await expect(note).toBeVisible();
    await note.getByRole('button', { name: 'See why' }).click();
    await expect(warning).toBeFocused();
    await expect(warning).toBeInViewport();
  },
);

test('the GIF summary fits the inspector and counts its own changes', async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 800 });
  await page.goto('/');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/long-31s.mp4', import.meta.url).pathname,
  );
  await page.getByRole('tab', { name: 'GIF', exact: true }).click();
  const panel = page.getByRole('region', { name: 'GIF summary' });
  await expect(panel.locator('.export-estimate-big')).toHaveText(/^\d+ frames$/);
  for (const width of [1100, 1280, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    const overflow = await page
      .locator('.inspector')
      .evaluate((node) => node.scrollWidth - node.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  }
  const state = panel.locator('.adjust .adjust-state');
  await expect(state).toHaveText('All automatic');
  await panel.locator('summary').click();
  await expect(panel.getByText(/Boomerang plays/)).toBeVisible();
  await panel.getByLabel('Loop', { exact: true }).selectOption('once');
  await expect(state).toHaveText('1 change');
});
