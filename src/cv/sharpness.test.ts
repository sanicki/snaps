import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { liveObjectCount, withScope } from './scope.ts';
import { MIN_RELATIVE_SHARPNESS, sharpness } from './sharpness.ts';
import { loadCv } from './testing/load-cv.ts';
import { makeCapture, type CaptureFixture } from './testing/synthetic.ts';
import type { OpenCV } from './types.ts';

let cv: OpenCV;
let fixture: CaptureFixture;

beforeAll(async () => {
  cv = await loadCv();
  fixture = makeCapture(cv, { width: 1200, height: 900 });
});

afterAll(() => {
  fixture.dispose();
  expect(liveObjectCount()).toBe(0);
});

describe('motion-blur check', () => {
  it('scores other sharp views of the print close to frame 1', () => {
    withScope((s) => {
      const ref = sharpness(cv, fixture.frame(cv, 0, s));
      for (let i = 1; i < 5; i++) {
        expect(sharpness(cv, fixture.frame(cv, i, s)) / ref, `frame ${String(i)}`).toBeGreaterThan(MIN_RELATIVE_SHARPNESS);
      }
    });
  });

  for (const [name, rows, cols] of [
    ['horizontal', 1, 6],
    ['vertical', 6, 1],
  ] as const) {
    it(`flags ${name} motion blur of 6 px`, () => {
      withScope((s) => {
        const ref = sharpness(cv, fixture.frame(cv, 0, s));
        const frame = fixture.frame(cv, 2, s);
        const kernel = s.track(cv.Mat.ones(rows, cols, cv.CV_32F));
        kernel.data32F.fill(1 / (rows * cols));
        cv.filter2D(frame, frame, -1, kernel);
        expect(sharpness(cv, frame) / ref).toBeLessThan(MIN_RELATIVE_SHARPNESS);
      });
    });
  }
});
