import { describe, expect, it } from 'vitest';
import { PercentileAccumulator, percentileRank } from './blend.ts';

/** 1x1 RGBA pixel. */
const px = (r: number, g: number, b: number): Uint8Array => new Uint8Array([r, g, b, 255]);

describe('Stage 4: percentile blend', () => {
  it('uses the 25th percentile rank (second-lowest of 5)', () => {
    expect([1, 2, 3, 4, 5].map(percentileRank)).toEqual([0, 0, 1, 1, 1]);
  });

  it('picks the second-lowest luminance and copies that frame’s full RGB', () => {
    const acc = new PercentileAccumulator(1, 1, 5);
    expect(acc.keep).toBe(2);
    const frames = [px(250, 250, 250), px(40, 200, 60), px(10, 10, 10), px(255, 255, 255), px(120, 90, 200)];
    for (const f of frames) acc.add(f);
    const out = new Uint8Array(4);
    acc.result(out);
    // Luminances: 250, ~144, 10, 255, ~110 → sorted 10, 110, ... → second-lowest is (120, 90, 200).
    expect([...out]).toEqual([120, 90, 200, 255]);
  });

  it('excludes invalid (warped border) pixels', () => {
    const acc = new PercentileAccumulator(2, 1, 5);
    const frame = (a: [number, number, number], b: [number, number, number]): Uint8Array =>
      new Uint8Array([...a, 255, ...b, 255]);
    acc.add(frame([200, 200, 200], [200, 200, 200]));
    acc.add(frame([0, 0, 0], [100, 100, 100]), new Uint8Array([0, 1])); // black border on pixel 0
    acc.add(frame([180, 180, 180], [150, 150, 150]));
    const out = new Uint8Array(8);
    acc.result(out);
    // Pixel 0: valid values 200, 180 → n=2 → rank 0 → 180 (the black border is ignored).
    expect([...out.slice(0, 3)]).toEqual([180, 180, 180]);
    // Pixel 1: 200, 100, 150 → n=3 → rank 1 → 150.
    expect([...out.slice(4, 7)]).toEqual([150, 150, 150]);
  });

  it('matches a full sort on random data', () => {
    const w = 64;
    const frames = 5;
    const acc = new PercentileAccumulator(w, 1, frames);
    const stack: Uint8Array[] = [];
    let seed = 1;
    const rand = (): number => (seed = (seed * 16807) % 2147483647) % 256;
    for (let f = 0; f < frames; f++) {
      const data = new Uint8Array(w * 4).map((_, i) => (i % 4 === 3 ? 255 : rand()));
      stack.push(data);
      acc.add(data);
    }
    const out = new Uint8Array(w * 4);
    acc.result(out);
    for (let p = 0; p < w; p++) {
      const candidates = stack
        .map((d) => ({ y: (77 * d[p * 4]! + 150 * d[p * 4 + 1]! + 29 * d[p * 4 + 2]!) >> 8, d }))
        .sort((a, b) => a.y - b.y);
      const chosen = candidates[1]!;
      expect(((77 * out[p * 4]! + 150 * out[p * 4 + 1]! + 29 * out[p * 4 + 2]!) >> 8)).toBe(chosen.y);
    }
  });
});
