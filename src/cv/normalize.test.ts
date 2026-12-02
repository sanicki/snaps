import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { channel, rgbaToLab } from './image.ts';
import { lumaOf, matchHistogramLut, normalizeLuminance } from './normalize.ts';
import { liveObjectCount, withScope } from './scope.ts';
import { loadCv } from './testing/load-cv.ts';
import { addGlare, applyGain, makeCapture, type CaptureFixture } from './testing/synthetic.ts';
import type { Mat, OpenCV } from './types.ts';

let cv: OpenCV;
let fixture: CaptureFixture;

beforeAll(async () => {
  cv = await loadCv();
  fixture = makeCapture(cv, { width: 800, height: 600 });
});

afterAll(() => {
  fixture.dispose();
  expect(liveObjectCount()).toBe(0);
});

/** Pixels where neither image is glare or clipped (L > 240). */
function usable(a: Mat, b: Mat): Uint8Array {
  return withScope((s) => {
    const la = channel(cv, rgbaToLab(cv, a, s), 0, s).data;
    const lb = channel(cv, rgbaToLab(cv, b, s), 0, s).data;
    return la.map((v, i) => (v <= 240 && lb[i]! <= 240 ? 1 : 0));
  });
}

/** Mean L of both images over `mask`. */
function meanL(a: Mat, b: Mat, mask: Uint8Array): [number, number] {
  return withScope((s) => {
    const la = channel(cv, rgbaToLab(cv, a, s), 0, s).data;
    const lb = channel(cv, rgbaToLab(cv, b, s), 0, s).data;
    let sa = 0;
    let sb = 0;
    let n = 0;
    for (let i = 0; i < la.length; i++) {
      if (!mask[i]) continue;
      sa += la[i]!;
      sb += lb[i]!;
      n++;
    }
    return [sa / n, sb / n];
  });
}

describe('Stage 2: luminance normalization', () => {
  it('builds an identity LUT for identical histograms and a monotonic one otherwise', () => {
    const h = new Uint32Array(256).fill(100);
    const identity = matchHistogramLut(h, h);
    // Smoothing can only round the ends; the middle stays the identity.
    for (let i = 10; i < 230; i++) expect(identity[i]).toBeCloseTo(i, 0);
    const shifted = new Uint32Array(256);
    for (let i = 0; i < 256; i++) shifted[Math.min(255, i + 20)]! += h[i]!;
    const lut = matchHistogramLut(h, shifted);
    for (let i = 1; i < 256; i++) expect(lut[i]!).toBeGreaterThanOrEqual(lut[i - 1]!);
    expect(lut[100]).toBeGreaterThan(110);
  });

  for (const gain of [0.8, 1.15]) {
    it(`matches frame 1 exposure after a ${String(gain)}x gain, ignoring glare`, () => {
      withScope((s) => {
        const ref = fixture.frame(cv, 0, s, true);
        const frame = fixture.frame(cv, 0, s, true);
        applyGain(frame, gain);
        addGlare(frame, { center: { x: 300, y: 250 }, radius: 80, strength: 1 });
        const refLuma = lumaOf(ref.data);

        // Measure on the pixels that were usable before normalizing: glare
        // and clipped pixels carry no exposure information.
        const mask = usable(frame, ref);
        const [before, target] = meanL(frame, ref, mask);
        expect(Math.abs(before - target)).toBeGreaterThan(5);
        normalizeLuminance(refLuma, frame, undefined);
        const [after] = meanL(frame, ref, mask);
        expect(Math.abs(after - target)).toBeLessThan(1.5);
      });
    });
  }

  it('produces no banding: neighbouring levels stay neighbours', () => {
    // A frame whose exposure differs by a gain and gamma, matched back.
    const src = new Uint32Array(256);
    const dst = new Uint32Array(256);
    for (let v = 0; v < 240; v++) {
      src[v] = 1000;
      dst[Math.min(255, Math.round(255 * (v / 255) ** 0.8))]! += 1000;
    }
    const lut = matchHistogramLut(src, dst);
    for (let v = 20; v < 235; v++) expect(lut[v + 1]! - lut[v]!).toBeLessThan(2.5);
  });

  it('restores the reference colors of an underexposed frame', () => {
    withScope((s) => {
      const ref = fixture.frame(cv, 0, s, true);
      const frame = fixture.frame(cv, 0, s, true);
      applyGain(frame, 0.85);
      // Color (a/b in Lab) and overall RGB difference to frame 1.
      const diff = (): { ab: number; rgb: number } => {
        const a = rgbaToLab(cv, frame, s).data;
        const b = rgbaToLab(cv, ref, s).data;
        let ab = 0;
        for (let i = 0; i < a.length; i += 3) ab += Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
        let rgb = 0;
        for (let i = 0; i < frame.data.length; i += 4) {
          for (let c = 0; c < 3; c++) rgb += Math.abs(frame.data[i + c]! - ref.data[i + c]!);
        }
        return { ab: ab / (a.length / 3), rgb: rgb / (frame.data.length / 4) };
      };
      const before = diff();
      normalizeLuminance(lumaOf(ref.data), frame, undefined);
      const after = diff();
      expect(after.ab).toBeLessThan(1);
      expect(after.rgb).toBeLessThan(before.rgb * 0.25);
    });
  });
});
