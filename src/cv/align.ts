/**
 * Stage 3: align each frame to frame 1 with ORB features and a RANSAC
 * homography. Features are computed on ~1000px grayscale copies (fast,
 * and plenty of detail for a print), then the homography is scaled back
 * up to working resolution.
 */
import { applyHomography, homographyProblem, scaleHomography, type Homography, type HomographyProblem } from './geometry.ts';
import { resizeToMaxEdge, toGray } from './image.ts';
import type { Rect } from './roi.ts';
import { withScope, type Scope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';
import type * as OpenCVModule from '@techstark/opencv-js';

export interface AlignOptions {
  /** Longest edge of the grayscale copies used for features. */
  readonly featureMaxEdge: number;
  readonly maxFeatures: number;
  /** Lowe's ratio test threshold. */
  readonly ratio: number;
  /** RANSAC reprojection threshold, in feature-image pixels. */
  readonly ransacThreshold: number;
  /** Inliers within this residual (feature pixels) are used for the least-squares refit. */
  readonly refineThreshold: number;
  readonly minInliers: number;
  /** Pixels brighter than this are glare candidates and get no keypoints. */
  readonly glareThreshold: number;
  /** ORB pyramid levels (OpenCV default 8); fewer is faster when scale barely changes. */
  readonly pyramidLevels?: number;
  /** FAST corner threshold (OpenCV default 20); lower finds corners in dark, low-contrast prints. */
  readonly fastThreshold?: number;
  /** Equalize local contrast (CLAHE) on the feature image so dark areas yield keypoints. */
  readonly equalize?: boolean;
}

export const DEFAULT_ALIGN_OPTIONS: AlignOptions = {
  featureMaxEdge: 1000,
  maxFeatures: 3000,
  ratio: 0.75,
  ransacThreshold: 3,
  refineThreshold: 1.5,
  minInliers: 40,
  glareThreshold: 240,
  // OpenCV's default (20) found only 437 of 3000 keypoints on a real dark
  // print on wood, and a tilted frame then failed to align; 8 finds the full
  // budget and roughly triples the inliers.
  fastThreshold: 8,
};

/** Keypoints and descriptors of one frame; owned by the caller's scope. */
export interface Features {
  readonly keypoints: OpenCVModule.KeyPointVector;
  readonly descriptors: Mat;
  /** feature-image pixels per working-resolution pixel */
  readonly scale: number;
  readonly width: number;
  readonly height: number;
}

export type AlignResult =
  | { readonly ok: true; readonly homography: Homography; readonly inliers: number; readonly matches: number }
  | {
      readonly ok: false;
      readonly reason: 'too-few-matches' | 'too-few-inliers' | 'no-homography' | HomographyProblem;
      readonly inliers: number;
      readonly matches: number;
    };

/**
 * Detects ORB features on a downscaled grayscale copy, ignoring glare.
 * The keypoint vector and descriptor Mat are tracked by `s`.
 */
export function computeFeatures(
  cv: OpenCV,
  rgba: Mat,
  s: Scope,
  options: AlignOptions = DEFAULT_ALIGN_OPTIONS,
  /** Only detect keypoints in this rectangle (pixels of `rgba`), e.g. the print in frame 1. */
  region?: Rect,
): Features {
  return withScope((tmp) => {
    const gray = toGray(cv, rgba, tmp);
    const { mat: small, scale } = resizeToMaxEdge(cv, gray, options.featureMaxEdge, tmp);

    // Mask out glare (plus a margin): its edges move between frames, so
    // keypoints there would match the glare, not the print.
    const glare = tmp.track(new cv.Mat());
    cv.threshold(small, glare, options.glareThreshold, 255, cv.THRESH_BINARY);
    const kernel = tmp.track(cv.getStructuringElement(cv.MORPH_ELLIPSE, new cv.Size(9, 9)));
    cv.dilate(glare, glare, kernel);
    const mask = tmp.track(new cv.Mat());
    cv.bitwise_not(glare, mask);
    if (region) {
      // Spend the whole feature budget on the print: features on the table
      // around it fit a compromise homography over the whole scene (lens
      // distortion, a table that isn't flat) instead of the print itself.
      const keep = tmp.track(cv.Mat.zeros(mask.rows, mask.cols, cv.CV_8UC1));
      const x = Math.max(0, Math.round(region.x * scale));
      const y = Math.max(0, Math.round(region.y * scale));
      const w = Math.min(mask.cols - x, Math.round(region.width * scale));
      const h = Math.min(mask.rows - y, Math.round(region.height * scale));
      if (w > 0 && h > 0) {
        const roi = tmp.track(keep.roi(new cv.Rect(x, y, w, h)));
        roi.setTo(new cv.Scalar(255));
        cv.bitwise_and(mask, keep, mask);
      }
    }

    if (options.equalize) {
      // Only the copy used for features: the frame itself is untouched.
      const clahe = tmp.track(new cv.CLAHE(2, new cv.Size(8, 8)));
      clahe.apply(small, small);
    }
    const orb = tmp.track(
      new cv.ORB(options.maxFeatures, 1.2, options.pyramidLevels ?? 8, 31, 0, 2, cv.ORB_HARRIS_SCORE, 31, options.fastThreshold ?? 20),
    );
    const keypoints = s.track(new cv.KeyPointVector());
    const descriptors = s.track(new cv.Mat());
    orb.detectAndCompute(small, mask, keypoints, descriptors);
    return { keypoints, descriptors, scale, width: rgba.cols, height: rgba.rows };
  });
}

/**
 * Estimates the homography mapping `frame` working-resolution coordinates
 * onto `reference` working-resolution coordinates.
 */
export function alignFeatures(
  cv: OpenCV,
  reference: Features,
  frame: Features,
  options: AlignOptions = DEFAULT_ALIGN_OPTIONS,
): AlignResult {
  return withScope((s) => {
    const fail = (reason: Extract<AlignResult, { ok: false }>['reason'], matches: number, inliers = 0): AlignResult => ({
      ok: false,
      reason,
      matches,
      inliers,
    });
    if (frame.descriptors.rows < 2 || reference.descriptors.rows < 2) return fail('too-few-matches', 0);

    const matcher = s.track(new cv.BFMatcher(cv.NORM_HAMMING, false));
    const knn = s.track(new cv.DMatchVectorVector());
    matcher.knnMatch(frame.descriptors, reference.descriptors, knn, 2);

    const src: number[] = [];
    const dst: number[] = [];
    for (let i = 0; i < knn.size(); i++) {
      const pair = s.track(knn.get(i));
      if (pair.size() >= 2) {
        const m = pair.get(0) as { queryIdx: number; trainIdx: number; distance: number };
        const n = pair.get(1) as { distance: number };
        if (m.distance < options.ratio * n.distance) {
          const q = frame.keypoints.get(m.queryIdx) as { pt: { x: number; y: number } };
          const t = reference.keypoints.get(m.trainIdx) as { pt: { x: number; y: number } };
          src.push(q.pt.x, q.pt.y);
          dst.push(t.pt.x, t.pt.y);
        }
      }
      s.free(pair);
    }
    const matches = src.length / 2;
    if (matches < options.minInliers) return fail('too-few-matches', matches);

    const srcMat = s.track(cv.matFromArray(matches, 1, cv.CV_32FC2, src));
    const dstMat = s.track(cv.matFromArray(matches, 1, cv.CV_32FC2, dst));
    const inlierMask = s.track(new cv.Mat());
    const h = s.track(cv.findHomography(srcMat, dstMat, cv.RANSAC, options.ransacThreshold, inlierMask));
    if (h.empty() || h.rows !== 3) return fail('no-homography', matches);
    const inliers = cv.countNonZero(inlierMask);
    if (inliers < options.minInliers) return fail('too-few-inliers', matches, inliers);

    // RANSAC accepts anything within its threshold; a few loose inliers
    // can tilt the fit at the print's far corners. Refit by least squares
    // on the tight inliers only.
    const small = refine(cv, Array.from(h.data64F) as unknown as Homography, src, dst, inlierMask.data, options);
    if (frame.scale !== reference.scale) throw new Error('Frames must share one working resolution');
    const homography = scaleHomography(small, frame.scale);
    const problem = homographyProblem(homography, frame.width, frame.height);
    if (problem) return fail(problem, matches, inliers);
    return { ok: true, homography, inliers, matches };
  });
}

/** Least-squares refit of `h` on the inliers whose residual is under the refine threshold. */
function refine(
  cv: OpenCV,
  h: Homography,
  src: readonly number[],
  dst: readonly number[],
  inlierMask: Uint8Array,
  options: AlignOptions,
): Homography {
  return withScope((s) => {
    const tightSrc: number[] = [];
    const tightDst: number[] = [];
    for (let i = 0; i < inlierMask.length; i++) {
      if (!inlierMask[i]) continue;
      const p = applyHomography(h, { x: src[i * 2]!, y: src[i * 2 + 1]! });
      if (Math.hypot(p.x - dst[i * 2]!, p.y - dst[i * 2 + 1]!) > options.refineThreshold) continue;
      tightSrc.push(src[i * 2]!, src[i * 2 + 1]!);
      tightDst.push(dst[i * 2]!, dst[i * 2 + 1]!);
    }
    const n = tightSrc.length / 2;
    if (n < options.minInliers) return h;
    const a = s.track(cv.matFromArray(n, 1, cv.CV_32FC2, tightSrc));
    const b = s.track(cv.matFromArray(n, 1, cv.CV_32FC2, tightDst));
    const refined = s.track(cv.findHomography(a, b, 0));
    if (refined.empty() || refined.rows !== 3) return h;
    return Array.from(refined.data64F) as unknown as Homography;
  });
}
