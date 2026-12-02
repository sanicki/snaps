import { statSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import preact from '@preact/preset-vite';
import { VitePWA } from 'vite-plugin-pwa';
import { brand } from './src/config/brand.ts';
import { normalizeBasePath } from './src/config/base-path.ts';
import { themeCss } from './src/theme/palette.ts';

const base = normalizeBasePath(process.env.BASE_PATH);

// Uncompressed size of the OpenCV bundle. GitHub Pages serves it gzipped, so
// Content-Length is the compressed size and can't be used for progress.
const require = createRequire(import.meta.url);
const opencvBytes = statSync(require.resolve('@techstark/opencv-js/dist/opencv.js')).size;

/** Fills the brand placeholders in index.html from brand.ts. */
function brandHtml(): Plugin {
  const escape = (s: string): string =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return {
    name: 'snaps-brand-html',
    transformIndexHtml: {
      order: 'pre',
      handler: (html) =>
        html
          .replaceAll('%BRAND_NAME%', escape(brand.name))
          .replaceAll('%BRAND_DESCRIPTION%', escape(brand.description))
          .replaceAll('%BRAND_SEED%', escape(brand.seedColor))
          .replaceAll('%BRAND_FAVICON%', escape(`${base}${brand.favicon}`))
          .replaceAll('%BRAND_APPLE_ICON%', escape(`${base}${brand.appleTouchIcon}`)),
    },
  };
}

/** Serves the MD3 color tokens generated from the brand seed as a CSS module. */
function themeTokens(): Plugin {
  const id = 'virtual:theme-tokens.css';
  const resolved = `\0${id}`;
  return {
    name: 'snaps-theme-tokens',
    resolveId: (source) => (source === id ? resolved : undefined),
    load: (loadId) => (loadId === resolved ? themeCss(brand.seedColor) : undefined),
  };
}

export default defineConfig({
  base,
  define: {
    __OPENCV_BYTES__: JSON.stringify(opencvBytes),
  },
  worker: {
    format: 'es',
  },
  build: {
    target: 'es2022',
    // The OpenCV bundle is ~10 MB by design; don't warn about it.
    chunkSizeWarningLimit: 12_000,
  },
  plugins: [
    preact(),
    brandHtml(),
    themeTokens(),
    VitePWA({
      strategies: 'generateSW',
      registerType: 'autoUpdate',
      injectRegister: false,
      scope: base,
      manifest: {
        name: brand.name,
        short_name: brand.shortName,
        description: brand.description,
        theme_color: brand.seedColor,
        background_color: '#ffffff',
        display: 'standalone',
        orientation: 'portrait',
        start_url: base,
        scope: base,
        id: base,
        icons: brand.icons.map((icon) => ({ ...icon, src: `${base}${icon.src}` })),
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,wasm,svg,png,woff2}'],
        // OpenCV.js is ~10.4 MiB; the 2 MiB default would drop it from the precache.
        maximumFileSizeToCacheInBytes: 32 * 1024 * 1024,
        navigateFallback: `${base}index.html`,
        cleanupOutdatedCaches: true,
        // Take control on first visit so the app works offline without a second load.
        clientsClaim: true,
        skipWaiting: true,
      },
    }),
  ],
});
