# Snaps

An open-source Progressive Web App that scans printed photos without glare, in the spirit of Google's [PhotoScan](https://research.google/blog/photoscan-taking-glare-free-pictures-of-pictures/). It captures several frames from slightly different angles, aligns them, and blends them so the shifting reflections drop out. Everything runs in the browser: nothing is uploaded, it deploys as static files to GitHub Pages, and it works offline after the first visit.

"Snaps" is a placeholder name; see [Branding](#branding).

## How it works

1. **Capture.** Hold the phone straight over the print and press the capture button for frame 1 (the detected outline is shown as a guide). Four dots then appear on the photo, near its corners, with a circle in the center of the screen. Move the phone until the circle covers each dot; a frame is captured automatically at each one (a blurry frame is rejected and you're asked to hold still). The app tracks the photo as you move, so the dots stay on it even when part of the print leaves the screen. A light's reflection moves across the print as the viewing angle changes. The capture button always works too.
2. **Process.** Each frame is aligned to frame 1 with a homography, refined with grid optical flow (prints are rarely perfectly flat), exposure-matched, and folded into a soft minimum: the expected darkest value at each pixel. Glare only adds light and moves between frames, so it gets almost no weight, and the soft blend avoids seams between frames.
3. **Review.** The result is shown once; hold it to see the original. Corners shows the handles on the original, Rotate turns it, and Enhance picks Off, Auto or Strong. Retake and Save stay at the bottom. Only the final unwarp re-runs on each change.
4. **Save to Photos.** One button keeps the scan in **My scans** (the app's own list, in IndexedDB) and puts a copy in the phone's photos. A web app can't write to the camera roll itself, so each platform gets the closest route: the browser's save dialog opened at Pictures (Chrome on Android and desktop), the share sheet's "Save Image" (iPhone and iPad, after a "One more step" prompt), or a download elsewhere. Each scan in My scans says where its copy is ("In your Photos", "In your Downloads" or "Not in your Photos yet").
5. **My scans.** Tap a scan to edit it again (corners, rotation, enhancement), save it to Photos, send it to family or another app (the share sheet), or delete it. Settings (the gear) holds the camera options, theme, photo format (JPEG or PNG), storage and diagnostics.

## Architecture

```mermaid
flowchart LR
  subgraph main["Main thread (Preact)"]
    Capture[Capture view<br/>CaptureController] -->|preview ImageBitmaps,<br/>full frames| Client[CvClient]
    Review[Review view] -->|render requests| Client
    Gallery[My scans view] --> IDB[(IndexedDB)]
    Review --> IDB
  end
  subgraph worker["Worker"]
    Router[cv.worker.ts<br/>message router] --> CV[src/cv<br/>pure CV functions]
    Router --> Frames[FrameStore<br/>ImageBitmaps]
    Router --> Cache[cached blend +<br/>frame 1]
  end
  Client <-->|typed protocol<br/>src/cv/protocol.ts| Router
```

| Path | What it holds |
|---|---|
| `src/config/brand.ts` | Name, short name, description, seed color and icon paths. The manifest, `<title>` and color tokens are generated from it. |
| `src/theme/` | MD3 color tokens generated from the seed (CIELAB tone palettes), theme mode (System / Light / Dark). |
| `src/styles/` | Design tokens (type scale, spacing, shape, elevation, state layers, motion) and component styles. |
| `src/views/`, `src/ui/`, `src/review/` | Preact views and components. Hash routes (`#/capture`, `#/review`, `#/gallery`) so refreshes never hit a Pages 404. |
| `src/camera/`, `src/capture/` | getUserMedia and lens choice, frame grabbing, the detection loop, corner smoothing, guidance and auto-capture. |
| `src/cv/` | The CV pipeline as pure functions that take the `cv` object and Mats, so Vitest can test them in Node. Includes the scope helper and the worker protocol. |
| `src/workers/` | The OpenCV worker: loads OpenCV.js with progress, stores frames, caches the result, encodes images. |
| `src/storage/` | IndexedDB schema, the gallery store and the Review draft. |
| `scripts/` | Icon, icon-set and fake-camera fixture generators; the precache check. |
| `tests/` | Playwright e2e and accessibility tests. Unit tests sit next to the code (`*.test.ts`). |

### Threads and memory

- **OpenCV only runs in the worker.** The ~10 MB OpenCV.js bundle is fetched with a streaming reader (for real download progress) and evaluated once. The worker waits for the WASM runtime before handling queued messages, and handles requests strictly in order. The main bundle contains no CV code.
- **Every OpenCV object goes through `withScope`** (`src/cv/scope.ts`), which deletes everything it tracked in a `finally` block and keeps a live-object counter for the leak tests.
- **One frame at a time.** Captured frames are kept as `ImageBitmap`s (outside the WASM heap) and drawn at working resolution only when processed: load → align → refine and warp → normalize → accumulate → delete. The soft minimum streams over typed arrays, keeping only per-pixel running sums, never the whole aligned stack.
- **Resolution goes to the print.** The working resolution (2400 px by default; the "Detail" setting offers 3000 px) applies to the print's region, frame 1's outline plus a margin, not the whole frame. Frames are loaded at the scale that gives the region that budget, never upscaled, so a print filling 60% of a 12 MP photo keeps about its native resolution. On a 3200×2400 test capture this gave the print 66% more pixels than scaling the whole frame. Peak WASM heap is logged per run (`[cv] processed … peak WASM heap N MiB`).

### The CV pipeline (`src/cv/`)

| Stage | File | Summary |
|---|---|---|
| 1. Outline detection and tracking | `detect.ts`, `track.ts` | Edges from gray and color saturation at several median-based Canny thresholds, a gap-closing morphology step, contours, `approxPolyDP` or a convex-hull quad fit, then corners refined by intersecting lines fitted to each side. Otsu masks of gray and saturation as a second candidate source. Each candidate must contrast with its surroundings on all four sides; scored by that contrast, area and rectangularity. Runs live as a framing guide, then on frame 1's full photo for the processing region and outline, whose sides are then refitted to the edges in the finished blend for the crop corners. After frame 1: the photo is tracked by matching ORB features (500, 4 levels, 640 px) against the frame-1 preview, so the dots follow it even when it's partly off screen. |
| 2. Luminance normalization | `vignette.ts`, `normalize.ts` | Optional lens vignetting correction (off by default: a radial falloff fitted per frame against frame 1, then removed from the blend). Luma histogram matching to frame 1, excluding pixels > 240 in either frame, applied as a smoothed per-pixel RGB gain (no color shift, no Lab round trip). Runs after warping so both histograms cover the same part of the print. |
| 3. Alignment | `align.ts` | ORB (3000) on ~1000 px gray with glare masked out, Hamming kNN + ratio test (0.75), RANSAC homography (3 px) refit on tight inliers, scaled to working resolution. Rejects < 40 inliers or implausible homographies. |
| 3b. Flow refinement | `flow.ts` | Pyramidal Lucas–Kanade at a 24 px grid of control points on 800 px gray (after brightness matching), with forward–backward, glare, texture and error checks; gaps filled and median-smoothed; per-pixel motion bilinearly interpolated. Homography and flow are combined into one `remap`, and the flow is kept only if it improves alignment. |
| 4. Glare removal | `softmin.ts` | Soft minimum over valid frames: colors weighted by exp(−(Y − Ymin)/6) on luminance, times a weight that ramps up from each warped frame's boundary (distance transform). Streamed one frame at a time. |
| 5. Unwarp | `unwarp.ts`, `levels.ts` | Bicubic perspective unwarp sized from average opposing edges, 90° rotation, auto levels (on by default), optional CLAHE on L. Encoded in the worker with `OffscreenCanvas.convertToBlob`, or on the main thread if that isn't available. |

`pipeline.ts` runs stages 2–4 and reports progress. The method follows the PhotoScan post: a reference frame plus four, ORB features and homographies, grid optical-flow refinement, and a soft minimum. Design decisions and their reasons are recorded in [`DECISIONS.md`](DECISIONS.md).

## Local development

Requires Node 22.

```sh
npm install
npm run dev              # http://localhost:5173/ (the camera needs localhost or HTTPS)
npm run lint
npm run typecheck
npm test                 # unit tests (Vitest, Node): CV accuracy and memory, logic helpers
BASE_PATH=/snaps/ npm run build
npm run check:precache   # fails if OpenCV is missing from the service worker precache
npm run test:e2e         # all Playwright tests against `vite preview` (BASE_PATH defaults to /snaps/)
npm run test:a11y        # just the @a11y tests: axe (WCAG 2.2 AA), touch targets, reflow
```

The e2e tests serve the existing `dist/`, so build with the same `BASE_PATH` first.

Playwright has two projects:
- **chromium**: views, themes, Review and Gallery, seeded through IndexedDB (`tests/seed.ts`), so they don't need the camera or the pipeline.
- **camera**: Pixel 7 emulation with Chrome's fake camera playing `tests/fixtures/print.y4m`. Covers a fully auto-captured scan, a manual scan, and the keyboard-only test. The video is generated by `scripts/make-fixture.mjs` (about 26 MB, gitignored, under a second to build) and created automatically by the Playwright global setup.

Other scripts: `npm run icons` regenerates the app icons from the seed color, `npm run fixture` rebuilds the fake-camera video, and `node scripts/make-icon-set.mjs <dir>` regenerates the Material Symbols subset (see the script's header).

Manual device checks that automation can't cover (cameras, screen readers, zoom, performance on phones) are listed per milestone in [`TESTING.md`](TESTING.md).

## Deployment

`.github/workflows/deploy.yml` runs on pushes to `main` and on pull requests: `npm ci`, lint, typecheck, unit tests, the production build, the precache check, then all Playwright tests (Playwright browsers are cached). On `main` it also deploys `dist/` with `actions/upload-pages-artifact` and `actions/deploy-pages`.

The base path comes from `actions/configure-pages`, so both project sites (`/<repo>/`) and `<user>.github.io` repositories (`/`) work. The manifest's `start_url` and `scope`, the service worker scope, the worker URL and font URLs all resolve under it.

**One-time setup:** in the repository's **Settings > Pages > Source**, choose **GitHub Actions**.

GitHub Pages can't send COOP/COEP headers, so the app uses the single-threaded OpenCV build and nothing that needs `SharedArrayBuffer`.

## Branding

The name, short name, description, seed color and icon paths live in `src/config/brand.ts`. The web manifest, page titles, download file names and Material Design 3 color tokens are generated from it. After changing the seed color, run `npm run icons` to regenerate the app icons.

## Bundle sizes

Production build with `BASE_PATH=/snaps/`. Gzip is what GitHub Pages serves.

| File | Size | Gzip |
|---|---:|---:|
| `assets/opencv-*.js` (OpenCV.js 4.12, WASM embedded) | 10.37 MiB | 3.36 MiB |
| `assets/index-*.js` (app, Preact) | 75.0 KiB | 25.9 KiB |
| `assets/index-*.css` | 26.1 KiB | 5.1 KiB |
| `assets/cv.worker-*.js` (worker and CV code) | 17.2 KiB | 6.9 KiB |
| `assets/roboto-latin-wght-normal-*.woff2` | 42.1 KiB | (already compressed) |
| `workbox-*.js` + `sw.js` (service worker) | 16.4 KiB | 6.0 KiB |
| `assets/workbox-window*.js` | 5.5 KiB | 2.2 KiB |
| `index.html` + `manifest.webmanifest` | 1.3 KiB | 0.7 KiB |

The first visit downloads about 3.5 MiB compressed, nearly all of it OpenCV. The service worker precaches 13 files (10.6 MiB uncompressed), so later visits work offline.

## Performance

Measured in desktop Chromium on the development machine: live outline detection ran at about 80 fps and live tracking (after frame 1) at about 25 fps, and a 5-frame scan at 2400×1800, including flow refinement, processed in 3.7–4.0 s with a peak WASM heap of 128 MiB (the heap never grew past its initial size). The targets are ≥ 8 fps detection and about 10 s per scan **on a mid-range phone**, which hasn't been measured yet: Chromium's CPU throttling doesn't slow web workers, so it can't simulate a phone here. The phone checks are in `TESTING.md`.

## Known limitations

- **Mildly curled prints only.** Optical flow corrects small deviations from flat (a few pixels), and the flow is capped so it can't chase glare. Strongly curled or creased prints, or prints in wrinkled sleeves, can still ghost.
- **Glare that covers the same spot in every frame stays.** The soft minimum needs each spot to be glare-free in at least one frame. Very large reflections (a window behind you) may not clear; moving the phone further toward each dot helps.
- **Dark outliers win.** A soft minimum favors the darkest frame, so a shadow (your hand or phone) falling on the print in one frame can show through.
- **Exposure can't be locked in browsers.** Mobile browsers mostly ignore `exposureMode: "manual"`. Stage 2 compensates by matching brightness to frame 1, but strong auto-exposure or white-balance swings between frames can still leave faint seams.
- **Debugging a poor scan.** Review warns when the camera delivered a low resolution, and its Debug section downloads the raw frames plus `capture.json` (what the camera reported), for diagnosis.
- **Motion blur.** Dot frames are hand-held; a frame much blurrier than frame 1 is rejected, but mild softness can still get through, especially in dim light.
- **Tracking needs a textured photo.** The dots follow the print by feature matching; a nearly blank print (a white sky, a plain document) may not track, in which case the app says so and the capture button still works for each dot. Dots trail the photo slightly while the phone moves and settle when it's held still.
- **Capture quality is below the camera app's, by design of the web platform.** `ImageCapture.takePhoto()` (Chrome on Android) gives full sensor photos; elsewhere, including iOS Safari, frames come from the live video stream. Video frames get none of the camera app's multi-frame processing (HDR, Deep Fusion, Night Sight), use lighter sharpening and stronger noise reduction, and are often limited to 1080p or 4K. "Camera details" shows the actual resolution and method.
- **Lens switching on iPhone.** The app avoids iOS's automatic multi-lens cameras, but focus hunting or a lens switch between frames makes alignment fail. Such frames are rejected and the scan continues while 3 or more remain.
- **Memory on older phones.** The "High" (3000 px) detail setting may exhaust memory on older or low-RAM phones, and the tab may reload. "Standard" (2400 px) is the default.
- **Storage can be cleared.** Scans live in this browser's storage. Safari may delete data for sites that aren't added to the Home Screen, and any browser may when space runs low. The app requests persistent storage, but the browser decides.
- **Single-threaded CV.** Without COOP/COEP headers on GitHub Pages, OpenCV runs on one thread.
- **First load is large** (about 3.5 MiB compressed) because of OpenCV.js; download progress is shown.
- **Not yet verified on real devices:** iOS Safari's main-thread image-encoding fallback, phone performance, and the screen-reader and switch-access passes. Automated tests use Chromium with a fake camera. See `TESTING.md`.
- **Build-tool advisories.** `npm audit` reports moderate advisories in `minimatch` via `workbox-build`. That code only runs during the build and isn't shipped; the suggested fix would downgrade `vite-plugin-pwa` across a breaking change.

## License

MIT, see [`LICENSE`](LICENSE). Third-party components (OpenCV, Preact, idb-keyval, Workbox, the Roboto font and Material Symbols) are listed in [`THIRD_PARTY_NOTICES.md`](THIRD_PARTY_NOTICES.md).
