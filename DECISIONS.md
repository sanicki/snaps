# Decisions

Judgment calls made during implementation. Architecture-level changes are asked about first; these are the smaller ones.

## Milestone 1: scaffold and deploy path

- **Dependency versions.** Vite 8, Preact 11, vite-plugin-pwa 2, Vitest 5, ESLint 10 with typescript-eslint 8. TypeScript is pinned to `~6.0` rather than 7.x because typescript-eslint supports `<6.1`.
- **OpenCV.js 4.12.0 rather than 5.0.0.** `@techstark/opencv-js` `latest` is `5.0.0-release.1`; 4.12 is the mature 4.x API the spec's function names target. Pinned exactly. Its build information confirms `USE_PTHREADS=0` and `SINGLE_FILE=1` (WASM embedded), so it needs no `SharedArrayBuffer` and no COOP/COEP headers.
- **How the worker loads OpenCV.** The bundle is imported with Vite's `?url` suffix, so it's emitted unchanged as `assets/opencv-[hash].js`. The worker `fetch`es it with a streaming reader (real byte progress for the UI) and evaluates it through a small CommonJS shim (`new Function('module', 'exports', ...)`). A static or dynamic `import` would hide download progress, and `importScripts` is unavailable in module workers. Progress uses the uncompressed size injected at build time (`__OPENCV_BYTES__`), because GitHub Pages serves gzip and `Content-Length` is then the compressed size.
- **Waiting for the runtime.** `onRuntimeInitialized` is used as the ready signal and the module's self-resolving `then` is removed, because awaiting the Emscripten module directly can loop forever (`src/cv/runtime.ts`).
- **Service worker takes control on first load** (`clientsClaim` + `skipWaiting`, `registerType: 'autoUpdate'`). Without `clientsClaim`, the first visit stays uncontrolled and an immediate offline reload fails. An update prompt can replace auto-update later if mid-session reloads become a problem.
- **Precache size limit** set to 32 MiB (the OpenCV asset is ~10.4 MiB). `scripts/check-precache.mjs` fails CI if the OpenCV chunk is missing from `sw.js`.
- **Base path normalization.** `actions/configure-pages` reports `base_path` without a trailing slash (`/snaps` or `""`), so `normalizeBasePath` accepts any slash form. In CI, if `configure-pages` fails (Pages not enabled yet, fork PRs), the workflow falls back to `/<repo>/` so the tests still run.
- **Three tsconfig projects**: app (DOM), worker and `src/cv` (WebWorker lib, no DOM, so CV code can't accidentally depend on the page), and node (configs, scripts, tests).
- **Icons** are original artwork rendered to PNG with Playwright's Chromium (`npm run icons`), so no image tooling dependency is added. The generated PNGs are committed. An `appleTouchIcon` field was added to `brand.ts` for iOS home-screen installs.
- **GitHub Action versions** (`checkout@v5`, `setup-node@v5`, `cache@v4`, `configure-pages@v5`, `upload-pages-artifact@v4`, `deploy-pages@v4`, `upload-artifact@v4`) are the major versions known at the time of writing; I couldn't query GitHub from the build environment to confirm the latest.
- **Playwright pinned to 1.63.0** to match the browser build available in the development environment. CI installs its own browsers for that version.
