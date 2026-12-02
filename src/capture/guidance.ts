/**
 * The capture sequence: frame 1 straight on, then one frame tilted toward
 * each of four targets so the glare moves across the print.
 *
 * Tilt is judged from the image itself, not motion sensors: tilting the
 * phone toward a target slides the print the opposite way in the frame, so
 * the reticle is the print's displacement from where it sat in frame 1,
 * mirrored. This works the same on phones, webcams and the fake test
 * camera, and needs no motion-sensor permission (iOS asks for one).
 */
import type { Point } from '../cv/geometry.ts';

export const TOTAL_FRAMES = 5;
export const MIN_FRAMES = 3;

export interface Target {
  readonly name: 'right' | 'left' | 'bottom' | 'top';
  /** Where the reticle must reach, as a normalized offset from the center. */
  readonly offset: Point;
}

export const TARGET_DISTANCE = 0.1;
export const TARGET_TOLERANCE = 0.035;

export const TARGETS: readonly Target[] = [
  { name: 'right', offset: { x: TARGET_DISTANCE, y: 0 } },
  { name: 'left', offset: { x: -TARGET_DISTANCE, y: 0 } },
  { name: 'bottom', offset: { x: 0, y: TARGET_DISTANCE } },
  { name: 'top', offset: { x: 0, y: -TARGET_DISTANCE } },
];

/** Target for the next frame, or undefined for frame 1 (straight on) and when done. */
export function targetFor(framesCaptured: number): Target | undefined {
  if (framesCaptured <= 0 || framesCaptured >= TOTAL_FRAMES) return undefined;
  return TARGETS[framesCaptured - 1];
}

/** Reticle offset: the print's displacement from frame 1, mirrored. */
export function reticleOffset(referenceCenter: Point, currentCenter: Point): Point {
  return { x: referenceCenter.x - currentCenter.x, y: referenceCenter.y - currentCenter.y };
}

export function isOnTarget(reticle: Point, target: Target, tolerance = TARGET_TOLERANCE): boolean {
  return Math.hypot(reticle.x - target.offset.x, reticle.y - target.offset.y) <= tolerance;
}

export function canFinish(framesCaptured: number): boolean {
  return framesCaptured >= MIN_FRAMES;
}

export function isComplete(framesCaptured: number): boolean {
  return framesCaptured >= TOTAL_FRAMES;
}

export interface AutoCaptureInput {
  readonly enabled: boolean;
  readonly framesCaptured: number;
  readonly hasQuad: boolean;
  readonly stable: boolean;
  /** Reticle offset; required after frame 1. */
  readonly reticle: Point | undefined;
  readonly busy: boolean;
  readonly now: number;
  readonly lastCaptureAt: number;
  /** Minimum time between captures, so one hold can't capture twice. */
  readonly cooldownMs?: number;
}

export function shouldAutoCapture(input: AutoCaptureInput): boolean {
  if (!input.enabled || input.busy || !input.hasQuad || !input.stable) return false;
  if (isComplete(input.framesCaptured)) return false;
  if (input.now - input.lastCaptureAt < (input.cooldownMs ?? 1200)) return false;
  const target = targetFor(input.framesCaptured);
  if (!target) return true; // frame 1: any stable, detected print
  return input.reticle !== undefined && isOnTarget(input.reticle, target);
}

export type GuidanceInput = Pick<AutoCaptureInput, 'framesCaptured' | 'hasQuad' | 'stable' | 'reticle'>;

/** The on-screen and announced instruction for the current state. */
export function instruction({ framesCaptured, hasQuad, stable, reticle }: GuidanceInput): string {
  if (isComplete(framesCaptured)) return 'All frames captured.';
  const target = targetFor(framesCaptured);
  if (!hasQuad) return 'Point the camera at the photo so all four corners are visible.';
  if (!target) return stable ? 'Hold still…' : 'Hold the phone straight above the photo.';
  const step = `Move to target ${String(framesCaptured)} of 4`;
  if (reticle && isOnTarget(reticle, target)) return `${step}: on target, hold still…`;
  return `${step}: tilt toward the ${target.name} marker.`;
}
