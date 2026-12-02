import { describe, expect, it } from 'vitest';
import { applyLevels, limitLevels, measureLevels } from './levels.ts';

/** RGBA pixels with the given gray levels. */
const grays = (values: number[]): Uint8Array => new Uint8Array(values.flatMap((v) => [v, v, v, 255]));

describe('auto levels', () => {
  it('stretches a dull, hazy scan toward full range', () => {
    // Tones 30..170 (haze lifts blacks, highlights are dull).
    const px = grays(Array.from({ length: 1000 }, (_, i) => 30 + Math.round((i / 999) * 140)));
    const levels = measureLevels(px);
    expect(levels.black).toBeLessThanOrEqual(31);
    expect(levels.white).toBeGreaterThanOrEqual(169);
    applyLevels(px, levels);
    const after = measureLevels(px);
    expect(after.black).toBeLessThan(5);
    expect(after.white).toBeGreaterThan(245);
  });

  it('keeps colors balanced (same map on every channel)', () => {
    const px = new Uint8Array([40, 80, 120, 255, 60, 100, 140, 255]);
    applyLevels(px, { black: 40, white: 200 });
    expect(px[0]).toBe(0);
    expect(px[1]! - px[0]!).toBe(px[2]! - px[1]!);
  });

  it("doesn't over-stretch a genuinely low-key photo", () => {
    // A dark photo: everything between 5 and 60.
    const limited = limitLevels({ black: 5, white: 60 });
    expect(255 / (limited.white - limited.black)).toBeLessThanOrEqual(2 + 1e-9);
    expect(limited.black).toBe(5);
    // A scan that already spans the range is left alone.
    const px = grays([0, 64, 128, 255]);
    applyLevels(px, { black: 0, white: 255 });
    expect([...px]).toEqual([...grays([0, 64, 128, 255])]);
  });
});
