/**
 * Runs stages 2-4 over a capture, one frame at a time:
 * load → align (homography) → warp → refine (grid optical flow) →
 * normalize → weight → accumulate (soft minimum) → delete.
 * Only frame 1 (as the reference), the accumulator's typed arrays and one
 * frame in flight are ever held, never the whole aligned stack.
 */
import { alignFeatures, computeFeatures, DEFAULT_ALIGN_OPTIONS, type AlignOptions, type AlignResult } from './align.ts';
import { DEFAULT_FLOW_OPTIONS, makeFlowReference, warpWithFlow, type FlowOptions } from './flow.ts';
import { detectQuad } from './detect.ts';
import { frameQuad, IDENTITY, type Homography, type Quad } from './geometry.ts';
import { channel, heapBytes, rgbaToLab, resizeToMaxEdge } from './image.ts';
import { normalizeLuminance } from './normalize.ts';
import { boundaryWeights, SOFTMIN_TEMPERATURE, SoftMinAccumulator } from './softmin.ts';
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
  /** Blended RGBA at working resolution. Detached: the caller must release it. */
  readonly blended: Mat;
  /** Frame 1 RGBA at working resolution (for before/after). Detached. */
  readonly reference: Mat;
  readonly width: number;
  readonly height: number;
  /** Indices of frames that made it into the blend (always includes 0). */
  readonly accepted: readonly number[];
  readonly rejected: readonly RejectedFrame[];
  /** Homography of each accepted frame onto frame 1. */
  readonly homographies: ReadonlyMap<number, Homography>;
  /** Reliable optical-flow control points per accepted frame (after frame 1). */
  readonly flowPoints: ReadonlyMap<number, number>;
  /** Detected print outline in working-resolution pixels (the whole frame if none). */
  readonly corners: Quad;
  readonly cornersDetected: boolean;
  readonly peakHeapBytes: number;
}

export interface PipelineOptions {
  readonly align?: AlignOptions;
  /** Optical-flow refinement after the homography; `false` disables it. */
  readonly flow?: FlowOptions | false;
  /** Soft-minimum temperature in luma levels. */
  readonly temperature?: number;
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
    const reference = source.load(0, s);
    const { cols: width, rows: height } = reference;
    const refFeatures = computeFeatures(cv, reference, s, alignOptions);
    const refL = withScope((t) => s.adopt(t.keep(channel(cv, rgbaToLab(cv, reference, t), 0, t))));
    const flowRef = flowOptions ? makeFlowReference(cv, reference, s, flowOptions) : undefined;
    const ramp = (options.boundaryRamp ?? 0.02) * Math.max(width, height);

    const accumulator = new SoftMinAccumulator(width, height, options.temperature ?? SOFTMIN_TEMPERATURE);
    accumulator.add(reference.data);

    const accepted = [0];
    const rejected: RejectedFrame[] = [];
    const homographies = new Map<number, Homography>([[0, IDENTITY]]);
    const flowPoints = new Map<number, number>();

    for (let i = 1; i < frames; i++) {
      withScope((f) => {
        report({ stage: 'align', frame: i, frames });
        let frame = source.load(i, f);
        if (frame.cols !== width || frame.rows !== height) {
          const resized = f.track(new cv.Mat());
          cv.resize(frame, resized, new cv.Size(width, height), 0, 0, cv.INTER_AREA);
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

        let warped: Mat;
        let valid: Mat;
        if (flowOptions && flowRef) {
          report({ stage: 'refine', frame: i, frames });
          const aligned = warpWithFlow(cv, frame, result.homography, flowRef, width, height, f, flowOptions);
          ({ warped, valid } = aligned);
          flowPoints.set(i, aligned.grid.reliable);
        } else {
          ({ warped, valid } = warpWithMask(cv, frame, result.homography, width, height, f));
        }
        f.free(frame);
        report({ stage: 'normalize', frame: i, frames });
        normalizeLuminance(cv, refL, warped, valid);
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

    const detected = detectOnPreview(cv, reference);
    const corners = detected ?? frameQuad(width, height);

    return {
      blended: s.keep(blended),
      reference: s.keep(reference),
      width,
      height,
      accepted,
      rejected,
      homographies,
      flowPoints,
      corners,
      cornersDetected: detected !== undefined,
      peakHeapBytes: heapBytes(cv),
    };
  });
}

/** Runs Stage 1 on a preview-sized copy and maps corners to full size. */
export function detectOnPreview(cv: OpenCV, rgba: Mat, previewEdge = 640): Quad | undefined {
  return withScope((s) => {
    const { mat } = resizeToMaxEdge(cv, rgba, previewEdge, s);
    const quad = detectQuad(cv, mat);
    if (!quad) return undefined;
    return quad.corners.map((p) => ({ x: p.x * rgba.cols, y: p.y * rgba.rows })) as unknown as Quad;
  });
}
