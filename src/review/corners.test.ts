import { describe, expect, it } from 'vitest';
import type { Quad } from '../cv/geometry.ts';
import { keyDelta, moveCorner, nudgeCorner, positionText, stepFor } from './corners.ts';

const quad: Quad = [
  { x: 100, y: 100 },
  { x: 900, y: 120 },
  { x: 880, y: 700 },
  { x: 110, y: 690 },
];

describe('corner handles', () => {
  it('moves 1px per arrow key and 10px with Shift', () => {
    const right = nudgeCorner(quad, 0, keyDelta('ArrowRight')!, stepFor(false), 1000, 800);
    expect(right[0]).toEqual({ x: 101, y: 100 });
    const down = nudgeCorner(quad, 2, keyDelta('ArrowDown')!, stepFor(true), 1000, 800);
    expect(down[2]).toEqual({ x: 880, y: 710 });
    expect(keyDelta('Enter')).toBeUndefined();
  });

  it('clamps to the image', () => {
    expect(moveCorner(quad, 0, { x: -50, y: -20 }, 1000, 800)[0]).toEqual({ x: 0, y: 0 });
    expect(moveCorner(quad, 2, { x: 1200, y: 900 }, 1000, 800)[2]).toEqual({ x: 1000, y: 800 });
  });

  it('refuses moves that fold the outline', () => {
    // Dragging the top-left corner past the bottom-right one.
    expect(moveCorner(quad, 0, { x: 950, y: 750 }, 1000, 800)).toBe(quad);
  });

  it('describes positions for screen readers', () => {
    expect(positionText({ x: 250, y: 200 }, 1000, 800)).toBe('250, 200 pixels (25% across, 25% down)');
  });
});
