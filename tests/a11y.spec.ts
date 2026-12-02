import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

const VIEWS = [
  { route: 'capture', title: 'Capture' },
  { route: 'review', title: 'Review and adjust' },
  { route: 'gallery', title: 'Gallery' },
] as const;

const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

async function openView(page: Page, route: string, title: string): Promise<void> {
  await page.goto(`./#/${route}`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await page.evaluate(() => document.fonts.ready);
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
  for (const [colorScheme, clicks, forced] of [
    ['light', 2, 'dark'],
    ['dark', 1, 'light'],
  ] as const) {
    test(`forced ${forced} on a ${colorScheme} system has no violations @a11y`, async ({ browser }) => {
      const context = await browser.newContext({ colorScheme, reducedMotion: 'reduce' });
      const page = await context.newPage();
      for (const view of VIEWS) {
        await openView(page, view.route, view.title);
        if (view.route === 'capture') {
          for (let i = 0; i < clicks; i++) await page.getByTestId('theme-toggle').click();
        }
        await expect(page.locator('html')).toHaveAttribute('data-theme', forced);
        await expectNoAxeViolations(page);
      }
      await context.close();
    });
  }
});

test.describe('theme toggle', () => {
  test.use({ colorScheme: 'light', reducedMotion: 'reduce' });

  test('cycles System, Light, Dark and persists across reloads', async ({ page }) => {
    await page.goto('./#/gallery');
    const toggle = page.getByTestId('theme-toggle');
    const html = page.locator('html');
    const background = (): Promise<string> =>
      page.evaluate(() => getComputedStyle(document.body).backgroundColor);

    await expect(toggle).toHaveAttribute('data-mode', 'system');
    await expect(toggle).toHaveAccessibleName('Theme: System. Switch to Light');
    await expect(html).not.toHaveAttribute('data-theme');
    const lightBackground = await background();

    await toggle.click();
    await expect(toggle).toHaveAttribute('data-mode', 'light');
    await expect(html).toHaveAttribute('data-theme', 'light');
    await expect(page.getByTestId('live-region')).toHaveText('Theme set to Light');

    await toggle.click();
    await expect(html).toHaveAttribute('data-theme', 'dark');
    expect(await background()).not.toBe(lightBackground);

    await page.reload();
    await expect(page.getByTestId('theme-toggle')).toHaveAttribute('data-mode', 'dark');
    await expect(html).toHaveAttribute('data-theme', 'dark');

    await page.getByTestId('theme-toggle').click();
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
    await page.goto('./#/capture');
    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('main')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.getByRole('main')).toBeFocused();

    await page.getByRole('link', { name: 'Gallery' }).press('Enter');
    await expect(page).toHaveURL(/#\/gallery$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Gallery' })).toBeFocused();
    await expect(page).toHaveTitle('Gallery · Snaps');
    await expect(page.getByRole('link', { name: 'Gallery' })).toHaveAttribute('aria-current', 'page');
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

  test('unknown routes fall back to Capture without a 404', async ({ page }) => {
    await page.goto('./#/does-not-exist');
    await expect(page).toHaveURL(/#\/capture$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Capture');
  });
});
