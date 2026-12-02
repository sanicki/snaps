/**
 * Typed message protocol between the UI thread and cv.worker.ts.
 * Every message is a discriminated union on `type`. Requests carry an `id`
 * that every response to them echoes; `stage` messages are progress for a
 * pending `process` request.
 */
import type { DetectedQuad } from './detect.ts';
import type { Homography, Quad } from './geometry.ts';
import type { PipelineStage, RejectedFrame } from './pipeline.ts';
import type { Rotation } from './unwarp.ts';

export type { DetectedQuad, Homography, PipelineStage, Quad, RejectedFrame, Rotation };

/** Raw RGBA pixels, for browsers without OffscreenCanvas or ImageBitmap transfer. */
export interface RawImage {
  readonly width: number;
  readonly height: number;
  readonly data: ArrayBuffer;
}

/** A frame sent to the worker. ImageBitmaps are transferred, not copied. */
export type FrameInput = ImageBitmap | RawImage;

export type ImageFormat = 'image/png' | 'image/jpeg';

export const DEFAULT_WORKING_MAX_EDGE = 2400;

/** A dot frame is rejected as blurry below this fraction of frame 1's sharpness. */
export const MIN_RELATIVE_SHARPNESS = 0.6;
export const MAX_WORKING_MAX_EDGE = 3000;

// ---- Requests (UI → worker) ----

export interface PingRequest {
  readonly type: 'ping';
  readonly id: number;
}

/** Stage 1 on a ~640px preview frame. */
export interface DetectRequest {
  readonly type: 'detect';
  readonly id: number;
  readonly frame: FrameInput;
}

/** Makes this preview frame the tracking reference (sent with frame 1). */
export interface TrackStartRequest {
  readonly type: 'track-start';
  readonly id: number;
  readonly frame: FrameInput;
}

/** Locates the tracking reference in a new preview frame. */
export interface TrackRequest {
  readonly type: 'track';
  readonly id: number;
  readonly frame: FrameInput;
}

export interface TrackStopRequest {
  readonly type: 'track-stop';
  readonly id: number;
}

export interface AddFrameRequest {
  readonly type: 'add-frame';
  readonly id: number;
  readonly frame: FrameInput;
}

export interface UndoFrameRequest {
  readonly type: 'undo-frame';
  readonly id: number;
}

/** Drops all frames and the cached result. */
export interface ResetRequest {
  readonly type: 'reset';
  readonly id: number;
}

/** Runs stages 2-4 once over the stored frames and caches the blend. */
export interface ProcessRequest {
  readonly type: 'process';
  readonly id: number;
  /** Longest edge of the working resolution (default 2400, max 3000), applied to the region. */
  readonly workingMaxEdge?: number;
  /**
   * The part of frame 1 to process (normalized), normally the detected print
   * plus a margin; the resolution budget goes to it. Default: whole frame.
   */
  readonly region?: NormalizedRect;
}

export interface NormalizedRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Runs Stage 5 (and CLAHE) on the cached blend or frame 1, then encodes. */
export interface RenderRequest {
  readonly type: 'render';
  readonly id: number;
  readonly source: 'result' | 'reference';
  /** Corners in working-resolution pixels, TL, TR, BR, BL. */
  readonly corners: Quad;
  readonly rotation: Rotation;
  readonly clahe: boolean;
  /** Auto levels (black/white point stretch on the output). Default off. */
  readonly autoLevels?: boolean;
  readonly format: ImageFormat;
  /** JPEG quality, 0..1 (ignored for PNG). */
  readonly quality?: number;
  /** Cap on the output's longest edge, e.g. for on-screen previews. */
  readonly maxEdge?: number;
}

/**
 * Caches a previously processed scan (e.g. restored from IndexedDB) so
 * Stage 5 can run on it without re-running the pipeline.
 */
export interface LoadResultRequest {
  readonly type: 'load-result';
  readonly id: number;
  readonly blended: FrameInput;
  readonly reference: FrameInput;
}

/** Debug: the stored capture frames as full-resolution JPEGs. */
export interface ExportFramesRequest {
  readonly type: 'export-frames';
  readonly id: number;
}

export type WorkerRequest =
  | PingRequest
  | ExportFramesRequest
  | LoadResultRequest
  | DetectRequest
  | TrackStartRequest
  | TrackRequest
  | TrackStopRequest
  | AddFrameRequest
  | UndoFrameRequest
  | ResetRequest
  | ProcessRequest
  | RenderRequest;

// ---- Responses (worker → UI) ----

/** Loading phases of the OpenCV runtime. */
export type LoadPhase = 'download' | 'initialize';

export interface LoadProgressMessage {
  readonly type: 'load-progress';
  readonly phase: LoadPhase;
  /** Bytes received so far (download) or 0 (initialize). */
  readonly loaded: number;
  /** Expected uncompressed bundle size in bytes. */
  readonly total: number;
}

export interface ReadyMessage {
  readonly type: 'ready';
  readonly opencvVersion: string;
}

export interface LoadErrorMessage {
  readonly type: 'load-error';
  readonly message: string;
}

export interface PongResponse {
  readonly type: 'pong';
  readonly id: number;
}

export interface DetectedResponse {
  readonly type: 'detected';
  readonly id: number;
  readonly quad: DetectedQuad | null;
}

export interface TrackStartedResponse {
  readonly type: 'track-started';
  readonly id: number;
  /** Features found in the reference; tracking needs a textured print. */
  readonly features: number;
}

export interface TrackedResponse {
  readonly type: 'tracked';
  readonly id: number;
  /** Reference preview → this preview, normalized coordinates; null if the print wasn't found. */
  readonly homography: Homography | null;
  readonly inliers: number;
}

/** Answer to track-stop. */
export interface TrackStoppedResponse {
  readonly type: 'track-stopped';
  readonly id: number;
}

/** Answer to add-frame, undo-frame and reset. */
export interface FramesResponse {
  readonly type: 'frames';
  readonly id: number;
  readonly count: number;
  /** For add-frame: the new frame's sharpness (compare between frames only). */
  readonly sharpness?: number;
}

export interface StageMessage {
  readonly type: 'stage';
  readonly id: number;
  readonly stage: PipelineStage;
  /** 0-based frame being processed. */
  readonly frame: number;
  readonly frames: number;
}

export interface ProcessedResponse {
  readonly type: 'processed';
  readonly id: number;
  readonly width: number;
  readonly height: number;
  readonly accepted: readonly number[];
  readonly rejected: readonly RejectedFrame[];
  /** Initial corners in working pixels (the full frame when none were detected). */
  readonly corners: Quad;
  readonly cornersDetected: boolean;
  readonly peakHeapBytes: number;
  /** Tracked OpenCV objects still alive (the cached result Mats). */
  readonly liveObjects: number;
  readonly durationMs: number;
}

export interface ExportedFrame {
  readonly width: number;
  readonly height: number;
  readonly jpeg: Blob;
}

export interface ExportedFramesResponse {
  readonly type: 'exported-frames';
  readonly id: number;
  /** Empty once the frames are gone (after Retake, a new scan or a reload). */
  readonly frames: readonly ExportedFrame[];
}

export interface LoadedResponse {
  readonly type: 'loaded';
  readonly id: number;
  readonly width: number;
  readonly height: number;
}

export interface RenderedResponse {
  readonly type: 'rendered';
  readonly id: number;
  readonly width: number;
  readonly height: number;
  /** Encoded image, when the worker could encode (OffscreenCanvas). */
  readonly blob?: Blob;
  /** Raw RGBA to encode on the main thread otherwise. */
  readonly pixels?: ArrayBuffer;
  readonly format: ImageFormat;
  readonly quality?: number;
}

export type ErrorCode = 'not-enough-frames' | 'no-frames' | 'no-result' | 'failed';

export interface ErrorResponse {
  readonly type: 'error';
  readonly id: number;
  readonly code: ErrorCode;
  readonly message: string;
  readonly rejected?: readonly RejectedFrame[];
}

export type WorkerResponse =
  | LoadProgressMessage
  | ReadyMessage
  | LoadErrorMessage
  | PongResponse
  | DetectedResponse
  | TrackStartedResponse
  | TrackedResponse
  | TrackStoppedResponse
  | FramesResponse
  | StageMessage
  | ProcessedResponse
  | LoadedResponse
  | ExportedFramesResponse
  | RenderedResponse
  | ErrorResponse;

/** Responses that settle a request (everything with an id except progress). */
export type FinalResponse = Exclude<Extract<WorkerResponse, { id: number }>, StageMessage>;
