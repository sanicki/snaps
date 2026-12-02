import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fillGaps, makeFlowReference, measureFlow, medianSmooth, warpWithFlow } from './flow.ts';
import { maxOf, distance, invertHomography, type Point } from './geometry.ts';
import { liveObjectCount, withScope } from './scope.ts';
import { loadCv } from './testing/load-cv.ts';
import { makeCapture, type CaptureFixture } from './testing/synthetic.ts';
import type { Mat, OpenCV } from './types.ts';
import { warpWithMask } from './warp.ts';

let cv: OpenCV;
let fixture: CaptureFixture;

beforeAll(async () => {
  cv = await loadCv();
  // A curled print: up to 4 px of non-planar displacement per frame.
  fixture = makeCapture(cv, { width: 1000, height: 750, curl: 4 });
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

/** Mean absolute RGB difference over the print interior where `valid` is set. */
function misalignment(a: Mat, b: Mat, valid: Mat): number {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < a.rows; y += 2) {
    for (let x = 0; x < a.cols; x += 2) {
      if (!valid.data[y * a.cols + x] || !insidePrint({ x, y })) continue;
      const o = (y * a.cols + x) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(a.data[o + c]! - b.data[o + c]!);
      n += 3;
    }
  }
  return sum / n;
}

describe('Stage 3b: grid optical-flow refinement', () => {
  it('removes most of the misalignment a homography leaves on a curled print', () => {
    withScope((s) => {
      const ref = fixture.frame(cv, 0, s, true);
      const flowRef = makeFlowReference(cv, ref, s);
      for (let i = 1; i < fixture.truth.length; i++) {
        const frame = fixture.frame(cv, i, s, true);
        // The exact homography: whatever is left is the curl.
        const h = invertHomography(fixture.truth[i]!);
        const plain = warpWithMask(cv, frame, h, ref.cols, ref.rows, s);
        const before = misalignment(plain.warped, ref, plain.valid);
        const refined = warpWithFlow(cv, frame, h, flowRef, ref.cols, ref.rows, s);
        const { grid } = refined;
        // About a third of the grid lies on the print; the plain background can't be tracked.
        expect(grid.reliable, `frame ${String(i)} reliable points`).toBeGreaterThan(100);
        const after = misalignment(refined.warped, ref, refined.valid);
        expect(after, `frame ${String(i)}: ${before.toFixed(1)} → ${after.toFixed(1)}`).toBeLessThan(before * 0.5);
      }
    });
    expect(liveObjectCount()).toBe(1); // the fixture photo
  });

  it('leaves an already aligned frame alone', () => {
    withScope((s) => {
      const ref = fixture.frame(cv, 0, s, true);
      const flowRef = makeFlowReference(cv, ref, s);
      const valid = s.track(new cv.Mat(flowRef.gray.rows, flowRef.gray.cols, cv.CV_8UC1, new cv.Scalar(255)));
      const grid = measureFlow(cv, flowRef, flowRef.gray, valid);
      const maxFlow = maxOf(grid.flow.map(Math.abs));
      expect(maxFlow).toBeLessThan(0.2);
    });
  });

  it('fills unreliable control points from their neighbours and smooths outliers', () => {
    // 3x3 grid, center unreliable, one wild vector in a corner.
    const flow = new Float32Array([1, 0, 1, 0, 1, 0, 1, 0, 0, 0, 1, 0, 1, 0, 1, 0, 40, 40]);
    const ok = new Uint8Array([1, 1, 1, 1, 0, 1, 1, 1, 1]);
    fillGaps(flow, ok, 3, 3);
    expect(flow[8]).toBeCloseTo(1); // center filled from neighbours
    const smooth = medianSmooth(flow, 3, 3);
    expect(smooth[16]).toBeCloseTo(1); // corner outlier replaced by the median
  });
});
