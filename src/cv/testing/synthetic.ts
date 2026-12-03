/**
 * Synthetic capture fixtures, generated in code so tests need no image files.
 *
 * A procedural "photo" (gradients, shapes and fine noise, so ORB finds
 * plenty of features) is placed on a plain background under a known
 * perspective. Each further frame views the same print through a known
 * homography (the phone tilting), with its own exposure gain and a glare
 * blob that moves between frames.
 */
import { applyHomography, type Homography, type Point, type Quad } from '../geometry.ts';
import { release, withScope, type Scope } from '../scope.ts';
import type { Mat, OpenCV } from '../types.ts';

/** Deterministic PRNG (mulberry32). */
export function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** RGBA pixels of a textured photo with a thin white print border. */
export function photoTexture(width: number, height: number, seed = 1): Uint8Array {
  const rand = rng(seed);
  const px = new Uint8Array(width * height * 4);
  // Smooth color gradient base.
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      px[o] = 90 + Math.round(70 * (x / width));
      px[o + 1] = 110 + Math.round(50 * Math.sin((y / height) * Math.PI));
      px[o + 2] = 150 - Math.round(60 * (y / height));
      px[o + 3] = 255;
    }
  }
  // Random rectangles and discs give corners and blobs for ORB.
  const shapes = Math.round((width * height) / 2500);
  for (let i = 0; i < shapes; i++) {
    const cx = rand() * width;
    const cy = rand() * height;
    const size = 6 + rand() * Math.min(width, height) * 0.08;
    const color = [rand() * 255, rand() * 255, rand() * 255].map(Math.round) as [number, number, number];
    const disc = rand() < 0.4;
    const x0 = Math.max(0, Math.floor(cx - size));
    const x1 = Math.min(width - 1, Math.ceil(cx + size));
    const y0 = Math.max(0, Math.floor(cy - size * 0.7));
    const y1 = Math.min(height - 1, Math.ceil(cy + size * 0.7));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        if (disc && (x - cx) ** 2 + ((y - cy) / 0.7) ** 2 > size * size) continue;
        const o = (y * width + x) * 4;
        px[o] = color[0];
        px[o + 1] = color[1];
        px[o + 2] = color[2];
      }
    }
  }
  // Fine noise (paper grain) and a white border.
  const border = Math.max(2, Math.round(Math.min(width, height) * 0.03));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (x < border || y < border || x >= width - border || y >= height - border) {
        px[o] = px[o + 1] = px[o + 2] = 235;
        continue;
      }
      const n = Math.round((rand() - 0.5) * 12);
      for (let c = 0; c < 3; c++) px[o + c] = Math.max(0, Math.min(225, (px[o + c] ?? 0) + n));
    }
  }
  return px;
}

export interface SceneOptions {
  readonly width: number;
  readonly height: number;
  readonly corners: Quad;
  /** Background gray level. */
  readonly background?: number;
  /** Background color (overrides `background`). */
  readonly backgroundColor?: readonly [number, number, number];
  /** Per-pixel table color (overrides both), e.g. `woodTable()`. */
  readonly table?: (x: number, y: number) => readonly [number, number, number];
}

/**
 * A wood-grain table: mid brown with irregular vertical grain and a few
 * pale streaks, so the table has strong edges of its own.
 */
export function woodTable(seed = 7): (x: number, y: number) => readonly [number, number, number] {
  const rand = rng(seed);
  const phases = [rand() * 6.28, rand() * 6.28, rand() * 6.28];
  return (x, y) => {
    const grain =
      Math.sin(x * 0.21 + Math.sin(y * 0.013 + phases[0]!) * 3) * 18 +
      Math.sin(x * 0.047 + phases[1]!) * 22 +
      (Math.sin(x * 0.011 + y * 0.002 + phases[2]!) > 0.8 ? 45 : 0);
    const v = 120 + grain;
    return [Math.min(255, v + 10), Math.max(0, v - 25), Math.max(0, v - 60)];
  };
}

/** Renders the photo onto a plain background at `corners`; tracked by `s`. */
export function renderScene(cv: OpenCV, photo: Mat, options: SceneOptions, s: Scope): Mat {
  return withScope((t) => {
    const bg = options.background ?? 55;
    const [r, g, b] = options.backgroundColor ?? [bg, bg + 3, bg + 8];
    const out = s.track(new cv.Mat(options.height, options.width, cv.CV_8UC4, new cv.Scalar(r, g, b, 255)));
    if (options.table) {
      const o = out.data;
      for (let y = 0; y < options.height; y++) {
        for (let x = 0; x < options.width; x++) o.set(options.table(x, y), (y * options.width + x) * 4);
      }
    }
    const src = t.track(
      cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, photo.cols, 0, photo.cols, photo.rows, 0, photo.rows]),
    );
    const dst = t.track(cv.matFromArray(4, 1, cv.CV_32FC2, options.corners.flatMap((p) => [p.x, p.y])));
    const m = t.track(cv.getPerspectiveTransform(src, dst));
    const size = new cv.Size(options.width, options.height);
    const warped = t.track(new cv.Mat());
    cv.warpPerspective(photo, warped, m, size, cv.INTER_LINEAR, cv.BORDER_CONSTANT, new cv.Scalar(0, 0, 0, 0));
    // Composite using the warped alpha (photo alpha is 255, fill alpha is 0),
    // blending at the anti-aliased edge.
    const o = out.data;
    const w = warped.data;
    for (let i = 0; i < o.length; i += 4) {
      const a = (w[i + 3] ?? 0) / 255;
      if (a === 0) continue;
      for (let c = 0; c < 3; c++) o[i + c] = Math.round((w[i + c] ?? 0) * a + (o[i + c] ?? 0) * (1 - a));
    }
    return out;
  });
}

export interface GlareBlob {
  readonly center: Point;
  readonly radius: number;
  /** Peak strength 0..1 (1 saturates to white). */
  readonly strength: number;
}

/** Adds a soft specular blob in place (glare only adds light). */
export function addGlare(rgba: Mat, blob: GlareBlob): void {
  const { cols: width, rows: height } = rgba;
  const d = rgba.data;
  const sigma = blob.radius / 2;
  const r = Math.ceil(blob.radius * 1.6);
  const x0 = Math.max(0, Math.floor(blob.center.x - r));
  const x1 = Math.min(width - 1, Math.ceil(blob.center.x + r));
  const y0 = Math.max(0, Math.floor(blob.center.y - r));
  const y1 = Math.min(height - 1, Math.ceil(blob.center.y + r));
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const dist2 = (x - blob.center.x) ** 2 + (y - blob.center.y) ** 2;
      // Flat-topped falloff: saturated core, soft edge.
      const k = Math.min(1, blob.strength * 1.6 * Math.exp(-dist2 / (2 * sigma * sigma)));
      if (k < 0.01) continue;
      const o = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) d[o + c] = Math.round((d[o + c] ?? 0) + (255 - (d[o + c] ?? 0)) * k);
    }
  }
}

/** Glare mask strength (0..1) of a blob at a pixel, matching addGlare. */
export function glareStrength(blob: GlareBlob, p: Point): number {
  const sigma = blob.radius / 2;
  const dist2 = (p.x - blob.center.x) ** 2 + (p.y - blob.center.y) ** 2;
  return Math.min(1, blob.strength * 1.6 * Math.exp(-dist2 / (2 * sigma * sigma)));
}

/** Multiplies RGB by `gain` in place (an exposure difference). */
export function applyGain(rgba: Mat, gain: number): void {
  const d = rgba.data;
  for (let i = 0; i < d.length; i += 4) {
    for (let c = 0; c < 3; c++) d[i + c] = Math.min(255, Math.round((d[i + c] ?? 0) * gain));
  }
}

export interface CaptureFixture {
  readonly width: number;
  readonly height: number;
  /** Photo texture as an RGBA Mat (detached; call dispose()). */
  readonly photo: Mat;
  /** True print corners in frame 1. */
  readonly corners: Quad;
  /** H_i: frame-1 coordinates → frame-i coordinates (identity for frame 0). */
  readonly truth: readonly Homography[];
  readonly glare: readonly GlareBlob[];
  readonly gains: readonly number[];
  /** Renders frame i (with glare and gain unless `clean`); tracked by `s`. */
  frame(cv: OpenCV, i: number, s: Scope, clean?: boolean): Mat;
  dispose(): void;
}

/**
 * Small camera motion: rotation about the image center, shift and tilt.
 * `tiltX`/`tiltY` are the fractional change in depth from the center to the
 * left/right (top/bottom) edge, e.g. 0.04 for a mild tilt.
 */
export function cameraMotion(width: number, height: number, degrees: number, dx: number, dy: number, tiltX: number, tiltY: number): Homography {
  const a = (degrees * Math.PI) / 180;
  const c = Math.cos(a);
  const s = Math.sin(a);
  const cx = width / 2;
  const cy = height / 2;
  // Translate to center, rotate, add perspective, translate back.
  const px = tiltX / (width / 2);
  const py = tiltY / (height / 2);
  // H = T(c + d) · P · R · T(-c)
  const r = [c, -s, 0, s, c, 0, 0, 0, 1];
  const toC = [1, 0, -cx, 0, 1, -cy, 0, 0, 1];
  const back = [1, 0, cx + dx, 0, 1, cy + dy, 0, 0, 1];
  const p = [1, 0, 0, 0, 1, 0, px, py, 1];
  const mul = (m: number[], n: number[]): number[] => {
    const out: number[] = [];
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++) out.push(m[i * 3]! * n[j]! + m[i * 3 + 1]! * n[3 + j]! + m[i * 3 + 2]! * n[6 + j]!);
    return out;
  };
  return mul(back, mul(p, mul(r, toC))) as unknown as Homography;
}

export interface FixtureOptions {
  readonly width?: number;
  readonly height?: number;
  readonly frames?: number;
  readonly seed?: number;
  /**
   * Non-planarity: frames after the first get a smooth displacement of up to
   * this many pixels, different per frame, that no homography can explain
   * (like a slightly curled print seen from different angles).
   */
  readonly curl?: number;
  /** Lens vignetting: brightness × exp(−k r²) around each frame's own center (r over the half-diagonal). */
  readonly vignette?: number;
}

/** Darkens toward the frame's edges in place, like a lens: × exp(−k r²). */
export function applyVignette(rgba: Mat, k: number): void {
  const { cols: w, rows: h } = rgba;
  const d = rgba.data;
  const norm = (w * w + h * h) / 4;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const g = Math.exp((-k * ((x - w / 2) ** 2 + (y - h / 2) ** 2)) / norm);
      const o = (y * w + x) * 4;
      for (let c = 0; c < 3; c++) d[o + c] = Math.round(d[o + c]! * g);
    }
  }
}

/**
 * Displaces an RGBA Mat in place by a smooth bump field: zero at the frame
 * edges, `amplitude` px at the center, in direction `angle`.
 */
export function applyCurl(cv: OpenCV, rgba: Mat, amplitude: number, angle: number, s: Scope): Mat {
  const { cols: w, rows: h } = rgba;
  const map = s.track(new cv.Mat(h, w, cv.CV_32FC2));
  const m = map.data32F;
  const ax = Math.cos(angle) * amplitude;
  const ay = Math.sin(angle) * amplitude;
  for (let y = 0; y < h; y++) {
    const by = Math.sin((Math.PI * y) / (h - 1));
    for (let x = 0; x < w; x++) {
      const bump = Math.sin((Math.PI * x) / (w - 1)) * by;
      const o = (y * w + x) * 2;
      m[o] = x + ax * bump;
      m[o + 1] = y + ay * bump * Math.cos((Math.PI * x) / (w - 1));
    }
  }
  const out = s.track(new cv.Mat());
  const none = s.track(new cv.Mat());
  cv.remap(rgba, out, map, none, cv.INTER_LINEAR, cv.BORDER_REPLICATE);
  s.free(map);
  s.free(none);
  s.free(rgba);
  return out;
}

/**
 * Builds a 5-frame (by default) capture. Frame 1 is roughly straight on;
 * frames 2-5 view it from slightly different positions.
 */
export function makeCapture(cv: OpenCV, options: FixtureOptions = {}): CaptureFixture {
  const width = options.width ?? 1200;
  const height = options.height ?? 900;
  const frames = options.frames ?? 5;
  const curl = options.curl ?? 0;
  const vignette = options.vignette ?? 0;
  const k = width / 1200;
  const photoW = Math.round(760 * k);
  const photoH = Math.round(560 * k);
  const photo = withScope((s) => {
    const m = s.track(cv.matFromArray(photoH, photoW, cv.CV_8UC4, photoTexture(photoW, photoH, options.seed ?? 7)));
    return s.keep(m);
  });
  const corners: Quad = [
    { x: 215 * k, y: 160 * k },
    { x: 990 * k, y: 175 * k },
    { x: 975 * k, y: 735 * k },
    { x: 225 * k, y: 720 * k },
  ];
  const motions: Homography[] = [
    [1, 0, 0, 0, 1, 0, 0, 0, 1],
    cameraMotion(width, height, 2.5, 30 * k, -18 * k, 0.05, 0),
    cameraMotion(width, height, -2, -26 * k, 14 * k, -0.05, 0),
    cameraMotion(width, height, 1.5, 12 * k, 24 * k, 0, 0.05),
    cameraMotion(width, height, -1.5, -18 * k, -22 * k, 0, -0.05),
    cameraMotion(width, height, 1, 8 * k, 6 * k, 0.03, 0.03),
  ];
  const truth = Array.from({ length: frames }, (_, i) => motions[i % motions.length]!);
  // Glare positions in each frame's own coordinates: it moves as the phone tilts.
  const glareCenters: Point[] = [
    { x: 600, y: 420 },
    { x: 420, y: 300 },
    { x: 780, y: 560 },
    { x: 760, y: 300 },
    { x: 430, y: 580 },
    { x: 600, y: 300 },
  ];
  const glare = Array.from({ length: frames }, (_, i) => {
    const c = glareCenters[i % glareCenters.length]!;
    return { center: { x: c.x * k, y: c.y * k }, radius: 70 * k, strength: 1 };
  });
  const gains = Array.from({ length: frames }, (_, i) => [1, 0.88, 1.08, 0.94, 1.12, 0.9][i % 6]!);

  return {
    width,
    height,
    photo,
    corners,
    truth,
    glare,
    gains,
    frame(cvx, i, s, clean = false) {
      const h = truth[i]!;
      const frameCorners = corners.map((p) => applyHomography(h, p)) as unknown as Quad;
      let out = renderScene(cvx, photo, { width, height, corners: frameCorners }, s);
      // Curl applies to clean frames too: it's geometry, not glare or exposure.
      if (curl > 0 && i > 0) out = applyCurl(cvx, out, curl, 1.3 * i, s);
      if (!clean) {
        applyGain(out, gains[i]!);
        addGlare(out, glare[i]!);
        // The lens darkens everything it sees, reflections included.
        if (vignette > 0) applyVignette(out, vignette);
      }
      return out;
    },
    dispose() {
      release(photo);
    },
  };
}
