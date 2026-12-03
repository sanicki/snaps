/**
 * Stage 3b: optical-flow refinement of the homography alignment.
 *
 * A homography only aligns flat images, but prints curl and lenses distort,
 * which leaves small misalignments that show up as doubled edges ("ghosts")
 * in the blend. As in PhotoScan, the residual motion is measured on a coarse
 * grid of control points and each pixel's motion is the bilinear
 * interpolation of its cell's four corners, which is far cheaper than
 * per-pixel flow.
 *
 * Flow at each control point comes from pyramidal Lucas-Kanade on
 * downscaled grayscale images. Unreliable points are dropped (failed or
 * inconsistent forward/backward tracking, implausibly large motion, glare,
 * outside the warped frame) and filled in from their neighbours, then the
 * grid is median-smoothed.
 */
import { invertHomography, scaleHomography, type Homography } from './geometry.ts';
import { copyMat, resizeToMaxEdge, toGray } from './image.ts';
import { withScope, type Scope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';

export interface FlowOptions {
  /** Longest edge of the grayscale images flow is computed on. */
  readonly maxEdge: number;
  /** Control-point spacing, in flow-image pixels. */
  readonly gridSpacing: number;
  /** Lucas-Kanade window size. */
  readonly window: number;
  readonly pyramidLevels: number;
  /** Larger motions (flow-image px) are treated as errors: the homography is already close. */
  readonly maxFlow: number;
  /** Max forward-backward disagreement (flow-image px). */
  readonly consistency: number;
  /** Points on or near glare (either image brighter than this) carry no information. */
  readonly glareLevel: number;
  /** Minimum local standard deviation (gray levels) for a point to be trackable. */
  readonly minTexture: number;
  /** Maximum Lucas-Kanade tracking error (mean abs difference per pixel in the window). */
  readonly maxError: number;
  /** Minimum share of trackable control points that must be reliable. */
  readonly minCoverage: number;
  /** How many grid cells flow may be filled out from reliable points. */
  readonly fillDistance: number;
  /** Gaussian blur (sigma, flow pixels) before tracking: steadies LK on noisy, dark prints. 0 = none. */
  readonly smoothing?: number;
}

export const DEFAULT_FLOW_OPTIONS: FlowOptions = {
  maxEdge: 800,
  gridSpacing: 24,
  window: 21,
  pyramidLevels: 3,
  maxFlow: 4,
  consistency: 0.5,
  glareLevel: 235,
  minTexture: 6,
  maxError: 12,
  minCoverage: 0.3,
  fillDistance: 2,
};

/** The reference frame's grayscale image at flow resolution. */
export interface FlowReference {
  readonly gray: Mat;
  /** flow pixels per working pixel */
  readonly scale: number;
}

export function makeFlowReference(cv: OpenCV, rgba: Mat, s: Scope, options = DEFAULT_FLOW_OPTIONS): FlowReference {
  return withScope((t) => {
    const gray = toGray(cv, rgba, t);
    const { mat, scale } = resizeToMaxEdge(cv, gray, options.maxEdge, t);
    // `mat` may be `gray` itself (already small); copy so it outlives `t`.
    return { gray: copyMat(cv, mat, s), scale };
  });
}

/** A grid of 2-D flow vectors (flow-image pixels). */
export interface FlowGrid {
  readonly cols: number;
  readonly rows: number;
  /** Interleaved dx, dy per control point, row-major. */
  readonly flow: Float32Array;
  /** Control points kept after outlier rejection. */
  readonly reliable: number;
}

/** Positions of the control points: an evenly spaced grid that spans the image edge to edge. */
function gridAxis(size: number, spacing: number): number[] {
  const n = Math.max(2, Math.round((size - 1) / spacing) + 1);
  return Array.from({ length: n }, (_, i) => (i * (size - 1)) / (n - 1));
}

/**
 * Measures residual flow from the reference to a frame that is already
 * homography-warped into it, both grayscale at flow resolution. `validSmall`
 * marks where the warped frame has data.
 */
export function measureFlow(
  cv: OpenCV,
  reference: FlowReference,
  small: Mat,
  validSmall: Mat,
  options = DEFAULT_FLOW_OPTIONS,
): FlowGrid {
  return withScope((s) => {
    const refGray = reference.gray;
    const width = refGray.cols;
    const height = refGray.rows;
    const ref = refGray.data;
    const vs = validSmall.data;

    // Glare (either image) plus a margin of one LK window: halos break
    // brightness constancy, so nothing near them is tracked.
    const glare = s.track(new cv.Mat(height, width, cv.CV_8UC1));
    const g = glare.data;
    for (let i = 0; i < g.length; i++) {
      g[i] = ref[i]! > options.glareLevel || small.data[i]! > options.glareLevel ? 255 : 0;
    }
    const kernel = s.track(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(options.window, options.window)));
    cv.dilate(glare, glare, kernel);

    // Lucas-Kanade assumes equal brightness, but frames differ in exposure:
    // fit gain and offset of the frame to the reference over usable pixels.
    const matched = s.track(matchBrightness(cv, refGray, small, (i) => vs[i] !== 0 && g[i] === 0));
    // Track on smoothed copies (the masks and checks above use the originals).
    let refTrack = refGray;
    let curTrack = matched;
    if (options.smoothing) {
      const k = new cv.Size(0, 0);
      refTrack = s.track(new cv.Mat());
      cv.GaussianBlur(refGray, refTrack, k, options.smoothing);
      curTrack = s.track(new cv.Mat());
      cv.GaussianBlur(matched, curTrack, k, options.smoothing);
    }

    const xs = gridAxis(width, options.gridSpacing);
    const ys = gridAxis(height, options.gridSpacing);
    const cols = xs.length;
    const rows = ys.length;
    const coords: number[] = [];
    for (const y of ys) for (const x of xs) coords.push(x, y);
    const points = s.track(cv.matFromArray(cols * rows, 1, cv.CV_32FC2, coords));

    const win = new cv.Size(options.window, options.window);
    const criteria = new cv.TermCriteria((cv.TermCriteria_COUNT as number) + (cv.TermCriteria_EPS as number), 20, 0.03);
    const forward = s.track(new cv.Mat());
    const status = s.track(new cv.Mat());
    const err = s.track(new cv.Mat());
    cv.calcOpticalFlowPyrLK(refTrack, curTrack, points, forward, status, err, win, options.pyramidLevels, criteria);
    // Track back again: a point that doesn't return to where it started was mistracked.
    const backward = s.track(new cv.Mat());
    const status2 = s.track(new cv.Mat());
    const err2 = s.track(new cv.Mat());
    cv.calcOpticalFlowPyrLK(curTrack, refTrack, forward, backward, status2, err2, win, options.pyramidLevels, criteria);

    const n = cols * rows;
    const flow = new Float32Array(n * 2);
    const ok = new Uint8Array(n);
    // Points that could be tracked at all (in the frame, off glare, textured):
    // coverage is judged against these.
    let trackable = 0;
    const f = forward.data32F;
    const b = backward.data32F;
    const e = err.data32F;
    const half = options.window >> 1;
    for (let i = 0; i < n; i++) {
      const x = coords[i * 2]!;
      const y = coords[i * 2 + 1]!;
      const dx = f[i * 2]! - x;
      const dy = f[i * 2 + 1]! - y;
      const px = Math.round(x) + Math.round(y) * width;
      const candidate = vs[px] !== 0 && g[px] === 0 && localStdDev(ref, width, height, Math.round(x), Math.round(y), half) >= options.minTexture;
      if (candidate) trackable++;
      const good =
        candidate &&
        status.data[i] === 1 &&
        status2.data[i] === 1 &&
        e[i]! <= options.maxError &&
        Math.hypot(b[i * 2]! - x, b[i * 2 + 1]! - y) <= options.consistency &&
        Math.hypot(dx, dy) <= options.maxFlow;
      if (good) {
        flow[i * 2] = dx;
        flow[i * 2 + 1] = dy;
        ok[i] = 1;
      }
    }
    const reliable = ok.reduce((a, v) => a + v, 0);
    const none = { cols, rows, flow: new Float32Array(n * 2), reliable: 0 };
    // Too few reliable points to describe the motion: trust the homography.
    // (On a real dark print, ~20 of ~100 trackable points used to be filled
    // out to the whole grid, and the flow made alignment worse.)
    if (reliable < 12 || reliable < options.minCoverage * trackable) return none;
    // Fill only near reliable points; further away the flow stays zero
    // (the homography), rather than extrapolating into the unknown.
    fillGaps(flow, ok, cols, rows, options.fillDistance);
    const grid = { cols, rows, flow: medianSmooth(flow, cols, rows), reliable };

    // Safety net: keep the flow only if it improves alignment over all
    // textured, glare-free pixels, not just near the points it was fitted
    // to. Glare halos are smooth, so the texture test leaves them out.
    const textured = texturedMask(ref, width, height);
    const usable = (i: number): boolean => textured[i] === 1 && vs[i] !== 0 && g[i] === 0;
    const before = meanAbsDiff(ref, matched.data, usable);
    const after = withScope((t) => {
      const warpedByFlow = remapSmall(cv, matched, grid, t);
      return meanAbsDiff(ref, warpedByFlow.data, usable);
    });
    if (!(after < before * 0.97)) return none;
    return grid;
  });
}

/** Pixels with a clear local gradient (|∇| > 12), where misalignment shows. */
function texturedMask(gray: Uint8Array, width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      const gx = gray[i + 1]! - gray[i - 1]!;
      const gy = gray[i + width]! - gray[i - width]!;
      if (gx * gx + gy * gy > 144) out[i] = 1;
    }
  }
  return out;
}

/** Gray-level standard deviation in a (2·half+1)² window, sampled every other pixel. */
function localStdDev(data: Uint8Array, width: number, height: number, cx: number, cy: number, half: number): number {
  let sum = 0;
  let sq = 0;
  let n = 0;
  for (let y = Math.max(0, cy - half); y <= Math.min(height - 1, cy + half); y += 2) {
    for (let x = Math.max(0, cx - half); x <= Math.min(width - 1, cx + half); x += 2) {
      const v = data[y * width + x]!;
      sum += v;
      sq += v * v;
      n++;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return Math.sqrt(Math.max(0, sq / n - mean * mean));
}

/** Returns a copy of `src` with gain and offset fitted to `target` over pixels where `use(i)`. */
function matchBrightness(cv: OpenCV, target: Mat, src: Mat, use: (i: number) => boolean): Mat {
  const t = target.data;
  const a = src.data;
  let n = 0;
  let st = 0;
  let sa = 0;
  let stt = 0;
  let saa = 0;
  for (let i = 0; i < a.length; i += 3) {
    if (!use(i)) continue;
    const x = a[i]!;
    const y = t[i]!;
    sa += x;
    st += y;
    saa += x * x;
    stt += y * y;
    n++;
  }
  const out = new cv.Mat(src.rows, src.cols, cv.CV_8UC1);
  if (n < 100) {
    src.copyTo(out);
    return out;
  }
  const ma = sa / n;
  const mt = st / n;
  const da = Math.sqrt(Math.max(1e-6, saa / n - ma * ma));
  const dt = Math.sqrt(Math.max(1e-6, stt / n - mt * mt));
  const gain = dt / da;
  const o = out.data;
  for (let i = 0; i < a.length; i++) o[i] = Math.max(0, Math.min(255, Math.round((a[i]! - ma) * gain + mt)));
  return out;
}

function meanAbsDiff(a: Uint8Array, b: Uint8Array, use: (i: number) => boolean): number {
  let sum = 0;
  let n = 0;
  for (let i = 0; i < a.length; i += 2) {
    if (!use(i)) continue;
    sum += Math.abs(a[i]! - b[i]!);
    n++;
  }
  return n === 0 ? 0 : sum / n;
}

/** Samples a flow-resolution image at p + flow(p) (for the improvement check). */
function remapSmall(cv: OpenCV, src: Mat, grid: FlowGrid, s: Scope): Mat {
  const width = src.cols;
  const height = src.rows;
  const map = s.track(new cv.Mat(height, width, cv.CV_32FC2));
  const m = map.data32F;
  const gx = (grid.cols - 1) / Math.max(1, width - 1);
  const gy = (grid.rows - 1) / Math.max(1, height - 1);
  const d = { dx: 0, dy: 0 };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      gridFlowAt(grid, x * gx, y * gy, d);
      const o = (y * width + x) * 2;
      m[o] = x + d.dx;
      m[o + 1] = y + d.dy;
    }
  }
  const none = s.track(new cv.Mat());
  const out = s.track(new cv.Mat());
  cv.remap(src, out, map, none, cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  return out;
}

/** Fills unreliable control points from reliable neighbours, growing inward; leftovers stay 0. */
export function fillGaps(flow: Float32Array, ok: Uint8Array, cols: number, rows: number, maxDistance = cols + rows): void {
  for (let pass = 0; pass < maxDistance; pass++) {
    const updates: [number, number, number][] = [];
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const i = r * cols + c;
        if (ok[i]) continue;
        let sx = 0;
        let sy = 0;
        let k = 0;
        for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
          const rr = r + dr;
          const cc = c + dc;
          if (rr < 0 || cc < 0 || rr >= rows || cc >= cols) continue;
          const j = rr * cols + cc;
          if (!ok[j]) continue;
          sx += flow[j * 2]!;
          sy += flow[j * 2 + 1]!;
          k++;
        }
        if (k > 0) updates.push([i, sx / k, sy / k]);
      }
    }
    if (updates.length === 0) return;
    for (const [i, x, y] of updates) {
      flow[i * 2] = x;
      flow[i * 2 + 1] = y;
      ok[i] = 1;
    }
  }
}

/** 3x3 median per component: removes isolated bad vectors that slipped through. */
export function medianSmooth(flow: Float32Array, cols: number, rows: number): Float32Array {
  const out = new Float32Array(flow.length);
  const window: number[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      for (let comp = 0; comp < 2; comp++) {
        window.length = 0;
        for (let dr = -1; dr <= 1; dr++) {
          for (let dc = -1; dc <= 1; dc++) {
            const rr = Math.min(rows - 1, Math.max(0, r + dr));
            const cc = Math.min(cols - 1, Math.max(0, c + dc));
            window.push(flow[(rr * cols + cc) * 2 + comp]!);
          }
        }
        window.sort((a, b) => a - b);
        out[(r * cols + c) * 2 + comp] = window[4]!;
      }
    }
  }
  return out;
}

/** Bilinear interpolation of the grid flow at a flow-image position. */
function gridFlowAt(grid: FlowGrid, u: number, v: number, out: { dx: number; dy: number }): void {
  const { cols, rows, flow } = grid;
  const gu = Math.min(cols - 1, Math.max(0, u));
  const gv = Math.min(rows - 1, Math.max(0, v));
  const c0 = Math.min(cols - 2, Math.floor(gu));
  const r0 = Math.min(rows - 2, Math.floor(gv));
  const tx = gu - c0;
  const ty = gv - r0;
  const i00 = (r0 * cols + c0) * 2;
  const i01 = i00 + 2;
  const i10 = i00 + cols * 2;
  const i11 = i10 + 2;
  const w00 = (1 - tx) * (1 - ty);
  const w01 = tx * (1 - ty);
  const w10 = (1 - tx) * ty;
  const w11 = tx * ty;
  out.dx = flow[i00]! * w00 + flow[i01]! * w01 + flow[i10]! * w10 + flow[i11]! * w11;
  out.dy = flow[i00 + 1]! * w00 + flow[i01 + 1]! * w01 + flow[i10 + 1]! * w10 + flow[i11 + 1]! * w11;
}

/**
 * Warps `frame` into the reference frame's coordinates with its homography
 * plus grid optical-flow refinement, in one resampling pass.
 *
 * The flow is measured on small grayscale copies warped by the homography.
 * The final map then sends each reference pixel p to the frame position
 * H⁻¹(p + flow(p)), so the full-resolution frame is interpolated only once
 * (warping and then remapping would blur fine detail twice).
 *
 * Returns the aligned RGBA frame and its validity mask (255 where the map
 * lands fully inside the frame), both tracked by `s`.
 */
export function warpWithFlow(
  cv: OpenCV,
  frame: Mat,
  homography: Homography,
  reference: FlowReference,
  width: number,
  height: number,
  s: Scope,
  options = DEFAULT_FLOW_OPTIONS,
): { warped: Mat; valid: Mat; grid: FlowGrid } {
  const scale = reference.scale;
  const grid = withScope((t) => {
    const size = new cv.Size(reference.gray.cols, reference.gray.rows);
    const gray = toGray(cv, frame, t);
    const small = t.track(new cv.Mat());
    cv.resize(gray, small, new cv.Size(Math.round(frame.cols * scale), Math.round(frame.rows * scale)), 0, 0, cv.INTER_AREA);
    t.free(gray);
    // The same homography expressed in flow-image pixels.
    const hSmall = t.track(cv.matFromArray(3, 3, cv.CV_64FC1, [...scaleHomography(homography, 1 / scale)]));
    const warpedSmall = t.track(new cv.Mat());
    cv.warpPerspective(small, warpedSmall, hSmall, size, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0));
    const ones = t.track(new cv.Mat(small.rows, small.cols, cv.CV_8UC1, new cv.Scalar(255)));
    const validSmall = t.track(new cv.Mat());
    cv.warpPerspective(ones, validSmall, hSmall, size, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0));
    cv.threshold(validSmall, validSmall, 254, 255, cv.THRESH_BINARY);
    return measureFlow(cv, reference, warpedSmall, validSmall, options);
  });

  // Reference pixel → (flow) → reference position → (H⁻¹) → frame position.
  const inv = invertHomography(homography);
  const map = s.track(new cv.Mat(height, width, cv.CV_32FC2));
  const valid = s.track(new cv.Mat(height, width, cv.CV_8UC1));
  const m = map.data32F;
  const v = valid.data;
  const fw = Math.round(width * scale);
  const fh = Math.round(height * scale);
  const gx = (grid.cols - 1) / Math.max(1, fw - 1);
  const gy = (grid.rows - 1) / Math.max(1, fh - 1);
  const maxX = frame.cols - 1;
  const maxY = frame.rows - 1;
  const d = { dx: 0, dy: 0 };
  const [h0, h1, h2, h3, h4, h5, h6, h7, h8] = inv;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      gridFlowAt(grid, x * scale * gx, y * scale * gy, d);
      // H⁻¹ applied inline: this runs once per working-resolution pixel.
      const px = x + d.dx / scale;
      const py = y + d.dy / scale;
      const w = h6 * px + h7 * py + h8;
      const qx = (h0 * px + h1 * py + h2) / w;
      const qy = (h3 * px + h4 * py + h5) / w;
      const o = (y * width + x) * 2;
      m[o] = qx;
      m[o + 1] = qy;
      // Bicubic reads a 4×4 neighbourhood: stay 1 px inside the frame.
      v[y * width + x] = qx >= 1 && qy >= 1 && qx <= maxX - 1 && qy <= maxY - 1 ? 255 : 0;
    }
  }
  const none = s.track(new cv.Mat());
  const warped = s.track(new cv.Mat());
  // Bicubic: the frame is resampled once here, so use the sharper filter.
  cv.remap(frame, warped, map, none, cv.INTER_CUBIC, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
  s.free(map);
  s.free(none);
  return { warped, valid, grid };
}
