import { defineConfig, devices } from '@playwright/test';
import { normalizeBasePath } from './src/config/base-path.ts';

// Must match the BASE_PATH that `dist/` was built with.
const base = normalizeBasePath(process.env.BASE_PATH ?? '/snaps/');
const port = 4173;

export default defineConfig({
  testDir: './tests',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  timeout: 60_000,
  use: {
    baseURL: `http://localhost:${String(port)}${base}`,
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    // Serves the production build; run `npm run build` (same BASE_PATH) first.
    command: `npx vite preview --port ${String(port)} --strictPort`,
    url: `http://localhost:${String(port)}${base}`,
    reuseExistingServer: !process.env.CI,
    env: { BASE_PATH: base },
  },
});
