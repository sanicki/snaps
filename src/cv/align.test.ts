import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { alignFeatures, computeFeatures } from './align.ts';
import { applyHomography, distance, invertHomography, type Homography } from './geometry.ts';
import { liveObjectCount, withScope } from './scope.ts';
import { loadCv } from './testing/load-cv.ts';
import { makeCapture, type CaptureFixture } from './testing/synthetic.ts';
import type { OpenCV } from './types.ts';

let cv: OpenCV;
let fixture: CaptureFixture;

beforeAll(async () => {
  cv = await loadCv();
  fixture = makeCapture(cv);
});

afterAll(() => {
  fixture.dispose();
  expect(liveObjectCount()).toBe(0);
});

/** Max distance over a grid on the print between estimated and true mappings. */
function reprojectionError(estimated: Homography, truthFrameToRef: Homography): number {
  const [tl, tr, br, bl] = fixture.corners;
  let worst = 0;
  for (let u = 0; u <= 1; u += 0.1) {
    for (let v = 0; v <= 1; v += 0.1) {
      // Bilinear point inside the print in frame-1 coordinates, then into frame i.
      const ref = {
        x: (1 - v) * ((1 - u) * tl.x + u * tr.x) + v * ((1 - u) * bl.x + u * br.x),
        y: (1 - v) * ((1 - u) * tl.y + u * tr.y) + v * ((1 - u) * bl.y + u * br.y),
      };
      const inFrame = applyHomography(invertHomography(truthFrameToRef), ref);
      worst = Math.max(worst, distance(applyHomography(estimated, inFrame), applyHomography(truthFrameToRef, inFrame)));
    }
  }
  return worst;
}

describe('Stage 3: alignment', () => {
  it('aligns every frame to frame 1 with reprojection error under 2px', () => {
    withScope((s) => {
      const ref = computeFeatures(cv, fixture.frame(cv, 0, s), s);
      for (let i = 1; i < fixture.truth.length; i++) {
        const features = computeFeatures(cv, fixture.frame(cv, i, s), s);
        const result = alignFeatures(cv, ref, features);
        expect(result.ok, `frame ${String(i)}`).toBe(true);
        if (!result.ok) continue;
        expect(result.inliers).toBeGreaterThanOrEqual(40);
        const truth = invertHomography(fixture.truth[i]!);
        expect(reprojectionError(result.homography, truth), `frame ${String(i)}`).toBeLessThan(2);
      }
    });
    expect(liveObjectCount()).toBe(1); // the fixture photo
  });

  it('rejects an unrelated frame', () => {
    const result = withScope((s) => {
      const ref = computeFeatures(cv, fixture.frame(cv, 0, s), s);
      const other = makeCapture(cv, { seed: 99 });
      try {
        const frame = other.frame(cv, 1, s);
        // Shift the unrelated print so nothing lines up by accident.
        return alignFeatures(cv, ref, computeFeatures(cv, frame, s));
      } finally {
        other.dispose();
      }
    });
    expect(result.ok).toBe(false);
  });

  it('rejects a mirrored frame', () => {
    const result = withScope((s) => {
      const ref = computeFeatures(cv, fixture.frame(cv, 0, s), s);
      const frame = fixture.frame(cv, 0, s);
      const mirrored = s.track(new cv.Mat());
      cv.flip(frame, mirrored, 1);
      return alignFeatures(cv, ref, computeFeatures(cv, mirrored, s));
    });
    expect(result.ok).toBe(false);
  });
});
