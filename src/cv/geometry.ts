/** Plain-JS geometry shared by the CV stages (no OpenCV objects). */

export interface Point {
  readonly x: number;
  readonly y: number;
}

/** Corners ordered top-left, top-right, bottom-right, bottom-left. */
export type Quad = readonly [Point, Point, Point, Point];

/** Row-major 3x3 homography. */
export type Homography = readonly [number, number, number, number, number, number, number, number, number];

/**
 * Orders four points as top-left, top-right, bottom-right, bottom-left.
 * Sorting by angle around the centroid handles strongly rotated quads,
 * where the usual x+y / x-y trick picks the same point twice.
 */
export function orderCorners(points: readonly Point[]): Quad {
  if (points.length !== 4) throw new Error(`Expected 4 points, got ${String(points.length)}`);
  const cx = points.reduce((s, p) => s + p.x, 0) / 4;
  const cy = points.reduce((s, p) => s + p.y, 0) / 4;
  // Clockwise in image coordinates (y down), starting from the top-left-most.
  const sorted = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  let start = 0;
  for (let i = 1; i < 4; i++) {
    const p = sorted[i]!;
    const s = sorted[start]!;
    if (p.x + p.y < s.x + s.y) start = i;
  }
  const at = (i: number): Point => sorted[(start + i) % 4]!;
  return [at(0), at(1), at(2), at(3)];
}

/** Signed polygon area (positive for clockwise order in y-down coordinates). */
export function signedArea(points: readonly Point[]): number {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

export function isConvex(points: readonly Point[]): boolean {
  let sign = 0;
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const c = points[(i + 2) % points.length]!;
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cross) < 1e-9) continue;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return sign !== 0;
}

/**
 * Largest / smallest value of an array. Use these instead of
 * Math.max(...values): spreading passes every element as an argument, which
 * overflows the call stack for large arrays (~100k elements in browsers).
 */
export function maxOf(values: Iterable<number>): number {
  let m = -Infinity;
  for (const v of values) if (v > m) m = v;
  return m;
}

export function minOf(values: Iterable<number>): number {
  let m = Infinity;
  for (const v of values) if (v < m) m = v;
  return m;
}

export function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function applyHomography(h: Homography, p: Point): Point {
  const w = h[6] * p.x + h[7] * p.y + h[8];
  return { x: (h[0] * p.x + h[1] * p.y + h[2]) / w, y: (h[3] * p.x + h[4] * p.y + h[5]) / w };
}

export function multiplyHomography(a: Homography, b: Homography): Homography {
  const r: number[] = [];
  for (let i = 0; i < 3; i++) {
    for (let j = 0; j < 3; j++) {
      r.push(a[i * 3]! * b[j]! + a[i * 3 + 1]! * b[3 + j]! + a[i * 3 + 2]! * b[6 + j]!);
    }
  }
  return r as unknown as Homography;
}

export function invertHomography(h: Homography): Homography {
  const [a, b, c, d, e, f, g, hh, i] = h;
  const A = e * i - f * hh;
  const B = -(d * i - f * g);
  const C = d * hh - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-12) throw new Error('Singular homography');
  const inv = [
    A,
    -(b * i - c * hh),
    b * f - c * e,
    B,
    a * i - c * g,
    -(a * f - c * d),
    C,
    -(a * hh - b * g),
    a * e - b * d,
  ].map((v) => v / det);
  return inv as unknown as Homography;
}

/**
 * Re-expresses a homography estimated on images downscaled by `s`
 * (p_small = s * p_full) in full-resolution coordinates:
 * H_full = S⁻¹ · H_small · S with S = diag(s, s, 1).
 */
export function scaleHomography(h: Homography, s: number): Homography {
  return [h[0], h[1], h[2] / s, h[3], h[4], h[5] / s, h[6] * s, h[7] * s, h[8]];
}

export const IDENTITY: Homography = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Image corners of a width x height frame, as a Quad. */
export function frameQuad(width: number, height: number): Quad {
  return [
    { x: 0, y: 0 },
    { x: width, y: 0 },
    { x: width, y: height },
    { x: 0, y: height },
  ];
}

export type HomographyProblem = 'non-finite' | 'flipped' | 'non-convex' | 'extreme-scale';

/**
 * Rejects homographies that can't come from tilting a phone over a flat
 * print: mirrored or folded mappings and large scale changes. The frame's
 * outline is mapped and checked for convexity, orientation and area ratio.
 */
export function homographyProblem(
  h: Homography,
  width: number,
  height: number,
  maxScale = 2,
): HomographyProblem | undefined {
  if (!h.every(Number.isFinite)) return 'non-finite';
  const src = frameQuad(width, height);
  const mapped = src.map((p) => applyHomography(h, p));
  if (!mapped.every((p) => Number.isFinite(p.x) && Number.isFinite(p.y))) return 'non-finite';
  // A point mapped behind the camera (w <= 0) also folds the outline.
  if (src.some((p) => h[6] * p.x + h[7] * p.y + h[8] <= 0)) return 'flipped';
  if (!isConvex(mapped)) return 'non-convex';
  const ratio = signedArea(mapped) / signedArea(src);
  if (ratio <= 0) return 'flipped';
  if (ratio > maxScale * maxScale || ratio < 1 / (maxScale * maxScale)) return 'extreme-scale';
  return undefined;
}
