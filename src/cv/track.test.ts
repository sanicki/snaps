import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyHomography, distance, type Point, type Quad } from './geometry.ts';
import { liveObjectCount, release, withScope } from './scope.ts';
import { loadCv } from './testing/load-cv.ts';
import { photoTexture, renderScene } from './testing/synthetic.ts';
import { startTracking, track } from './track.ts';
import type { Mat, OpenCV } from './types.ts';

let cv: OpenCV;
let photo: Mat;
const W = 640;
const H = 480;
const base: Quad = [
  { x: 170, y: 110 },
  { x: 470, y: 115 },
  { x: 465, y: 370 },
  { x: 175, y: 365 },
];

beforeAll(async () => {
  cv = await loadCv();
  photo = withScope((s) => s.keep(s.track(cv.matFromArray(330, 440, cv.CV_8UC4, photoTexture(440, 330, 9)))));
});

afterAll(() => {
  release(photo);
  expect(liveObjectCount()).toBe(0);
});

const shift = (q: Quad, dx: number, dy: number): Quad => q.map((p) => ({ x: p.x + dx, y: p.y + dy })) as unknown as Quad;
const norm = (p: Point): Point => ({ x: p.x / W, y: p.y / H });

describe('live tracking', () => {
  for (const [name, dx, dy] of [
    ['a small move', 20, -10],
    ['the top-left dot brought to the center', 115, 85],
    ['the bottom-right dot brought to the center, print partly off screen', -140, -105],
  ] as const) {
    it(`follows the print after ${name}`, () => {
      withScope((s) => {
        const ref = startTracking(cv, renderScene(cv, photo, { width: W, height: H, corners: base }, s), s);
        const moved = shift(base, dx, dy);
        const current = renderScene(cv, photo, { width: W, height: H, corners: moved }, s);
        const result = track(cv, ref, current);
        expect(result).toBeDefined();
        // A dot a quarter of the way in from each corner lands where it should (within 1% of the frame).
        const center = { x: (base[0].x + base[2].x) / 2, y: (base[0].y + base[2].y) / 2 };
        for (const corner of base) {
          const dot = { x: corner.x + 0.25 * (center.x - corner.x), y: corner.y + 0.25 * (center.y - corner.y) };
          const got = applyHomography(result!.homography, norm(dot));
          const want = norm({ x: dot.x + dx, y: dot.y + dy });
          expect(distance(got, want)).toBeLessThan(0.01);
        }
      });
    });
  }

  it('reports nothing when the print is gone', () => {
    withScope((s) => {
      const ref = startTracking(cv, renderScene(cv, photo, { width: W, height: H, corners: base }, s), s);
      const empty = s.track(new cv.Mat(H, W, cv.CV_8UC4, new cv.Scalar(60, 60, 60, 255)));
      expect(track(cv, ref, empty)).toBeUndefined();
    });
  });
});
