/**
 * Lens vignetting correction.
 *
 * Phone lenses darken toward the edges of the frame. Moving the phone over
 * each dot puts every part of the print near an edge in some frame, and the
 * soft minimum then prefers that darker copy: highlights come out dull and
 * uneven. A free-form local gain map matched to frame 1 would also copy
 * frame 1's glare halos into the other frames, so instead vignetting is
 * modelled physically: brightness falls off radially around each frame's
 * own optical center, Y = Y_true · exp(−k r²), with r the distance from the
 * frame center over the half-diagonal and k the same for every frame (one
 * camera). A radial model can't follow a local glare blob.
 *
 * For each frame, k is fitted robustly against frame 1 from
 *   ln Y_frame − ln Y_ref = c − k (r_frame² − r_ref²)
 * (c absorbs exposure), using the homography to know where each print point
 * sat in both frames. The frame is then corrected to frame 1's vignetting,
 * and at the end the blend (which then carries frame 1's vignetting) is
 * corrected with the median k.
 */
import { invertHomography, maxOf, minOf, type Homography } from './geometry.ts';
import type { Rect } from './roi.ts';

/** Where a region pixel sat in a frame: frame size and the frame → reference homography. */
export interface VignetteGeometry {
  readonly frameWidth: number;
  readonly frameHeight: number;
  /** The processed region, in reference-frame pixels. */
  readonly region: Rect;
  /** Frame pixels → reference-frame pixels (identity for frame 1). */
  readonly homography: Homography;
}

const MAX_K = 1.2;

/** Squared radius from the frame center, normalized by the half-diagonal. */
function r2(x: number, y: number, w: number, h: number): number {
  const dx = x - w / 2;
  const dy = y - h / 2;
  return (dx * dx + dy * dy) / ((w * w + h * h) / 4);
}

/** Builds a function giving (r_frame² − r_ref²) for a region pixel. */
function radiusDifference(g: VignetteGeometry): (x: number, y: number) => number {
  const [a, b, c, d, e, f, gg, h, i] = invertHomography(g.homography);
  const { frameWidth: w, frameHeight: hh, region } = g;
  return (x, y) => {
    const px = x + region.x;
    const py = y + region.y;
    const z = gg * px + h * py + i;
    const qx = (a * px + b * py + c) / z;
    const qy = (d * px + e * py + f) / z;
    return r2(qx, qy, w, hh) - r2(px, py, w, hh);
  };
}

export interface VignetteFit {
  /** Falloff strength (0 = none). */
  readonly k: number;
  readonly samples: number;
}

/**
 * Fits k between a warped frame and the reference (both lumas in region
 * pixels, `valid` = warped coverage). Samples every `step` pixels, skipping
 * glare (> 230), near-black noise (< 16) and invalid pixels, then fits
 * ln-ratio = c − k·Δr² by least squares with two rounds of outlier trimming
 * (glare halos, misaligned edges). Returns k = 0 when the frames' radii
 * barely differ (nothing to estimate from).
 */
export function fitVignetting(
  refLuma: Uint8Array,
  frameLuma: Uint8Array,
  valid: Uint8Array,
  width: number,
  height: number,
  geometry: VignetteGeometry,
  step = 6,
): VignetteFit {
  const diff = radiusDifference(geometry);
  const xs: number[] = [];
  const ys: number[] = [];
  for (let y = 0; y < height; y += step) {
    for (let x = 0; x < width; x += step) {
      const p = y * width + x;
      if (!valid[p]) continue;
      const a = frameLuma[p]!;
      const b = refLuma[p]!;
      if (a > 230 || b > 230 || a < 16 || b < 16) continue;
      xs.push(diff(x, y));
      ys.push(Math.log(a / b));
    }
  }
  if (xs.length < 200) return { k: 0, samples: xs.length };
  // Not Math.max(...xs): at full photo resolution xs has 100k+ samples,
  // and spreading them as arguments overflows the call stack.
  const range = maxOf(xs) - minOf(xs);
  if (range < 0.05) return { k: 0, samples: xs.length };

  let keep = xs.map(() => true);
  let slope = 0;
  let intercept = 0;
  for (let round = 0; round < 3; round++) {
    ({ slope, intercept } = lineFit(xs, ys, keep));
    if (round === 2) break;
    const residuals = xs.map((x, j) => Math.abs(ys[j]! - (intercept + slope * x)));
    const mad = median(residuals.filter((_, j) => keep[j])) || 1e-3;
    keep = residuals.map((r) => r <= 2.5 * 1.4826 * mad);
  }
  // ln ratio = c − k·Δ, so k is minus the slope; vignetting only darkens.
  return { k: Math.min(MAX_K, Math.max(0, -slope)), samples: keep.filter(Boolean).length };
}

function lineFit(xs: readonly number[], ys: readonly number[], keep: readonly boolean[]): { slope: number; intercept: number } {
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let j = 0; j < xs.length; j++) {
    if (!keep[j]) continue;
    const x = xs[j]!;
    const y = ys[j]!;
    n++;
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const den = n * sxx - sx * sx;
  if (n < 2 || Math.abs(den) < 1e-12) return { slope: 0, intercept: n ? sy / n : 0 };
  const slope = (n * sxy - sx * sy) / den;
  return { slope, intercept: (sy - slope * sx) / n };
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[sorted.length >> 1]!;
}

/** Scales RGB in place by `gain(x, y)`, clamped to 0..255. */
function applyGain(rgba: Uint8Array, width: number, height: number, gain: (x: number, y: number) => number): void {
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const g = gain(x, y);
      if (g === 1) continue;
      const o = (y * width + x) * 4;
      rgba[o] = Math.min(255, Math.round(rgba[o]! * g));
      rgba[o + 1] = Math.min(255, Math.round(rgba[o + 1]! * g));
      rgba[o + 2] = Math.min(255, Math.round(rgba[o + 2]! * g));
    }
  }
}

/** Corrects a warped frame (region pixels) to the reference frame's vignetting. */
export function matchVignetting(rgba: Uint8Array, width: number, height: number, geometry: VignetteGeometry, k: number): void {
  if (k <= 0) return;
  const diff = radiusDifference(geometry);
  applyGain(rgba, width, height, (x, y) => Math.exp(k * diff(x, y)));
}

/** Removes the reference frame's own vignetting from an image in region pixels. */
export function removeVignetting(rgba: Uint8Array, width: number, height: number, geometry: VignetteGeometry, k: number): void {
  if (k <= 0) return;
  const { frameWidth: w, frameHeight: h, region } = geometry;
  applyGain(rgba, width, height, (x, y) => Math.exp(k * r2(x + region.x, y + region.y, w, h)));
}
