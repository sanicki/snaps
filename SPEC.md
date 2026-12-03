# Snaps: glare-free photo scanning PWA

## Goal
Build an open-source Progressive Web App that removes glare from photographed prints. It captures several frames from slightly different angles, aligns them, and blends them so the shifting glare drops out. Everything runs client-side, deploys as static files to GitHub Pages, and works offline after the first load.

## How to work
- Work through the milestones at the bottom in order. At the end of each one, run its checks, commit with a descriptive message, and give me a short status: what works, what you verified, and what you assumed.
- Stop and ask me when a decision changes the architecture, adds a dependency outside the stack below, or when a requirement turns out to be infeasible in the browser. Record smaller judgment calls in `DECISIONS.md` and keep going.
- You can't test on a real phone. Keep `TESTING.md` updated with the checks I need to do by hand on a device after each milestone.
- Write TypeScript in strict mode. Keep functions small and typed, and comment the CV code where it does something non-obvious.

## Targets
- Capture: Chrome on Android (current and previous major version) and Safari on iOS 17+.
- Review and gallery: also desktop Chrome, Firefox and Safari (a webcam is enough for capture testing).
- Performance: live quad detection at 8 fps or better on a mid-range phone, and the full pipeline finishing in about 10 seconds for 5 frames.

## Branding and licensing
- MIT License in `LICENSE`.
- The name "Snaps" is a placeholder. Put the name, short name, description, seed color and icon paths in `src/config/brand.ts`, and generate the web manifest and `<title>` from it so a rename touches one file.
- Add `THIRD_PARTY_NOTICES.md` listing OpenCV (Apache-2.0) and every font or icon set used.
- Design original layouts that follow Material Design 3 guidelines. Self-host fonts and icons (for example Material Symbols, Apache-2.0) so the app works offline.

## Stack
- TypeScript, Vite, Preact, `vite-plugin-pwa` (generateSW mode), `idb-keyval`, Vitest, Playwright with `@axe-core/playwright`, ESLint.
- Load `@techstark/opencv-js` only inside `src/workers/cv.worker.ts`, created as a module worker with `new Worker(new URL('./workers/cv.worker.ts', import.meta.url), { type: 'module' })`. Wait for the OpenCV runtime to finish initializing before handling messages, and report loading progress to the UI, since the bundle is around 10 MB.
- Put the CV algorithms in pure functions under `src/cv/` that take the `cv` object and Mats as arguments. Keep the worker a thin message router. This lets Vitest test the algorithms directly in Node.
- Define the worker message protocol as typed discriminated unions in `src/cv/protocol.ts`.
- Use in-app state or hash routes for the three views so a page refresh never hits a GitHub Pages 404.

## GitHub Pages configuration
- Read the base path from a `BASE_PATH` environment variable in `vite.config.ts`, defaulting to `/`. In the workflow, set `BASE_PATH` from the `base_path` output of `actions/configure-pages`. This covers both project sites (`/<repo>/`) and `<user>.github.io` repos (`/`).
- Make the manifest `start_url` and `scope`, the service worker scope, worker URLs and font URLs all resolve under the base path.
- Set Workbox `maximumFileSizeToCacheInBytes` high enough for the OpenCV bundle (the 2 MiB default leaves it out of the precache). Include js, css, html, wasm, svg, png and woff2 in `globPatterns`. After building, confirm the OpenCV chunk appears in the generated precache manifest.
- GitHub Pages can't send COOP/COEP headers, so use the single-threaded OpenCV build and avoid anything that needs `SharedArrayBuffer`.

## CI and deploy (`.github/workflows/deploy.yml`)
- On pushes to `main` and on pull requests, run: `npm ci`, lint, typecheck, unit tests, production build, then Playwright e2e and accessibility tests against `vite preview` serving `dist/` with the same base path. Cache Playwright browsers.
- Add a deploy job that runs only on `main`, using `actions/upload-pages-artifact` and `actions/deploy-pages` with `pages: write` and `id-token: write` permissions.
- Note in the README that the repo's Settings > Pages > Source has to be set to "GitHub Actions".

## Design system (Material Design 3)
- Define tokens as CSS custom properties: `primary`, `on-primary`, `primary-container`, `on-primary-container`, `secondary`, `on-secondary`, `surface`, `surface-container-lowest` through `surface-container-highest`, `on-surface`, `on-surface-variant`, `outline`, `outline-variant`, `error`, `on-error`, `scrim`. Generate light and dark sets from the seed color in `brand.ts`.
- Theme follows `prefers-color-scheme` by default. Settings offers Match the device, Light and Dark, and the choice persists.
- One settings panel (a gear button on every view) holds the camera settings (auto-capture, lens, detail), theme, photo format, the storage estimate and diagnostics. Navigation has two destinations: Scan and My Scans (the in-app gallery; the name says the scans are the app's, not the phone's photos). Review opens from either and has a back button instead of the navigation bar.
- Use the MD3 type scale, an 8dp spacing grid (4dp for fine adjustments), tonal elevation, and state layers for hover, focus-visible and pressed. Every touch target is at least 48x48dp.
- Define motion as duration and easing tokens. All transitions use them, and every duration becomes 0 under `prefers-reduced-motion: reduce`.

## Views

### 1. Capture
- Request the rear camera with `facingMode: 'environment'` at a high ideal resolution (for example 3840x2160). After permission is granted, call `enumerateDevices` (labels only appear after permission), select the main wide camera by default, and show a lens picker when there are several rear cameras. Remember the choice.
- Grab capture frames with `ImageCapture.takePhoto()` where it exists (Chrome on Android), asking for the largest photo size from `getPhotoCapabilities()` (some devices otherwise return a video-sized photo), and fall back to video frames if a photo is smaller than the video picture. Elsewhere, including iOS Safari, draw the current video frame to a canvas at the stream's full resolution. Show the actual capture resolution in a small debug panel.
- Live detection: send frames downscaled to about 640px on the longest edge to the worker as transferable `ImageBitmap`s. Keep at most one frame in flight and drop frames while the worker is busy. Draw the detected quadrilateral on a canvas over the video and smooth corners across frames.
- Capture sequence (PhotoScan-style, see "Reference" below): frame 1 straight on, taken with the capture button (never automatically: the user decides the photo is framed, and capture doesn't wait on edge detection; the detected outline is shown as a guide). Then four dots appear on the photo itself, a quarter of the way in from each corner, and a fixed circle sits in the center of the screen. The user moves the phone until the circle covers a dot, one frame per dot, in any order, so the glare moves between frames. After frame 1 the photo is tracked by matching ORB features of each preview frame against the frame-1 preview (outline detection alone fails once part of the print leaves the screen), and the dots move with it. Auto-capture when the tracked view has been stable for about 500 ms with the circle on a dot. Reject a dot frame that is much blurrier than frame 1 (directional gradient energy below 60%) and ask the user to hold still. A manual capture button is always available for every step. Add "Undo last frame" and allow finishing early with at least 3 frames.
- The camera is full screen: no top app bar, only the instruction and frame dots (one per frame) on a top scrim, with the settings button, and Undo, the capture button and Finish on a bottom scrim. Errors show inside the viewfinder.
- Put text and controls over the camera feed on a scrim so contrast holds on any background.

### 2. Review and Adjust
- The photo is shown once: the result, or, in Corners mode, frame 1 with the corner handles. Pressing and holding the result (or the Original toggle) shows frame 1 for comparison. Starts in Corners mode when the edges weren't found.
- Four corner handles that work with pointer drag and with the keyboard: each handle is focusable, arrow keys move it 1px at output scale, Shift+arrow moves it 10px. Each handle has an accessible name such as "Top-left corner" and announces its position. Show a magnifier loupe while dragging.
- Rotate by 90 degrees (one button, clockwise; four presses go all the way round).
- Enhance: Off, Auto (auto levels) or Strong (auto levels plus CLAHE on the L channel in Lab color space), as one segmented control.
- When corners, rotation or contrast change, re-run only Stage 5 (and CLAHE) on the blended image cached in the worker. Alignment and blending run once per capture.
- Actions, pinned to the bottom of the screen: Retake and Add to My Scans, which stores the scan in My Scans only. Once added, or when a saved scan is reopened, the button reads "Update My Scans" and updates that scan, and Retake becomes Close.
- Long-pressing an image shows no browser image menu (`contextmenu` cancelled, `-webkit-touch-callout: none`); on the result it shows the original.

### 3. My Scans
- Grid of thumbnails from IndexedDB. Store the full-resolution blob, a small thumbnail and metadata (date, size, frame count) for each scan, plus its source for re-editing: the glare-free blend (PNG) and frame 1 (JPEG) at working resolution, the scan info and the edits.
- Each scan shows "Saved to device" or "Not saved to device" (with an icon, not color alone). The app records only that it handed the copy over; updating the scan clears it, since the copy is then out of date.
- Tapping a scan opens it full screen with Save, Share, Edit and Delete, in that order. Long-pressing a thumbnail opens it too, instead of the browser's image menu. Edit reopens it in Review with its saved corners, rotation and enhancements, as PhotoScan allows; if Review holds an unsaved scan, ask before replacing it. Scans saved before sources were stored can't be edited.
- Save puts a copy (JPEG at 0.95, or PNG, per settings) on the device:
  - Where `showSaveFilePicker` exists (Chrome on Android and desktop): the save dialog, opened at Pictures (`startIn: 'pictures'`), called straight from the tap since it needs user activation.
  - iPhone and iPad: the share sheet, where "Save Image" puts it in Photos. The image is encoded when the scan opens, so the tap opens the share sheet directly.
  - Elsewhere, or if the picker fails: a download. Cancelling saves nothing.
- Share uses `navigator.share` with files after checking `navigator.canShare({ files })`, and falls back to download. A web app can't list installed apps; the share sheet is that list (Google Photos, messages, email). Delete asks for confirmation and offers undo.
- Call `navigator.storage.persist()` after the first save and show the storage estimate in settings. Explain there that iOS may clear data for sites that aren't installed to the home screen.

## Accessibility (WCAG 2.2 AA)
- Every control has an accessible name and a visible `:focus-visible` ring. Use landmarks (`<header>`, `<nav>`, `<main>`).
- Text contrast is at least 4.5:1 and UI graphics at least 3:1, in both themes and over the camera scrim.
- An `aria-live="polite"` region announces state changes during capture, such as "Photo detected", "Move to target 2 of 4", "Frame 3 captured", "Processing glare removal" and each pipeline stage. Throttle announcements so they fire only when the state changes.
- Every spatial or gesture action has a keyboard and switch-access alternative.

## Computer vision pipeline (`src/cv/`, run by `src/workers/cv.worker.ts`)

### Memory discipline
- Wrap every allocation in a scope helper (for example `withScope(fn)`) that tracks each `cv.Mat`, `cv.KeyPointVector`, `cv.DMatchVector`, `cv.DMatchVectorVector` and other OpenCV object created inside it, and calls `.delete()` on all of them in a `finally` block. Keep a debug counter of live objects.
- Default working resolution is 2400px on the longest edge, configurable up to 3000px. It applies to the print's region (frame 1's detected outline plus a 12% margin), not the whole frame: frames are loaded at the scale that gives the region that budget (never upscaled, never above 4096 px), so a print that fills part of the frame keeps its native resolution. Without a detected outline, or when the captured photo's shape differs from the preview's, the whole frame is used. Five RGBA frames at 3000x2250 already take about 135 MB before intermediates, which risks running out of memory on phones. Log peak WASM heap size per run.
- Process frames one at a time (normalize, align, warp, accumulate, delete) rather than holding the whole aligned stack in memory.

### Stage 1: outline detection
Used live on preview frames (as a framing guide), on frame 1's full photo at 1000 px when processing starts (to choose the processing region and the initial outline), and then to refine that outline on the finished glare-free blend (as PhotoScan crops the final image). Candidates come from two sources: Otsu masks of grayscale and color saturation (both polarities, opened and closed), and edges from grayscale and saturation (a white print on a light table differs more in saturation than brightness) at several Canny threshold pairs around the image median, closed to bridge gaps such as glare across an edge. Then `findContours`, `approxPolyDP`, and a convex-hull quadrilateral fit when the outline doesn't simplify to four points. Corners are refined by fitting lines to the straight middle of each side and intersecting them, so rounded corners land where the edges meet. Each candidate must differ from its surroundings on all four sides (median Lab difference across each side, weakest side at least 10), which rejects false outlines in the print's content or the table's texture; candidates are scored by that contrast, area and rectangularity, and an enclosing candidate up to 1.8× larger wins over one inside it (a white border's outer edge over the picture inside it). Keep quadrilaterals covering at least 6% of the frame (a print is often small in a photo taken from a comfortable height). Return normalized corners ordered top-left, top-right, bottom-right, bottom-left, with a confidence score.

On the blend, the frame-1 outline is refined rather than detected from scratch: the tight crop has frame-boundary seams and little table left, so detection there is unreliable. Along each side, the strongest gradient across it within 8% of the image's shorter side gives an edge point, a line is fitted to those points robustly (RANSAC, then least squares on the inliers), and the corners are where the refitted sides meet. This corrects corners that glare in frame 1 pulled off, in position and angle. A side without enough consistent edge points stays put, and an implausible result (not convex, area changed by more than 30%) is discarded.

### Stage 2: luminance normalization
Match the luma histogram of frames 2 to N to frame 1, after warping (so both cover the same part of the print), excluding pixels brighter than 240 in either frame so glare doesn't skew the match. This compensates for mobile browsers that ignore `exposureMode: "manual"`. Optionally (off by default), correct lens vignetting first: brightness falls off radially around each frame's own optical center (Y = Y_true · exp(−k r²)), and moving the phone over the dots puts every part of the print near a frame edge at some point, which the soft minimum would otherwise prefer. Fit k per frame robustly against frame 1 using the homography (ln-ratio = c − k·Δr², outliers trimmed), correct each frame to frame 1's vignetting, then remove frame 1's from the blend with the median k. A radial model can't follow local glare halos, unlike a free-form gain map. Apply the smoothed matching curve as a per-pixel gain on RGB, which keeps each pixel's color ratios (no color shift) and avoids an 8-bit RGB → Lab → RGB round trip, whose quantization causes banding.

### Stage 3: alignment
Detect ORB keypoints (about 3000) on grayscale copies downscaled to about 1000px, masking out pixels brighter than 240. Match with a Hamming `BFMatcher`, `knnMatch` with k=2 and Lowe's ratio test at 0.75. Estimate the homography with `cv.findHomography` and `cv.RANSAC` (3 to 5 px threshold), then scale it to working resolution. Reject a frame when it has fewer than 40 inliers or an implausible homography (flipped orientation or extreme scale), tell the user, and continue while at least 3 frames remain.

Then refine the registration with grid optical flow, as PhotoScan does, because homographies only align flat images and prints curl: measure the residual flow from frame 1 to the homography-warped frame at a coarse grid of control points (pyramidal Lucas-Kanade on downscaled grayscale), reject unreliable points (forward-backward inconsistency, glare, low texture, large error), fill and median-smooth the grid, and express each pixel's motion as the bilinear interpolation of its cell's four corners. Combine homography and flow into one map so each frame is resampled only once (bicubic), and keep the flow only if it improves the alignment.

### Stage 4: glare removal
Warp each frame into frame 1's coordinates (Stage 3's combined map), with a validity mask alongside it. Border pixels outside the warped frame are excluded from the blend; otherwise they would win every minimum. Combine the frames with a soft minimum, as PhotoScan does: per pixel, the expected darkest value, weighting each frame's color by exp(−(Y − Ymin) / T) on luminance Y, and giving less weight to pixels near each frame's warped boundary (ramping from 0 using the mask's distance transform). A hard per-pixel minimum or percentile makes visible seams where the chosen frame changes, because corresponding pixels differ slightly in brightness. Stream it one frame at a time over typed arrays, keeping weights relative to the running minimum (rescaled when it drops), so the frame stack is never stored.

### Stage 5: perspective unwarp
Map the user-confirmed corners to working resolution, compute the output size from the average opposing edge lengths, apply `cv.warpPerspective` (bicubic; previews are then reduced with area averaging), then rotation, auto levels (on by default: a black/white point stretch at the 0.5% and 99.5% luma percentiles of the cropped print, the same map on R, G and B, black point kept and gain capped at 2× so low-key photos stay dark), and optional CLAHE. Encode to PNG or JPEG with `OffscreenCanvas.convertToBlob` in the worker, falling back to the main thread if it isn't supported. Return the Blob.

## Debugging real captures
Review shows a warning when the capture resolution was low (under 3 MP), and a Debug section (also in Capture's "Camera details") downloads one ZIP with every raw frame as a full-resolution JPEG plus `capture.json`: per-frame resolution, method and sharpness, stream settings, lens, region, blurry rejections, processing results and the browser. The frames are kept until Retake, a new scan or a reload.

## Testing
- Unit tests (Vitest, Node): generate fixtures in code. Render a textured "photo" on a background, apply known homographies, and add synthetic glare blobs that move between frames. Assert that quad detection lands within a few pixels of the true corners, alignment reprojection error is under 2px, the glare regions in the output are close to the clean ground truth, the live-object counter returns to zero after each run, and the WASM heap stays flat across 10 consecutive runs.
- E2E and accessibility (`tests/a11y.spec.ts`, Playwright, Chromium): launch with `--use-fake-ui-for-media-stream`, `--use-fake-device-for-media-stream` and `--use-file-for-fake-video-capture=<path to .y4m>`. Generate the `.y4m` with a script (`scripts/make-fixture.mjs`, or ffmpeg in CI) from synthetic frames, small enough to keep out of git if possible (for example 640x480, 2 seconds). Seed IndexedDB with a sample scan so the Review and Gallery views can be audited without running the full pipeline.
- Run axe with tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa` and `wcag22aa` on every view in light and dark mode (using Playwright's `colorScheme` emulation) and with reduced motion. Fail the build on any violation. Wire this up as `npm run test:a11y`.
- Add a keyboard-only e2e test: complete a capture with the manual button, adjust each corner with arrow keys, save, and export.
- Automated audits cover only part of WCAG. List the manual checks in `TESTING.md`: TalkBack and VoiceOver passes, focus order, and 200% zoom and reflow.

## Reference
The capture flow and Stages 3–4 follow Google's PhotoScan, described in "PhotoScan: Taking Glare-Free Pictures of Pictures" (Google Research blog, April 2017): a reference frame plus four more taken while moving the phone over dots, ORB features on Harris corners and homographies, grid optical-flow refinement for non-flat prints, and a soft-minimum blend that avoids seams.

## Milestones
1. **Scaffold and deploy path.** Vite + Preact + TypeScript + PWA plugin + workflow file. Done when `npm run build` succeeds, `vite preview` works under a `/snaps/` base path, the service worker registers, and an offline reload still loads the app.
2. **Design system and shell.** Tokens, theme toggle, the three views with placeholder content, Playwright and axe set up. Done when a11y tests pass for all views in both themes. (Setting up a11y tests here means the rest of the UI gets built against them.)
3. **CV module and worker.** All five stages, the scope helper and the unit tests. Done when the unit tests pass, including the memory checks.
4. **Camera and capture flow.** Lens selection, live overlay, guidance sequence, auto and manual capture. Done when the fake-stream e2e test reaches the Review view.
5. **Review, gallery and export.** Corner handles, rotation, contrast, before/after slider, IndexedDB, share and download. Done when the keyboard-only e2e test passes.
6. **Final pass.** Run lint, typecheck, unit, e2e, a11y and the production build, and fix everything. Add a README covering architecture, local development, deployment and known limitations. Report the bundle sizes.
