import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fakeSavePicker, pickedFiles } from './save-picker.ts';

// Runs in the "camera" project: Chrome's fake camera plays
// tests/fixtures/print.y4m, a print that holds straight-on and then with
// each of the four dots under the screen center, in a 10 s loop.

/** Records every live-region announcement, since each one replaces the last. */
async function recordAnnouncements(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const log: string[] = [];
    (window as unknown as { __announcements: string[] }).__announcements = log;
    new MutationObserver(() => {
      const text = document.querySelector('[data-testid="live-region"]')?.textContent.trim();
      if (text && log.at(-1) !== text) log.push(text);
    }).observe(document, { subtree: true, childList: true, characterData: true });
  });
}

function announcements(page: Page): Promise<string[]> {
  return page.evaluate(() => (window as unknown as { __announcements: string[] }).__announcements);
}

async function openCapture(page: Page): Promise<void> {
  await page.goto('./#/capture');
  await expect(page.getByTestId('cv-status')).toHaveAttribute('data-state', 'ready', { timeout: 30_000 });
  // Permission is pre-granted, so the camera starts without a click.
  await expect(page.getByTestId('camera-video')).toHaveJSProperty('readyState', 4, { timeout: 15_000 });
}

/** Auto-capture lives in the settings dialog: open it, set the switch, close it. */
async function setAutoCapture(page: Page, on: boolean): Promise<void> {
  await page.getByTestId('settings-button').click();
  const toggle = page.getByRole('switch', { name: 'Auto-capture' });
  if ((await toggle.getAttribute('aria-checked')) !== String(on)) await toggle.click();
  await expect(toggle).toHaveAttribute('aria-checked', String(on));
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByTestId('settings')).toBeHidden();
}

/**
 * Presses the capture button once "Photo found" has held for a moment. The
 * outline is only found with the whole print in view: during the fixture's
 * straight-on hold (1.5 s) and briefly while it moves between dots.
 */
async function pressWhenPhotoHeld(page: Page): Promise<void> {
  const instruction = page.getByTestId('capture-instruction');
  for (let attempt = 0; attempt < 20; attempt++) {
    await expect(instruction).toHaveText(/^Photo found/, { timeout: 15_000 });
    await page.waitForTimeout(900);
    if ((await instruction.innerText()).startsWith('Photo found')) {
      await page.getByTestId('shutter').click();
      return;
    }
  }
  throw new Error('"Photo found" never held for 900 ms');
}

test.describe('capture flow (fake camera)', () => {
  test.describe.configure({ timeout: 120_000 });

  test('frame 1 by button, then auto-captures each dot, processes and reaches Review', async ({ page }) => {
    await recordAnnouncements(page);
    await openCapture(page);
    await setAutoCapture(page, true);

    // Frame 1 is never automatic, even with the photo found and held still.
    await expect(page.getByTestId('capture-instruction')).toHaveText(/^Photo found/, { timeout: 15_000 });
    await page.waitForTimeout(2500);
    await expect(page.getByTestId('frame-count')).toContainText('0 captured');
    // By now the fixture has moved on; press the button during its next
    // straight-on hold, as a user would once the whole photo is in view.
    await pressWhenPhotoHeld(page);
    await expect(page.getByTestId('frame-count')).toContainText('1 captured');

    await expect(page).toHaveURL(/#\/review$/, { timeout: 90_000 });
    await expect(page.getByRole('heading', { level: 1, name: 'Review' })).toBeAttached();
    const result = page.getByTestId('review-result');
    await expect(result).toBeVisible({ timeout: 15_000 });
    expect(await result.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(100);
    await expect(page.getByText(/Glare-free from 5 of 5 frames/)).toBeVisible();

    const said = await announcements(page);
    for (const expected of [
      'Photo detected',
      'Frame 1 captured. Move the phone until the circle covers one of the 4 dots.',
      'Frame 2 captured. 3 dots left.',
      'Frame 4 captured. 1 dot left.',
      'Frame 5 captured. Processing glare removal',
      'Glare removal finished. Opening review.',
    ]) {
      expect(said, `announced "${expected}"`).toContain(expected);
    }
    // Each dot was reached under the circle (the fixture visits all four).
    for (const dot of ['top-left', 'top-right', 'bottom-right', 'bottom-left']) {
      expect(said, `reached the ${dot} dot`).toContain(`Over the ${dot} dot. Hold still.`);
    }
    // Throttled: never the same message twice in a row.
    said.forEach((m, i) => {
      expect(m).not.toBe(said[i - 1]);
    });
  });

  test('manual capture with undo, finishing early at three frames', async ({ page }) => {
    await openCapture(page);
    await setAutoCapture(page, false);
    const shutter = page.getByTestId('shutter');
    const count = page.getByTestId('frame-count');
    const finish = page.getByRole('button', { name: 'Finish' });
    const undo = page.getByRole('button', { name: 'Undo last frame' });

    await expect(undo).toHaveAttribute('aria-disabled', 'true');
    await expect(finish).toHaveAttribute('aria-disabled', 'true');

    await shutter.click();
    await expect(count).toContainText('1 captured');
    await expect(page.getByTestId('debug-capture')).toHaveText(/^\d+×\d+ via (takePhoto|video-frame)$/);
    await shutter.click();
    await expect(count).toContainText('2 captured');
    await undo.click();
    await expect(count).toContainText('1 captured');
    await page.waitForTimeout(600); // let the fake video move on a little
    await shutter.click();
    await expect(count).toContainText('2 captured');
    await page.waitForTimeout(600);
    await shutter.click();
    await expect(count).toContainText('3 captured');

    await expect(finish).toHaveAttribute('aria-disabled', 'false');
    await finish.click();
    await expect(page.getByTestId('processing')).toBeVisible();
    await expect(page.getByTestId('live-region')).toHaveText(/Processing glare removal|Aligning|Preparing/);
    await expect(page).toHaveURL(/#\/review$/, { timeout: 60_000 });
    await expect(page.getByTestId('review-result')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/of 3 frames/)).toBeVisible();

    // The fake camera is 480×360: Review warns that the capture was low-resolution.
    await expect(page.getByTestId('low-resolution')).toContainText('480×360');

    // Debug export, in the settings' Diagnostics: one ZIP with every raw
    // frame and the capture details.
    await page.getByTestId('settings-button').click();
    const settings = page.getByTestId('settings');
    await settings.getByText('Diagnostics').click();
    const debug = settings.getByTestId('debug-export');
    await debug.locator('summary').click();
    const downloadEvent = page.waitForEvent('download');
    await debug.getByRole('button', { name: 'Download raw frames' }).click();
    const download = await downloadEvent;
    expect(download.suggestedFilename()).toMatch(/^snaps-\d{8}-\d{6}-raw-frames\.zip$/);
    const zipPath = await download.path();
    const { execFileSync } = await import('node:child_process');
    const listing = JSON.parse(
      execFileSync(
        'python3',
        [
          '-c',
          'import sys,zipfile,json;z=zipfile.ZipFile(sys.argv[1]);z.testzip();print(json.dumps({"names":z.namelist(),"info":json.loads(z.read("capture.json"))}))',
          zipPath,
        ],
        { encoding: 'utf8' },
      ),
    ) as { names: string[]; info: { frames: unknown[]; capture: { frames: { method: string; width: number }[] } } };
    expect(listing.names).toEqual(['frame-1.jpg', 'frame-2.jpg', 'frame-3.jpg', 'capture.json']);
    expect(listing.info.capture.frames).toHaveLength(3);
    expect(listing.info.capture.frames[0]?.width).toBe(480);
  });

  test('a saved scan reopens in Review, and saving changes updates it', async ({ page }) => {
    await fakeSavePicker(page);
    await openCapture(page);
    await setAutoCapture(page, false);
    const shutter = page.getByTestId('shutter');
    for (let n = 1; n <= 3; n++) {
      await shutter.click();
      await expect(page.getByTestId('frame-count')).toContainText(`${String(n)} captured`);
      await page.waitForTimeout(600);
    }
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page).toHaveURL(/#\/review$/, { timeout: 60_000 });
    await expect(page.getByTestId('review-result')).toBeVisible({ timeout: 15_000 });

    // Review only adds the scan to My Scans; saving to the device is from there.
    await page.getByRole('button', { name: 'Add to My Scans' }).click();
    await expect(page.getByTestId('snackbar')).toContainText('Added to My Scans', { timeout: 30_000 });
    expect(await pickedFiles(page)).toEqual([]);
    // Added once: saving again updates it.
    await expect(page.getByRole('button', { name: 'Update My Scans' })).toBeVisible();

    await page.goto('./#/gallery');
    const item = page.getByTestId('gallery-item');
    await expect(item).toHaveCount(1);
    await expect(item).toContainText('Not saved to device');
    await item.click();
    await expect(page.getByTestId('scan-dialog').locator('.viewer__actions button')).toHaveText(['Save', 'Share', 'Edit', 'Delete']);
    await page.getByTestId('scan-dialog').getByRole('button', { name: 'Save', exact: true }).click();
    await expect(page.getByTestId('scan-dialog').getByText('Saved to device')).toBeVisible();
    expect(await pickedFiles(page)).toEqual([
      expect.objectContaining({ startIn: 'pictures', type: 'image/jpeg', suggestedName: expect.stringMatching(/\.jpg$/) }),
    ]);
    await page.getByTestId('scan-dialog').getByRole('button', { name: 'Close', exact: true }).click();
    const size = async (): Promise<number[]> =>
      /(\d+) by (\d+)/.exec((await item.textContent()) ?? '')?.slice(1).map(Number) ?? [];
    const [w0, h0] = await size();
    await item.click();
    // Review still holds this scan (already saved), so no discard prompt.
    await page.getByTestId('scan-dialog').getByRole('button', { name: 'Edit' }).click();
    await expect(page).toHaveURL(/#\/review$/);
    // A reopened scan closes back to My Scans instead of retaking.
    await expect(page.getByRole('button', { name: 'Close', exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Update My Scans' })).toBeVisible();
    await expect(page.getByTestId('review-result')).toBeVisible({ timeout: 15_000 });

    await page.getByRole('button', { name: 'Rotate right' }).click();
    await expect(page.getByText('Updating…')).toHaveCount(0, { timeout: 15_000 });
    await page.getByRole('button', { name: 'Update My Scans' }).click();
    await expect(page.getByTestId('snackbar')).toContainText('My Scans updated', { timeout: 30_000 });

    await page.goto('./#/gallery');
    await expect(item).toHaveCount(1);
    expect(await size()).toEqual([h0, w0]);
    // The copy on the device is the old version now.
    await expect(item).toContainText('Not saved to device');

    // Reopening survives a reload (the draft keeps which scan is being edited).
    await item.click();
    await page.getByTestId('scan-dialog').getByRole('button', { name: 'Edit' }).click();
    await expect(page.getByRole('button', { name: 'Update My Scans' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Update My Scans' })).toBeVisible({ timeout: 15_000 });
  });

  for (const colorScheme of ['light', 'dark'] as const) {
    test(`live capture view has no axe violations (${colorScheme}) @a11y`, async ({ page }) => {
      await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
      await openCapture(page);
      await setAutoCapture(page, false);
      await expect(page.getByTestId('capture-instruction')).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target.join(' ')) }))).toEqual([]);
    });
  }
});
