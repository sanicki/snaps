import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { detectQuad, fitQuadToHull, snapQuadToEdges } from './detect.ts';
import { copyMat } from './image.ts';
import { maxOf, distance, type Quad } from './geometry.ts';
import { liveObjectCount, release, withScope, type Scope } from './scope.ts';
import { loadCv } from './testing/load-cv.ts';
import { addGlare, photoTexture, renderScene, rng, woodTable } from './testing/synthetic.ts';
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
  return maxOf(found.map((p, i) => distance({ x: p.x * W, y: p.y * H }, truth[i]!)));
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

  const persp = cases[1]![1];

  it('finds a white-bordered print on a light beige table', () => {
    const result = withScope((s) => {
      const scene = renderScene(cv, photo, { width: W, height: H, corners: persp, backgroundColor: [222, 212, 190] }, s);
      return detectQuad(cv, scene);
    });
    expect(result).toBeDefined();
    expect(maxCornerError(result!.corners, persp)).toBeLessThan(4);
  });

  it('finds the outline when glare washes out part of an edge', () => {
    const result = withScope((s) => {
      const scene = renderScene(cv, photo, { width: W, height: H, corners: persp, backgroundColor: [200, 200, 200] }, s);
      // A reflection straddling the top edge.
      addGlare(scene, { center: { x: 330, y: 92 }, radius: 40, strength: 1 });
      return detectQuad(cv, scene);
    });
    expect(result).toBeDefined();
    expect(maxCornerError(result!.corners, persp)).toBeLessThan(4);
  });

  it('finds a print with rounded corners (hull fit)', () => {
    const result = withScope((s) => {
      const rounded = copyMat(cv, photo, s);
      const r = 24;
      const d = rounded.data;
      for (let y = 0; y < rounded.rows; y++) {
        for (let x = 0; x < rounded.cols; x++) {
          const cx = x < r ? r : x >= rounded.cols - r ? rounded.cols - 1 - r : x;
          const cy = y < r ? r : y >= rounded.rows - r ? rounded.rows - 1 - r : y;
          if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) d[(y * rounded.cols + x) * 4 + 3] = 0;
        }
      }
      const scene = renderScene(cv, rounded, { width: W, height: H, corners: persp }, s);
      return detectQuad(cv, scene);
    });
    expect(result).toBeDefined();
    // Corners land where the straight edges meet, not on the rounded arc.
    expect(maxCornerError(result!.corners, persp)).toBeLessThan(5);
  });

  it('ignores clutter on the table around the print', () => {
    const result = withScope((s) => {
      const scene = renderScene(cv, photo, { width: W, height: H, corners: persp }, s);
      const rand = rng(4);
      const d = scene.data;
      // Small dark objects scattered on the table, away from the print.
      for (let k = 0; k < 40; k++) {
        const x0 = Math.floor(rand() * (W - 20));
        const y0 = Math.floor(rand() * (H - 20));
        if (x0 > 80 && x0 < 560 && y0 > 60 && y0 < 420) continue;
        for (let y = y0; y < y0 + 14; y++) for (let x = x0; x < x0 + 18; x++) d.set([20, 20, 25], (y * W + x) * 4);
      }
      return detectQuad(cv, scene);
    });
    expect(result).toBeDefined();
    expect(maxCornerError(result!.corners, persp)).toBeLessThan(4);
  });

  it('fits a quad to a convex hull by its extreme diagonal points', () => {
    const hull = [
      { x: 12, y: 10 },
      { x: 50, y: 4 },
      { x: 95, y: 8 },
      { x: 98, y: 50 },
      { x: 92, y: 88 },
      { x: 50, y: 95 },
      { x: 8, y: 90 },
      { x: 3, y: 48 },
    ];
    expect(fitQuadToHull(hull)).toEqual([
      { x: 12, y: 10 },
      { x: 95, y: 8 },
      { x: 92, y: 88 },
      { x: 8, y: 90 },
    ]);
    expect(fitQuadToHull(hull.slice(0, 3))).toBeUndefined();
  });

  it('returns nothing for an empty frame', () => {
    const result = withScope((s) => {
      const empty = s.track(new cv.Mat(H, W, cv.CV_8UC4, new cv.Scalar(60, 60, 60, 255)));
      return detectQuad(cv, empty);
    });
    expect(result).toBeUndefined();
  });

  it('ignores tiny prints (under 6% of the frame)', () => {
    const small: Quad = [{ x: 250, y: 200 }, { x: 370, y: 200 }, { x: 370, y: 290 }, { x: 250, y: 290 }];
    expect(detectIn(small)).toBeUndefined();
  });

  // A small, dark print on a wood-grain table, as in a real capture that
  // failed: the print covered about 14% of the frame.
  const smallOnWood: Quad = [{ x: 230, y: 130 }, { x: 420, y: 140 }, { x: 415, y: 390 }, { x: 225, y: 380 }];

  function darkPrintOnWood(s: Scope): Mat {
    const dark = copyMat(cv, photo, s);
    const d = dark.data;
    for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = Math.round(d[i + c]! * 0.35);
    return renderScene(cv, dark, { width: W, height: H, corners: smallOnWood, table: woodTable() }, s);
  }

  it('finds a small dark print on a wood-grain table', () => {
    const result = withScope((s) => detectQuad(cv, darkPrintOnWood(s)));
    expect(result).toBeDefined();
    expect(maxCornerError(result!.corners, smallOnWood)).toBeLessThan(4);
  });
});

describe('snapping an outline to the edges', () => {
  const truth: Quad = [{ x: 230, y: 130 }, { x: 420, y: 140 }, { x: 415, y: 390 }, { x: 225, y: 380 }];

  function scene(s: Scope): Mat {
    return renderScene(cv, photo, { width: W, height: H, corners: truth, table: woodTable() }, s);
  }

  it('corrects a corner that is off in position and angle', () => {
    // Frame 1's outline with its top-left corner pulled out by glare.
    const hint: Quad = [{ x: 205, y: 100 }, { x: 422, y: 137 }, { x: 417, y: 392 }, { x: 222, y: 383 }];
    const snapped = withScope((s) => snapQuadToEdges(cv, scene(s), hint));
    expect(maxOf(snapped.map((p, i) => distance(p, truth[i]!)))).toBeLessThan(2.5);
  });

  it('keeps the outline where there are no edges to snap to', () => {
    const hint: Quad = [{ x: 200, y: 100 }, { x: 440, y: 100 }, { x: 440, y: 400 }, { x: 200, y: 400 }];
    const snapped = withScope((s) => {
      const flat = s.track(new cv.Mat(H, W, cv.CV_8UC4, new cv.Scalar(90, 90, 90, 255)));
      return snapQuadToEdges(cv, flat, hint);
    });
    expect(snapped).toEqual(hint);
  });
});
