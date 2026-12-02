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
 * - candidates are scored by area and how rectangular they are, not just area.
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
  /** Try every threshold pair and keep the best (slower; for one-off detection). */
  readonly thorough?: boolean;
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
  readonly confidence: number;
}

export function detectQuad(cv: OpenCV, rgba: Mat, options: DetectOptions = {}): DetectedQuad | undefined {
  const minAreaFraction = options.minAreaFraction ?? 0.2;
  return withScope((s) => {
    const { gray, sat } = channelsForEdges(cv, rgba, s);
    const frameArea = rgba.cols * rgba.rows;
    let best: Candidate | undefined;
    for (const [lo, hi] of THRESHOLDS) {
      const found = withScope((t) => bestCandidate(cv, gray, sat, lo, hi, frameArea * minAreaFraction, t));
      if (found && (!best || score(found) > score(best))) best = found;
      // Live use: the first pair that finds a confident outline is enough.
      if (!options.thorough && best && best.confidence >= 0.75) break;
    }
    if (!best) return undefined;
    const corners = best.quad.map((p) => ({ x: p.x / rgba.cols, y: p.y / rgba.rows })) as unknown as Quad;
    return { corners, confidence: best.confidence };
  });
}

/** Favor large, rectangular outlines. */
function score(c: Candidate): number {
  return c.area * (0.5 + c.confidence);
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

function bestCandidate(cv: OpenCV, gray: Mat, sat: Mat, lo: number, hi: number, minArea: number, s: Scope): Candidate | undefined {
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

  const contours = s.track(new cv.MatVector());
  const hierarchy = s.track(new cv.Mat());
  // Keep every outline point: corner refinement fits lines to the straight sides.
  cv.findContours(edges, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_NONE);

  let best: Candidate | undefined;
  for (let i = 0; i < contours.size(); i++) {
    const contour = s.track(contours.get(i));
    const contourArea = cv.contourArea(contour);
    if (contourArea >= minArea * 0.7) {
      const quad = quadFromContour(cv, contour, s);
      if (quad) {
        const area = Math.abs(signedArea(quad));
        if (area >= minArea) {
          const candidate = { quad, area, confidence: quadConfidence(quad, contourArea / area) };
          if (!best || score(candidate) > score(best)) best = candidate;
        }
      }
    }
    s.free(contour);
  }
  return best;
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

/**
 * Confidence from the fill ratio (outline area / quad area, ~1 for a clean
 * outline) and corner angles (prints are rectangles seen at mild tilt, so
 * angles near 90° are more believable).
 */
function quadConfidence(quad: Quad, fillRatio: number): number {
  let angleScore = 0;
  for (let i = 0; i < 4; i++) {
    const prev = quad[(i + 3) % 4]!;
    const cur = quad[i]!;
    const next = quad[(i + 1) % 4]!;
    const ax = prev.x - cur.x;
    const ay = prev.y - cur.y;
    const bx = next.x - cur.x;
    const by = next.y - cur.y;
    const cos = Math.abs((ax * bx + ay * by) / (Math.hypot(ax, ay) * Math.hypot(bx, by)));
    angleScore += 1 - cos; // 1 at 90°, 0 when degenerate
  }
  const fill = Math.max(0, 1 - Math.abs(1 - fillRatio) * 4);
  return Math.max(0, Math.min(1, 0.5 * fill + 0.5 * (angleScore / 4)));
}
