import { describe, expect, it } from 'vitest';
import { clampRegion, loadScale, MAX_LOADED_EDGE, regionForQuad, regionInPixels } from './roi.ts';

describe('crop to the print', () => {
  const quad = [
    { x: 0.3, y: 0.25 },
    { x: 0.7, y: 0.26 },
    { x: 0.72, y: 0.75 },
    { x: 0.28, y: 0.74 },
  ] as const;

  it('grows the outline by a margin and clamps to the frame', () => {
    const r = regionForQuad(quad, 0.1);
    expect(r.x).toBeCloseTo(0.28 - 0.044);
    expect(r.width).toBeCloseTo(0.44 * 1.2);
    const edge = regionForQuad([{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }]);
    expect(edge).toEqual({ x: 0, y: 0, width: 1, height: 1 });
  });

  it('gives the print, not the frame, the working-resolution budget', () => {
    const r = regionForQuad(quad, 0.1);
    // A 4032×3024 photo where the print region is ~2130 px wide: no downscale at 2400.
    expect(loadScale(4032, 3024, 2400, r)).toBe(1);
    // Without a region, the whole frame is scaled to 2400.
    expect(loadScale(4032, 3024, 2400)).toBeCloseTo(2400 / 4032);
    // Never upscale a small video frame.
    expect(loadScale(1280, 720, 2400, r)).toBe(1);
    // Never load beyond the memory cap.
    expect(loadScale(8000, 6000, 3000, { x: 0.45, y: 0.45, width: 0.1, height: 0.1 })).toBeCloseTo(MAX_LOADED_EDGE / 8000);
  });

  it('converts to whole pixels inside the image', () => {
    expect(regionInPixels({ x: 0.1, y: 0.2, width: 0.5, height: 0.5 }, 1000, 800)).toEqual({ x: 100, y: 160, width: 500, height: 400 });
    expect(regionInPixels({ x: 0.9, y: 0.9, width: 0.5, height: 0.5 }, 100, 100)).toEqual({ x: 90, y: 90, width: 10, height: 10 });
    expect(clampRegion({ x: -5, y: 10.4, width: 50, height: 500 }, 100, 200)).toEqual({ x: 0, y: 10, width: 45, height: 190 });
  });
});
