import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { ALL_FORMATS, BufferSource, Input } from 'mediabunny';
import type { Capabilities } from '../src/core/types';

const fixture = (name: string) => new URL(`../tests/fixtures/${name}`, import.meta.url).pathname;

/** Remove the save picker so the app keeps the output in memory, as on iOS Safari and Firefox. */
async function forceMemorySink(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    delete w.showSaveFilePicker;
    delete (Window.prototype as unknown as Record<string, unknown>).showSaveFilePicker;
  });
}

/**
 * Stand in for the save picker with a counting WritableStream, since Playwright cannot drive
 * the native dialog. `pickerCancels` rejects the picker the way a dismissed dialog does.
 */
async function fakeSavePicker(
  page: Page,
  opts: { pickerCancels?: boolean; holdWrites?: boolean } = {},
) {
  await page.addInitScript((options) => {
    const calls = { picker: 0, close: 0, abort: 0, bytes: 0 };
    (window as unknown as { vrSink: typeof calls }).vrSink = calls;
    (window as unknown as { showSaveFilePicker: () => Promise<unknown> }).showSaveFilePicker =
      async () => {
        calls.picker++;
        if (options.pickerCancels)
          throw new DOMException('The user aborted a request.', 'AbortError');
        return {
          createWritable: async () =>
            new WritableStream<{ data: Uint8Array }>({
              write(chunk) {
                calls.bytes += chunk.data.byteLength;
                if (options.holdWrites) {
                  options.holdWrites = false;
                  return new Promise<void>((resolve) => {
                    (window as unknown as { vrReleaseWrite: () => void }).vrReleaseWrite = resolve;
                  });
                }
              },
              close() {
                calls.close++;
              },
              abort() {
                calls.abort++;
              },
            }),
        };
      };
  }, opts);
}

/**
 * Real encoders land on either side of a low source bitrate depending on the engine, so a
 * re-encode at the source bitrate is not reliably bigger. This multiplies the bitrate every
 * VideoEncoder is configured with, at the WebCodecs boundary, so the output is reliably
 * larger than the source without a test hook in the app.
 */
async function inflateEncoderBitrate(page: Page, factor: number) {
  await page.addInitScript((f) => {
    if (typeof VideoEncoder === 'undefined') return;
    const configure = VideoEncoder.prototype.configure;
    VideoEncoder.prototype.configure = function (config: VideoEncoderConfig) {
      return configure.call(
        this,
        config.bitrate ? { ...config, bitrate: Math.round(config.bitrate * f) } : config,
      );
    };
  }, factor);
}

async function axeClean(page: Page) {
  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);
}

const sinkCalls = (page: Page) =>
  page.evaluate(() => (window as unknown as { vrSink: Record<string, number> }).vrSink);

async function open(page: Page, name: string) {
  await page.goto('/');
  await page.setInputFiles('#file', fixture(name));
  const card = page.getByRole('region', { name: 'Export summary' });
  await expect(card).toBeVisible();
  const caps = JSON.parse((await page.locator('html').getAttribute('data-caps'))!) as Capabilities;
  test.skip(
    !Object.values(caps.video).some(Boolean),
    'This browser has no WebCodecs video encoder',
  );
  return card;
}

async function reencode(page: Page) {
  const box = page.getByRole('checkbox', { name: 'Re-encode anyway' });
  if (await box.isVisible()) await box.check();
}

const exportButton = (page: Page) =>
  page.getByRole('region', { name: 'Export summary' }).getByRole('button', { name: /^Export/ });

test('exports 1080p30 to a result with the reduction and two videos to compare', async ({
  page,
  baseURL,
}) => {
  test.setTimeout(90_000);
  if (!baseURL) throw new Error('Playwright baseURL is required');
  const crossOriginRequests: string[] = [];
  const origin = new URL(baseURL).origin;
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== origin) crossOriginRequests.push(request.url());
  });
  await forceMemorySink(page);
  const card = await open(page, 'land-1080p30-aac.mp4');
  await reencode(page);
  // The fixture is already near the floor of what encoders can hit at 1080p, so the test
  // asks for a clearly smaller file: 480p, the lowest quality and 64 kbps audio.
  await card.locator('summary').click();
  await card.getByLabel('Resolution', { exact: true }).selectOption('854');
  await card.getByLabel('Quality', { exact: true }).evaluate((node) => {
    const slider = node as HTMLInputElement;
    slider.value = slider.min;
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await card.getByLabel('Audio bitrate', { exact: true }).selectOption('64000');
  await exportButton(page).click();
  const figure = page.locator('.verdict .figure');
  await expect(figure).toContainText(/\d+% smaller/, { timeout: 60_000 });
  await expect(page.locator('.stats')).toContainText('Reduction');
  await expect(page.locator('.stats tr.total')).toContainText('% smaller');
  await expect(
    page.getByRole('link', { name: /Download land-1080p30-aac-small\.mp4/ }),
  ).toHaveAttribute('download', 'land-1080p30-aac-small.mp4');

  const videos = page.locator('.compare-stage video');
  await expect(videos).toHaveCount(2);
  await expect(videos.nth(0)).toBeVisible();
  await expect(videos.nth(1)).toBeVisible();

  const knob = page.getByRole('slider', { name: 'Wipe position' });
  await expect(knob).toHaveAttribute('aria-valuenow', '50');
  await knob.focus();
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(knob).toHaveAttribute('aria-valuenow', '40');
  await expect(videos.nth(1)).toHaveCSS('clip-path', 'inset(0px 0px 0px 40%)');
  await page.keyboard.press('End');
  await expect(knob).toHaveAttribute('aria-valuenow', '100');

  const frameMode = page.getByRole('button', { name: 'Frame', exact: true });
  await frameMode.click();
  await expect(frameMode).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeHidden();
  const newTime = () => videos.nth(1).evaluate((v) => (v as HTMLVideoElement).currentTime);
  await expect
    .poll(() => videos.nth(1).evaluate((v) => (v as HTMLVideoElement).readyState))
    .toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Next frame' }).click();
  await page.getByRole('button', { name: 'Next frame' }).click();
  await expect.poll(newTime).toBeCloseTo(2 / 30, 2);
  await page.getByRole('button', { name: 'Previous frame' }).click();
  await expect.poll(newTime).toBeCloseTo(1 / 30, 2);

  const axe = await new AxeBuilder({ page }).analyze();
  expect(axe.violations).toEqual([]);

  // A short drop screen must not inherit the long result page's scroll position.
  await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
  await page.getByRole('button', { name: 'Start over' }).click();
  await page.getByRole('button', { name: 'Discard and start over' }).click();
  await expect(page.getByRole('button', { name: 'Choose video' })).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBe(0);
  expect(crossOriginRequests).toEqual([]);
});

test('shows the new video alone with a note when the original cannot play here', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await forceMemorySink(page);
  // Stands in for e.g. HEVC on Chromium: the browser reports no player for the original.
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.canPlayType = () => '';
  });
  const card = await open(page, 'land-1080p30-aac.mp4');
  await reencode(page);
  await card.locator('summary').click();
  await card.getByLabel('Resolution', { exact: true }).selectOption('854');
  await exportButton(page).click();
  await expect(page.getByText('This browser cannot play the original for comparison')).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator('.compare-stage video:visible')).toHaveCount(1);
  await expect(page.getByRole('slider', { name: 'Wipe position' })).toBeHidden();
  await expect(page.locator('.compare-new')).toHaveCSS('clip-path', 'none');
  await expect(page.locator('.stats thead')).toContainText('Original');
  await expect(page.locator('.stats tbody')).toContainText('1920x1080');
});

test('a 4K source starts with the new video alone until Compare with original', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await forceMemorySink(page);
  await open(page, 'land-4k60-aac.mp4');
  await exportButton(page).click();
  const compareOn = page.getByRole('button', { name: 'Compare with original' });
  await expect(compareOn).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.compare-note')).toContainText('Comparison is off');
  await expect(page.locator('.compare-stage video:visible')).toHaveCount(1);
  await expect(page.locator('.compare-video').first()).not.toHaveAttribute('src');
  await expect(page.getByRole('slider', { name: 'Wipe position' })).toBeHidden();
  await expect(page.locator('.compare-new')).toHaveCSS('clip-path', 'none');
  await compareOn.click();
  await expect(compareOn).toBeHidden();
  await expect(page.locator('.compare-note')).toBeHidden();
  await expect(page.locator('.compare-stage video:visible')).toHaveCount(2);
  await expect(page.locator('.compare-video').first()).toHaveAttribute('src', /^blob:/);
  await expect(page.getByRole('slider', { name: 'Wipe position' })).toBeVisible();
  await expect(page.locator('.compare-new')).toHaveCSS('clip-path', /inset/);
});

test('an output that is not smaller says so and offers Make it smaller', async ({ page }) => {
  test.setTimeout(90_000);
  await forceMemorySink(page);
  await inflateEncoderBitrate(page, 10);
  const card = await open(page, 'small-h264-lowbitrate.mp4');
  await reencode(page);
  await card.locator('summary').click();
  // Highest quality the slider allows: the source's own bitrate.
  await card.getByLabel('Quality', { exact: true }).evaluate((node) => {
    const slider = node as HTMLInputElement;
    slider.value = slider.max;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await exportButton(page).click();
  await expect(page.getByText('The new file is not smaller than the original')).toBeVisible({
    timeout: 60_000,
  });
  await expect(page.locator('.verdict .figure')).toContainText('not smaller');
  const smaller = page.getByRole('button', { name: 'Make it smaller' });
  await expect(smaller).toHaveClass(/is-suggested/);

  // 640x360 has no smaller size step, so quality goes down instead and the notice says so.
  await smaller.click();
  await expect(page.getByRole('region', { name: 'Export summary' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('quality is lowered to 75% of auto');
});

test('Cancel returns to prepare with settings kept and discards the partial file', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await fakeSavePicker(page, { holdWrites: true });
  const card = await open(page, 'land-4k60-aac.mp4');
  await card.locator('summary').click();
  await card.getByLabel('Resolution', { exact: true }).selectOption('1280');
  await exportButton(page).click();
  const cancel = page.getByRole('button', { name: 'Cancel export' });
  // Hold the first file write until Cancel lands, regardless of encoder speed.
  await expect
    .poll(async () => (await sinkCalls(page)).bytes, { timeout: 60_000 })
    .toBeGreaterThan(0);
  await expect(cancel).toBeVisible();
  await cancel.click();
  await page.evaluate(() => (window as unknown as { vrReleaseWrite: () => void }).vrReleaseWrite());
  await expect(page.getByRole('region', { name: 'Export summary' })).toBeVisible();
  await expect(page.getByRole('alert')).toContainText('A new file may be left empty');
  await page.getByRole('region', { name: 'Export summary' }).locator('summary').click();
  await expect(page.getByLabel('Resolution', { exact: true })).toHaveValue('1280');
  await expect.poll(() => sinkCalls(page)).toMatchObject({ picker: 1, abort: 1, close: 0 });
});

test('a file-stream export closes the file once and skips playback compare', async ({ page }) => {
  test.setTimeout(90_000);
  await fakeSavePicker(page);
  await open(page, 'land-1080p30-aac.mp4');
  await reencode(page);
  await exportButton(page).click();
  await expect(page.locator('.verdict')).toContainText('is saved where you chose', {
    timeout: 60_000,
  });
  await expect(page.locator('.compare-skipped')).toBeVisible();
  await expect(page.locator('.compare-stage video')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Download/ })).toHaveCount(0);
  const calls = await sinkCalls(page);
  expect(calls).toMatchObject({ picker: 1, abort: 0, close: 1 });
  expect(calls.bytes).toBeGreaterThan(0);
});

test('a cancelled save picker returns to prepare without a notice', async ({ page }) => {
  await fakeSavePicker(page, { pickerCancels: true });
  await open(page, 'land-1080p30-aac.mp4');
  await reencode(page);
  await exportButton(page).click();
  await expect.poll(async () => (await sinkCalls(page)).picker).toBe(1);
  await expect(page.getByRole('region', { name: 'Export summary' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

async function extractAudio(page: Page, name: string, format?: RegExp) {
  await page.goto('/');
  await page.setInputFiles('#file', fixture(name));
  await page.getByRole('tab', { name: 'Extract audio' }).click();
  const panel = page.getByRole('region', { name: 'Audio summary' });
  if (format) {
    await panel.locator('summary').click();
    await panel.getByRole('radio', { name: format }).check();
  }
  await panel.getByRole('button', { name: 'Extract audio' }).click();
}

async function extractAudioToMemory(page: Page, name: string, format?: RegExp) {
  test.setTimeout(90_000);
  await forceMemorySink(page);
  await extractAudio(page, name, format);
  await expect(page.locator('.verdict')).toContainText('is ready to save or share', {
    timeout: 60_000,
  });
}

test('an MP3 extract shows the audio result with a working player', async ({ page, baseURL }) => {
  if (!baseURL) throw new Error('Playwright baseURL is required');
  const crossOriginRequests: string[] = [];
  const origin = new URL(baseURL).origin;
  page.on('request', (request) => {
    if (new URL(request.url()).origin !== origin) crossOriginRequests.push(request.url());
  });
  await extractAudioToMemory(page, 'land-1080p30-aac.mp4');

  const stats = page.locator('.stats');
  await expect(stats).toContainText('Audio file');
  await expect(stats).toContainText('Original video');
  await expect(stats.locator('tbody tr', { hasText: 'Codec' })).toContainText('MP3');
  await expect(page.getByRole('link', { name: /Download/ })).toHaveAttribute(
    'download',
    /-audio\.mp3$/,
  );
  await expect(page.getByRole('button', { name: 'Lower bitrate' })).toBeVisible();

  const audio = page.locator('audio');
  await expect(audio).toHaveCount(1);
  // Measured in Node: a second media element in the page fails to load on a busy WebKit.
  const sourceSpan = await new Input({
    source: new BufferSource(readFileSync(fixture('land-1080p30-aac.mp4'))),
    formats: ALL_FORMATS,
  }).computeDuration();
  await expect
    .poll(() => audio.evaluate((a) => (a as HTMLAudioElement).duration))
    .toBeCloseTo(sourceSpan, 0);
  const duration = await audio.evaluate((a) => (a as HTMLAudioElement).duration);
  expect(Math.abs(duration - sourceSpan)).toBeLessThan(0.1);

  const play = page.getByRole('button', { name: 'Play', exact: true });
  await play.click();
  const pause = page.getByRole('button', { name: 'Pause', exact: true });
  await expect(pause).toBeVisible();
  await pause.click();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toBeVisible();

  const scrub = page.getByRole('slider', { name: 'Seek' });
  await scrub.focus();
  await page.keyboard.press('End');
  await expect(scrub).toHaveAttribute('aria-valuenow', String(Math.round(duration)));
  await page.keyboard.press('Home');
  await expect(scrub).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('ArrowRight');
  // The fixture is shorter than one 5 s step, so the seek clamps to the end.
  await expect(scrub).toHaveAttribute('aria-valuenow', String(Math.round(Math.min(5, duration))));

  await axeClean(page);
  expect(crossOriginRequests).toEqual([]);
});

test('Lower bitrate returns to the audio settings at 96 kbps', async ({ page }) => {
  await extractAudioToMemory(page, 'land-1080p30-aac.mp4');
  await page.getByRole('button', { name: 'Lower bitrate' }).click();
  const panel = page.getByRole('region', { name: 'Audio summary' });
  await expect(panel).toBeVisible();
  await expect(panel.locator('h2')).toContainText('96 kbps');
});

test('a WAV extract reports PCM 16-bit and lossless', async ({ page }) => {
  await extractAudioToMemory(page, 'land-1080p30-aac.mp4', /WAV/);
  const stats = page.locator('.stats');
  await expect(stats.locator('tbody tr', { hasText: 'Codec' })).toContainText('PCM 16-bit');
  await expect(stats.locator('tbody tr', { hasText: 'Bitrate' })).toContainText('Lossless');
  // WAV is lossless and larger than the video here, but there is nothing to suggest.
  await expect(page.locator('.not-smaller')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Lower bitrate' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Start over' })).toBeVisible();
  await axeClean(page);
});

test('a file-stream audio result has no player and says where the file is', async ({ page }) => {
  test.setTimeout(90_000);
  await fakeSavePicker(page);
  await extractAudio(page, 'land-1080p30-aac.mp4');
  await expect(page.locator('.verdict')).toContainText('is saved where you chose', {
    timeout: 60_000,
  });
  await expect(page.getByText('Saved where you chose. Open it from there to play.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Play', exact: true })).toHaveCount(0);
  await expect(page.locator('audio')).toHaveCount(0);
  await axeClean(page);
});

test('an in-memory MP4 export says Calculating instead of a stuck byte count', async ({ page }) => {
  await forceMemorySink(page);
  await open(page, 'land-1080p30-aac.mp4');
  await reencode(page);
  await exportButton(page).click();
  const progress = page.getByRole('region', { name: 'Export progress' });
  await expect(progress).toContainText('Written so far');
  await expect(progress).toContainText('Calculating…');
  await expect(progress).not.toContainText(/\d+ B\b/);
});

test('a saved export is read back from disk so the result previews it', async ({ page }) => {
  test.setTimeout(90_000);
  // A real file handle from the origin-private file system stands in for the save picker.
  await page.addInitScript(() => {
    (
      window as unknown as { showSaveFilePicker: () => Promise<FileSystemFileHandle> }
    ).showSaveFilePicker = async () => {
      const dir = await navigator.storage.getDirectory();
      return dir.getFileHandle(`saved-${Date.now()}.mp4`, { create: true });
    };
  });
  await open(page, 'land-1080p30-aac.mp4');
  const canWrite = await page.evaluate(async () => {
    try {
      const dir = await navigator.storage.getDirectory();
      const handle = await dir.getFileHandle('probe', { create: true });
      return typeof (handle as { createWritable?: unknown }).createWritable === 'function';
    } catch {
      return false;
    }
  });
  test.skip(!canWrite, 'This browser cannot write to origin-private files');
  await reencode(page);
  await exportButton(page).click();
  await expect(page.locator('.verdict .figure')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(/is saved where you chose/)).toBeVisible();
  await expect(page.locator('.compare')).toBeVisible();
  await expect(page.locator('.compare-skipped')).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Download/ })).toHaveCount(0);
});

for (const cut of [true, false]) {
  test(`a failed export keeps the file it was to replace, ${cut ? 'with' : 'without'} a cut`, async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await page.addInitScript(() => {
      (
        window as unknown as { showSaveFilePicker: () => Promise<FileSystemFileHandle> }
      ).showSaveFilePicker = async () => {
        const dir = await navigator.storage.getDirectory();
        const handle = await dir.getFileHandle('existing.mp4', { create: true });
        const previous = await handle.createWritable();
        await previous.write('previous contents');
        await previous.close();
        const encode = VideoEncoder.prototype.encode;
        let frames = 0;
        VideoEncoder.prototype.encode = function (...args) {
          if (++frames === 10) throw new DOMException('Encoder failed', 'EncodingError');
          return encode.apply(this, args);
        };
        return handle;
      };
    });
    await open(page, 'land-1080p30-aac.mp4');
    const canWrite = await page.evaluate(async () => {
      try {
        const dir = await navigator.storage.getDirectory();
        const handle = await dir.getFileHandle('probe', { create: true });
        return typeof (handle as { createWritable?: unknown }).createWritable === 'function';
      } catch {
        return false;
      }
    });
    test.skip(!canWrite, 'This browser cannot write to origin-private files');
    if (cut) await page.getByRole('button', { name: 'Add cut' }).click();
    else await reencode(page);
    await exportButton(page).click();
    await expect(page.getByText('The export failed', { exact: true })).toBeVisible({
      timeout: 60_000,
    });
    const contents = await page.evaluate(async () => {
      const dir = await navigator.storage.getDirectory();
      return (await (await dir.getFileHandle('existing.mp4')).getFile()).text();
    });
    expect(contents).toBe('previous contents');
  });
}

test('a failed share of a saved export does not point to a missing Download', async ({ page }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    (
      window as unknown as { showSaveFilePicker: () => Promise<FileSystemFileHandle> }
    ).showSaveFilePicker = async () => {
      const dir = await navigator.storage.getDirectory();
      return dir.getFileHandle(`shared-${Date.now()}.mp4`, { create: true });
    };
    navigator.canShare = () => true;
    navigator.share = () => Promise.reject(new Error('share failed'));
  });
  await open(page, 'land-1080p30-aac.mp4');
  const canWrite = await page.evaluate(async () => {
    try {
      const dir = await navigator.storage.getDirectory();
      const handle = await dir.getFileHandle('probe', { create: true });
      return typeof (handle as { createWritable?: unknown }).createWritable === 'function';
    } catch {
      return false;
    }
  });
  test.skip(!canWrite, 'This browser cannot write to origin-private files');
  await reencode(page);
  await exportButton(page).click();
  await expect(page.locator('.verdict .figure')).toBeVisible({ timeout: 60_000 });
  await page.getByRole('button', { name: 'Share' }).click();
  const note = page.locator('.share-note');
  await expect(note).toBeVisible();
  await expect(note).not.toContainText('Download');
  await expect(note).toContainText('saved where you chose');
});

test('comparison labels follow the wipe line and hide when their side is too narrow', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.addInitScript(() => {
    delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
    delete (Window.prototype as unknown as Record<string, unknown>).showSaveFilePicker;
  });
  await page.goto('/');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/land-1080p30-aac.mp4', import.meta.url).pathname,
  );
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.getByRole('checkbox', { name: 'Re-encode anyway' }).check();
  await card.getByRole('button', { name: /^Export/ }).click();
  await expect(page.getByRole('link', { name: /Download/ })).toBeVisible({ timeout: 60_000 });
  const line = page.locator('.wipe-line');
  const original = page.locator('.side-tag.l');
  const next = page.locator('.side-tag.r');
  const knob = page.getByRole('slider', { name: 'Wipe position' });
  await knob.focus();
  for (let i = 0; i < 6; i++) await page.keyboard.press('ArrowRight');
  await expect
    .poll(async () => {
      const at = (await line.boundingBox())!.x;
      const a = (await original.boundingBox())!;
      const b = (await next.boundingBox())!;
      return a.x + a.width < at && b.x > at && b.x - at < 20 && at - (a.x + a.width) < 20;
    })
    .toBe(true);
  await page.keyboard.press('End');
  await expect(next).toHaveCSS('opacity', '0');
  await expect(original).toHaveCSS('opacity', '1');
});

/** Loads the 3 s fixture and cuts 1 s to 2 s out of it. */
async function openWithCut(page: Page) {
  const card = await open(page, 'land-1080p30-aac.mp4');
  await page.getByRole('button', { name: 'Add cut' }).click();
  for (const [side, value] of [
    ['end', '2'],
    ['start', '1'],
  ] as const) {
    const field = page.getByLabel(`Cut 1 ${side}`, { exact: true });
    await field.fill(value);
    await field.press('Enter');
  }
  await expect(page.locator('.trim-kept')).toHaveText('0:02.0 of 0:03.0 kept');
  return card;
}

test('the comparison follows the source across a cut and the stats call it trimmed', async ({
  page,
}) => {
  test.setTimeout(90_000);
  await forceMemorySink(page);
  await openWithCut(page);
  await exportButton(page).click();
  const videos = page.locator('.compare-stage video');
  await expect(videos).toHaveCount(2, { timeout: 60_000 });
  await expect
    .poll(() =>
      videos.evaluateAll((all) => all.every((v) => (v as HTMLVideoElement).readyState >= 1)),
    )
    .toBe(true);
  const original = () => videos.nth(0).evaluate((v) => (v as HTMLVideoElement).currentTime);
  for (const [output, source] of [
    [1.4, 2.4],
    [0.5, 0.5],
  ]) {
    await videos.nth(1).evaluate((v, time) => {
      (v as HTMLVideoElement).currentTime = time;
    }, output!);
    await expect.poll(original).toBeCloseTo(source!, 1);
  }
  await expect(page.locator('.stats tr', { hasText: 'Duration' })).toContainText('trimmed');
});

test('the export screen counts only the kept footage', async ({ page }) => {
  await fakeSavePicker(page, { holdWrites: true });
  await openWithCut(page);
  await exportButton(page).click();
  await expect(page.locator('.overlay-time')).toContainText('of 0:02.0');
  await expect(page.locator('.run .note')).toContainText('Your device may get warm');
  const video = (await page.locator('.working-stage').boundingBox())!;
  const title = (await page.locator('.working .file-name').boundingBox())!;
  expect(title.y - (video.y + video.height)).toBeGreaterThanOrEqual(16);
});

test('the audio result draws the waveform of the exported file', async ({ page }) => {
  test.setTimeout(90_000);
  await forceMemorySink(page);
  await page.goto('/');
  await page.setInputFiles('#file', fixture('land-1080p30-aac.mp4'));
  await page.getByRole('tab', { name: 'Extract audio' }).click();
  const panel = page.getByRole('region', { name: 'Audio summary' });
  await panel.locator('summary').click();
  await panel.getByRole('radio', { name: /WAV/ }).check();
  await page.locator('.audio-adjust > summary').click();
  await page.getByLabel('Gain (dB)', { exact: true }).evaluate((input: HTMLInputElement) => {
    input.value = '-20';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await panel.getByRole('button', { name: 'Extract audio' }).click();
  await expect(page.locator('.wave-track.has-peaks')).toBeVisible({ timeout: 60_000 });
  // The source reads well above the shortest bar (6%); 20 dB less is under it.
  const tallest = await page
    .locator('.wave-bars')
    .first()
    .locator('span')
    .evaluateAll((bars) => Math.max(...bars.map((bar) => parseFloat(bar.style.height))));
  expect(tallest).toBeLessThan(7);
});

test('Back to editing returns to the same tool with the edits kept', async ({ page }) => {
  test.setTimeout(90_000);
  await forceMemorySink(page);
  await page.goto('/');
  await page.setInputFiles('#file', fixture('crop-bands.mp4'));
  await page.getByRole('tab', { name: 'GIF', exact: true }).click();
  const panel = page.getByRole('region', { name: 'GIF summary' });
  await panel.locator('summary').click();
  await panel.getByLabel('Frame rate', { exact: true }).selectOption('5');
  await panel.getByRole('button', { name: 'Export GIF' }).click();
  await page.getByRole('button', { name: 'Back to editing' }).click({ timeout: 60_000 });
  await expect(page.getByRole('tab', { name: 'GIF', exact: true })).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await expect(page.getByLabel('Frame rate', { exact: true })).toHaveValue('5');
});

test('Start over asks first only while the result is not downloaded', async ({ page }) => {
  test.setTimeout(90_000);
  const guarded = () =>
    page.evaluate(() => !window.dispatchEvent(new Event('beforeunload', { cancelable: true })));
  await extractAudioToMemory(page, 'land-1080p30-aac.mp4');
  expect(await guarded()).toBe(true);
  const restart = page.getByRole('button', { name: 'Start over' });
  await restart.click();
  await expect(page.getByRole('button', { name: 'Discard and start over' })).toBeFocused();
  await expect(page.locator('.actions')).toContainText('has not been downloaded');
  await axeClean(page);
  await page.keyboard.press('Escape');
  await expect(restart).toBeFocused();
  await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('link', { name: /Download/ }).click(),
  ]);
  expect(await guarded()).toBe(false);
  await restart.click();
  await expect(page.getByRole('button', { name: 'Choose video' })).toBeVisible();
});

test('Start over does not ask about a file already saved to disk', async ({ page }) => {
  test.setTimeout(90_000);
  await fakeSavePicker(page);
  await extractAudio(page, 'land-1080p30-aac.mp4');
  await page.getByRole('button', { name: 'Start over' }).click({ timeout: 60_000 });
  await expect(page.getByRole('button', { name: 'Choose video' })).toBeVisible();
});

test('a larger result is not shown in the saving colour', async ({ page }) => {
  await extractAudioToMemory(page, 'small-h264-lowbitrate.mp4', /WAV/);
  const total = page.locator('.stats tr.total td');
  await expect(total).toContainText('larger');
  const colour = (selector: string) =>
    page.locator(selector).evaluate((node) => getComputedStyle(node).color);
  expect(await colour('.stats tr.total td')).toBe(await colour('.verdict .figure em'));
});

test('the video result fits a 320 px wide screen in both compare modes', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 568 });
  await forceMemorySink(page);
  await open(page, 'land-1080p30-aac.mp4');
  await exportButton(page).click();
  await expect(page.locator('.compare-bar')).toBeVisible({ timeout: 60_000 });
  const overflow = () =>
    page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
  expect(await overflow()).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Frame', exact: true }).click();
  expect(await overflow()).toBeLessThanOrEqual(0);
});

async function exportComparison(page: Page, file: string, rotate = false) {
  await forceMemorySink(page);
  await page.goto('/');
  await page.setInputFiles('#file', fixture(file));
  await page.getByRole('button', { name: 'Crop and rotate' }).click();
  if (rotate) await page.getByLabel('Editor rotation').selectOption('90');
  else await page.getByLabel('Crop aspect ratio').selectOption('square');
  await page.getByRole('region', { name: 'Crop and rotate editor' }).getByText('Done').click();
  await page
    .getByRole('region', { name: 'Export summary' })
    .getByRole('button', { name: /^Export/ })
    .click();
  await expect(page.locator('.wipe-line')).toBeVisible({ timeout: 20_000 });
  return page.locator('.compare-stage');
}

test('square export covers the centre of the full original @mobile', async ({ page }) => {
  const stage = await exportComparison(page, 'crop-bands.mp4');
  const box = (await stage.boundingBox())!;
  const original = (await stage.locator('video').first().boundingBox())!;
  const output = (await stage.locator('.compare-new').boundingBox())!;
  expect(original).toEqual(box);
  expect(Math.abs(box.height - (box.width * 9) / 16)).toBeLessThan(1);
  expect(Math.abs(output.x - box.x - (box.width * 140) / 640)).toBeLessThan(1);
  expect(output.y).toBeCloseTo(box.y, 0);
  expect(output.width).toBeCloseTo(box.height, 0);
  expect(output.height).toBeCloseTo(box.height, 0);
});

test('the same red picture point stays red across the wipe', async ({ page }) => {
  // WebKit encodes crop-bands.mp4 at its own tiny bitrate as plain grey, so this uses a richer clip.
  const stage = await exportComparison(page, 'land-1080p30-aac.mp4', true);
  const knob = stage.getByRole('slider');
  for (const key of ['End', 'Home']) {
    await knob.press(key);
    // The first frame can paint after the video reports that it is ready.
    await expect(async () => {
      const png = await stage.screenshot();
      const [red, green, blue] = await page.evaluate(async (data) => {
        const image = new Image();
        image.src = 'data:image/png;base64,' + data;
        await image.decode();
        const ctx = document.createElement('canvas').getContext('2d')!;
        ctx.drawImage(
          image,
          Math.floor(image.width * 0.65),
          Math.floor(image.height * 0.12),
          1,
          1,
          0,
          0,
          1,
          1,
        );
        return Array.from(ctx.getImageData(0, 0, 1, 1).data);
      }, png.toString('base64'));
      expect(red!).toBeGreaterThan(Math.max(green!, blue!) + 80);
    }).toPass({ timeout: 5000 });
  }
});
