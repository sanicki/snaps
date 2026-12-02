/**
 * Stage 2: luminance normalization. Mobile browsers mostly ignore
 * `exposureMode: "manual"`, so frames differ in exposure; without this the
 * soft-minimum blend would favor whichever frame came out darkest.
 *
 * The luma histogram of a frame is matched to frame 1's. It runs on the
 * frame after warping into frame 1's coordinates, so the statistics compare
 * the same part of the print, and pixels brighter than 240 in either frame
 * (glare) or outside the warped frame are excluded from the histograms.
 *
 * The mapping is applied as a per-pixel gain on RGB (new = old × lut[Y] / Y)
 * rather than by editing L in Lab: scaling all three channels together keeps
 * each pixel's color ratios (no color shift), and it avoids the 8-bit
 * RGB → Lab → RGB round trip, which quantizes colors and causes banding.
 * The lookup table is smoothed first so neighbouring levels can't jump apart
 * (histogram matching on 8-bit data otherwise produces steps).
 */
import { luma } from './softmin.ts';
import type { Mat } from './types.ts';

export const GLARE_LEVEL = 240;

/** Luma (Rec. 601, 0..255) of every pixel of RGBA data. */
export function lumaOf(rgba: Uint8Array): Uint8Array {
  const out = new Uint8Array(rgba.length / 4);
  for (let p = 0, o = 0; p < out.length; p++, o += 4) out[p] = luma(rgba[o]!, rgba[o + 1]!, rgba[o + 2]!);
  return out;
}

/**
 * Builds a 256-entry LUT mapping `source` levels to `target` levels by
 * matching cumulative histograms. Returns the identity when there are too
 * few samples. Levels above the glare cut-off keep their offset from the
 * last matched level, so the mapping stays monotonic.
 */
export function matchHistogramLut(source: Uint32Array, target: Uint32Array, glareLevel = GLARE_LEVEL): Float32Array {
  const lut = new Float32Array(256);
  for (let v = 0; v < 256; v++) lut[v] = v;
  const total = (h: Uint32Array): number => h.reduce((a, b) => a + b, 0);
  const ns = total(source);
  const nt = total(target);
  if (ns < 256 || nt < 256) return lut;

  const cdf = (h: Uint32Array, n: number): Float64Array => {
    const c = new Float64Array(256);
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += h[v] ?? 0;
      c[v] = acc / n;
    }
    return c;
  };
  const cs = cdf(source, ns);
  const ct = cdf(target, nt);
  let t = 0;
  for (let v = 0; v <= glareLevel; v++) {
    while (t < 255 && (ct[t] ?? 1) < (cs[v] ?? 0)) t++;
    lut[v] = t;
  }
  smoothLut(lut, glareLevel);
  const offset = (lut[glareLevel] ?? glareLevel) - glareLevel;
  for (let v = glareLevel + 1; v < 256; v++) lut[v] = Math.max(lut[v - 1] ?? 0, Math.min(255, v + offset));
  return lut;
}

/** Box-smooths lut[0..end] (radius 4) in place, then makes it non-decreasing. */
function smoothLut(lut: Float32Array, end: number, radius = 4): void {
  const src = lut.slice(0, end + 1);
  for (let v = 0; v <= end; v++) {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, v - radius); k <= Math.min(end, v + radius); k++) {
      sum += src[k]!;
      n++;
    }
    lut[v] = sum / n;
  }
  for (let v = 1; v <= end; v++) lut[v] = Math.max(lut[v]!, lut[v - 1]!);
}

/**
 * Normalizes `frame` (RGBA, already warped to reference coordinates) in
 * place so its luma histogram matches `referenceLuma` (frame 1's luma, from
 * `lumaOf`). `valid` marks the warped frame's coverage. Returns the LUT.
 */
export function normalizeLuminance(referenceLuma: Uint8Array, frame: Mat, valid: Mat | undefined): Float32Array {
  const data = frame.data;
  const cur = lumaOf(data);
  const mask = valid?.data;
  const hs = new Uint32Array(256);
  const ht = new Uint32Array(256);
  for (let p = 0; p < cur.length; p++) {
    if (mask?.[p] === 0) continue;
    const a = cur[p]!;
    const b = referenceLuma[p]!;
    if (a > GLARE_LEVEL || b > GLARE_LEVEL) continue;
    hs[a]!++;
    ht[b]!++;
  }
  const lut = matchHistogramLut(hs, ht);
  // Per-level gain; level 0 has no ratio, so it maps to a neutral gray.
  const gain = new Float32Array(256);
  for (let v = 1; v < 256; v++) gain[v] = lut[v]! / v;
  for (let p = 0, o = 0; p < cur.length; p++, o += 4) {
    const y = cur[p]!;
    if (y === 0) {
      data[o] = data[o + 1] = data[o + 2] = Math.round(lut[0]!);
      continue;
    }
    const g = gain[y]!;
    data[o] = Math.min(255, Math.round(data[o]! * g));
    data[o + 1] = Math.min(255, Math.round(data[o + 1]! * g));
    data[o + 2] = Math.min(255, Math.round(data[o + 2]! * g));
  }
  return lut;
}
