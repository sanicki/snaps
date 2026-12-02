import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { seedScans } from './seed.ts';

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  expect(results.violations.map((v) => ({ id: v.id, help: v.help, targets: v.nodes.map((n) => n.target.join(' ')) }))).toEqual([]);
}

async function openSeeded(page: Page, route: 'review' | 'gallery'): Promise<void> {
  await page.goto('./#/gallery');
  await seedScans(page, { draft: true, gallery: 3 });
  await page.goto(`./#/${route}`);
  await page.reload();
}

async function waitForReview(page: Page): Promise<void> {
  await expect(page.getByRole('slider', { name: 'Top-left corner' })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('review-result')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Updating…')).toHaveCount(0);
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`seeded views, ${colorScheme}`, () => {
    test.use({ colorScheme, reducedMotion: 'reduce' });

    test('Review (restored draft) has no axe violations @a11y', async ({ page }) => {
      await openSeeded(page, 'review');
      await waitForReview(page);
      await expect(page.getByTestId('rejected-note')).toHaveText("Frame 4 couldn't be aligned and was left out.");
      await expectNoAxeViolations(page);
    });

    test('Gallery, scan dialog and delete confirmation have no axe violations @a11y', async ({ page }) => {
      await openSeeded(page, 'gallery');
      await expect(page.getByTestId('gallery-item')).toHaveCount(3);
      await expectNoAxeViolations(page);

      await page.getByTestId('gallery-item').first().click();
      const dialog = page.getByTestId('scan-dialog');
      await expect(dialog.getByRole('img')).toBeVisible();
      await expectNoAxeViolations(page);

      await dialog.getByRole('button', { name: 'Delete' }).click();
      await expect(page.getByTestId('confirm-delete')).toBeVisible();
      await expectNoAxeViolations(page);
    });
  });
}

test.describe('review behavior', () => {
  test.use({ reducedMotion: 'reduce' });

  test('corner handles move by arrow keys and announce their position', async ({ page }) => {
    await openSeeded(page, 'review');
    await waitForReview(page);
    const tl = page.getByRole('slider', { name: 'Top-left corner' });
    await expect(tl).toHaveAttribute('aria-valuetext', /^140, 100 pixels/);
    await tl.focus();
    await page.keyboard.press('ArrowRight');
    await page.keyboard.press('ArrowDown');
    await expect(tl).toHaveAttribute('aria-valuetext', /^141, 101 pixels/);
    await page.keyboard.press('Shift+ArrowRight');
    await expect(tl).toHaveAttribute('aria-valuetext', /^151, 101 pixels/);
  });

  test('edits survive a reload', async ({ page }) => {
    await openSeeded(page, 'review');
    await waitForReview(page);
    await page.getByRole('slider', { name: 'Bottom-right corner' }).focus();
    await page.keyboard.press('Shift+ArrowLeft');
    await page.getByRole('switch', { name: 'Enhance contrast' }).click();
    await expect(page.getByText('Updating…')).toHaveCount(0);
    await page.waitForTimeout(300); // let the draft write settle
    await page.reload();
    await waitForReview(page);
    await expect(page.getByRole('slider', { name: 'Bottom-right corner' })).toHaveAttribute('aria-valuetext', /^650, 500 pixels/);
    await expect(page.getByRole('switch', { name: 'Enhance contrast' })).toHaveAttribute('aria-checked', 'true');
  });

  test('the before/after slider follows the keyboard', async ({ page }) => {
    await openSeeded(page, 'review');
    await waitForReview(page);
    const slider = page.getByRole('slider', { name: 'Before and after comparison' });
    await slider.focus();
    await page.keyboard.press('ArrowRight');
    await expect(slider).toHaveAttribute('aria-valuenow', '55');
    await page.keyboard.press('Home');
    await expect(slider).toHaveAttribute('aria-valuenow', '0');
    await page.keyboard.press('End');
    await expect(slider).toHaveAttribute('aria-valuenow', '100');
  });

  test('rotating swaps the result orientation', async ({ page }) => {
    await openSeeded(page, 'review');
    await waitForReview(page);
    const result = page.getByTestId('review-result');
    const size = (): Promise<[number, number]> =>
      result.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]);
    const [w, h] = await size();
    expect(w).toBeGreaterThan(h);
    await page.getByRole('button', { name: 'Rotate right' }).click();
    await expect.poll(size).toEqual([h, w]);
  });
});

test.describe('gallery behavior', () => {
  test('deleting asks first and can be undone', async ({ page }) => {
    await openSeeded(page, 'gallery');
    const items = page.getByTestId('gallery-item');
    await expect(items).toHaveCount(3);
    await items.first().click();
    await page.getByTestId('scan-dialog').getByRole('button', { name: 'Delete' }).click();
    const confirm = page.getByTestId('confirm-delete');
    await confirm.getByRole('button', { name: 'Cancel' }).click();
    // Cancel returns to the scan, which is still there.
    await expect(confirm).toBeHidden();
    await expect(page.getByTestId('scan-dialog')).toBeVisible();
    await expect(items).toHaveCount(3);

    await page.getByTestId('scan-dialog').getByRole('button', { name: 'Delete' }).click();
    await confirm.getByRole('button', { name: 'Delete' }).click();
    await expect(items).toHaveCount(2);
    await page.getByTestId('snackbar').getByRole('button', { name: 'Undo' }).click();
    await expect(items).toHaveCount(3);
  });

  test('downloads PNG and JPEG, and Share falls back to a download', async ({ page }) => {
    await openSeeded(page, 'gallery');
    await page.getByTestId('gallery-item').first().click();
    const dialog = page.getByTestId('scan-dialog');
    await expect(dialog.getByRole('img')).toBeVisible();
    for (const [name, ext] of [
      ['Download PNG', 'png'],
      ['Download JPEG', 'jpg'],
    ] as const) {
      const download = page.waitForEvent('download');
      await dialog.getByRole('button', { name }).click();
      expect((await download).suggestedFilename()).toMatch(new RegExp(`^snaps-\\d{8}-\\d{6}\\.${ext}$`));
    }
    // Desktop Chromium can't share files, so Share downloads instead.
    const shared = page.waitForEvent('download');
    await dialog.getByRole('button', { name: 'Share' }).click();
    expect((await shared).suggestedFilename()).toMatch(/\.png$/);
  });

  test('shows the storage estimate', async ({ page }) => {
    await openSeeded(page, 'gallery');
    await expect(page.getByTestId('storage-estimate')).toHaveText(/This app is using .+ on this device\./);
  });
});

test('seeded Review and Gallery reflow at 320 CSS px @a11y', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await openSeeded(page, 'review');
  await waitForReview(page);
  const overflow = (): Promise<number> =>
    page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await overflow(), 'review').toBeLessThanOrEqual(0);
  await page.goto('./#/gallery');
  await expect(page.getByTestId('gallery-item')).toHaveCount(3);
  expect(await overflow(), 'gallery').toBeLessThanOrEqual(0);
  await page.getByTestId('gallery-item').first().click();
  await expect(page.getByTestId('scan-dialog').getByRole('img')).toBeVisible();
  expect(await overflow(), 'scan dialog').toBeLessThanOrEqual(0);
});

test('every visible control on seeded Review, Gallery and the scan dialog is at least 48x48 @a11y', async ({ page }) => {
  const small = (): Promise<{ name: string; w: number; h: number }[]> =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('button, a[href], input, select, summary, [role="slider"], [role="switch"]')]
        .filter((el) => !el.classList.contains('skip-link') && el.checkVisibility())
        .map((el) => {
          const r = el.getBoundingClientRect();
          return { name: (el.getAttribute('aria-label') ?? el.textContent).trim(), w: r.width, h: r.height };
        })
        .filter((r) => r.w < 48 || r.h < 48),
    );
  await openSeeded(page, 'review');
  await waitForReview(page);
  expect(await small(), 'review').toEqual([]);
  await page.goto('./#/gallery');
  await expect(page.getByTestId('gallery-item')).toHaveCount(3);
  expect(await small(), 'gallery').toEqual([]);
  await page.getByTestId('gallery-item').first().click();
  await expect(page.getByTestId('scan-dialog').getByRole('img')).toBeVisible();
  expect(await small(), 'scan dialog').toEqual([]);
});
