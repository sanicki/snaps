/**
 * Sharpness of a captured frame, to catch motion blur. Dot frames are taken
 * while hand-holding the phone, and indoors the camera's video exposure can
 * be up to 1/30 s, so a frame that looks "still" to the tracker can still be
 * smeared. Blurred frames make the blend soft, so they're rejected.
 *
 * Measure: gradient energy (Sobel) on a downscaled grayscale copy, taken
 * separately along x and y, and the weaker of the two. Motion blur is
 * directional (a sideways smear keeps edges that run sideways), so a
 * single isotropic measure barely moves. It's only compared between frames
 * of the same scene, never as an absolute threshold.
 */
import { resizeToMaxEdge, toGray } from './image.ts';
import { withScope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';

export function sharpness(cv: OpenCV, rgba: Mat, maxEdge = 1200): number {
  return withScope((s) => {
    const gray = toGray(cv, rgba, s);
    const { mat } = resizeToMaxEdge(cv, gray, maxEdge, s);
    const energy = (dx: number, dy: number): number => {
      const g = s.track(new cv.Mat());
      cv.Sobel(mat, g, cv.CV_32F, dx, dy, 3);
      let sq = 0;
      for (const v of g.data32F) sq += v * v;
      s.free(g);
      return sq / (mat.rows * mat.cols);
    };
    return Math.min(energy(1, 0), energy(0, 1));
  });
}

export { MIN_RELATIVE_SHARPNESS } from './protocol.ts';
