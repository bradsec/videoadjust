import { openSection } from './sections';
import { expect, test } from '@playwright/test';

const fixture = new URL('../tests/fixtures/land-1080p30-aac.mp4', import.meta.url).pathname;
const optimalFixture = new URL('../tests/fixtures/small-h264-lowbitrate.mp4', import.meta.url)
  .pathname;

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.setInputFiles('#file', fixture);
  const card = page.getByRole('region', { name: 'Export summary' });
  await expect(card).toBeVisible();
  const reencode = card.getByRole('checkbox', { name: 'Re-encode anyway' });
  if (await reencode.isVisible()) await reencode.check();
});

test('summary and controls track trim and overrides', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await expect(card).toContainText('Ready to export');
  await expect(card).toContainText('MP4');
  await expect(card).toContainText('est.');
  await expect(card).toContainText('from');
  await expect(card.getByRole('button', { name: 'Export' })).toBeVisible();
  await card.locator('summary').click();
  await expect(card).toContainText('All automatic');
  await expect(card.getByLabel('Resolution', { exact: true })).toBeVisible();
  await expect(card.getByLabel('Frame rate', { exact: true })).toBeVisible();
  await expect(card.getByLabel('Quality', { exact: true })).toBeVisible();
  const before = await card.locator('.export-estimate-big').textContent();
  await page.getByRole('slider', { name: 'Start' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(card.locator('.export-estimate-big')).not.toHaveText(before!);
  await card.getByLabel('Quality', { exact: true }).evaluate((node) => {
    const slider = node as HTMLInputElement;
    slider.value = '50';
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(card.locator('.quality-value')).toHaveText('Quality: 50% of auto');
  await card.getByLabel('Quality', { exact: true }).evaluate((node) => {
    const slider = node as HTMLInputElement;
    slider.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await expect(card).toContainText('1 change');
  await card.getByRole('button', { name: 'Reset to auto: Quality' }).click();
  await expect(card).toContainText('All automatic');
});

test('Adjust leaves rotation, crop and mirroring to the editor', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  for (const name of ['Rotate clockwise', 'Crop preset', 'Mirror video'])
    await expect(card.getByLabel(name)).toHaveCount(0);
  await page.getByRole('button', { name: 'Crop and rotate' }).click();
  await page.getByLabel('Editor rotation').selectOption('90');
  await expect(card.getByLabel('Resolution', { exact: true })).toContainText('1080x1920');
  await page.getByLabel('Crop aspect ratio').selectOption('square');
  await expect(card.getByLabel('Resolution', { exact: true })).toContainText('1080x1080');
  await page.getByLabel('Crop aspect ratio').selectOption('original');
  await expect(card.getByLabel('Resolution', { exact: true })).toContainText('1080x1920');
  await page.getByLabel('Crop aspect ratio').selectOption('square');
  await page.getByLabel('Editor mirror').check();
  await card.getByLabel('Keyframe interval').selectOption('1');
  await expect(card).toContainText('More keyframes improve seeking but increase file size.');
  await card.getByLabel('Output title').fill('Square clip');
  await card.getByLabel('Output title').blur();
  await card.getByLabel('Strip source metadata').check();
  await expect(card).toContainText('changes');
});

test('GIF rotation and crop preserve overlays edited after switching tools', async ({ page }) => {
  await page.getByRole('tab', { name: 'GIF' }).click();
  await page.locator('.overlay-adjust > summary').click();
  await page.getByLabel('Text overlay', { exact: true }).check();
  const text = page.getByLabel('Overlay text', { exact: true });
  await text.fill('Keep this overlay');
  await text.blur();
  await page.getByRole('button', { name: 'Crop and rotate' }).click();
  await page.getByLabel('Editor rotation').selectOption('90');
  await expect(text).toHaveValue('Keep this overlay');
  await page.getByLabel('Crop aspect ratio').selectOption('square');
  await expect(text).toHaveValue('Keep this overlay');
  await expect(page.getByLabel('Text overlay', { exact: true })).toBeChecked();
});

test('crop editor moves and resizes the square guide', { tag: '@mobile' }, async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  await page.getByRole('button', { name: 'Crop and rotate' }).click();
  await page.getByLabel('Crop aspect ratio').selectOption('square');
  const guide = page.getByRole('group', { name: /Crop selection/ });
  await expect(guide).toBeVisible();
  const before = await guide.getAttribute('aria-label');
  const box = await guide.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
  await page.mouse.down();
  await page.mouse.move(box!.x + box!.width / 2 + 30, box!.y + box!.height / 2);
  await page.mouse.up();
  await expect(guide).not.toHaveAttribute('aria-label', before!);
  await guide.focus();
  await page.keyboard.press('Shift+ArrowLeft');
  const moved = await guide.getAttribute('aria-label');
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(guide).not.toHaveAttribute('aria-label', moved!);
  const beforeClick = await guide.getAttribute('aria-label');
  await page.getByRole('group', { name: 'Move' }).getByRole('button', { name: 'Right' }).click();
  await expect(guide).not.toHaveAttribute('aria-label', beforeClick!);
  const beforeResize = await guide.getAttribute('aria-label');
  await page.getByRole('group', { name: 'Size' }).getByRole('button', { name: 'Narrower' }).click();
  await expect(guide).not.toHaveAttribute('aria-label', beforeResize!);
  await expect(
    card.getByLabel('Resolution', { exact: true }).locator('option:checked'),
  ).not.toContainText('1080x1080');
  await page.getByLabel('Crop aspect ratio').selectOption('original');
  await expect(guide).toHaveAttribute('aria-label', /1920 by 1080 pixels/);
  await guide.focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect(guide).toHaveAttribute('aria-label', /1888 by 1062 pixels/);
  await expect(
    card.getByLabel('Resolution', { exact: true }).locator('option:checked'),
  ).toContainText('1888x1062');
  await page.getByLabel('Editor rotation').selectOption('90');
  await expect(card.getByLabel('Resolution', { exact: true })).toContainText('1062x1888');
  await page.getByLabel('Editor mirror').check();
  await expect(page.getByLabel('Editor mirror')).toBeChecked();
});

for (const theater of [false, true]) {
  test(
    `Done shows the square crop in the live preview${theater ? ' in theater mode' : ''}`,
    { tag: '@mobile' },
    async ({ page }, testInfo) => {
      test.skip(theater && ['iphone', 'ipad'].includes(testInfo.project.name));
      if (theater) await page.getByRole('button', { name: 'Theater mode' }).click();
      await page.getByRole('button', { name: 'Crop and rotate' }).click();
      await page.getByLabel('Crop aspect ratio').selectOption('square');
      await page
        .getByRole('region', { name: 'Crop and rotate editor' })
        .getByRole('button', { name: 'Done' })
        .click();

      const frame = page.locator('.live-preview-frame');
      await expect(frame).toHaveClass(/is-edited/);
      await expect
        .poll(async () => {
          const { width, height } = (await frame.boundingBox())!;
          return Math.abs(width / height - 1);
        })
        .toBeLessThan(0.01);
      await expect
        .poll(() =>
          page.locator('.preview-video').evaluate((video: HTMLVideoElement) => {
            const frame = video.parentElement!;
            return parseFloat(video.style.width) / parseFloat(frame.style.width);
          }),
        )
        .toBeGreaterThan(1.7);
      await expect(page.getByRole('button', { name: 'Show original' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
    },
  );
}

test('audio removal and WebM selection stay valid', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  await openSection(page, 'audio');
  await page.getByRole('checkbox', { name: 'Original audio', exact: true }).uncheck();
  await expect(card.locator('h2')).toContainText('MP4');
  await expect(card.locator('.export-sub')).toContainText('no audio');
  await page.getByRole('checkbox', { name: 'Original audio', exact: true }).check();
  await expect(card.locator('.export-sub')).toContainText('AAC');
  // Opening Audio closed Output.
  await card.locator('summary').click();
  const webm = card.getByLabel('Format', { exact: true }).locator('option[value="webm"]');
  test.skip(!(await webm.isEnabled()), 'WebM is unavailable in this browser');
  await card.getByLabel('Format', { exact: true }).selectOption('webm');
  await expect(card.locator('h2')).toContainText('WEBM');
  await expect(card.locator('.export-sub')).toContainText('Opus');
});

test('unavailable codecs have a visible reason', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  const unavailable = card.getByLabel('Video codec', { exact: true }).locator('option:disabled');
  test.skip(!(await unavailable.count()), 'All video codecs are available');
  const codecSetting = card
    .locator('.setting')
    .filter({ has: page.getByLabel('Video codec', { exact: true }) });
  const reason = codecSetting.locator('.setting-reason');
  await expect(reason).toBeVisible();
  await expect(reason).toContainText((await unavailable.first().textContent())!);
});

test('other codecs show a compatibility warning', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  const otherCodec = card
    .getByLabel('Video codec', { exact: true })
    .locator('option:not([disabled]):not([value="avc"])')
    .first();
  test.skip(!(await otherCodec.count()), 'No alternative video codec is available');
  await card
    .getByLabel('Video codec', { exact: true })
    .selectOption((await otherCodec.getAttribute('value'))!);
  await expect(card.locator('.export-warning')).toBeVisible();
});

test('settings changes and reset keep keyboard focus', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  const resolution = card.getByLabel('Resolution', { exact: true });
  await resolution.focus();
  await resolution.selectOption('1280');
  await expect(resolution).toBeFocused();
  const reset = card.getByRole('button', { name: 'Reset to auto: Resolution' });
  await reset.click();
  await expect(reset).toBeFocused();
});

test('audio reset buttons change only their own setting', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  const codec = card.getByLabel('Audio codec', { exact: true });
  const opus = codec.locator('option[value="opus"]');
  test.skip(!(await opus.isEnabled()), 'Opus audio is unavailable in this browser');
  const bitrate = card.getByLabel('Audio bitrate', { exact: true });
  await bitrate.selectOption('64000');
  await codec.selectOption('opus');
  await card.getByRole('button', { name: 'Reset to auto: Audio codec' }).click();
  await expect(codec).toHaveValue('aac');
  await expect(bitrate).toHaveValue('64000');
  await codec.selectOption('opus');
  await card.getByRole('button', { name: 'Reset to auto: Audio bitrate' }).click();
  await expect(codec).toHaveValue('opus');
  await expect(bitrate).toHaveValue('128000');
});

test('already small video offers trim-only export', async ({ page }) => {
  await page.getByRole('button', { name: 'Choose another video' }).click();
  await page.setInputFiles('#file', optimalFixture);
  const card = page.getByRole('region', { name: 'Export summary' });
  await expect(card.getByText('This video is already small', { exact: true })).toBeVisible();
  await expect(card).toContainText('trim this video');
  await expect(card.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await expect(card.getByText('Not needed for a trimmed copy')).toBeVisible();
  await card.locator('summary').click();
  await expect(card.getByLabel('Resolution', { exact: true })).toBeDisabled();
  await card.getByRole('checkbox', { name: 'Re-encode anyway' }).check();
  await expect(card.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  await expect(card.getByLabel('Resolution', { exact: true })).toBeEnabled();
});

test('target size controls quality and validates custom decimal MB', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  const target = card.getByLabel('Target size', { exact: true });
  await expect(target).toHaveValue('off');
  await target.selectOption('25');
  await expect(card.getByLabel('Quality', { exact: true })).toBeDisabled();
  await expect(card.getByRole('button', { name: 'Reset to auto: Quality' })).toBeDisabled();
  await expect(card).toContainText('1 MB = 1,000,000 bytes');
  const estimate = await card.locator('.export-estimate-big').innerText();
  const size = estimate.match(/([\d.]+) (B|kB|MB|GB)/);
  expect(size).not.toBeNull();
  const units: Record<string, number> = { B: 1, kB: 1000, MB: 1_000_000, GB: 1_000_000_000 };
  expect(Number(size![1]) * units[size![2]]).toBeLessThanOrEqual(25_000_000);
  await target.selectOption('custom');
  const custom = card.getByLabel('Custom target (MB)');
  for (const invalid of ['', '0', '0.049', '4097']) {
    await custom.fill(invalid);
    await custom.blur();
    await expect(custom).toHaveAttribute('aria-invalid', 'true');
    await expect(card.getByText('Enter a target between 0.05 and 4096 MB.')).toBeVisible();
    await expect(card.locator('.btn-go')).toHaveAttribute('aria-disabled', 'true');
  }
  await page.getByRole('button', { name: 'Crop and rotate' }).click();
  await page.getByLabel('Editor rotation').selectOption('90');
  await expect(custom).toHaveValue('4097');
  await expect(custom).toHaveAttribute('aria-invalid', 'true');
  await expect(card.getByText('Enter a target between 0.05 and 4096 MB.')).toBeVisible();
  await custom.fill('0.05');
  await custom.blur();
  await expect(custom).toHaveAttribute('aria-invalid', 'false');
  await expect(card.locator('.btn-go')).not.toHaveAttribute('aria-disabled', 'true');
  await target.selectOption('off');
  await expect(card.getByLabel('Quality', { exact: true })).toBeEnabled();
});

test('turning Target size off after rotating restores the chosen resolution', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  const target = card.getByLabel('Target size', { exact: true });
  const resolution = card.getByLabel('Resolution', { exact: true });
  await expect(resolution).toHaveValue('1920');
  await target.selectOption('custom');
  await card.getByLabel('Custom target (MB)').fill('0.3');
  await card.getByLabel('Custom target (MB)').blur();
  await expect(resolution).toHaveValue('854');
  await page.getByRole('button', { name: 'Crop and rotate' }).click();
  await page.getByLabel('Editor rotation').selectOption('90');
  await expect(resolution).toHaveValue('854');
  await target.selectOption('off');
  await expect(resolution).toHaveValue('1920');
  await expect(card.locator('.quality-value')).toHaveText('Quality: 100% of auto');
});

test('target size stays available for a trimmed copy', async ({ page }) => {
  await page.getByRole('button', { name: 'Choose another video' }).click();
  await page.setInputFiles('#file', optimalFixture);
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  await card.getByLabel('Target size', { exact: true }).selectOption('25');
  await expect(card.getByLabel('Target size', { exact: true })).toBeEnabled();
  await expect(card).toContainText('The trimmed copy is already under your target size');
  await expect(card.getByRole('button', { name: 'Export', exact: true })).toBeVisible();
  const reset = card.getByRole('button', { name: 'Reset to auto: Target size' });
  await expect(reset).toBeEnabled();
  await reset.click();
  await expect(card.getByLabel('Target size', { exact: true })).toHaveValue('off');
});

test('settings and edit controls explain themselves with native hover tips', async ({ page }) => {
  const card = page.getByRole('region', { name: 'Export summary' });
  await card.locator('summary').click();
  for (const name of ['Target size', 'Quality', 'Resolution', 'Frame rate']) {
    await expect(
      card
        .getByLabel(name, { exact: true })
        .locator(
          'xpath=ancestor::div[contains(concat(" ", normalize-space(@class), " "), " setting ")][1]',
        ),
    ).toHaveAttribute('title', /\S/);
  }
  await card.getByLabel('Target size', { exact: true }).selectOption('custom');
  await expect(card.getByLabel('Custom target (MB)').locator('..')).toHaveAttribute('title', /\S/);
  await page.locator('.overlay-adjust > summary').click();
  await page.getByLabel('Text overlay', { exact: true }).check();
  await page.getByLabel('Overlay text', { exact: true }).fill('Hover tips');
  for (const name of [
    'Text opacity (%)',
    'Text size (% of height)',
    'Text anchor',
    'Add your font',
  ]) {
    await expect(
      page.getByLabel(name, { exact: true }).locator('xpath=ancestor::label'),
    ).toHaveAttribute('title', /\S/);
  }
  for (const name of [
    'Show original',
    'Crop and rotate',
    'Position overlay',
    'Set start to playhead',
    'Set end to playhead',
  ]) {
    await expect(page.getByRole('button', { name, exact: true })).toHaveAttribute('title', /\S/);
  }
  await expect(page.getByRole('slider', { name: 'Start', exact: true })).toHaveAttribute(
    'title',
    /\S/,
  );
  await page.getByRole('button', { name: 'Crop and rotate' }).click();
  await expect(page.getByLabel('Crop aspect ratio').locator('..')).toHaveAttribute('title', /\S/);
  await expect(
    page.getByRole('button', { name: 'Reset crop, rotation and mirror' }),
  ).toHaveAttribute('title', /\S/);
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Position overlay' }).click();
  await expect(page.getByRole('button', { name: 'Reset positions' })).toHaveAttribute(
    'title',
    /\S/,
  );
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('tab', { name: 'GIF', exact: true }).click();
  const gif = page.getByRole('region', { name: 'GIF summary' });
  await gif.locator('summary').click();
  for (const name of ['Size', 'Frame rate', 'Colours', 'File size', 'Loop']) {
    await expect(
      gif.getByLabel(name, { exact: true }).locator('xpath=ancestor::label'),
    ).toHaveAttribute('title', /\S/);
  }
  await page.getByRole('tab', { name: 'Extract audio', exact: true }).click();
  const audio = page.getByRole('region', { name: 'Audio summary' });
  await audio.locator('summary').click();
  await expect(audio.locator('label.choice')).toHaveCount(3);
  for (const row of await audio.locator('label.choice').all()) {
    await expect(row).toHaveAttribute('title', /\S/);
  }
  for (const name of ['Bitrate in kbps', 'Channels']) {
    await expect(audio.getByRole('group', { name, exact: true }).locator('..')).toHaveAttribute(
      'title',
      /\S/,
    );
  }
});
