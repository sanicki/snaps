import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const VIEWS = [
  { route: 'capture', title: 'Scan' },
  { route: 'review', title: 'Review' },
  { route: 'gallery', title: 'My Scans' },
] as const;

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function openView(page: Page, route: string, title: string): Promise<void> {
  await page.goto(`./#/${route}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await page.evaluate(() => document.fonts.ready);
}

async function chooseTheme(page: Page, label: string): Promise<void> {
  await page.getByTestId('settings-button').click();
  await page.getByRole('radio', { name: label }).check();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await expect(page.getByTestId('settings')).toBeHidden();
}

async function expectNoAxeViolations(page: Page): Promise<void> {
  const results = await new AxeBuilder({ page }).withTags(AXE_TAGS).analyze();
  const summary = results.violations.map((v) => ({
    id: v.id,
    impact: v.impact,
    help: v.help,
    targets: v.nodes.map((n) => n.target.join(' ')),
  }));
  expect(summary).toEqual([]);
}

for (const colorScheme of ['light', 'dark'] as const) {
  for (const reducedMotion of ['no-preference', 'reduce'] as const) {
    test.describe(`axe: ${colorScheme} scheme, ${reducedMotion} motion`, () => {
      test.use({ colorScheme, reducedMotion });
      for (const view of VIEWS) {
        test(`${view.route} view has no violations @a11y`, async ({ page }) => {
          await openView(page, view.route, view.title);
          await expectNoAxeViolations(page);
        });
      }
    });
  }
}

test.describe('forced themes', () => {
  // Forcing the opposite of the OS scheme exercises the data-theme overrides.
  for (const [colorScheme, label, forced] of [
    ['light', 'Dark', 'dark'],
    ['dark', 'Light', 'light'],
  ] as const) {
    test(`forced ${forced} on a ${colorScheme} system has no violations @a11y`, async ({ browser }) => {
      const context = await browser.newContext({ colorScheme, reducedMotion: 'reduce' });
      const page = await context.newPage();
      for (const view of VIEWS) {
        await openView(page, view.route, view.title);
        if (view.route === 'capture') await chooseTheme(page, label);
        await expect(page.locator('html')).toHaveAttribute('data-theme', forced);
        await expectNoAxeViolations(page);
      }
      await context.close();
    });
  }
});

test.describe('theme setting', () => {
  test.use({ colorScheme: 'light', reducedMotion: 'reduce' });

  test('offers Match the device, Light and Dark in settings and persists across reloads', async ({ page }) => {
    await page.goto('./#/gallery');
    const html = page.locator('html');
    const background = (): Promise<string> =>
      page.evaluate(() => getComputedStyle(document.body).backgroundColor);

    await page.getByTestId('settings-button').click();
    const dialog = page.getByTestId('settings');
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('radio', { name: 'Match the device' })).toBeChecked();
    await expect(html).not.toHaveAttribute('data-theme');
    const lightBackground = await background();

    await dialog.getByRole('radio', { name: 'Light' }).check();
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(page.getByTestId('live-region')).toHaveText('Theme set to Light');

    await dialog.getByRole('radio', { name: 'Dark' }).check();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    expect(await background()).not.toBe(lightBackground);

    await page.reload();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    await page.getByTestId('settings-button').click();
    await expect(page.getByTestId('settings').getByRole('radio', { name: 'Dark' })).toBeChecked();

    await page.getByTestId('settings').getByRole('radio', { name: 'Match the device' }).check();
    await expect(html).not.toHaveAttribute('data-theme');
    expect(await background()).toBe(lightBackground);
  });
});

test.describe('motion tokens', () => {
  for (const [reducedMotion, expected] of [
    ['no-preference', '0.25s, 0.25s'],
    ['reduce', '0s, 0s'],
  ] as const) {
    test(`durations follow prefers-reduced-motion: ${reducedMotion}`, async ({ page }) => {
      await page.emulateMedia({ reducedMotion });
      await page.goto('./#/capture');
      // body transitions use --md-sys-motion-duration-medium1 (250ms).
      const duration = await page.evaluate(() => getComputedStyle(document.body).transitionDuration);
      expect(duration).toBe(expected);
    });
  }
});

test.describe('shell', () => {
  test('every visible control is at least 48x48 @a11y', async ({ page }) => {
    for (const view of VIEWS) {
      await openView(page, view.route, view.title);
      const small = await page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>('button, a[href], input, [role="slider"]')]
          .filter((el) => !el.classList.contains('skip-link') && el.checkVisibility())
          .map((el) => {
            const r = el.getBoundingClientRect();
            return { name: el.textContent.trim() || el.getAttribute('aria-label'), w: r.width, h: r.height };
          })
          .filter((r) => r.w < 48 || r.h < 48),
      );
      expect(small, `${view.route} view`).toEqual([]);
    }
  });

  test('has landmarks, a skip link and moves focus to the view title on navigation', async ({ page }) => {
    // The camera view is full screen, so the app bar is on the other views.
    await page.goto('./#/gallery');
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();

    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Scan', exact: true }).press('Enter');
    await expect(page).toHaveURL(/#\/capture$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Scan' })).toBeFocused();
    await expect(page).toHaveTitle('Scan · Snaps');
    await expect(page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Scan', exact: true })).toHaveAttribute('aria-current', 'page');
  });

  test('every view reflows at 320 CSS px without horizontal scrolling @a11y', async ({ page }) => {
    // WCAG 1.4.10: 320px wide is what 1280px at 400% zoom gives.
    await page.setViewportSize({ width: 320, height: 640 });
    for (const view of VIEWS) {
      await openView(page, view.route, view.title);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, `${view.route} view`).toBeLessThanOrEqual(0);
    }
  });

  test('the camera view fits the screen without scrolling, controls above the navigation', async ({ page }) => {
    // Phone sizes, including a Galaxy Z Flip7's narrow, tall screen.
    for (const [width, height] of [
      [412, 915],
      [360, 780],
      [344, 882],
      [320, 640],
    ] as const) {
      await page.setViewportSize({ width, height });
      await openView(page, 'capture', 'Scan');
      const layout = await page.evaluate(() => {
        const box = (sel: string) => document.querySelector(sel)?.getBoundingClientRect();
        return {
          scroll: document.documentElement.scrollHeight - innerHeight,
          appHeight: getComputedStyle(document.documentElement).getPropertyValue('--app-height'),
          shutterBottom: box('[data-testid="shutter"]')?.bottom ?? Infinity,
          navTop: box('.nav')?.top ?? 0,
        };
      });
      expect(layout.appHeight, `${String(width)}×${String(height)}`).toBe(`${String(height)}px`);
      expect(layout.scroll, `${String(width)}×${String(height)} scrolls`).toBeLessThanOrEqual(0);
      expect(layout.shutterBottom, `${String(width)}×${String(height)} shutter under the nav`).toBeLessThanOrEqual(layout.navTop);
    }
  });

  test('unknown routes fall back to Scan without a 404', async ({ page }) => {
    await page.goto('./#/does-not-exist');
    await expect(page).toHaveURL(/#\/capture$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Scan');
  });
});
