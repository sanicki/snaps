/**
 * Stage 2: luminance normalization. Mobile browsers mostly ignore
 * `exposureMode: "manual"`, so frames differ in exposure; without this the
 * soft-minimum blend would favor whichever frame came out darkest.
 *
 * The L channel (Lab) of a frame is histogram-matched to frame 1. Only L is
 * changed, so colors don't shift. It runs on the frame after warping into
 * frame 1's coordinates, so the statistics compare the same part of the
 * print, and pixels brighter than 240 in either frame (glare) or outside the
 * warped frame are excluded from the histograms.
 */
import { labToRgba, rgbaToLab } from './image.ts';
import { withScope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';

export const GLARE_LEVEL = 240;

/**
 * Builds a 256-entry LUT mapping `source` levels to `target` levels by
 * matching cumulative histograms. Returns the identity when there are too
 * few samples. Levels above the glare cut-off keep their offset from the
 * last matched level, so the mapping stays monotonic.
 */
export function matchHistogramLut(source: Uint32Array, target: Uint32Array, glareLevel = GLARE_LEVEL): Uint8Array {
  const lut = new Uint8Array(256);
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
  const offset = (lut[glareLevel] ?? glareLevel) - glareLevel;
  for (let v = glareLevel + 1; v < 256; v++) lut[v] = Math.max(lut[v - 1] ?? 0, Math.min(255, v + offset));
  return lut;
}

/**
 * Normalizes `frame` (RGBA, already warped to reference coordinates) in
 * place so its L histogram matches `referenceL` (8-bit L of frame 1).
 * Returns the LUT that was applied.
 */
export function normalizeLuminance(cv: OpenCV, referenceL: Mat, frame: Mat, valid: Mat | undefined): Uint8Array {
  return withScope((s) => {
    const lab = rgbaToLab(cv, frame, s);
    const planes = s.track(new cv.MatVector());
    cv.split(lab, planes);
    const l = s.track(planes.get(0));

    const ref = referenceL.data;
    const cur = l.data;
    const mask = valid?.data;
    const hs = new Uint32Array(256);
    const ht = new Uint32Array(256);
    for (let p = 0; p < cur.length; p++) {
      if (mask?.[p] === 0) continue;
      const a = cur[p]!;
      const b = ref[p]!;
      if (a > GLARE_LEVEL || b > GLARE_LEVEL) continue;
      hs[a]!++;
      ht[b]!++;
    }
    const lut = matchHistogramLut(hs, ht);
    for (let p = 0; p < cur.length; p++) cur[p] = lut[cur[p]!]!;

    planes.set(0, l);
    cv.merge(planes, lab);
    labToRgba(cv, lab, frame, s);
    return lut;
  });
}
