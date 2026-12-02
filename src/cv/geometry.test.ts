import { describe, expect, it } from 'vitest';
import {
  applyHomography,
  homographyProblem,
  IDENTITY,
  invertHomography,
  multiplyHomography,
  orderCorners,
  scaleHomography,
  type Homography,
} from './geometry.ts';

const H: Homography = [1.02, 0.03, 12, -0.02, 0.98, -7, 0.00002, -0.00001, 1];

describe('geometry', () => {
  it('orders corners regardless of input order and rotation', () => {
    const quad = [
      { x: 90, y: 80 },
      { x: 10, y: 10 },
      { x: 12, y: 85 },
      { x: 95, y: 5 },
    ];
    expect(orderCorners(quad)).toEqual([
      { x: 10, y: 10 },
      { x: 95, y: 5 },
      { x: 90, y: 80 },
      { x: 12, y: 85 },
    ]);
    // A diamond (45° rotation) still yields four distinct corners.
    const diamond = orderCorners([
      { x: 50, y: 0 },
      { x: 100, y: 50 },
      { x: 50, y: 100 },
      { x: 0, y: 50 },
    ]);
    expect(new Set(diamond.map((p) => `${String(p.x)},${String(p.y)}`)).size).toBe(4);
  });

  it('inverts and composes homographies', () => {
    const product = multiplyHomography(H, invertHomography(H));
    product.forEach((v, i) => {
      expect(v / product[8]).toBeCloseTo(IDENTITY[i] ?? 0, 9);
    });
  });

  it('rescales a homography between resolutions', () => {
    const s = 0.25;
    const full = scaleHomography(H, s);
    const p = { x: 400, y: 300 };
    const viaSmall = applyHomography(H, { x: p.x * s, y: p.y * s });
    const viaFull = applyHomography(full, p);
    expect(viaFull.x * s).toBeCloseTo(viaSmall.x, 9);
    expect(viaFull.y * s).toBeCloseTo(viaSmall.y, 9);
  });

  it('flags implausible homographies', () => {
    expect(homographyProblem(H, 1000, 750)).toBeUndefined();
    expect(homographyProblem([-1, 0, 1000, 0, 1, 0, 0, 0, 1], 1000, 750)).toBe('flipped');
    expect(homographyProblem([3, 0, 0, 0, 3, 0, 0, 0, 1], 1000, 750)).toBe('extreme-scale');
    expect(homographyProblem([0.3, 0, 0, 0, 0.3, 0, 0, 0, 1], 1000, 750)).toBe('extreme-scale');
    expect(homographyProblem([1, 0, 0, 0, 1, 0, 0.002, 0, 1], 1000, 750)).not.toBeUndefined();
    expect(homographyProblem([Number.NaN, 0, 0, 0, 1, 0, 0, 0, 1], 1000, 750)).toBe('non-finite');
  });
});
