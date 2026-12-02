import { minOf } from './geometry.ts';
import { describe, expect, it } from 'vitest';
import { boundaryWeights, luma, SoftMinAccumulator } from './softmin.ts';

const px = (r: number, g: number, b: number): Uint8Array => new Uint8Array([r, g, b, 255]);

function blend(frames: Uint8Array[], weights?: (Float32Array | undefined)[], t?: number): number[] {
  const acc = new SoftMinAccumulator(frames[0]!.length / 4, 1, t);
  frames.forEach((f, i) => {
    acc.add(f, weights?.[i]);
  });
  const out = new Uint8Array(frames[0]!.length);
  acc.result(out);
  return [...out];
}

describe('Stage 4: soft minimum', () => {
  it('ignores glare: much brighter frames get ~no weight', () => {
    const out = blend([px(120, 100, 80), px(255, 255, 255), px(250, 250, 245), px(121, 101, 81)]);
    // The two dark observations blend (nearly equally); the glare frames vanish.
    expect(out[0]).toBeGreaterThanOrEqual(120);
    expect(out[0]).toBeLessThanOrEqual(121);
    expect(out[2]).toBeGreaterThanOrEqual(80);
    expect(out[2]).toBeLessThanOrEqual(81);
  });

  it('is independent of frame order (streaming rescale is exact)', () => {
    const frames = [px(200, 190, 180), px(90, 80, 70), px(95, 85, 75), px(240, 240, 240), px(92, 82, 72)];
    const a = blend(frames);
    const b = blend([...frames].reverse());
    const c = blend([frames[3]!, frames[1]!, frames[0]!, frames[4]!, frames[2]!]);
    expect(a).toEqual(b);
    expect(a).toEqual(c);
  });

  it('matches a direct weighted expectation of the minimum', () => {
    const values = [[100, 100, 100], [110, 110, 110], [104, 104, 104], [180, 180, 180]] as const;
    const t = 6;
    const ys = values.map(([r, g, b]) => luma(r, g, b));
    const ymin = minOf(ys);
    const ws = ys.map((y) => Math.exp(-(y - ymin) / t));
    const expected = Math.round(values.reduce((s, v, i) => s + v[0] * ws[i]!, 0) / ws.reduce((s, w) => s + w, 0));
    expect(blend(values.map(([r, g, b]) => px(r, g, b)), undefined, t)[0]).toBe(expected);
  });

  it('approaches a hard minimum as the temperature drops', () => {
    expect(blend([px(100, 100, 100), px(140, 140, 140)], undefined, 0.01).slice(0, 3)).toEqual([100, 100, 100]);
  });

  it('honors boundary weights and skips zero-weight pixels', () => {
    // Second pixel: frame 2 is dark but has zero weight there (outside its warp).
    const f1 = new Uint8Array([150, 150, 150, 255, 150, 150, 150, 255]);
    const f2 = new Uint8Array([0, 0, 0, 255, 0, 0, 0, 255]);
    const out = blend([f1, f2], [undefined, new Float32Array([1, 0])]);
    expect(out.slice(0, 3)).toEqual([0, 0, 0]);
    expect(out.slice(4, 7)).toEqual([150, 150, 150]);
  });

  it('ramps boundary weights from 0 to 1', () => {
    expect([...boundaryWeights(new Float32Array([0, 5, 10, 30]), 10)]).toEqual([0, 0.5, 1, 1]);
  });
});
