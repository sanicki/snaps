import type { Scope } from './scope.ts';
import type { Mat, OpenCV } from './types.ts';

/** Current size of the WASM heap. It only grows, so this is the run's peak. */
export function heapBytes(cv: OpenCV): number {
  return (cv as unknown as { HEAPU8: Uint8Array }).HEAPU8.buffer.byteLength;
}

export function toGray(cv: OpenCV, rgba: Mat, s: Scope): Mat {
  const gray = s.track(new cv.Mat());
  cv.cvtColor(rgba, gray, cv.COLOR_RGBA2GRAY);
  return gray;
}

/** Scale factor that fits `width`x`height` inside `maxEdge` (never upscales). */
export function fitScale(width: number, height: number, maxEdge: number): number {
  return Math.min(1, maxEdge / Math.max(width, height));
}

/**
 * Downscales so the longest edge is at most `maxEdge`. Returns the input
 * itself (untracked by `s`) when it already fits, with scale 1.
 */
export function resizeToMaxEdge(
  cv: OpenCV,
  src: Mat,
  maxEdge: number,
  s: Scope,
): { mat: Mat; scale: number } {
  const scale = fitScale(src.cols, src.rows, maxEdge);
  if (scale === 1) return { mat: src, scale };
  const dst = s.track(new cv.Mat());
  const size = new cv.Size(Math.round(src.cols * scale), Math.round(src.rows * scale));
  cv.resize(src, dst, size, 0, 0, cv.INTER_AREA);
  // Report the scale that was actually applied after rounding.
  return { mat: dst, scale: dst.cols / src.cols };
}

/** RGBA → 8-bit Lab (L scaled to 0..255, a/b offset by 128). */
export function rgbaToLab(cv: OpenCV, rgba: Mat, s: Scope): Mat {
  const rgb = s.track(new cv.Mat());
  cv.cvtColor(rgba, rgb, cv.COLOR_RGBA2RGB);
  const lab = s.track(new cv.Mat());
  cv.cvtColor(rgb, lab, cv.COLOR_RGB2Lab);
  s.free(rgb);
  return lab;
}

/** 8-bit Lab → RGBA (opaque), written into `dst`. */
export function labToRgba(cv: OpenCV, lab: Mat, dst: Mat, s: Scope): void {
  const rgb = s.track(new cv.Mat());
  cv.cvtColor(lab, rgb, cv.COLOR_Lab2RGB);
  cv.cvtColor(rgb, dst, cv.COLOR_RGB2RGBA);
  s.free(rgb);
}

/**
 * An independent copy of a Mat (tracked by `s`).
 *
 * Don't use `mat.clone()` in this OpenCV.js build: it's Emscripten's handle
 * clone, a second JS handle to the same C++ Mat (same pixels), not
 * cv::Mat::clone. `copyTo` makes a real copy.
 */
export function copyMat(cv: OpenCV, src: Mat, s: Scope): Mat {
  const out = s.track(new cv.Mat());
  src.copyTo(out);
  return out;
}

/** Extracts one channel of a multi-channel Mat. */
export function channel(cv: OpenCV, src: Mat, index: number, s: Scope): Mat {
  const planes = s.track(new cv.MatVector());
  cv.split(src, planes);
  const plane = s.track(planes.get(index));
  const copy = copyMat(cv, plane, s);
  s.free(plane);
  s.free(planes);
  return copy;
}

/** Median of an 8-bit single-channel Mat, from its histogram. */
export function median8u(data: Uint8Array): number {
  const hist = new Uint32Array(256);
  for (const v of data) hist[v] = (hist[v] ?? 0) + 1;
  const half = data.length / 2;
  let acc = 0;
  for (let v = 0; v < 256; v++) {
    acc += hist[v] ?? 0;
    if (acc >= half) return v;
  }
  return 255;
}
