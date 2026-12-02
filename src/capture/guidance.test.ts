import { describe, expect, it } from 'vitest';
import type { Quad } from '../cv/geometry.ts';
import {
  canFinish,
  distanceFromCenter,
  dotsForQuad,
  dotsLeft,
  instruction,
  isComplete,
  isOnDot,
  nearestDot,
  projectQuad,
  shouldAutoCapture,
  type AutoCaptureInput,
} from './guidance.ts';

const quad: Quad = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.8, y: 0.8 },
  { x: 0.2, y: 0.8 },
];

const base: AutoCaptureInput = {
  enabled: true,
  framesCaptured: 0,
  busy: false,
  now: 10_000,
  lastCaptureAt: 0,
  stable: true,
  tracking: false,
  onDot: false,
};

describe('dot guidance', () => {
  it('places dots a quarter of the way in from each photo corner', () => {
    const dots = dotsForQuad(quad);
    expect(dots[0].x).toBeCloseTo(0.275);
    expect(dots[0].y).toBeCloseTo(0.275);
    expect(dots[2].x).toBeCloseTo(0.725);
    expect(dots[2].y).toBeCloseTo(0.725);
  });

  it('moves dots with the tracked photo', () => {
    // The photo shifted left by 0.2 in the current view.
    const moved = projectQuad([1, 0, -0.2, 0, 1, 0, 0, 0, 1], dotsForQuad(quad));
    expect(moved[1].x).toBeCloseTo(0.525);
  });

  it('measures distance to the center in units of the shorter side', () => {
    // On a 4:3 frame, 0.075 across equals 0.1 of the height.
    expect(distanceFromCenter({ x: 0.575, y: 0.5 }, 4 / 3)).toBeCloseTo(0.1);
    expect(distanceFromCenter({ x: 0.5, y: 0.575 }, 3 / 4)).toBeCloseTo(0.1);
  });

  it('finds the nearest uncaptured dot and whether the circle covers it', () => {
    const dots: Quad = [
      { x: 0.51, y: 0.49 },
      { x: 0.9, y: 0.1 },
      { x: 0.7, y: 0.6 },
      { x: 0.1, y: 0.9 },
    ];
    const first = nearestDot(dots, [false, false, false, false], 1);
    expect(first?.index).toBe(0);
    expect(isOnDot(first!.distance)).toBe(true);
    const next = nearestDot(dots, [true, false, false, false], 1);
    expect(next?.index).toBe(2);
    expect(isOnDot(next!.distance)).toBe(false);
    expect(nearestDot(dots, [true, true, true, true], 1)).toBeUndefined();
  });

  it('counts frames and dots', () => {
    expect([1, 2, 3, 4, 5].map(dotsLeft)).toEqual([4, 3, 2, 1, 0]);
    expect(canFinish(2)).toBe(false);
    expect(canFinish(3)).toBe(true);
    expect(isComplete(5)).toBe(true);
  });

  it('never auto-captures frame 1; later frames when the circle covers a dot', () => {
    expect(shouldAutoCapture(base)).toBe(false);
    expect(shouldAutoCapture({ ...base, tracking: true, onDot: true })).toBe(false);
    const later = { ...base, framesCaptured: 2, tracking: true };
    expect(shouldAutoCapture(later)).toBe(false);
    expect(shouldAutoCapture({ ...later, onDot: true, stable: false })).toBe(false);
    expect(shouldAutoCapture({ ...later, onDot: true, lastCaptureAt: 9_500 })).toBe(false);
    expect(shouldAutoCapture({ ...later, onDot: true })).toBe(true);
    expect(shouldAutoCapture({ ...later, onDot: true, tracking: false })).toBe(false);
    expect(shouldAutoCapture({ ...later, onDot: true, enabled: false })).toBe(false);
    expect(shouldAutoCapture({ ...later, onDot: true, framesCaptured: 5 })).toBe(false);
  });

  it('tells the user what to do', () => {
    const g = { framesCaptured: 0, hasQuad: false, stable: false, tracking: false, onDot: false };
    expect(instruction(g)).toMatch(/press the capture button/);
    expect(instruction({ ...g, hasQuad: true })).toMatch(/^Photo found/);
    expect(instruction({ ...g, framesCaptured: 1, tracking: true })).toBe(
      'Move the phone until the circle covers a dot. 4 dots left.',
    );
    expect(instruction({ ...g, framesCaptured: 4, tracking: true })).toMatch(/1 dot left/);
    expect(instruction({ ...g, framesCaptured: 2, tracking: true, onDot: true })).toBe('Hold still…');
    expect(instruction({ ...g, framesCaptured: 2 })).toBe('Point the camera back at the photo.');
  });
});
