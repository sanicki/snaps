/**
 * Runs stages 2-4 over a capture, one frame at a time:
 * load → align (homography) → warp → refine (grid optical flow) →
 * normalize → weight → accumulate (soft minimum) → delete.
 * Only frame 1 (as the reference), the accumulator's typed arrays and one
 * frame in flight are ever held, never the whole aligned stack.
 */
import { alignFeatures, computeFeatures, DEFAULT_ALIGN_OPTIONS, type AlignOptions, type AlignResult } from './align.ts';
import { DEFAULT_FLOW_OPTIONS, makeFlowReference, warpWithFlow, type FlowOptions } from './flow.ts';
import { detectQuad, snapQuadToEdges } from './detect.ts';
import { frameQuad, IDENTITY, multiplyHomography, type Homography, type Quad } from './geometry.ts';
import { copyMat, heapBytes, resizeToMaxEdge } from './image.ts';
import { lumaOf, normalizeLuminance } from './normalize.ts';
import { clampRegion, type Rect } from './roi.ts';
import { boundaryWeights, SOFTMIN_TEMPERATURE, SoftMinAccumulator } from './softmin.ts';
import { fitVignetting, matchVignetting, removeVignetting } from './vignette.ts';
import { withScope, type Scope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';
import { warpWithMask } from './warp.ts';

/** Supplies capture frames as RGBA Mats at working resolution. */
export interface FrameSource {
  readonly count: number;
  /** Returns frame `index` as an RGBA Mat tracked by `s`. */
  load(index: number, s: Scope): Mat;
}

export type PipelineStage = 'reference' | 'align' | 'refine' | 'normalize' | 'blend' | 'finish';

export interface PipelineProgress {
  readonly stage: PipelineStage;
  /** 0-based frame being processed. */
  readonly frame: number;
  readonly frames: number;
}

export interface RejectedFrame {
  readonly index: number;
  readonly reason: Extract<AlignResult, { ok: false }>['reason'];
}

export interface PipelineResult {
  /** Blended RGBA over the processed region. Detached: the caller must release it. */
  readonly blended: Mat;
  /** Frame 1 RGBA over the same region (for before/after). Detached. */
  readonly reference: Mat;
  /** The processed region in frame-1 pixels. */
  readonly region: Rect;
  readonly width: number;
  readonly height: number;
  /** Indices of frames that made it into the blend (always includes 0). */
  readonly accepted: readonly number[];
  readonly rejected: readonly RejectedFrame[];
  /** Homography of each accepted frame onto frame 1. */
  readonly homographies: ReadonlyMap<number, Homography>;
  /** Reliable optical-flow control points per accepted frame (after frame 1). */
  readonly flowPoints: ReadonlyMap<number, number>;
  /** Estimated lens vignetting strength k (median over frames; 0 if none or disabled). */
  readonly vignetting: number;
  /** Detected print outline in region pixels (the whole region if none). */
  readonly corners: Quad;
  readonly cornersDetected: boolean;
  readonly peakHeapBytes: number;
}

export interface PipelineOptions {
  /**
   * Region of frame 1 to process, in pixels of the loaded frames (normally
   * the print's outline plus a margin). The blend, the cached reference and
   * the corners are all in this region's coordinates. Default: whole frame.
   */
  readonly region?: Rect;
  /**
   * The print's outline in frame 1 (pixels of the loaded frames), when it was
   * already found (the worker detects it on the full frame to choose the
   * region). Its sides are then snapped to edges in the blend instead of
   * detecting from scratch on the tight crop.
   */
  readonly outline?: Quad;
  readonly align?: AlignOptions;
  /** Optical-flow refinement after the homography; `false` disables it. */
  readonly flow?: FlowOptions | false;
  /** Soft-minimum temperature in luma levels. */
  readonly temperature?: number;
  /**
   * Lens vignetting correction. Off by default: on a real capture (a glossy
   * print under room lights, phone photos that already have lens-shading
   * correction) the fit confused broad reflections with vignetting, hit its
   * k limit and nearly doubled the scan's brightness. Kept for cameras that
   * do vignette (verified on synthetic frames).
   */
  readonly vignetting?: boolean;
  /** Frame weights ramp from 0 to 1 over this fraction of the long edge from each warped boundary. */
  readonly boundaryRamp?: number;
  /** Minimum frames (including frame 1) needed to produce a result. */
  readonly minFrames?: number;
  readonly onProgress?: (progress: PipelineProgress) => void;
}

export class NotEnoughFramesError extends Error {
  readonly rejected: readonly RejectedFrame[];
  constructor(accepted: number, minFrames: number, rejected: readonly RejectedFrame[]) {
    super(`Only ${String(accepted)} of the frames could be aligned; at least ${String(minFrames)} are needed.`);
    this.name = 'NotEnoughFramesError';
    this.rejected = rejected;
  }
}

export function processCapture(cv: OpenCV, source: FrameSource, options: PipelineOptions = {}): PipelineResult {
  const alignOptions = options.align ?? DEFAULT_ALIGN_OPTIONS;
  const flowOptions = options.flow === false ? undefined : (options.flow ?? DEFAULT_FLOW_OPTIONS);
  const minFrames = options.minFrames ?? 3;
  const report = options.onProgress ?? ((): void => undefined);
  const frames = source.count;
  if (frames < minFrames) throw new NotEnoughFramesError(frames, minFrames, []);

  return withScope((s) => {
    report({ stage: 'reference', frame: 0, frames });
    const full = source.load(0, s);
    const { cols: frameWidth, rows: frameHeight } = full;
    // Features use the whole frame 1, so alignment has every match available.
    const refFeatures = computeFeatures(cv, full, s, alignOptions);
    const region = clampRegion(options.region ?? { x: 0, y: 0, width: frameWidth, height: frameHeight }, frameWidth, frameHeight);
    // Everything after alignment works in the region only.
    const reference = withScope((t) => {
      const view = t.track(full.roi(new cv.Rect(region.x, region.y, region.width, region.height)));
      return s.adopt(t.keep(copyMat(cv, view, t)));
    });
    s.free(full);
    const { cols: width, rows: height } = reference;
    /** Frame-1 pixels → region pixels. */
    const toRegion: Homography = [1, 0, -region.x, 0, 1, -region.y, 0, 0, 1];
    const refLuma = lumaOf(reference.data);
    const flowRef = flowOptions ? makeFlowReference(cv, reference, s, flowOptions) : undefined;
    const ramp = (options.boundaryRamp ?? 0.02) * Math.max(width, height);

    const accumulator = new SoftMinAccumulator(width, height, options.temperature ?? SOFTMIN_TEMPERATURE);
    accumulator.add(reference.data);

    const accepted = [0];
    const rejected: RejectedFrame[] = [];
    const homographies = new Map<number, Homography>([[0, IDENTITY]]);
    const flowPoints = new Map<number, number>();
    const vignetteKs: number[] = [];

    for (let i = 1; i < frames; i++) {
      withScope((f) => {
        report({ stage: 'align', frame: i, frames });
        let frame = source.load(i, f);
        if (frame.cols !== frameWidth || frame.rows !== frameHeight) {
          const resized = f.track(new cv.Mat());
          cv.resize(frame, resized, new cv.Size(frameWidth, frameHeight), 0, 0, cv.INTER_AREA);
          f.free(frame);
          frame = resized;
        }
        const features = computeFeatures(cv, frame, f, alignOptions);
        const result = alignFeatures(cv, refFeatures, features, alignOptions);
        f.free(features.keypoints);
        f.free(features.descriptors);
        if (!result.ok) {
          rejected.push({ index: i, reason: result.reason });
          return;
        }

        // Frame i → frame 1 → region.
        const h = multiplyHomography(toRegion, result.homography);
        let warped: Mat;
        let valid: Mat;
        if (flowOptions && flowRef) {
          report({ stage: 'refine', frame: i, frames });
          const aligned = warpWithFlow(cv, frame, h, flowRef, width, height, f, flowOptions);
          ({ warped, valid } = aligned);
          flowPoints.set(i, aligned.grid.reliable);
        } else {
          ({ warped, valid } = warpWithMask(cv, frame, h, width, height, f));
        }
        f.free(frame);
        report({ stage: 'normalize', frame: i, frames });
        if (options.vignetting === true) {
          // Bring the frame to frame 1's vignetting first, so the soft
          // minimum doesn't prefer copies darkened by the lens's edges.
          const geometry = { frameWidth, frameHeight, region, homography: result.homography };
          const fit = fitVignetting(refLuma, lumaOf(warped.data), valid.data, width, height, geometry);
          matchVignetting(warped.data, width, height, geometry, fit.k);
          if (fit.samples > 0) vignetteKs.push(fit.k);
        }
        normalizeLuminance(refLuma, warped, valid);
        report({ stage: 'blend', frame: i, frames });
        // Distance to the warped frame's edge: its weight fades in from there.
        const distance = f.track(new cv.Mat());
        cv.distanceTransform(valid, distance, cv.DIST_L2, 3);
        f.free(valid);
        accumulator.add(warped.data, boundaryWeights(distance.data32F, ramp));
        accepted.push(i);
        homographies.set(i, result.homography);
      });
    }

    if (accepted.length < minFrames) throw new NotEnoughFramesError(accepted.length, minFrames, rejected);

    report({ stage: 'finish', frame: frames - 1, frames });
    const blended = s.track(new cv.Mat(height, width, cv.CV_8UC4));
    accumulator.result(blended.data);
    // Every frame was matched to frame 1, so the blend carries frame 1's
    // vignetting: remove it with the camera's (median) falloff.
    const sortedK = [...vignetteKs].sort((a, b) => a - b);
    const vignetting = sortedK.length > 0 ? sortedK[sortedK.length >> 1]! : 0;
    removeVignetting(blended.data, width, height, { frameWidth, frameHeight, region, homography: IDENTITY }, vignetting);
    removeVignetting(reference.data, width, height, { frameWidth, frameHeight, region, homography: IDENTITY }, vignetting);

    // Corners come from the glare-free blend, where glare no longer breaks
    // up the print's edges. Given frame 1's outline, its sides are refitted
    // to the blend's edges (detection on the tight crop is unreliable: seams
    // and little table left); otherwise detect, with frame 1 as the fallback.
    const hint = options.outline?.map((p) => ({ x: p.x - region.x, y: p.y - region.y })) as Quad | undefined;
    const detected = hint ? snapQuadToEdges(cv, blended, hint) : (detectCorners(cv, blended) ?? detectCorners(cv, reference));
    const corners = detected ?? frameQuad(width, height);

    return {
      blended: s.keep(blended),
      reference: s.keep(reference),
      region,
      width,
      height,
      accepted,
      rejected,
      homographies,
      flowPoints,
      vignetting,
      corners,
      cornersDetected: detected !== undefined,
      peakHeapBytes: heapBytes(cv),
    };
  });
}

/**
 * Finds the print's corners in a processed image: Stage 1 on a 1000 px copy,
 * mapped back to full size.
 */
export function detectCorners(cv: OpenCV, rgba: Mat, edge = 1000): Quad | undefined {
  return withScope((s) => {
    const { mat } = resizeToMaxEdge(cv, rgba, edge, s);
    // The region was cropped around the print, so it's large in the image.
    const quad = detectQuad(cv, mat, { minAreaFraction: 0.15 });
    if (!quad) return undefined;
    return quad.corners.map((p) => ({ x: p.x * rgba.cols, y: p.y * rgba.rows })) as unknown as Quad;
  });
}
