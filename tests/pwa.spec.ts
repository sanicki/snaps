import { expect, test } from '@playwright/test';

test.describe('PWA deploy path', () => {
  test('serves the app under the base path with brand metadata', async ({ page, baseURL }) => {
    await page.goto('./');
    await expect(page).toHaveTitle(/Snaps/);
    const manifestHref = await page.locator('link[rel="manifest"]').getAttribute('href');
    expect(manifestHref).toBe(`${new URL(baseURL ?? '').pathname}manifest.webmanifest`);
  });

  test('registers the service worker and reloads offline', async ({ page, context, baseURL }) => {
    await page.goto('./');

    const scope = await page.evaluate(async () => {
      const registration = await navigator.serviceWorker.ready;
      return registration.scope;
    });
    expect(scope).toBe(baseURL);

    // Wait until the page is controlled so the reload goes through the SW.
    await page.waitForFunction(() => navigator.serviceWorker.controller !== null);
    // OpenCV loading online proves the worker URL resolves under the base path.
    await expect(page.getByTestId('cv-status')).toHaveAttribute('data-state', 'ready');

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Capture');
    // The ~10 MB OpenCV bundle must come from the precache.
    await expect(page.getByTestId('cv-status')).toHaveAttribute('data-state', 'ready');
    await context.setOffline(false);
  });
});
