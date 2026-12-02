/** Corner-handle logic for Review, in working-resolution pixels. */
import { isConvex, type Point, type Quad } from '../cv/geometry.ts';

export const CORNER_NAMES = ['Top-left corner', 'Top-right corner', 'Bottom-right corner', 'Bottom-left corner'] as const;
export type CornerIndex = 0 | 1 | 2 | 3;

/** Keyboard step: 1px at output scale, 10px with Shift. */
export function stepFor(shift: boolean): number {
  return shift ? 10 : 1;
}

const KEY_DELTAS: Record<string, Point> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

/** Direction for an arrow key, or undefined for other keys. */
export function keyDelta(key: string): Point | undefined {
  return KEY_DELTAS[key];
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

/**
 * Moves one corner to `to`, clamped to the image. The move is refused
 * (the quad is returned unchanged) if it would fold the outline, since a
 * non-convex quad has no sensible perspective unwarp.
 */
export function moveCorner(quad: Quad, index: CornerIndex, to: Point, width: number, height: number): Quad {
  const p = { x: Math.round(clamp(to.x, 0, width)), y: Math.round(clamp(to.y, 0, height)) };
  const next = [...quad] as [Point, Point, Point, Point];
  next[index] = p;
  return isConvex(next) ? next : quad;
}

export function nudgeCorner(
  quad: Quad,
  index: CornerIndex,
  delta: Point,
  step: number,
  width: number,
  height: number,
): Quad {
  const c = quad[index];
  return moveCorner(quad, index, { x: c.x + delta.x * step, y: c.y + delta.y * step }, width, height);
}

/** What a screen reader says for a handle's position. */
export function positionText(p: Point, width: number, height: number): string {
  const pct = (v: number, max: number): number => Math.round((v / max) * 100);
  return `${String(Math.round(p.x))}, ${String(Math.round(p.y))} pixels (${String(pct(p.x, width))}% across, ${String(pct(p.y, height))}% down)`;
}
