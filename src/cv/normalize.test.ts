import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { channel, rgbaToLab } from './image.ts';
import { matchHistogramLut, normalizeLuminance } from './normalize.ts';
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
    const h = new Uint32Array(256).map((_, i) => 100 + (i % 7));
    expect([...matchHistogramLut(h, h)]).toEqual([...Array(256).keys()]);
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
        const refL = channel(cv, rgbaToLab(cv, ref, s), 0, s);

        // Measure on the pixels that were usable before normalizing: glare
        // and clipped pixels carry no exposure information.
        const mask = usable(frame, ref);
        const [before, target] = meanL(frame, ref, mask);
        expect(Math.abs(before - target)).toBeGreaterThan(5);
        normalizeLuminance(cv, refL, frame, undefined);
        const [after] = meanL(frame, ref, mask);
        expect(Math.abs(after - target)).toBeLessThan(1.5);
      });
    });
  }

  it('leaves colors (a/b) essentially unchanged', () => {
    withScope((s) => {
      const ref = fixture.frame(cv, 0, s, true);
      const frame = fixture.frame(cv, 0, s, true);
      applyGain(frame, 0.85);
      const before = rgbaToLab(cv, frame, s).data;
      normalizeLuminance(cv, channel(cv, rgbaToLab(cv, ref, s), 0, s), frame, undefined);
      const after = rgbaToLab(cv, frame, s).data;
      let diff = 0;
      for (let i = 0; i < before.length; i += 3) diff += Math.abs(after[i + 1]! - before[i + 1]!) + Math.abs(after[i + 2]! - before[i + 2]!);
      expect(diff / (before.length / 3)).toBeLessThan(2);
    });
  });
});
