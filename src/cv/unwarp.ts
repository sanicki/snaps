/**
 * Stage 5: perspective unwarp of the blended image to a flat, upright print,
 * then rotation and optional CLAHE contrast enhancement. This is the only
 * stage re-run when the user edits corners, rotation or contrast.
 */
import { distance, type Quad } from './geometry.ts';
import { labToRgba, rgbaToLab } from './image.ts';
import { applyLevels, measureLevels } from './levels.ts';
import type { Scope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';

export type Rotation = 0 | 90 | 180 | 270;

export interface UnwarpOptions {
  /** Corners in source-image pixels, ordered TL, TR, BR, BL. */
  readonly corners: Quad;
  /** Clockwise rotation applied after unwarping. */
  readonly rotation: Rotation;
  readonly clahe: boolean;
  /** Stretch black and white points (measured on this output). */
  readonly autoLevels?: boolean;
  /** Optional cap on the output's longest edge (e.g. for previews). */
  readonly maxEdge?: number;
}

/** Output size from the average lengths of opposing edges. */
export function outputSize(corners: Quad): { width: number; height: number } {
  const [tl, tr, br, bl] = corners;
  const width = Math.max(1, Math.round((distance(tl, tr) + distance(bl, br)) / 2));
  const height = Math.max(1, Math.round((distance(tl, bl) + distance(tr, br)) / 2));
  return { width, height };
}

/** Returns a new RGBA Mat tracked by `s`. */
export function unwarp(cv: OpenCV, rgba: Mat, options: UnwarpOptions, s: Scope): Mat {
  const { width, height } = outputSize(options.corners);
  const src = s.track(cv.matFromArray(4, 1, cv.CV_32FC2, options.corners.flatMap((p) => [p.x, p.y])));
  const dst = s.track(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, width, 0, width, height, 0, height]));
  const m = s.track(cv.getPerspectiveTransform(src, dst));
  let out = s.track(new cv.Mat());
  // Bicubic (sharper than bilinear) at full size; warpPerspective has no area
  // filter, so a smaller preview is made afterwards with area averaging.
  cv.warpPerspective(rgba, out, m, new cv.Size(width, height), cv.INTER_CUBIC, cv.BORDER_REPLICATE);
  s.free(src);
  s.free(dst);
  s.free(m);
  if (options.maxEdge && Math.max(width, height) > options.maxEdge) {
    const k = options.maxEdge / Math.max(width, height);
    const small = s.track(new cv.Mat());
    cv.resize(out, small, new cv.Size(Math.max(1, Math.round(width * k)), Math.max(1, Math.round(height * k))), 0, 0, cv.INTER_AREA);
    s.free(out);
    out = small;
  }

  if (options.rotation !== 0) {
    const code = {
      90: cv.ROTATE_90_CLOCKWISE,
      180: cv.ROTATE_180,
      270: cv.ROTATE_90_COUNTERCLOCKWISE,
    }[options.rotation];
    const rotated = s.track(new cv.Mat());
    cv.rotate(out, rotated, code);
    s.free(out);
    out = rotated;
  }

  // Levels are measured on the cropped print, after any downscale (same percentiles).
  if (options.autoLevels) applyLevels(out.data, measureLevels(out.data));
  if (options.clahe) applyClahe(cv, out, s);
  return out;
}

/**
 * Contrast-limited adaptive histogram equalization on L (Lab) only, so
 * colors don't shift. Modifies `rgba` in place.
 */
export function applyClahe(cv: OpenCV, rgba: Mat, s: Scope, clipLimit = 2, tiles = 8): void {
  const lab = rgbaToLab(cv, rgba, s);
  const planes = s.track(new cv.MatVector());
  cv.split(lab, planes);
  const l = s.track(planes.get(0));
  const clahe = s.track(new cv.CLAHE(clipLimit, new cv.Size(tiles, tiles)));
  const equalized = s.track(new cv.Mat());
  clahe.apply(l, equalized);
  planes.set(0, equalized);
  cv.merge(planes, lab);
  labToRgba(cv, lab, rgba, s);
  s.free(clahe);
  s.free(equalized);
  s.free(l);
  s.free(planes);
  s.free(lab);
}
