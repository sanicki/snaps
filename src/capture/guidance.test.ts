import { describe, expect, it } from 'vitest';
import {
  canFinish,
  instruction,
  isComplete,
  isOnTarget,
  reticleOffset,
  shouldAutoCapture,
  targetFor,
  TARGETS,
  type AutoCaptureInput,
} from './guidance.ts';

const base: AutoCaptureInput = {
  enabled: true,
  framesCaptured: 0,
  hasQuad: true,
  stable: true,
  reticle: undefined,
  busy: false,
  now: 10_000,
  lastCaptureAt: 0,
};

describe('capture guidance', () => {
  it('steps through straight-on then four targets', () => {
    expect(targetFor(0)).toBeUndefined();
    expect([1, 2, 3, 4].map((n) => targetFor(n)?.name)).toEqual(['right', 'left', 'bottom', 'top']);
    expect(targetFor(5)).toBeUndefined();
  });

  it('mirrors the print displacement into the reticle', () => {
    // Tilting toward the right slides the print left in the frame.
    const r = reticleOffset({ x: 0.5, y: 0.5 }, { x: 0.4, y: 0.5 });
    expect(r.x).toBeCloseTo(0.1);
    expect(isOnTarget(r, TARGETS[0]!)).toBe(true);
    expect(isOnTarget(r, TARGETS[1]!)).toBe(false);
  });

  it('allows finishing from 3 frames and completes at 5', () => {
    expect(canFinish(2)).toBe(false);
    expect(canFinish(3)).toBe(true);
    expect(isComplete(4)).toBe(false);
    expect(isComplete(5)).toBe(true);
  });

  it('auto-captures frame 1 once the print is stable', () => {
    expect(shouldAutoCapture(base)).toBe(true);
    expect(shouldAutoCapture({ ...base, stable: false })).toBe(false);
    expect(shouldAutoCapture({ ...base, hasQuad: false })).toBe(false);
    expect(shouldAutoCapture({ ...base, enabled: false })).toBe(false);
    expect(shouldAutoCapture({ ...base, busy: true })).toBe(false);
    expect(shouldAutoCapture({ ...base, lastCaptureAt: 9_500 })).toBe(false);
  });

  it('auto-captures later frames only on target', () => {
    const later = { ...base, framesCaptured: 1 };
    expect(shouldAutoCapture({ ...later, reticle: { x: 0, y: 0 } })).toBe(false);
    expect(shouldAutoCapture({ ...later, reticle: { x: 0.1, y: 0.01 } })).toBe(true);
    expect(shouldAutoCapture({ ...later, framesCaptured: 5, reticle: { x: 0.1, y: 0 } })).toBe(false);
  });

  it('describes what to do next', () => {
    expect(instruction({ framesCaptured: 0, hasQuad: false, stable: false, reticle: undefined })).toMatch(/four corners/);
    expect(instruction({ framesCaptured: 2, hasQuad: true, stable: false, reticle: { x: 0, y: 0 } })).toBe(
      'Move to target 2 of 4: tilt toward the left marker.',
    );
    expect(instruction({ framesCaptured: 2, hasQuad: true, stable: false, reticle: { x: -0.1, y: 0 } })).toMatch(/on target/);
  });
});
