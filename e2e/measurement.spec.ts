import AxeBuilder from '@axe-core/playwright';
import { test, expect } from '@playwright/test';

test.use({ serviceWorkers: 'block' });
const worker = '**/measureWorker*.js*';

test('shows the read error when the measurement worker cannot load', async ({ page }) => {
  await page.route(worker, (route) => route.abort());
  await page.goto('/');
  await page.setInputFiles(
    '#file',
    new URL('../tests/fixtures/counter-30fps-ms.mkv', import.meta.url).pathname,
  );
  await expect(page.getByText('This video could not be opened')).toBeVisible();
});

for (const name of [
  'counter-30fps-ms.mkv',
  'counter-2997fps-ms.mkv',
  'h264-dts.mkv',
  'vp9-opus.webm',
]) {
  test('measures ' + name, { tag: '@mobile' }, async ({ page }) => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    await page.route(worker, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/');
    await page.setInputFiles(
      '#file',
      new URL('../tests/fixtures/' + name, import.meta.url).pathname,
    );
    await expect(
      page.locator('.export-summary').getByText('Measuring the video.', { exact: false }),
    ).toBeVisible();
    await expect(
      page.locator('[role="status"]').filter({ hasText: 'Measuring the video.' }),
    ).toHaveCount(1);
    await expect(page.locator('.file-summary')).not.toContainText('fps');
    await expect(
      page.locator('.export-summary button:enabled').filter({ hasText: /export/i }),
    ).toHaveCount(0);
    if (name === 'counter-30fps-ms.mkv')
      expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
    release();
    await expect(page.locator('.file-summary')).toContainText('fps');
    await page.goto('/e2e/harness.html');
    await page.setInputFiles(
      '#file',
      new URL('../tests/fixtures/' + name, import.meta.url).pathname,
    );
    const complete = await page.evaluate(() => window.vrHarness.readSource());
    expect(complete.ok).toBe(true);
    expect(await page.evaluate(() => window.vrHarness.readSource(true))).toEqual(complete);
  });
}
