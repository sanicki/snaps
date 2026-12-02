import type { Homography } from './geometry.ts';
import type { Scope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';

/**
 * Warps `rgba` into the reference frame's coordinates, together with a
 * validity mask (255 where the warped frame has real data).
 *
 * The mask is warped with linear interpolation and then only fully-covered
 * pixels (=255) count as valid: border pixels that warpPerspective blends
 * with the black fill would otherwise be dark and win the per-pixel minimum.
 */
export function warpWithMask(
  cv: OpenCV,
  rgba: Mat,
  homography: Homography,
  width: number,
  height: number,
  s: Scope,
): { warped: Mat; valid: Mat } {
  const h = s.track(cv.matFromArray(3, 3, cv.CV_64FC1, [...homography]));
  const size = new cv.Size(width, height);
  const warped = s.track(new cv.Mat());
  cv.warpPerspective(rgba, warped, h, size, cv.INTER_CUBIC, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));

  const ones = s.track(new cv.Mat(rgba.rows, rgba.cols, cv.CV_8UC1, new cv.Scalar(255)));
  const valid = s.track(new cv.Mat());
  cv.warpPerspective(ones, valid, h, size, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0));
  s.free(ones);
  cv.threshold(valid, valid, 254, 255, cv.THRESH_BINARY);
  // Bicubic reads one pixel further than the mask's linear warp: shrink by 1.
  const kernel = s.track(cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3)));
  cv.erode(valid, valid, kernel);
  s.free(kernel);
  s.free(h);
  return { warped, valid };
}
