/**
 * Stage 1: finding the print's outline.
 *
 * Used live on ~640px preview frames (to show the outline before frame 1)
 * and once more on the finished glare-free blend (where glare no longer
 * breaks up the print's edges) to place the initial crop corners.
 *
 * Robustness over the basic Canny + approxPolyDP recipe:
 * - edges come from both brightness and color saturation, so a white print
 *   on a light table (similar brightness, different saturation) still shows;
 * - several Canny threshold pairs are tried, around the image median;
 * - a morphological close bridges small gaps (glare across an edge);
 * - if an outline doesn't simplify to exactly four points (rounded corners,
 *   a bitten edge), a quadrilateral is fitted to its convex hull;
 * - candidates also come from region segmentation (Otsu on brightness and
 *   saturation, opened to erase grain lines), since a print is a solid area;
 * - every candidate must separate inside from outside along all four sides
 *   (Lab color difference just inside vs just outside each side), which
 *   rejects quads traced along wood grain or a table edge: those have the
 *   same surface on both sides of at least one side.
 */
import { isConvex, maxOf, orderCorners, signedArea, type Point, type Quad } from './geometry.ts';
import { median8u } from './image.ts';
import { withScope, type Scope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';

export interface DetectedQuad {
  /** Corners normalized to 0..1 of the frame, ordered TL, TR, BR, BL. */
  readonly corners: Quad;
  /** 0..1: how well the outline fills its quadrilateral and how rectangular it is. */
  readonly confidence: number;
}

export interface DetectOptions {
  /** Minimum quad area as a fraction of the frame. */
  readonly minAreaFraction?: number;
}

/** Canny threshold multipliers of the median (low, high). */
const THRESHOLDS = [
  [0.67, 1.33],
  [0.33, 0.67],
  [1.0, 2.0],
] as const;

interface Candidate {
  readonly quad: Quad;
  readonly area: number;
  /** Weakest side's inside/outside color difference (Lab units). */
  readonly contrast: number;
  readonly confidence: number;
}

/** Below this, a side doesn't separate two different surfaces. */
const MIN_SIDE_CONTRAST = 10;

export function detectQuad(cv: OpenCV, rgba: Mat, options: DetectOptions = {}): DetectedQuad | undefined {
  // Small is fine: the four-sided contrast check rejects false outlines.
  const minAreaFraction = options.minAreaFraction ?? 0.06;
  return withScope((s) => {
    const { gray, sat } = channelsForEdges(cv, rgba, s);
    const lab = labImage(cv, rgba, s);
    const frameArea = rgba.cols * rgba.rows;
    const minArea = frameArea * minAreaFraction;
    const judge = (quad: Quad): Candidate | undefined => evaluate(quad, lab, rgba.cols, rgba.rows, minArea, frameArea);

    let best: Candidate | undefined;
    const valid: Candidate[] = [];
    const consider = (quads: readonly Quad[]): void => {
      for (const quad of quads) {
        const c = judge(quad);
        if (!c) continue;
        valid.push(c);
        if (!best || score(c) > score(best)) best = c;
      }
    };
    // Region and edge candidates always compete: glare can split a print's
    // region into a partial blob that looks confident on its own, while the
    // edges still trace the whole print (and vice versa for faint edges).
    consider(withScope((t) => regionQuads(cv, gray, sat, minArea, t)));
    // Every threshold pair: a print's outer edge can be faint (white border on
    // a light table) while a stronger inner edge shows at the first pair.
    // All passes cost ~44 ms on a 480 px preview, about 10 ms more than
    // stopping early, and detection only runs before frame 1.
    for (const [lo, hi] of THRESHOLDS) consider(withScope((t) => edgeQuads(cv, gray, sat, lo, hi, minArea, t)));
    if (!best) return undefined;
    const found: Candidate = outermost(best, valid);
    const corners = found.quad.map((p) => ({ x: p.x / rgba.cols, y: p.y / rgba.rows })) as unknown as Quad;
    return { corners, confidence: found.confidence };
  });
}

/**
 * Favor outlines that separate clearly on all four sides, then size: a quad
 * stretched along wood grain or a table edge has a side with the same
 * surface on both sides of it.
 */
function score(c: Candidate): number {
  return Math.min(c.contrast, 60) * Math.sqrt(c.area) * (0.6 + 0.4 * c.confidence);
}

/**
 * A print with a border has two genuine rectangles: the picture inside the
 * border (often the strongest contrast) and the print's outer edge. A scan
 * should keep the whole print, so a candidate that encloses the chosen one,
 * is at most 1.8× its area and still separates on all four sides wins.
 */
function outermost(chosen: Candidate, all: readonly Candidate[]): Candidate {
  let current = chosen;
  for (;;) {
    const enclosing = all.filter(
      (c) => c.area > current.area * 1.02 && c.area <= current.area * 1.8 && current.quad.every((p) => insideQuad(p, c.quad)),
    );
    if (enclosing.length === 0) return current;
    // The tightest enclosing outline: the print's edge, not something beyond it.
    current = enclosing.reduce((a, b) => (b.area < a.area ? b : a));
  }
}

function insideQuad(p: Point, q: Quad): boolean {
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = q[i]!;
    const b = q[(i + 1) % 4]!;
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    if (Math.abs(cross) < 1e-9) continue;
    const s = Math.sign(cross);
    if (sign === 0) sign = s;
    else if (s !== sign) return false;
  }
  return true;
}

/** Lab image for color comparisons (tracked by `s`). */
function labImage(cv: OpenCV, rgba: Mat, s: Scope): Mat {
  const rgb = s.track(new cv.Mat());
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
  const lab = s.track(new cv.Mat());
  cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
  s.free(rgb);
  // Smooth out texture (wood grain, paper grain) before comparing colors.
  cv.GaussianBlur(lab, lab, new cv.Size(9, 9), 0);
  return lab;
}

/**
 * Checks a candidate: inside the image, big enough, convex, and different
 * inside vs outside along every side. Samples pairs of points just inside
 * and just outside each side (middle 80%) and takes each side's median Lab
 * difference; the weakest side is the candidate's contrast.
 */
function evaluate(quad: Quad, lab: Mat, width: number, height: number, minArea: number, frameArea: number): Candidate | undefined {
  const margin = 0.02 * Math.max(width, height);
  if (quad.some((p) => p.x < -margin || p.y < -margin || p.x > width + margin || p.y > height + margin)) return undefined;
  if (!isConvex(quad)) return undefined;
  const area = Math.abs(signedArea(quad));
  if (area < minArea || area > 0.97 * frameArea) return undefined;

  const d = lab.data;
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  const offset = Math.max(3, 0.015 * Math.min(width, height));
  const sample = (x: number, y: number): number | undefined => {
    const xi = Math.round(x);
    const yi = Math.round(y);
    if (xi < 0 || yi < 0 || xi >= width || yi >= height) return undefined;
    return (yi * width + xi) * 3;
  };
  let weakest = Infinity;
  for (let i = 0; i < 4; i++) {
    const a = quad[i]!;
    const b = quad[(i + 1) % 4]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 8) return undefined;
    let nx = -(b.y - a.y) / len;
    let ny = (b.x - a.x) / len;
    // Point the normal inward (toward the quad's center).
    const mx = (a.x + b.x) / 2;
    const my = (a.y + b.y) / 2;
    if ((cx - mx) * nx + (cy - my) * ny < 0) {
      nx = -nx;
      ny = -ny;
    }
    const diffs: number[] = [];
    for (let k = 1; k <= 24; k++) {
      const t = 0.1 + (0.8 * k) / 25;
      const px = a.x + (b.x - a.x) * t;
      const py = a.y + (b.y - a.y) * t;
      const inner = sample(px + nx * offset, py + ny * offset);
      const outer = sample(px - nx * offset, py - ny * offset);
      if (inner === undefined || outer === undefined) continue;
      diffs.push(Math.hypot(d[inner]! - d[outer]!, d[inner + 1]! - d[outer + 1]!, d[inner + 2]! - d[outer + 2]!));
    }
    // A side mostly off screen can't be judged; the print must be in view.
    if (diffs.length < 12) return undefined;
    diffs.sort((p, q) => p - q);
    weakest = Math.min(weakest, diffs[diffs.length >> 1]!);
  }
  if (weakest < MIN_SIDE_CONTRAST) return undefined;
  const angle = angleScore(quad);
  return { quad, area, contrast: weakest, confidence: Math.min(1, 0.5 * angle + 0.5 * Math.min(1, weakest / 40)) };
}

/**
 * Candidates from region segmentation: Otsu thresholds of brightness and of
 * saturation, both polarities, opened to erase thin texture (grain lines)
 * and closed to fill small holes (glare specks), then outlines of the blobs.
 */
function regionQuads(cv: OpenCV, gray: Mat, sat: Mat, minArea: number, s: Scope): Quad[] {
  const out: Quad[] = [];
  const k = Math.max(3, Math.round(Math.min(gray.cols, gray.rows) / 90) * 2 + 1);
  const kernel = s.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(k, k)));
  for (const channel of [gray, sat]) {
    const mask = s.track(new cv.Mat());
    cv.threshold(channel, mask, 0, 255, (cv.THRESH_BINARY as number) + (cv.THRESH_OTSU as number));
    for (const invert of [false, true]) {
      const m = s.track(new cv.Mat());
      if (invert) cv.bitwise_not(mask, m);
      else mask.copyTo(m);
      cv.morphologyEx(m, m, cv.MORPH_OPEN, kernel);
      cv.morphologyEx(m, m, cv.MORPH_CLOSE, kernel);
      out.push(...outlineQuads(cv, m, minArea, s));
      s.free(m);
    }
    s.free(mask);
  }
  return out;
}

/** Candidates from edges at one Canny threshold pair. */
function edgeQuads(cv: OpenCV, gray: Mat, sat: Mat, lo: number, hi: number, minArea: number, s: Scope): Quad[] {
  const edges = cannyAroundMedian(cv, gray, lo, hi, s);
  const satEdges = cannyAroundMedian(cv, sat, lo, hi, s);
  cv.bitwise_or(edges, satEdges, edges);
  s.free(satEdges);
  // Close small gaps (glare or a faint stretch of edge) without thickening,
  // then a 1px dilation so the outline forms one contour. A larger dilation
  // would push the outer contour outward by half its size.
  const k = Math.max(3, Math.round(Math.min(gray.cols, gray.rows) / 160) * 2 + 1);
  const close = s.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(k, k)));
  cv.morphologyEx(edges, edges, cv.MORPH_CLOSE, close);
  const thin = s.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
  cv.dilate(edges, edges, thin);
  return outlineQuads(cv, edges, minArea, s);
}

/** Quadrilaterals for the outer outlines in a binary image. */
function outlineQuads(cv: OpenCV, binary: Mat, minArea: number, s: Scope): Quad[] {
  const contours = s.track(new cv.MatVector());
  const hierarchy = s.track(new cv.Mat());
  // Keep every outline point: corner refinement fits lines to the straight sides.
  cv.findContours(binary, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);
  const out: Quad[] = [];
  for (let i = 0; i < contours.size(); i++) {
    const contour = s.track(contours.get(i));
    if (cv.contourArea(contour) >= minArea * 0.7) {
      const quad = quadFromContour(cv, contour, s);
      if (quad) out.push(quad);
    }
    s.free(contour);
  }
  s.free(contours);
  s.free(hierarchy);
  return out;
}

/** Blurred grayscale and saturation channels (tracked by `s`). */
function channelsForEdges(cv: OpenCV, rgba: Mat, s: Scope): { gray: Mat; sat: Mat } {
  const gray = s.track(new cv.Mat());
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
  const rgb = s.track(new cv.Mat());
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
  const hsv = s.track(new cv.Mat());
  cv.cvtColor(rgb, hsv, cv.COLOR_RGB2HSV);
  s.free(rgb);
  const planes = s.track(new cv.MatVector());
  cv.split(hsv, planes);
  const satPlane = s.track(planes.get(1));
  const sat = s.track(new cv.Mat());
  cv.GaussianBlur(satPlane, sat, new cv.Size(5, 5), 0);
  s.free(satPlane);
  s.free(planes);
  s.free(hsv);
  return { gray, sat };
}

function cannyAroundMedian(cv: OpenCV, src: Mat, lo: number, hi: number, s: Scope): Mat {
  const median = median8u(src.data);
  // Never below a floor: on a flat channel (e.g. no saturation) the median is ~0.
  const lower = Math.max(12, lo * median);
  const upper = Math.min(255, Math.max(lower + 24, hi * median));
  const edges = s.track(new cv.Mat());
  cv.Canny(src, edges, lower, upper);
  return edges;
}

/** Four corners for an outline: polygon simplification, else a hull fit. */
export function quadFromContour(cv: OpenCV, contour: Mat, s: Scope): Quad | undefined {
  const perimeter = cv.arcLength(contour, true);
  for (const eps of [0.02, 0.03, 0.045, 0.06]) {
    const approx = s.track(new cv.Mat());
    cv.approxPolyDP(contour, approx, eps * perimeter, true);
    const points = matPoints(approx);
    s.free(approx);
    if (points.length === 4) {
      const ordered = orderCorners(points);
      if (isConvex(ordered)) return refineCornersByEdges(ordered, matPoints(contour));
    }
    if (points.length < 4) break;
  }
  const hull = s.track(new cv.Mat());
  cv.convexHull(contour, hull, false, true);
  const fitted = fitQuadToHull(matPoints(hull));
  s.free(hull);
  return fitted ? refineCornersByEdges(fitted, matPoints(contour)) : undefined;
}

/**
 * Sharpens corners: fits a line to the straight middle of each side
 * (ignoring rounded or chipped ends) and intersects neighbouring lines,
 * which puts the corner where the edges would meet rather than on a
 * rounded corner's arc. Only outline points on or outside each side are
 * used: where glare breaks an edge, the outline detours into the print,
 * and those points are inside. Falls back to the input if any side has
 * too few points or the result looks wrong.
 */
export function refineCornersByEdges(quad: Quad, outline: readonly Point[]): Quad {
  const lines: { p: Point; d: Point }[] = [];
  const cx = (quad[0].x + quad[1].x + quad[2].x + quad[3].x) / 4;
  const cy = (quad[0].y + quad[1].y + quad[2].y + quad[3].y) / 4;
  for (let i = 0; i < 4; i++) {
    const a = quad[i]!;
    const b = quad[(i + 1) % 4]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < 1) return quad;
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    const tol = Math.max(2, 0.04 * len);
    // Signed distance from the side, positive away from the quad's center.
    const outward = Math.sign((cx - a.x) * uy - (cy - a.y) * ux) * -1 || 1;
    const side = outline.filter((p) => {
      const t = ((p.x - a.x) * ux + (p.y - a.y) * uy) / len;
      const dist = ((p.x - a.x) * uy - (p.y - a.y) * ux) * outward;
      return t > 0.1 && t < 0.9 && dist >= -1.5 && dist <= tol;
    });
    if (side.length < 8) return quad;
    const line = fitLine(side);
    if (!line) return quad;
    lines.push(line);
  }
  const corners: Point[] = [];
  for (let i = 0; i < 4; i++) {
    const p = intersect(lines[(i + 3) % 4]!, lines[i]!);
    if (!p) return quad;
    corners.push(p);
  }
  const refined = corners as unknown as Quad;
  const diag = Math.hypot(quad[2].x - quad[0].x, quad[2].y - quad[0].y);
  const moved = maxOf(refined.map((p, i) => Math.hypot(p.x - quad[i]!.x, p.y - quad[i]!.y)));
  return isConvex(refined) && moved < 0.08 * diag ? refined : quad;
}

/** Total-least-squares line through points (centroid + principal direction). */
function fitLine(points: readonly Point[]): { p: Point; d: Point } | undefined {
  if (points.length < 2) return undefined;
  const n = points.length;
  const cx = points.reduce((a, p) => a + p.x, 0) / n;
  const cy = points.reduce((a, p) => a + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of points) {
    sxx += (p.x - cx) ** 2;
    sxy += (p.x - cx) * (p.y - cy);
    syy += (p.y - cy) ** 2;
  }
  if (sxx + syy < 1) return undefined; // all points in one spot
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: { x: cx, y: cy }, d: { x: Math.cos(angle), y: Math.sin(angle) } };
}

function intersect(l1: { p: Point; d: Point }, l2: { p: Point; d: Point }): Point | undefined {
  const det = l1.d.x * l2.d.y - l1.d.y * l2.d.x;
  if (Math.abs(det) < 1e-6) return undefined;
  const t = ((l2.p.x - l1.p.x) * l2.d.y - (l2.p.y - l1.p.y) * l2.d.x) / det;
  return { x: l1.p.x + t * l1.d.x, y: l1.p.y + t * l1.d.y };
}

function matPoints(m: Mat): Point[] {
  const d = m.data32S;
  const out: Point[] = [];
  for (let i = 0; i + 1 < d.length; i += 2) out.push({ x: d[i]!, y: d[i + 1]! });
  return out;
}

/**
 * Fits four corners to a convex hull: the hull points furthest along the
 * four diagonal directions, which for a (perspective) rectangle are its
 * corners, even when corners are rounded or an edge is partly missing.
 */
export function fitQuadToHull(points: readonly Point[]): Quad | undefined {
  if (points.length < 4) return undefined;
  const pick = (f: (p: Point) => number): Point => points.reduce((a, b) => (f(b) > f(a) ? b : a));
  const tl = pick((p) => -(p.x + p.y));
  const tr = pick((p) => p.x - p.y);
  const br = pick((p) => p.x + p.y);
  const bl = pick((p) => p.y - p.x);
  const quad: Quad = [tl, tr, br, bl];
  const distinct = new Set(quad.map((p) => `${String(p.x)},${String(p.y)}`)).size === 4;
  return distinct && isConvex(quad) ? quad : undefined;
}

/** 0..1: how close the corner angles are to 90° (prints are rectangles seen at mild tilt). */
function angleScore(quad: Quad): number {
  let total = 0;
  for (let i = 0; i < 4; i++) {
    const prev = quad[(i + 3) % 4]!;
    const cur = quad[i]!;
    const next = quad[(i + 1) % 4]!;
    const ax = prev.x - cur.x;
    const ay = prev.y - cur.y;
    const bx = next.x - cur.x;
    const by = next.y - cur.y;
    const cos = Math.abs((ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by)));
    total += 1 - cos; // 1 at 90°, 0 when degenerate
  }
  return total / 4;
}

/**
 * Refines an approximately known outline by refitting each side to the
 * strongest nearby edge. At points along a side, the strongest gradient
 * across it within `radius` (a fraction of the image's shorter side) gives
 * an edge point; a line through those points is fitted robustly (RANSAC,
 * then least squares on the inliers), so a side that is off in angle as
 * well as position is corrected. The corners are where the refitted sides
 * meet. A side with too few consistent edge points stays where it was.
 * Used on the glare-free blend, where the print's edges are no longer
 * broken up by glare, to correct the outline found in frame 1. Returns the
 * input if the result isn't a plausible quad.
 */
export function snapQuadToEdges(cv: OpenCV, rgba: Mat, quad: Quad, radius = 0.08): Quad {
  return withScope((s) => {
    const gray = s.track(new cv.Mat());
    cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    const w = gray.cols;
    const h = gray.rows;
    const d = gray.data;
    const at = (x: number, y: number): number => {
      const xi = Math.min(w - 1, Math.max(0, Math.round(x)));
      const yi = Math.min(h - 1, Math.max(0, Math.round(y)));
      return d[yi * w + xi]!;
    };
    const minDim = Math.min(w, h);
    const r = Math.max(3, Math.round(radius * minDim));
    const tolerance = Math.max(2, 0.004 * minDim);
    const lines: { p: Point; d: Point }[] = [];
    for (let i = 0; i < 4; i++) {
      const a = quad[i]!;
      const b = quad[(i + 1) % 4]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 8) return quad;
      const ux = (b.x - a.x) / len;
      const uy = (b.y - a.y) / len;
      const nx = -uy;
      const ny = ux;
      const points: Point[] = [];
      const samples = 40;
      for (let k = 0; k < samples; k++) {
        const t = 0.08 + (0.84 * k) / (samples - 1);
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        let best = 0;
        let bestOff = 0;
        for (let o = -r; o <= r; o++) {
          const x = px + nx * o;
          const y = py + ny * o;
          if (x < 2 || y < 2 || x > w - 3 || y > h - 3) continue;
          // Gradient across the side, over ±2 px.
          const g = Math.abs(at(x + nx * 2, y + ny * 2) - at(x - nx * 2, y - ny * 2));
          if (g > best) {
            best = g;
            bestOff = o;
          }
        }
        if (best >= 12) points.push({ x: px + nx * bestOff, y: py + ny * bestOff });
      }
      lines.push(fitEdgeLine(points, tolerance, Math.ceil(samples * 0.3)) ?? { p: a, d: { x: ux, y: uy } });
    }
    const corners: Point[] = [];
    for (let i = 0; i < 4; i++) {
      const p = intersect(lines[(i + 3) % 4]!, lines[i]!);
      if (!p) return quad;
      corners.push(p);
    }
    const snapped = corners as unknown as Quad;
    const diag = Math.hypot(w, h);
    const moved = maxOf(snapped.map((p, i) => Math.hypot(p.x - quad[i]!.x, p.y - quad[i]!.y)));
    const area = Math.abs(signedArea(snapped));
    const before = Math.abs(signedArea(quad));
    return isConvex(snapped) && moved < 0.12 * diag && area > 0.7 * before && area < 1.3 * before ? snapped : quad;
  });
}

/**
 * A line through `points` that at least `minInliers` of them lie within
 * `tolerance` of: the best line through two points (by inlier count), then
 * refitted to its inliers by total least squares.
 */
function fitEdgeLine(points: readonly Point[], tolerance: number, minInliers: number): { p: Point; d: Point } | undefined {
  let bestInliers: Point[] = [];
  for (let i = 0; i < points.length; i++) {
    for (let j = i + 1; j < points.length; j++) {
      const a = points[i]!;
      const b = points[j]!;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (len < 1) continue;
      const nx = -(b.y - a.y) / len;
      const ny = (b.x - a.x) / len;
      const inliers = points.filter((p) => Math.abs((p.x - a.x) * nx + (p.y - a.y) * ny) <= tolerance);
      if (inliers.length > bestInliers.length) bestInliers = inliers;
    }
  }
  if (bestInliers.length < minInliers) return undefined;
  const n = bestInliers.length;
  const mx = bestInliers.reduce((sum, p) => sum + p.x, 0) / n;
  const my = bestInliers.reduce((sum, p) => sum + p.y, 0) / n;
  let sxx = 0;
  let sxy = 0;
  let syy = 0;
  for (const p of bestInliers) {
    sxx += (p.x - mx) ** 2;
    sxy += (p.x - mx) * (p.y - my);
    syy += (p.y - my) ** 2;
  }
  // Principal direction of the inliers.
  const angle = 0.5 * Math.atan2(2 * sxy, sxx - syy);
  return { p: { x: mx, y: my }, d: { x: Math.cos(angle), y: Math.sin(angle) } };
}
