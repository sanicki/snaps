/**
 * Frames captured for one scan, held until processing. ImageBitmaps keep
 * the decoded pixels outside the WASM heap; each is drawn at working
 * resolution only when the pipeline asks for it, so at most one full frame
 * is in OpenCV memory at a time.
 */
import type { FrameInput, RawImage } from '../cv/protocol.ts';
import { fitScale } from '../cv/image.ts';
import { loadScale, regionInPixels, type Rect } from '../cv/roi.ts';
import type { FrameSource } from '../cv/pipeline.ts';
import type { Scope } from '../cv/scope.ts';
import type { Mat, OpenCV } from '../cv/types.ts';

export function isRawImage(frame: FrameInput): frame is RawImage {
  return 'data' in frame;
}

export function frameSize(frame: FrameInput): { width: number; height: number } {
  return { width: frame.width, height: frame.height };
}

/** Converts a frame to an RGBA Mat, scaled to fit `maxEdge` (tracked by `s`). */
export function frameToMat(cv: OpenCV, frame: FrameInput, maxEdge: number, s: Scope): Mat {
  const scale = fitScale(frame.width, frame.height, maxEdge);
  const width = Math.max(1, Math.round(frame.width * scale));
  const height = Math.max(1, Math.round(frame.height * scale));

  if (isRawImage(frame)) {
    const full = s.track(cv.matFromArray(frame.height, frame.width, cv.CV_8UC4, new Uint8Array(frame.data)));
    if (scale === 1) return full;
    const resized = s.track(new cv.Mat());
    cv.resize(full, resized, new cv.Size(width, height), 0, 0, cv.INTER_AREA);
    s.free(full);
    return resized;
  }

  // Let the browser scale the bitmap while drawing: it never puts the full
  // capture resolution into the WASM heap.
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D OffscreenCanvas is unavailable');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(frame, 0, 0, width, height);
  const { data } = ctx.getImageData(0, 0, width, height);
  return s.track(cv.matFromArray(height, width, cv.CV_8UC4, data));
}

export class FrameStore {
  private readonly frames: FrameInput[] = [];

  get count(): number {
    return this.frames.length;
  }

  add(frame: FrameInput): number {
    this.frames.push(frame);
    return this.frames.length;
  }

  /** The stored frames, in capture order (read-only). */
  all(): readonly FrameInput[] {
    return this.frames;
  }

  undo(): number {
    const frame = this.frames.pop();
    if (frame && !isRawImage(frame)) frame.close();
    return this.frames.length;
  }

  clear(): void {
    while (this.frames.length > 0) this.undo();
  }

  /**
   * A pipeline FrameSource that renders every frame at one size, chosen so
   * the region of frame 1 (normalized; default the whole frame) gets
   * `maxEdge` pixels on its long edge. Also returns the region in pixels of
   * the loaded frames.
   */
  source(cv: OpenCV, maxEdge: number, region?: Rect): { source: FrameSource; region: Rect | undefined; width: number; height: number } {
    const first = this.frames[0];
    if (!first) return { source: { count: 0, load: () => { throw new Error('No frames'); } }, region: undefined, width: 0, height: 0 };
    const { width, height } = frameSize(first);
    const scale = loadScale(width, height, maxEdge, region);
    const w = Math.round(width * scale);
    const h = Math.round(height * scale);
    // All frames are drawn to frame 1's size, even if a later one came in
    // at a different resolution.
    const loadEdge = Math.max(w, h);
    return {
      source: {
        count: this.frames.length,
        load: (index, s) => {
          const frame = this.frames[index];
          if (!frame) throw new Error(`No frame ${String(index)}`);
          const mat = frameToMat(cv, frame, loadEdge, s);
          if (mat.cols === w && mat.rows === h) return mat;
          const resized = s.track(new cv.Mat());
          cv.resize(mat, resized, new cv.Size(w, h), 0, 0, cv.INTER_AREA);
          s.free(mat);
          return resized;
        },
      },
      region: region ? regionInPixels(region, w, h) : undefined,
      width: w,
      height: h,
    };
  }
}
