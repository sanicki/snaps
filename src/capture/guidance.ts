/**
 * The capture sequence, PhotoScan-style: frame 1 straight on, taken with the
 * capture button (the user decides the photo is framed), then one frame
 * per dot, taken automatically. Four dots sit on the photo itself, a quarter of the way in from
 * each corner, and move with it. The user moves the phone until the fixed
 * circle in the center of the screen covers a dot, which tilts the view so
 * the glare moves across the print. Dots can be taken in any order.
 *
 * Positions are normalized to the preview frame (0..1); distances to the
 * screen center are measured in units of the frame's shorter side so the
 * circle is round on any aspect ratio.
 */
import { applyHomography, type Homography, type Point, type Quad } from '../cv/geometry.ts';

export const TOTAL_FRAMES = 5;
export const MIN_FRAMES = 3;
export const DOT_COUNT = 4;

/** Dots sit this far from each photo corner toward the photo's center. */
export const DOT_INSET = 0.25;
/** The center circle's radius, as a fraction of the frame's shorter side. */
export const HIT_RADIUS = 0.07;

const CORNER_NAMES = ['top-left', 'top-right', 'bottom-right', 'bottom-left'] as const;

export function dotName(index: number): string {
  return CORNER_NAMES[index] ?? `dot ${String(index + 1)}`;
}

/** Dot positions for a detected photo outline (or the whole frame if none). */
export function dotsForQuad(quad: Quad | undefined): Quad {
  const q: Quad = quad ?? [
    { x: 0.15, y: 0.15 },
    { x: 0.85, y: 0.15 },
    { x: 0.85, y: 0.85 },
    { x: 0.15, y: 0.85 },
  ];
  const cx = (q[0].x + q[1].x + q[2].x + q[3].x) / 4;
  const cy = (q[0].y + q[1].y + q[2].y + q[3].y) / 4;
  const inset = (p: Point): Point => ({ x: p.x + DOT_INSET * (cx - p.x), y: p.y + DOT_INSET * (cy - p.y) });
  return [inset(q[0]), inset(q[1]), inset(q[2]), inset(q[3])];
}

/** Where the reference-frame points are in the current frame. */
export function projectQuad(h: Homography, q: Quad): Quad {
  return [applyHomography(h, q[0]), applyHomography(h, q[1]), applyHomography(h, q[2]), applyHomography(h, q[3])];
}

/** Distance from the screen center, in units of the shorter side. `aspect` = width / height. */
export function distanceFromCenter(p: Point, aspect: number): number {
  const sx = aspect >= 1 ? aspect : 1;
  const sy = aspect >= 1 ? 1 : 1 / aspect;
  return Math.hypot((p.x - 0.5) * sx, (p.y - 0.5) * sy);
}

/** The uncaptured dot closest to the center, if any. */
export function nearestDot(
  dots: Quad,
  captured: readonly boolean[],
  aspect: number,
): { index: number; distance: number } | undefined {
  let best: { index: number; distance: number } | undefined;
  dots.forEach((p, index) => {
    if (captured[index]) return;
    const distance = distanceFromCenter(p, aspect);
    if (!best || distance < best.distance) best = { index, distance };
  });
  return best;
}

export function isOnDot(distance: number): boolean {
  return distance <= HIT_RADIUS;
}

export function canFinish(framesCaptured: number): boolean {
  return framesCaptured >= MIN_FRAMES;
}

export function isComplete(framesCaptured: number): boolean {
  return framesCaptured >= TOTAL_FRAMES;
}

export function dotsLeft(framesCaptured: number): number {
  return Math.max(0, Math.min(DOT_COUNT, TOTAL_FRAMES - framesCaptured));
}

export interface AutoCaptureInput {
  readonly enabled: boolean;
  readonly framesCaptured: number;
  readonly busy: boolean;
  readonly now: number;
  readonly lastCaptureAt: number;
  /** The tracked view has held still. */
  readonly stable: boolean;
  /** Later frames: the photo is being tracked. */
  readonly tracking: boolean;
  /** Later frames: the center circle covers an uncaptured dot. */
  readonly onDot: boolean;
  /** Minimum time between captures, so one hold can't capture twice. */
  readonly cooldownMs?: number;
}

/** Dot frames only: frame 1 always comes from the capture button. */
export function shouldAutoCapture(input: AutoCaptureInput): boolean {
  if (input.framesCaptured === 0) return false;
  if (!input.enabled || input.busy || !input.stable || isComplete(input.framesCaptured)) return false;
  if (input.now - input.lastCaptureAt < (input.cooldownMs ?? 1200)) return false;
  return input.tracking && input.onDot;
}

export interface GuidanceInput {
  readonly framesCaptured: number;
  readonly hasQuad: boolean;
  readonly stable: boolean;
  readonly tracking: boolean;
  readonly onDot: boolean;
}

/** The on-screen instruction for the current state. */
export function instruction({ framesCaptured, hasQuad, tracking, onDot }: GuidanceInput): string {
  if (isComplete(framesCaptured)) return 'All frames captured.';
  if (framesCaptured === 0) {
    return hasQuad
      ? 'Photo found. Hold the phone straight above it and press the capture button.'
      : 'Fit the whole photo in view, straight on, then press the capture button.';
  }
  if (!tracking) return 'Point the camera back at the photo.';
  if (onDot) return 'Hold still…';
  const left = dotsLeft(framesCaptured);
  return `Move the phone until the circle covers a dot. ${String(left)} ${left === 1 ? 'dot' : 'dots'} left.`;
}
