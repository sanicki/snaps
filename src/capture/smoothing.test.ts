import { describe, expect, it } from 'vitest';
import type { Quad } from '../cv/geometry.ts';
import { QuadSmoother, StabilityTracker, quadCenter } from './smoothing.ts';

const quad = (dx = 0, dy = 0): Quad => [
  { x: 0.2 + dx, y: 0.2 + dy },
  { x: 0.8 + dx, y: 0.2 + dy },
  { x: 0.8 + dx, y: 0.8 + dy },
  { x: 0.2 + dx, y: 0.8 + dy },
];

describe('QuadSmoother', () => {
  it('averages small jitter and snaps on large jumps', () => {
    const s = new QuadSmoother({ alpha: 0.5 });
    s.update(quad());
    expect(s.update(quad(0.02))![0].x).toBeCloseTo(0.21);
    expect(s.update(quad(0.3))![0].x).toBeCloseTo(0.5); // jump > resetDistance
  });

  it('drops the quad after repeated misses', () => {
    const s = new QuadSmoother({ maxMisses: 2 });
    s.update(quad());
    expect(s.update(undefined)).toBeDefined();
    expect(s.update(undefined)).toBeDefined();
    expect(s.update(undefined)).toBeUndefined();
  });
});

describe('StabilityTracker', () => {
  it('becomes stable after holding still for the duration', () => {
    const t = new StabilityTracker({ durationMs: 500, tolerance: 0.01 });
    expect(t.update(quad(), 0)).toBe(false);
    expect(t.update(quad(0.002), 250)).toBe(false);
    expect(t.update(quad(0.001), 520)).toBe(true);
  });

  it('resets on movement or loss', () => {
    const t = new StabilityTracker({ durationMs: 500, tolerance: 0.01 });
    t.update(quad(), 0);
    expect(t.update(quad(0.05), 600)).toBe(false);
    expect(t.update(quad(0.05), 900)).toBe(false);
    expect(t.update(quad(0.05), 1150)).toBe(true);
    expect(t.update(undefined, 1200)).toBe(false);
    expect(t.update(quad(0.05), 1300)).toBe(false);
  });

  it('computes the center', () => {
    expect(quadCenter(quad())).toEqual({ x: 0.5, y: 0.5 });
  });
});
