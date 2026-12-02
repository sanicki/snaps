import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { detectQuad } from './detect.ts';
import { distance, type Quad } from './geometry.ts';
import { liveObjectCount, release, withScope } from './scope.ts';
import { loadCv } from './testing/load-cv.ts';
import { addGlare, photoTexture, renderScene } from './testing/synthetic.ts';
import type { Mat, OpenCV } from './types.ts';

let cv: OpenCV;
let photo: Mat;

beforeAll(async () => {
  cv = await loadCv();
  photo = withScope((s) => s.keep(s.track(cv.matFromArray(300, 400, cv.CV_8UC4, photoTexture(400, 300, 3)))));
  return () => {
    release(photo);
  };
});

afterEach(() => {
  // Only the shared photo fixture may stay alive between tests.
  expect(liveObjectCount()).toBe(1);
});

const W = 640;
const H = 480;

function detectIn(corners: Quad, glare = false, background = 55) {
  return withScope((s) => {
    const scene = renderScene(cv, photo, { width: W, height: H, corners, background }, s);
    if (glare) addGlare(scene, { center: { x: 330, y: 220 }, radius: 50, strength: 1 });
    return detectQuad(cv, scene);
  });
}

function maxCornerError(found: Quad, truth: Quad): number {
  return Math.max(...found.map((p, i) => distance({ x: p.x * W, y: p.y * H }, truth[i]!)));
}

describe('Stage 1: quad detection', () => {
  const cases: [string, Quad][] = [
    ['straight', [{ x: 120, y: 90 }, { x: 520, y: 90 }, { x: 520, y: 390 }, { x: 120, y: 390 }]],
    ['perspective', [{ x: 140, y: 80 }, { x: 510, y: 100 }, { x: 540, y: 400 }, { x: 100, y: 380 }]],
    ['rotated', [{ x: 180, y: 60 }, { x: 560, y: 140 }, { x: 490, y: 420 }, { x: 110, y: 340 }]],
  ];

  for (const [name, truth] of cases) {
    it(`finds a ${name} print within 3px`, () => {
      const result = detectIn(truth);
      expect(result).toBeDefined();
      expect(maxCornerError(result!.corners, truth)).toBeLessThan(3);
      expect(result!.confidence).toBeGreaterThan(0.6);
    });
  }

  it('still finds the outline with glare on the print', () => {
    const truth = cases[1]![1];
    const result = detectIn(truth, true);
    expect(result).toBeDefined();
    expect(maxCornerError(result!.corners, truth)).toBeLessThan(3);
  });

  it('returns nothing for an empty frame', () => {
    const result = withScope((s) => {
      const empty = s.track(new cv.Mat(H, W, cv.CV_8UC4, new cv.Scalar(60, 60, 60, 255)));
      return detectQuad(cv, empty);
    });
    expect(result).toBeUndefined();
  });

  it('ignores prints covering less than 20% of the frame', () => {
    const small: Quad = [{ x: 250, y: 200 }, { x: 370, y: 200 }, { x: 370, y: 290 }, { x: 250, y: 290 }];
    expect(detectIn(small)).toBeUndefined();
  });
});
