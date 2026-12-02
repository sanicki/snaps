import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { liveObjectCount, release, withScope } from './scope.ts';
import { channel, rgbaToLab } from './image.ts';
import { loadCv } from './testing/load-cv.ts';
import { photoTexture, renderScene } from './testing/synthetic.ts';
import type { Mat, OpenCV } from './types.ts';
import { outputSize, unwarp } from './unwarp.ts';
import type { Quad } from './geometry.ts';

let cv: OpenCV;
let photo: Mat;
const PW = 500;
const PH = 360;
const corners: Quad = [
  { x: 130, y: 90 },
  { x: 650, y: 110 },
  { x: 680, y: 500 },
  { x: 100, y: 470 },
];

beforeAll(async () => {
  cv = await loadCv();
  photo = withScope((s) => s.keep(s.track(cv.matFromArray(PH, PW, cv.CV_8UC4, photoTexture(PW, PH, 5)))));
});

afterAll(() => {
  release(photo);
  expect(liveObjectCount()).toBe(0);
});

function meanAbsDiff(a: Mat, b: Mat, margin: number): number {
  let sum = 0;
  let n = 0;
  for (let y = margin; y < a.rows - margin; y++) {
    for (let x = margin; x < a.cols - margin; x++) {
      const o = (y * a.cols + x) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(a.data[o + c]! - b.data[o + c]!);
      n += 3;
    }
  }
  return sum / n;
}

function stdDevL(rgba: Mat): number {
  return withScope((s) => {
    const l = channel(cv, rgbaToLab(cv, rgba, s), 0, s).data;
    const mean = l.reduce((a, b) => a + b, 0) / l.length;
    return Math.sqrt(l.reduce((a, b) => a + (b - mean) ** 2, 0) / l.length);
  });
}

describe('Stage 5: perspective unwarp', () => {
  it('sizes the output from the average opposing edge lengths', () => {
    const size = outputSize(corners);
    expect(size.width).toBe(Math.round((Math.hypot(520, 20) + Math.hypot(580, 30)) / 2));
    expect(size.height).toBe(Math.round((Math.hypot(30, 380) + Math.hypot(30, 390)) / 2));
  });

  it('recovers the flat print', () => {
    withScope((s) => {
      const scene = renderScene(cv, photo, { width: 800, height: 600, corners }, s);
      const flat = unwarp(cv, scene, { corners, rotation: 0, clahe: false }, s);
      const expected = s.track(new cv.Mat());
      cv.resize(photo, expected, new cv.Size(flat.cols, flat.rows), 0, 0, cv.INTER_AREA);
      // Texture includes per-pixel noise, which resampling blurs, so allow a few levels.
      expect(meanAbsDiff(flat, expected, 4)).toBeLessThan(9);
    });
  });

  it('rotates by 90° steps', () => {
    withScope((s) => {
      const scene = renderScene(cv, photo, { width: 800, height: 600, corners }, s);
      const flat = unwarp(cv, scene, { corners, rotation: 0, clahe: false }, s);
      for (const rotation of [90, 180, 270] as const) {
        const rotated = unwarp(cv, scene, { corners, rotation, clahe: false }, s);
        const swap = rotation !== 180;
        expect([rotated.cols, rotated.rows]).toEqual(swap ? [flat.rows, flat.cols] : [flat.cols, flat.rows]);
      }
      // Top-left pixel of the 90° clockwise result is the bottom-left of the original.
      const cw = unwarp(cv, scene, { corners, rotation: 90, clahe: false }, s);
      const o = (flat.rows - 1) * flat.cols * 4;
      expect([...cw.data.slice(0, 3)]).toEqual([...flat.data.slice(o, o + 3)]);
    });
  });

  it('caps the output size for previews', () => {
    withScope((s) => {
      const scene = renderScene(cv, photo, { width: 800, height: 600, corners }, s);
      const preview = unwarp(cv, scene, { corners, rotation: 0, clahe: false, maxEdge: 200 }, s);
      expect(Math.max(preview.cols, preview.rows)).toBe(200);
    });
  });

  it('CLAHE increases contrast of a flat image without changing its size', () => {
    withScope((s) => {
      const scene = renderScene(cv, photo, { width: 800, height: 600, corners }, s);
      // Squash contrast to simulate a faded print.
      const d = scene.data;
      for (let i = 0; i < d.length; i += 4) for (let c = 0; c < 3; c++) d[i + c] = 100 + Math.round(d[i + c]! * 0.3);
      const plain = unwarp(cv, scene, { corners, rotation: 0, clahe: false }, s);
      const enhanced = unwarp(cv, scene, { corners, rotation: 0, clahe: true }, s);
      expect([enhanced.cols, enhanced.rows]).toEqual([plain.cols, plain.rows]);
      expect(stdDevL(enhanced)).toBeGreaterThan(stdDevL(plain) * 1.3);
    });
  });
});
