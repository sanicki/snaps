/**
 * Live tracking of the print during capture (after frame 1).
 *
 * PhotoScan-style guidance draws dots on the photo itself, so the app has
 * to know where the photo is in every preview frame, including when the
 * phone has moved toward a corner and part of the print is off screen.
 * Outline detection (Stage 1) needs all four edges visible, so instead the
 * preview at frame 1 becomes a reference: its ORB features are matched in
 * each new preview frame (the same alignment as Stage 3, at preview size),
 * giving a homography from the reference preview to the current one.
 */
import { alignFeatures, computeFeatures, DEFAULT_ALIGN_OPTIONS, type AlignOptions, type Features } from './align.ts';
import { invertHomography, multiplyHomography, type Homography } from './geometry.ts';
import { withScope, type Scope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';

export const TRACK_OPTIONS: AlignOptions = {
  ...DEFAULT_ALIGN_OPTIONS,
  featureMaxEdge: 640,
  // Matching cost grows with the square of this; 500 keeps tracking fast on phones.
  maxFeatures: 500,
  // Scale changes little between preview frames.
  pyramidLevels: 4,
  // Previews keep OpenCV's default. The capture default (8) is tuned for
  // dark prints in full photos; live tracking with it is untested on devices.
  fastThreshold: 20,
  ratio: 0.8,
  minInliers: 20,
};

export interface TrackReference {
  readonly features: Features;
}

/** Computes the reference features from the frame-1 preview (tracked by `s`). */
export function startTracking(cv: OpenCV, preview: Mat, s: Scope, options = TRACK_OPTIONS): TrackReference {
  return { features: computeFeatures(cv, preview, s, options) };
}

export interface TrackResult {
  /** Reference preview → current preview, in normalized (0..1) coordinates. */
  readonly homography: Homography;
  readonly inliers: number;
}

/** D⁻¹·H·D with D = diag(w, h, 1): a pixel homography in normalized coordinates. */
export function normalizeHomography(h: Homography, width: number, height: number): Homography {
  const d: Homography = [width, 0, 0, 0, height, 0, 0, 0, 1];
  const dInv: Homography = [1 / width, 0, 0, 0, 1 / height, 0, 0, 0, 1];
  return multiplyHomography(dInv, multiplyHomography(h, d));
}

/** Locates the reference in a new preview frame, or undefined if it can't be found. */
export function track(cv: OpenCV, reference: TrackReference, preview: Mat, options = TRACK_OPTIONS): TrackResult | undefined {
  return withScope((s) => {
    const features = computeFeatures(cv, preview, s, options);
    if (features.width !== reference.features.width || features.height !== reference.features.height) return undefined;
    const result = alignFeatures(cv, reference.features, features, options);
    if (!result.ok) return undefined;
    // alignFeatures maps current → reference; the overlay needs reference → current.
    const refToCurrent = invertHomography(result.homography);
    return { homography: normalizeHomography(refToCurrent, preview.cols, preview.rows), inliers: result.inliers };
  });
}
