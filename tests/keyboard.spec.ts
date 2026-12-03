import { expect, test, type Page } from '@playwright/test';
import { fakeSavePicker, pickedFiles } from './save-picker.ts';

// Runs in the "camera" project (Chrome's fake camera). Every interaction
// below is a key press: no clicks, taps or drags.

/** Accessible-ish name of the focused element: aria-label, its label, else its text. */
function focusedName(page: Page): Promise<string> {
  return page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return '';
    // A form control is named by its label.
    const label = el instanceof HTMLInputElement ? el.labels?.[0]?.textContent : undefined;
    return (el.getAttribute('aria-label') ?? label ?? el.textContent).trim().replace(/\s+/g, ' ');
  });
}

/** Presses Tab until the focused element's name matches, failing after a full cycle. */
async function tabTo(page: Page, name: RegExp, maxTabs = 80): Promise<void> {
  for (let i = 0; i < maxTabs; i++) {
    if (name.test(await focusedName(page))) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Couldn't reach ${String(name)} with Tab (last: "${await focusedName(page)}")`);
}

async function capturedCount(page: Page): Promise<number> {
  const text = (await page.getByTestId('frame-count').textContent()) ?? '';
  return Number(/(\d+) captured/.exec(text)?.[1] ?? 0);
}

test('keyboard only: capture, adjust every corner, save and export', async ({ page }) => {
  test.setTimeout(150_000);
  await fakeSavePicker(page);
  await page.goto('./#/capture');
  await expect(page.getByTestId('cv-status')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  await expect(page.getByTestId('camera-video')).toHaveJSProperty('readyState', 4, { timeout: 15_000 });

  // Turn auto-capture off in settings so every frame comes from the capture button.
  await tabTo(page, /^Settings$/);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('settings')).toBeVisible();
  await tabTo(page, /^Auto-capture$/);
  await page.keyboard.press('Space');
  await expect(page.getByRole('switch', { name: 'Auto-capture' })).toHaveAttribute('aria-checked', 'false');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('settings')).toBeHidden();

  // Capture with the manual button until three frames are in.
  await tabTo(page, /^Capture frame/);
  while ((await capturedCount(page)) < 3) {
    const before = await capturedCount(page);
    await page.keyboard.press('Enter');
    await expect.poll(() => capturedCount(page)).toBe(before + 1);
    await page.waitForTimeout(500); // let the fake video move on
  }
  await tabTo(page, /^Finish$/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/review$/, { timeout: 60_000 });
  await expect(page.getByTestId('review-result')).toBeVisible({ timeout: 30_000 });

  // Show the corner handles.
  await tabTo(page, /^Corners$/);
  await page.keyboard.press('Enter');

  // Adjust each corner: 2px left, 10px up (Shift+arrow), then check its position.
  for (const name of ['Top-left corner', 'Top-right corner', 'Bottom-right corner', 'Bottom-left corner']) {
    const handle = page.getByRole('slider', { name });
    await expect(handle).toBeVisible({ timeout: 30_000 });
    const before = /^(\d+), (\d+)/.exec((await handle.getAttribute('aria-valuetext')) ?? '');
    await tabTo(page, new RegExp(`^${name}$`));
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('Shift+ArrowUp');
    const x = Number(before?.[1]);
    const y = Number(before?.[2]);
    // Clamped at the image edge if the corner started there.
    await expect(handle).toHaveAttribute(
      'aria-valuetext',
      new RegExp(`^${String(Math.max(0, x - 2))}, ${String(Math.max(0, y - 10))} pixels`),
    );
  }

  await tabTo(page, /^Done$/);
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('review-result')).toBeVisible();

  await tabTo(page, /^Show original$/);
  await page.keyboard.press('Space');
  await expect(page.getByRole('button', { name: 'Show original' })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Space');

  await tabTo(page, /^Rotate right$/);
  await page.keyboard.press('Enter');
  // The Enhance radios: arrow keys move between Off, Auto and Strong.
  await tabTo(page, /^Auto$/);
  await page.keyboard.press('ArrowRight');
  await expect(page.getByRole('radio', { name: 'Strong' })).toBeChecked();
  await expect(page.getByText('Updating…')).toHaveCount(0, { timeout: 15_000 });

  await tabTo(page, /^Add to My Scans$/);
  await page.keyboard.press('Enter');
  const snackbar = page.getByTestId('snackbar');
  await expect(snackbar).toContainText('Added to My Scans', { timeout: 30_000 });

  // Go to My Scans through the snackbar's action.
  await tabTo(page, /^View$/);
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#\/gallery$/);
  const item = page.getByTestId('gallery-item');
  await expect(item).toHaveCount(1);
  // Rotated right, so the landscape print is now portrait.
  const [w, h] = /(\d+) by (\d+)/.exec((await item.textContent()) ?? '')?.slice(1).map(Number) ?? [];
  expect(h).toBeGreaterThan(w ?? Infinity);

  await tabTo(page, /^Scan from/);
  await page.keyboard.press('Enter');
  const dialog = page.getByTestId('scan-dialog');
  await expect(dialog.getByRole('img')).toBeVisible();

  await expect(dialog.getByText('Not saved to device')).toBeVisible();
  // Save: a JPEG through the save picker, opened at the Pictures folder.
  await tabTo(page, /^Save$/);
  await page.keyboard.press('Enter');
  await expect(dialog.getByText('Saved to device')).toBeVisible();
  expect(await pickedFiles(page)).toEqual([
    expect.objectContaining({ startIn: 'pictures', type: 'image/jpeg', suggestedName: expect.stringMatching(/^snaps-\d{8}-\d{6}\.jpg$/) }),
  ]);
  // Share: desktop Chromium can't share files, so it downloads instead.
  await tabTo(page, /^Share$/);
  await expect(dialog.getByRole('button', { name: 'Share' })).toHaveAttribute('aria-disabled', 'false');
  const download = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  expect((await download).suggestedFilename()).toMatch(/\.jpg$/);

  // Escape closes the dialog and focus returns to the scan.
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(item).toBeFocused();
});
