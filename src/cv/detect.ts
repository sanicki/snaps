/**
 * Stage 1: live preview detection of the print's outline.
 * Runs on ~640px frames at preview rate, so it favors cheap operations.
 */
import { isConvex, orderCorners, type Point, type Quad } from './geometry.ts';
import { median8u, toGray } from './image.ts';
import { withScope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';

export interface DetectedQuad {
  /** Corners normalized to 0..1 of the frame, ordered TL, TR, BR, BL. */
  readonly corners: Quad;
  /** 0..1: how well the contour fills its 4-point approximation and how rectangular it is. */
  readonly confidence: number;
}

export interface DetectOptions {
  /** Minimum quad area as a fraction of the frame. */
  readonly minAreaFraction?: number;
}

export function detectQuad(cv: OpenCV, rgba: Mat, options: DetectOptions = {}): DetectedQuad | undefined {
  const minAreaFraction = options.minAreaFraction ?? 0.2;
  return withScope((s) => {
    const gray = toGray(cv, rgba, s);
    const blurred = s.track(new cv.Mat());
    cv.GaussianBlur(gray, blurred, new cv.Size(5, 5), 0);

    // Canny thresholds around the median adapt to exposure (the classic
    // "auto canny" rule: ±33% of the median intensity).
    const median = median8u(blurred.data);
    const lower = Math.max(10, 0.67 * median);
    const upper = Math.min(255, Math.max(lower + 20, 1.33 * median));
    const edges = s.track(new cv.Mat());
    cv.Canny(blurred, edges, lower, upper);

    // Dilation closes small gaps in the outline so it forms one contour.
    const kernel = s.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
    cv.dilate(edges, edges, kernel);

    const contours = s.track(new cv.MatVector());
    const hierarchy = s.track(new cv.Mat());
    cv.findContours(edges, contours, hierarchy, cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE);

    const frameArea = rgba.cols * rgba.rows;
    let best: { points: Point[]; area: number; contourArea: number } | undefined;
    for (let i = 0; i < contours.size(); i++) {
      const contour = s.track(contours.get(i));
      const contourArea = cv.contourArea(contour);
      if (contourArea < minAreaFraction * frameArea * 0.8) continue;
      const approx = s.track(new cv.Mat());
      cv.approxPolyDP(contour, approx, 0.02 * cv.arcLength(contour, true), true);
      if (approx.rows === 4 && cv.isContourConvex(approx)) {
        const area = cv.contourArea(approx);
        if (area >= minAreaFraction * frameArea && (!best || area > best.area)) {
          const d = approx.data32S;
          const points = [0, 1, 2, 3].map((k) => ({ x: d[k * 2] ?? 0, y: d[k * 2 + 1] ?? 0 }));
          best = { points, area, contourArea };
        }
      }
      s.free(approx);
      s.free(contour);
    }
    if (!best) return undefined;

    const ordered = orderCorners(best.points);
    if (!isConvex(ordered)) return undefined;
    const confidence = quadConfidence(ordered, best.contourArea / best.area);
    const corners = ordered.map((p) => ({ x: p.x / rgba.cols, y: p.y / rgba.rows })) as unknown as Quad;
    return { corners, confidence };
  });
}

/**
 * Confidence from the fill ratio (contour area / quad area, ~1 for a clean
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
