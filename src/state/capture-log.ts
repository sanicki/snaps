/**
 * What the camera actually delivered during the current scan: per-frame
 * resolution, method and sharpness, stream settings, lens and region.
 * Shown in Review (low-resolution warning) and written into the raw-frames
 * debug export, so a poor result can be traced to its cause.
 */
import type { GrabMethod } from '../camera/grab.ts';
import type { NormalizedRect, ProcessedResponse } from '../cv/protocol.ts';

export interface FrameLogEntry {
  readonly width: number;
  readonly height: number;
  readonly method: GrabMethod;
  readonly sharpness: number;
  /** Dot index for frames after the first. */
  readonly dot?: number;
  readonly at: string;
}

export interface CaptureLog {
  readonly startedAt: string;
  readonly lens: string | undefined;
  /** The video track's settings (resolution, frame rate, focus/exposure modes when reported). */
  readonly stream: Readonly<Record<string, unknown>> | undefined;
  readonly frames: readonly FrameLogEntry[];
  /** Dot frames dropped for motion blur. */
  readonly blurryRejected: number;
  readonly region: NormalizedRect | undefined;
  readonly workingEdge: number | undefined;
  readonly processed: Omit<ProcessedResponse, 'type' | 'id'> | undefined;
}

const empty = (): CaptureLog => ({
  startedAt: new Date().toISOString(),
  lens: undefined,
  stream: undefined,
  frames: [],
  blurryRejected: 0,
  region: undefined,
  workingEdge: undefined,
  processed: undefined,
});

let log: CaptureLog = empty();

export function getCaptureLog(): CaptureLog {
  return log;
}

function update(patch: Partial<CaptureLog>): void {
  log = { ...log, ...patch };
}

/** Starts a new scan's log (on the first frame). */
export function startCaptureLog(lens: string | undefined, stream: MediaTrackSettings | undefined): void {
  log = { ...empty(), lens, stream: stream ? { ...stream } : undefined };
}

export function logFrame(entry: Omit<FrameLogEntry, 'at'>): void {
  update({ frames: [...log.frames, { ...entry, at: new Date().toISOString() }] });
}

export function logUndo(): void {
  update({ frames: log.frames.slice(0, -1) });
}

export function logBlurryRejected(): void {
  update({ blurryRejected: log.blurryRejected + 1 });
}

export function logProcessing(region: NormalizedRect | undefined, workingEdge: number): void {
  update({ region, workingEdge });
}

export function logProcessed(processed: ProcessedResponse): void {
  const rest = Object.fromEntries(Object.entries(processed).filter(([key]) => key !== 'type' && key !== 'id'));
  update({ processed: rest as Omit<ProcessedResponse, 'type' | 'id'> });
}
