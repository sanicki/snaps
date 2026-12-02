import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { applyHomography, distance, invertHomography, type Point } from './geometry.ts';
import { heapBytes } from './image.ts';
import { NotEnoughFramesError, processCapture, type FrameSource, type PipelineResult } from './pipeline.ts';
import { liveObjectCount, release, withScope } from './scope.ts';
import { loadCv } from './testing/load-cv.ts';
import { heapProbe } from './testing/heap-probe.ts';
import { glareStrength, makeCapture, type CaptureFixture } from './testing/synthetic.ts';
import type { Mat, OpenCV } from './types.ts';

let cv: OpenCV;
let fixture: CaptureFixture;
let result: PipelineResult;

function sourceOf(f: CaptureFixture, replace: ReadonlyMap<number, CaptureFixture> = new Map()): FrameSource {
  return {
    count: f.truth.length,
    load: (i, s) => (replace.get(i) ?? f).frame(cv, i, s),
  };
}

function freeResult(r: PipelineResult): void {
  release(r.blended);
  release(r.reference);
}

beforeAll(async () => {
  cv = await loadCv();
  fixture = makeCapture(cv);
  result = processCapture(cv, sourceOf(fixture));
});

afterAll(() => {
  freeResult(result);
  fixture.dispose();
  expect(liveObjectCount()).toBe(0);
});

/** Mean absolute RGB difference between two RGBA Mats over pixels selected by `include`. */
function meanAbsDiff(a: Mat, b: Mat, include: (p: Point) => boolean): number {
  let sum = 0;
  let n = 0;
  for (let y = 0; y < a.rows; y++) {
    for (let x = 0; x < a.cols; x++) {
      if (!include({ x, y })) continue;
      const o = (y * a.cols + x) * 4;
      for (let c = 0; c < 3; c++) sum += Math.abs(a.data[o + c]! - b.data[o + c]!);
      n += 3;
    }
  }
  return sum / n;
}

/** True for points well inside the print in frame-1 coordinates. */
function insidePrint(p: Point, margin = 12): boolean {
  const [tl, tr, br, bl] = fixture.corners;
  const edges: [Point, Point][] = [[tl, tr], [tr, br], [br, bl], [bl, tl]];
  return edges.every(([a, b]) => {
    const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
    return cross / distance(a, b) > margin;
  });
}

describe('pipeline (stages 2-4)', () => {
  it('accepts all five frames', () => {
    expect(result.accepted).toEqual([0, 1, 2, 3, 4]);
    expect(result.rejected).toEqual([]);
    expect(result.width).toBe(1200);
    expect(result.height).toBe(900);
  });

  it('detects the print outline on frame 1', () => {
    expect(result.cornersDetected).toBe(true);
    result.corners.forEach((p, i) => {
      // Detection runs at 640px, so 3px there is ~6px here.
      expect(distance(p, fixture.corners[i]!)).toBeLessThan(8);
    });
  });

  it('removes the glare of every frame', () => {
    withScope((s) => {
      const clean = fixture.frame(cv, 0, s, true);
      const raw = fixture.frame(cv, 0, s);
      for (let i = 0; i < fixture.glare.length; i++) {
        const blob = fixture.glare[i]!;
        // Glare positions are in frame i's coordinates; map them into frame 1.
        const toRef = invertHomography(fixture.truth[i]!);
        const center = applyHomography(toRef, blob.center);
        const refBlob = { ...blob, center };
        const inGlare = (p: Point): boolean => insidePrint(p) && glareStrength(refBlob, p) > 0.3;
        const diff = meanAbsDiff(result.blended, clean, inGlare);
        expect(diff, `glare of frame ${String(i + 1)}`).toBeLessThan(10);
        if (i === 0) {
          // Frame 1 itself is badly affected there, so the blend did the work.
          expect(meanAbsDiff(raw, clean, inGlare)).toBeGreaterThan(60);
        }
      }
    });
  });

  it('stays close to the clean frame across the whole print', () => {
    withScope((s) => {
      const clean = fixture.frame(cv, 0, s, true);
      expect(meanAbsDiff(result.blended, clean, (p) => insidePrint(p))).toBeLessThan(8);
    });
  });

  it('rejects an unalignable frame and continues with the rest', () => {
    const other = makeCapture(cv, { seed: 42 });
    try {
      const r = processCapture(cv, sourceOf(fixture, new Map([[2, other]])));
      expect(r.accepted).toEqual([0, 1, 3, 4]);
      expect(r.rejected.map((f) => f.index)).toEqual([2]);
      freeResult(r);
    } finally {
      other.dispose();
    }
    expect(liveObjectCount()).toBe(3); // fixture photo + kept result Mats
  });

  it('fails cleanly when fewer than 3 frames align', () => {
    const other = makeCapture(cv, { seed: 42 });
    try {
      const four = { ...sourceOf(fixture, new Map([[1, other], [2, other]])), count: 4 };
      expect(() => processCapture(cv, four)).toThrow(NotEnoughFramesError);
    } finally {
      other.dispose();
    }
    expect(liveObjectCount()).toBe(3);
  });

  it('reports progress for every stage', () => {
    const stages: string[] = [];
    const small = makeCapture(cv, { width: 600, height: 450, frames: 3 });
    try {
      const r = processCapture(cv, sourceOf(small), { onProgress: (p) => stages.push(`${p.stage}:${String(p.frame)}`) });
      freeResult(r);
    } finally {
      small.dispose();
    }
    expect(stages).toEqual([
      'reference:0',
      'align:1',
      'refine:1',
      'normalize:1',
      'blend:1',
      'align:2',
      'refine:2',
      'normalize:2',
      'blend:2',
      'finish:2',
    ]);
  });
});

describe('optical-flow refinement in the pipeline', () => {
  /** Mean abs RGB difference to the clean frame over the print interior. */
  function resultError(f: CaptureFixture, r: PipelineResult): number {
    return withScope((s) => {
      const clean = f.frame(cv, 0, s, true);
      const [tl, tr, br, bl] = f.corners;
      const edges: [Point, Point][] = [[tl, tr], [tr, br], [br, bl], [bl, tl]];
      const inside = (p: Point): boolean =>
        edges.every(([a, b]) => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / distance(a, b) > 15);
      return meanAbsDiff(r.blended, clean, inside);
    });
  }

  it('reduces ghosting on a curled print and changes nothing on a flat one', () => {
    for (const curl of [6, 0]) {
      const f = makeCapture(cv, { curl });
      try {
        const off = processCapture(cv, sourceOf(f), { flow: false });
        const on = processCapture(cv, sourceOf(f));
        const [eOff, eOn] = [resultError(f, off), resultError(f, on)];
        freeResult(off);
        freeResult(on);
        if (curl > 0) {
          expect(eOn, `curl ${String(curl)}: ${eOff.toFixed(2)} → ${eOn.toFixed(2)}`).toBeLessThan(eOff * 0.9);
          expect([...on.flowPoints.values()].every((n) => n > 50)).toBe(true);
        } else {
          // Flat: the homography is already right, so flow must not make it worse.
          expect(eOn, `flat: ${eOff.toFixed(2)} → ${eOn.toFixed(2)}`).toBeLessThanOrEqual(eOff + 0.05);
        }
      } finally {
        f.dispose();
      }
    }
  });
});

describe('memory', () => {
  it('returns the live-object count to zero and keeps the WASM heap flat over 10 runs', () => {
    const small = makeCapture(cv, { width: 800, height: 600 });
    const baseline = liveObjectCount();
    const run = (): void => {
      const r = processCapture(cv, sourceOf(small));
      freeResult(r);
      expect(liveObjectCount()).toBe(baseline);
    };
    run(); // warm-up: the heap grows to the run's peak once
    const heapAfterWarmup = heapBytes(cv);
    const probeAfterWarmup = heapProbe(cv);
    for (let i = 0; i < 10; i++) run();
    expect(heapBytes(cv)).toBe(heapAfterWarmup);
    // Leaks that fit in the grown heap would push this address up.
    expect(heapProbe(cv)).toBeLessThanOrEqual(probeAfterWarmup);
    small.dispose();
  });
});
