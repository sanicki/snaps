import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { distance, invertHomography, type Point } from './geometry.ts';
import { lumaOf } from './normalize.ts';
import { processCapture, type FrameSource, type PipelineResult } from './pipeline.ts';
import { liveObjectCount, release, withScope } from './scope.ts';
import { loadCv } from './testing/load-cv.ts';
import { makeCapture, type CaptureFixture } from './testing/synthetic.ts';
import type { Mat, OpenCV } from './types.ts';
import { fitVignetting } from './vignette.ts';
import { warpWithMask } from './warp.ts';

let cv: OpenCV;
let fixture: CaptureFixture;
const K = 0.35;

beforeAll(async () => {
  cv = await loadCv();
  fixture = makeCapture(cv, { vignette: K });
});

afterAll(() => {
  fixture.dispose();
  expect(liveObjectCount()).toBe(0);
});

function insidePrint(p: Point, margin = 15): boolean {
  const [tl, tr, br, bl] = fixture.corners;
  return ([[tl, tr], [tr, br], [br, bl], [bl, tl]] as const).every(([a, b]) => {
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    return cross / distance(a, b) > margin;
  });
}

describe('lens vignetting', () => {
  it('recovers the falloff from glare-covered, differently exposed frames', () => {
    withScope((s) => {
      const ref = fixture.frame(cv, 0, s);
      const refLuma = lumaOf(ref.data);
      const region = { x: 0, y: 0, width: ref.cols, height: ref.rows };
      for (let i = 1; i < fixture.truth.length; i++) {
        const homography = invertHomography(fixture.truth[i]!);
        const { warped, valid } = warpWithMask(cv, fixture.frame(cv, i, s), homography, ref.cols, ref.rows, s);
        const fit = fitVignetting(refLuma, lumaOf(warped.data), valid.data, ref.cols, ref.rows, {
          frameWidth: ref.cols,
          frameHeight: ref.rows,
          region,
          homography,
        });
        expect(fit.k, `frame ${String(i)}`).toBeGreaterThan(K - 0.1);
        expect(fit.k, `frame ${String(i)}`).toBeLessThan(K + 0.1);
      }
    });
  });

  it('finds no vignetting when there is none', () => {
    const flat = makeCapture(cv);
    try {
      withScope((s) => {
        const ref = flat.frame(cv, 0, s);
        const homography = invertHomography(flat.truth[2]!);
        const { warped, valid } = warpWithMask(cv, flat.frame(cv, 2, s), homography, ref.cols, ref.rows, s);
        const fit = fitVignetting(lumaOf(ref.data), lumaOf(warped.data), valid.data, ref.cols, ref.rows, {
          frameWidth: ref.cols,
          frameHeight: ref.rows,
          region: { x: 0, y: 0, width: ref.cols, height: ref.rows },
          homography,
        });
        expect(fit.k).toBeLessThan(0.05);
      });
    } finally {
      flat.dispose();
    }
  });

  it('handles a full phone-resolution region without overflowing the stack', () => {
    // Regression: Math.max(...samples) threw "Maximum call stack size
    // exceeded" on a real phone once captures reached full photo size.
    const w = 3000;
    const h = 2250;
    const luma = new Uint8Array(w * h).fill(120);
    const valid = new Uint8Array(w * h).fill(255);
    const fit = fitVignetting(luma, luma, valid, w, h, {
      frameWidth: 4000,
      frameHeight: 3000,
      region: { x: 500, y: 375, width: w, height: h },
      homography: [1, 0, 300, 0, 1, 200, 0, 0, 1],
    });
    expect(fit.k).toBeLessThan(0.05);
  });

  it('gives brighter, more accurate highlights in the blend', () => {
    const source: FrameSource = { count: 5, load: (i, s) => fixture.frame(cv, i, s) };
    const measure = (r: PipelineResult): { error: number; bias: number } =>
      withScope((s) => {
        const clean: Mat = fixture.frame(cv, 0, s, true);
        let err = 0;
        let bias = 0;
        let n = 0;
        for (let y = 0; y < clean.rows; y += 2) {
          for (let x = 0; x < clean.cols; x += 2) {
            if (!insidePrint({ x, y })) continue;
            const o = (y * clean.cols + x) * 4;
            for (let c = 0; c < 3; c++) {
              const d = r.blended.data[o + c]! - clean.data[o + c]!;
              err += Math.abs(d);
              bias += d;
              n++;
            }
          }
        }
        return { error: err / n, bias: bias / n };
      });
    const off = processCapture(cv, source, { vignetting: false });
    const on = processCapture(cv, source, { vignetting: true });
    try {
      const [a, b] = [measure(off), measure(on)];
      expect(on.vignetting).toBeGreaterThan(K - 0.1);
      // Without correction the blend is too dark (negative bias) and less accurate.
      expect(b.error, `error ${a.error.toFixed(2)} → ${b.error.toFixed(2)}`).toBeLessThan(a.error * 0.7);
      expect(Math.abs(b.bias), `bias ${a.bias.toFixed(2)} → ${b.bias.toFixed(2)}`).toBeLessThan(Math.abs(a.bias) * 0.5);
    } finally {
      for (const r of [off, on]) {
        release(r.blended);
        release(r.reference);
      }
    }
  });
});
