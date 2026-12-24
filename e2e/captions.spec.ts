import { readFile } from 'node:fs/promises';
import { expect, test, type Locator, type Page } from '@playwright/test';
import type { Settings } from '../src/core/types';

const fixture = new URL('../tests/fixtures/land-1080p30-aac.mp4', import.meta.url).pathname;
const srt = '1\n00:00:00,000 --> 00:00:01,500\nHello\n\n2\n00:00:01,500 --> 00:00:03,000\nWorld\n';

test('Shrink exports with burned-in captions', async ({ page }) => {
  await page.goto('/e2e/harness.html');
  await page.setInputFiles('#file', fixture);
  const canAvc = await page.evaluate(() => window.vrHarness.canEncodeVideo('avc', 640, 360));
  test.skip(!canAvc, 'This browser build has no H.264 WebCodecs encoder');
  const settings: Settings = {
    container: 'mp4',
    passthrough: false,
    trim: { start: 0, end: 3 },
    captions: {
      cues: [{ start: 0, end: 3, text: 'Caption' }],
      size: 'large',
      position: 'bottom',
      background: 'box',
    },
    video: { codec: 'avc', width: 640, height: 360, fps: 30, bitrate: 1_000_000 },
    audio: { codec: 'aac', bitrate: 128_000, channels: 2, copy: false },
  };
  const r = await page.evaluate((s) => window.vrHarness.convertToMemory(s), settings);
  if (!r.ok) throw new Error(`${r.error.name}: ${r.error.message}`);
  expect(Math.abs(r.output.durationSec - 3)).toBeLessThanOrEqual(0.1);
});

test('Captions import SRT, preview the current cue and clear with Reset all', async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#file', fixture);
  const section = page.locator('.caption-adjust');
  await section.locator('summary').click();
  await section.getByLabel('Import captions file').setInputFiles({
    name: 'clip.srt',
    mimeType: 'application/x-subrip',
    buffer: Buffer.from(srt),
  });
  await expect(section.getByRole('status')).toHaveText('Imported 2 captions.');
  await expect(section.locator('summary .adjust-state')).toHaveText('2 captions');
  await expect(section.getByLabel('Caption 2 text', { exact: true })).toHaveValue('World');

  const layer = page.locator('.live-preview-captions');
  await expect(layer).toBeVisible();
  await expect
    .poll(() =>
      layer.evaluate((canvas: HTMLCanvasElement) => {
        const pixels = canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height);
        return pixels.data.some((value, index) => index % 4 === 3 && value > 0);
      }),
    )
    .toBe(true);
  await page.getByRole('button', { name: 'Show original', exact: true }).click();
  await expect(layer).toBeHidden();
  await page.getByRole('button', { name: 'Show original', exact: true }).click();

  await section.getByLabel('Caption 1 text', { exact: true }).fill('Changed');
  await section.getByLabel('Caption 1 text', { exact: true }).blur();
  await expect(section.getByLabel('Caption 1 text', { exact: true })).toHaveValue('Changed');

  await page.getByRole('button', { name: 'Reset all' }).first().click();
  await page.getByRole('button', { name: 'Confirm reset' }).click();
  await expect(section.locator('summary .adjust-state')).toHaveText('Off');
  await expect(section.locator('.caption-row')).toHaveCount(0);
});

async function openCaptions(page: Page, contents?: string) {
  await page.goto('/');
  await page.setInputFiles('#file', fixture);
  const section = page.locator('.caption-adjust');
  await section.locator('summary').click();
  await expect
    .poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.readyState))
    .toBeGreaterThan(1);
  if (contents) await importCaptions(section, contents);
  return section;
}
async function importCaptions(section: Locator, contents: string | Buffer, name = 'clip.srt') {
  await section
    .getByLabel('Import captions file')
    .setInputFiles({ name, mimeType: 'text/plain', buffer: Buffer.from(contents) });
  await expect(section.getByRole('status')).toContainText('Imported');
}
const texts = (section: Locator) =>
  section
    .locator('.caption-text')
    .evaluateAll((nodes) => nodes.map((node) => (node as HTMLTextAreaElement).value));
const videoState = (page: Page) =>
  page.locator('video').evaluate((video: HTMLVideoElement) => ({
    paused: video.paused,
    seeking: video.seeking,
    time: Math.round(video.currentTime * 1000) / 1000,
  }));
const saveButton = (section: Locator) =>
  section.getByRole('button', { name: 'Save source captions (.srt)' });
async function saveCaptions(page: Page, section: Locator) {
  const waiting = page.waitForEvent('download');
  await saveButton(section).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe('captions-source.srt');
  return readFile(await download.path(), 'utf8');
}

test('a captions file still being read does not reach a different video', async ({ page }) => {
  await openCaptions(page);
  await page.evaluate(() => {
    const read = File.prototype.text;
    File.prototype.text = async function () {
      const contents = await read.call(this);
      const released = new Promise((resolve) =>
        document.addEventListener('release', resolve, { once: true }),
      );
      document.body.dataset.pending = 'yes';
      await released;
      document.body.dataset.pending = 'no';
      return contents;
    };
  });
  await page
    .getByLabel('Import captions file')
    .setInputFiles({ name: 'first.srt', mimeType: 'text/plain', buffer: Buffer.from(srt) });
  await expect(page.locator('body')).toHaveAttribute('data-pending', 'yes');
  await page.getByRole('button', { name: 'Choose another video' }).click();
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/noaudio.mp4', import.meta.url).pathname,
  );
  const section = page.locator('.caption-adjust');
  await section.locator('summary').click();
  await page.evaluate(() => document.dispatchEvent(new Event('release')));
  await expect(page.locator('body')).toHaveAttribute('data-pending', 'no');
  await expect(section.locator('summary .adjust-state')).toHaveText('Off');
  expect(await texts(section)).toEqual([]);
});

for (const how of ['Reset all', 'Clear'])
  test(`${how} drops a captions file still being read`, async ({ page }) => {
    const section = await openCaptions(page, srt);
    await page.evaluate(() => {
      const read = File.prototype.text;
      File.prototype.text = async function () {
        await new Promise((resolve) =>
          document.addEventListener('release', resolve, { once: true }),
        );
        document.body.dataset.released = 'yes';
        return read.call(this);
      };
    });
    await page
      .getByLabel('Import captions file')
      .setInputFiles({ name: 'late.srt', mimeType: 'text/plain', buffer: Buffer.from(srt) });
    if (how === 'Clear') await section.getByRole('button', { name: 'Clear captions' }).click();
    else {
      await page.getByRole('button', { name: 'Reset all' }).first().click();
      await page.getByRole('button', { name: 'Confirm reset' }).click();
    }
    await page.evaluate(() => document.dispatchEvent(new Event('release')));
    await expect(page.locator('body')).toHaveAttribute('data-released', 'yes');
    await page.waitForTimeout(200);
    await expect(section.locator('summary .adjust-state')).toHaveText('Off');
  });

test('editing captions keeps focus and the first click', async ({ page }) => {
  const section = await openCaptions(page, srt);
  const text = section.getByLabel('Caption 1 text', { exact: true });
  await text.fill('Changed');
  await page.keyboard.press('Tab');
  await expect(section.getByRole('button', { name: 'Go to start of caption 1' })).toBeFocused();

  const end = section.getByLabel('Caption 1 end', { exact: true });
  await end.fill('1.2');
  await end.press('Enter');
  await expect(end).toHaveValue('0:01.2');
  await expect(end).toBeFocused();

  // Clearing the text removes the row that Tab is about to enter.
  await text.fill('');
  await page.keyboard.press('Tab');
  await expect(section.locator('.caption-row')).toHaveCount(1);
  await expect(section.getByRole('button', { name: 'Remove caption 1' })).toBeFocused();

  await importCaptions(section, srt);
  await expect(section.locator('.caption-row')).toHaveCount(2);
  await text.fill('Edited');
  // A real press lasts long enough for a rebuilt row to lose it.
  await section.getByRole('button', { name: 'Remove caption 2' }).click({ delay: 120 });
  await expect(section.locator('.caption-row')).toHaveCount(1);
  expect(await texts(section)).toEqual(['Edited']);
  await section.getByRole('button', { name: 'Remove caption 1' }).focus();
  await page.keyboard.press('Enter');
  await expect(section.locator('.caption-row')).toHaveCount(0);
  await expect(section.getByRole('button', { name: 'Add caption' })).toBeFocused();
});

test('a refused caption time says why and Escape restores it', async ({ page }) => {
  const section = await openCaptions(page, srt);
  const end = section.getByLabel('Caption 1 end', { exact: true });
  await end.fill('99');
  await end.press('Tab');
  await expect(end).toHaveAttribute('aria-invalid', 'true');
  await expect(end).toHaveAccessibleDescription(
    'Enter a time within the video, with End after Start.',
  );
  await expect(section.locator('.trim-error').first()).toBeVisible();

  await saveButton(section).click();
  await expect(section.getByRole('status')).toContainText('Correct');
  await expect(end).toBeFocused();
  await end.press('Escape');
  await expect(end).toHaveValue('0:01.5');
  await expect(section.locator('.trim-error').first()).toBeHidden();
  await expect(section.getByRole('status')).toBeHidden();

  await end.fill('99');
  await end.press('Enter');
  await saveButton(section).click();
  await expect(section.getByRole('status')).toContainText('Correct');
  await end.fill('1.2');
  await end.press('Enter');
  await expect(section.getByRole('status')).toBeHidden();
});

test('the captions file button matches the other file buttons', async ({ page }) => {
  await openCaptions(page);
  const style = (label: string) =>
    page.getByLabel(label, { exact: true }).evaluate((input) => {
      const { minHeight, borderRadius, backgroundColor } = getComputedStyle(
        input,
        '::file-selector-button',
      );
      return { minHeight, borderRadius, backgroundColor };
    });
  expect(await style('Import captions file')).toEqual(await style('Add your font'));
});

test('Go to start pauses on the exact imported time and shows that caption', async ({ page }) => {
  const section = await openCaptions(
    page,
    '1\n00:00:00,000 --> 00:00:01,543\nFirst\n\n2\n00:00:01,543 --> 00:00:03,000\nSecond line\n\n' +
      '3\n00:00:09,000 --> 00:00:10,000\nPast the end\n',
  );
  const layer = page.locator('.live-preview-captions');
  const picture = () => layer.evaluate((canvas: HTMLCanvasElement) => canvas.toDataURL());
  const go = (n: number) =>
    section.getByRole('button', { name: `Go to start of caption ${n}`, exact: true });
  await expect(go(3)).toBeDisabled();
  await go(1).click();
  await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 0 });
  await expect(layer).toBeVisible();
  const first = await picture();
  await page.locator('video').evaluate((video: HTMLVideoElement) => {
    video.muted = true;
    return video.play();
  });
  // WebKit on Linux can drop a seek made while playback is still starting.
  await expect.poll(async () => (await videoState(page)).time).toBeGreaterThan(0.1);
  await go(2).focus();
  await page.keyboard.press('Enter');
  await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 1.543 });
  await expect(go(2)).toBeFocused();
  await expect.poll(picture).not.toBe(first);

  // The button follows its own row when a pending edit sorts that row elsewhere.
  await section.getByLabel('Caption 2 end', { exact: true }).fill('0.8');
  await section.getByLabel('Caption 2 end', { exact: true }).press('Escape');
  await section.getByLabel('Caption 1 end', { exact: true }).fill('3');
  await section.getByLabel('Caption 1 end', { exact: true }).press('Enter');
  await section.getByLabel('Caption 1 start', { exact: true }).fill('2.5');
  await go(1).click();
  await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 2.5 });
  await expect(section.getByLabel('Caption 2 text', { exact: true })).toHaveValue('First');
});

test(
  'Go to start shows an edited caption on touch screens',
  { tag: '@mobile' },
  async ({ page }) => {
    const section = await openCaptions(page, srt);
    await section.getByLabel('Caption 2 text', { exact: true }).fill('Edited');
    await section.getByRole('button', { name: 'Go to start of caption 2' }).click();
    await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 1.5 });
    await expect(page.locator('.live-preview-captions')).toBeVisible();
    expect(await texts(section)).toEqual(['Hello', 'Edited']);
    expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe('TEXTAREA');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
      true,
    );
  },
);

test(
  'Go to start reaches a caption inside a cut and Play skips the cut',
  { tag: '@mobile' },
  async ({ page }) => {
    const section = await openCaptions(page, '1\n00:00:01,250 --> 00:00:01,750\nInside the cut\n');
    const cuts = page.getByRole('region', { name: 'Cut sections' });
    await page.locator('video').evaluate((video: HTMLVideoElement) => {
      video.currentTime = 1;
    });
    await expect.poll(() => videoState(page)).toMatchObject({ seeking: false, time: 1 });
    await cuts.getByRole('button', { name: 'Add cut' }).click();
    await section.getByRole('button', { name: 'Go to start of caption 1' }).click();
    await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 1.25 });
    const landed = await page.locator('video').evaluate(async (video: HTMLVideoElement) => {
      video.muted = true;
      await video.play();
      while (video.currentTime < 2) await new Promise(requestAnimationFrame);
      video.pause();
      return video.currentTime;
    });
    expect(landed).toBeLessThan(2.5);
    await page.getByRole('tab', { name: 'Extract audio' }).click();
    await expect(section).toBeHidden();
  },
);

test('unplayable previews disable Go to start and Before cut', async ({ page }) => {
  await page.addInitScript(() => {
    const canPlayType = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (mime) {
      return this.classList.contains('preview-video') ? '' : canPlayType.call(this, mime);
    };
  });
  await page.goto('/');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/noaudio.mp4', import.meta.url).pathname,
  );
  await expect(page.locator('.preview-note')).toBeVisible();
  const section = page.locator('.caption-adjust');
  await section.locator('summary').click();
  await section.getByRole('button', { name: 'Add caption' }).click();
  await expect(section.getByRole('button', { name: 'Go to start of caption 1' })).toBeDisabled();
  const cuts = page.getByRole('region', { name: 'Cut sections' });
  await cuts.getByRole('button', { name: 'Add cut' }).click();
  await cuts.getByLabel('Cut 1 end', { exact: true }).fill('0.8');
  await cuts.getByLabel('Cut 1 end', { exact: true }).press('Enter');
  await cuts.getByLabel('Cut 1 start', { exact: true }).fill('0.5');
  await cuts.getByLabel('Cut 1 start', { exact: true }).press('Enter');
  await expect(cuts.getByRole('button', { name: 'Before cut 1' })).toBeDisabled();
});

test('saved source captions import again unchanged, including cut lines', async ({ page }) => {
  const section = await openCaptions(
    page,
    '1\n00:00:00,123 --> 00:00:00,900\nHello\n\n2\n00:00:01,250 --> 00:00:01,750\nCut line\n',
  );
  const cuts = page.getByRole('region', { name: 'Cut sections' });
  await page.locator('video').evaluate((video: HTMLVideoElement) => void (video.currentTime = 1));
  await expect.poll(() => videoState(page)).toMatchObject({ seeking: false, time: 1 });
  await cuts.getByRole('button', { name: 'Add cut' }).click();
  await section.getByLabel('Caption 1 text', { exact: true }).fill('Edited');
  await section.getByLabel('Caption size').selectOption('large');
  const saved = await saveCaptions(page, section);
  expect(saved).toBe(
    '1\r\n00:00:00,123 --> 00:00:00,900\r\nEdited\r\n\r\n' +
      '2\r\n00:00:01,250 --> 00:00:01,750\r\nCut line\r\n',
  );
  await section.getByRole('button', { name: 'Clear captions' }).click();
  await expect(section.locator('.caption-row')).toHaveCount(0);
  await expect(saveButton(section)).toBeHidden();
  await importCaptions(section, saved);
  await expect(section.locator('.caption-row')).toHaveCount(2);
  expect(await texts(section)).toEqual(['Edited', 'Cut line']);
  await expect(page.locator('.trim-kept')).toHaveText('0:02.0 of 0:03.0 kept');
  expect(await saveCaptions(page, section)).toBe(saved);
});

test('editing captions withdraws the saved file link', { tag: '@mobile' }, async ({ page }) => {
  const section = await openCaptions(page);
  await section.getByRole('button', { name: 'Add caption' }).click();
  const text = section.getByLabel('Caption 1 text', { exact: true });
  await text.fill('a < b & c > d\n<i>kept</i>');
  await page.evaluate(() => {
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (url) => {
      document.body.dataset.revoked = url;
      revoke.call(URL, url);
    };
  });
  const saved = await saveCaptions(page, section);
  const link = section.getByRole('link', { name: 'Download captions' });
  await expect(link).toHaveAttribute('download', 'captions-source.srt');
  const href = (await link.getAttribute('href'))!;
  await text.fill('Changed');
  await text.blur();
  await expect(link).toHaveCount(0);
  await expect(page.locator('body')).toHaveAttribute('data-revoked', href);
  await importCaptions(section, saved);
  await expect(text).toHaveValue('a < b & c > d\n<i>kept</i>');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test(
  'WebVTT saves as SRT and captions SRT cannot hold are kept',
  { tag: '@mobile' },
  async ({ page }) => {
    const section = await openCaptions(page);
    await importCaptions(section, 'WEBVTT\n\n00:00.500 --> 00:01.043 line:90%\nOne\n', 'clip.vtt');
    expect(await saveCaptions(page, section)).toBe('1\r\n00:00:00,500 --> 00:00:01,043\r\nOne\r\n');
    const link = section.getByRole('link', { name: 'Download captions' });
    await section.getByRole('button', { name: 'Clear captions' }).click();
    await expect(link).toHaveCount(0);

    const cue = (i: number) => `00:00:00,${String(i % 900).padStart(3, '0')} --> 00:00:02,000\n`;
    const big = Array.from({ length: 1000 }, (_, i) => cue(i) + '&'.repeat(500)).join('\n\n');
    await importCaptions(section, big);
    await saveButton(section).click();
    await expect(section.getByRole('status')).toContainText('over 2 MB');
    await expect(link).toHaveCount(0);
    await expect(section.locator('.caption-row')).toHaveCount(1000);
  },
);

test('Go to start keeps its place until the preview copy reaches the caption', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'WebKit plays E-AC-3 natively, so this source needs no preview copy',
  );
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    // Holds the streamed copy at about five seconds until the test releases it.
    const append = SourceBuffer.prototype.appendBuffer;
    const released = new Promise((resolve) =>
      document.addEventListener('release', resolve, { once: true }),
    );
    SourceBuffer.prototype.appendBuffer = function (data) {
      const { buffered } = this;
      if (buffered.length && buffered.end(0) > 5) void released.then(() => append.call(this, data));
      else append.call(this, data);
    };
  });
  await page.goto('/');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/long-eac3.mp4', import.meta.url).pathname,
  );
  const section = page.locator('.caption-adjust');
  await section.locator('summary').click();
  await importCaptions(
    section,
    '1\n00:00:00,000 --> 00:00:01,000\nFirst\n\n2\n00:00:01,250 --> 00:00:02,000\nSecond\n\n' +
      '3\n00:00:20,000 --> 00:00:21,000\nLate\n',
  );
  const go = (n: number) => section.getByRole('button', { name: `Go to start of caption ${n}` });
  await go(3).click();
  await expect(page.locator('.toast')).toContainText('does not have that part');
  await expect
    .poll(async () => (await videoState(page)).time, { timeout: 30_000 })
    .toBeGreaterThan(0.1);
  await go(2).click();
  await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 1.25 });
  await page.getByRole('button', { name: 'Dismiss notification' }).click();
  await go(3).click();
  await expect(page.locator('.toast')).toContainText('does not have that part');
  expect(await videoState(page)).toEqual({ paused: true, seeking: false, time: 1.25 });
  await go(1).click();
  await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 0 });
  await page.evaluate(() => document.dispatchEvent(new Event('release')));
  await expect(page.locator('.preview-proxy-actions')).toBeHidden({ timeout: 30_000 });
  await go(3).click();
  await expect.poll(() => videoState(page)).toEqual({ paused: true, seeking: false, time: 20 });
});

test('importing keeps text after a blank line and says what it left out', async ({ page }) => {
  const section = await openCaptions(page);
  await importCaptions(
    section,
    '1\n00:00:00,000 --> 00:00:01,000\nTop\n \nBottom\n\n2\n00:00:01,000 --> oops\nBad time\n\n' +
      `3\n00:00:02,000 --> 00:00:03,000\n${'x'.repeat(501)}\n`,
  );
  expect(await texts(section)).toEqual(['Top\n \nBottom', 'x'.repeat(500)]);
  await expect(section.getByRole('status')).toHaveText(
    'Imported 2 captions. Shortened to 500 characters: 1. Left out because the file does not give readable times: 1.',
  );
});

test('Save works while an edit withdraws the last saved file', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 1000 });
  const section = await openCaptions(page, srt);
  await saveCaptions(page, section);
  const link = section.getByRole('link', { name: 'Download captions' });
  const text = section.getByLabel('Caption 1 text', { exact: true });
  await text.fill('Edited');
  const button = saveButton(section);
  await button.scrollIntoViewIfNeeded();
  const before = (await button.boundingBox())!;
  const waiting = page.waitForEvent('download', { timeout: 5000 });
  waiting.catch(() => {});
  await page.mouse.move(before.x + before.width / 2, before.y + before.height - 4);
  await page.mouse.down();
  await page.waitForTimeout(120);
  const during = (await button.boundingBox())!;
  await page.mouse.up();
  expect(during).toEqual(before);
  expect(await readFile(await (await waiting).path(), 'utf8')).toContain('Edited');
  await expect(link).toBeVisible();
  await expect(section.getByRole('status')).toContainText('is ready');

  // Rows sit below the link, so withdrawing it must also wait for a press on them.
  await text.fill('Edited again');
  await section.getByRole('button', { name: 'Remove caption 2' }).click({ delay: 120 });
  await expect(section.locator('.caption-row')).toHaveCount(1);
  await expect(link).toHaveCount(0);
});

test('leaving the video releases the saved captions file', async ({ page }) => {
  const section = await openCaptions(page, srt);
  await page.evaluate(() => {
    const revoke = URL.revokeObjectURL;
    URL.revokeObjectURL = (url) => {
      document.body.dataset.revoked = `${document.body.dataset.revoked ?? ''} ${url}`;
      revoke.call(URL, url);
    };
  });
  await saveCaptions(page, section);
  const href = await section.getByRole('link', { name: 'Download captions' }).getAttribute('href');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/noaudio.mp4', import.meta.url).pathname,
  );
  await expect(page.locator('body')).toHaveAttribute('data-revoked', new RegExp(href!));
});

test('Go to start turns off when the preview fails after loading', async ({ page }) => {
  const section = await openCaptions(page, srt);
  const go = section.getByRole('button', { name: 'Go to start of caption 1' });
  await expect(go).toBeEnabled();
  await page.locator('.preview-video').dispatchEvent('error');
  await expect(page.locator('.preview-note')).toBeVisible();
  await expect(go).toBeDisabled();
});

test('Go to start says when a cancelled preview copy cannot be used', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'WebKit plays E-AC-3 natively, so this source needs no preview copy',
  );
  await page.goto('/');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/long-eac3.mp4', import.meta.url).pathname,
  );
  await page.locator('.preview-proxy-actions').getByRole('button', { name: 'Cancel' }).click();
  const section = page.locator('.caption-adjust');
  await section.locator('summary').click();
  await importCaptions(section, srt);
  await section.getByRole('button', { name: 'Go to start of caption 2' }).click();
  await expect(page.locator('.toast')).toContainText('There is no preview');
});

test('a held click reaches a row that the edit moves', async ({ page }) => {
  const section = await openCaptions(page, `${srt}\n3\n00:00:02,000 --> 00:00:03,000\nLast\n`);
  await section.getByLabel('Caption 1 text', { exact: true }).fill('');
  await section.getByRole('button', { name: 'Remove caption 2' }).click({ delay: 120 });
  await expect(section.locator('.caption-row')).toHaveCount(1);
  expect(await texts(section)).toEqual(['Last']);
});

for (const change of ['add', 'edit', 'type', 'remove'] as const)
  test(`an import still being read does not replace a later manual ${change}`, async ({ page }) => {
    await page.goto('/');
    await page.setInputFiles('#file', 'tests/fixtures/land-1080p30-aac.mp4');
    await page.locator('.caption-adjust summary').click();
    const add = page.getByRole('button', { name: 'Add caption', exact: true });
    const texts = page.locator('.caption-text');
    if (change !== 'add') await add.click();
    await page.evaluate(() => {
      const read = File.prototype.text;
      File.prototype.text = async function () {
        await new Promise((resolve) =>
          document.addEventListener('release', resolve, { once: true }),
        );
        return read.call(this);
      };
    });
    await page.getByLabel('Import captions file').setInputFiles({
      name: 'late.srt',
      mimeType: 'text/plain',
      buffer: Buffer.from('1\n00:00:00,000 --> 00:00:01,000\nFrom the file'),
    });
    if (change === 'add') await add.click();
    if (change === 'edit' || change === 'type') await texts.fill('Typed later');
    if (change === 'edit') await texts.blur();
    if (change === 'remove') await page.locator('.caption-row').getByText('Remove').click();
    await expect(
      page.getByText('The import stopped because you changed the captions'),
    ).toBeVisible();
    await page.evaluate(async () => {
      document.dispatchEvent(new Event('release'));
      await new Promise((resolve) => setTimeout(resolve, 50));
    });
    if (change === 'remove') await expect(texts).toHaveCount(0);
    else await expect(texts).toHaveValue(change === 'add' ? 'Caption' : 'Typed later');
  });
