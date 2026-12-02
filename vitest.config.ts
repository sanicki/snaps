import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
    // CV tests run the real OpenCV WASM pipeline several times.
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
