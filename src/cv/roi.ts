/**
 * Cropping to the print before shrinking.
 *
 * Frames are scaled so the *print* (not the whole frame) gets the working-
 * resolution budget. If the print fills 60% of a 4032 px frame, scaling the
 * whole frame to 2400 px would leave the print ~1400 px wide; scaling so the
 * print's region is 2400 px keeps it near the camera's native resolution.
 */
import type { Quad } from './geometry.ts';

/** A rectangle; normalized (0..1) or in pixels depending on context. */
export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Never load frames larger than this (memory on phones). */
export const MAX_LOADED_EDGE = 4096;

/**
 * The region to process: the outline's bounding box grown by `margin` of its
 * size on each side (the outline came from a 640 px preview and the user can
 * still adjust corners outward), clamped to the frame. Normalized coordinates.
 */
export function regionForQuad(quad: Quad, margin = 0.12): Rect {
  const xs = quad.map((p) => p.x);
  const ys = quad.map((p) => p.y);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const w = Math.max(...xs) - x0;
  const h = Math.max(...ys) - y0;
  const left = Math.max(0, x0 - margin * w);
  const top = Math.max(0, y0 - margin * h);
  const right = Math.min(1, x0 + w + margin * w);
  const bottom = Math.min(1, y0 + h + margin * h);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

/**
 * Scale for loading frames of `width` × `height` so the region's long edge
 * fits `maxEdge`, never upscaling and never loading beyond MAX_LOADED_EDGE.
 */
export function loadScale(width: number, height: number, maxEdge: number, region?: Rect): number {
  const r = region ?? { x: 0, y: 0, width: 1, height: 1 };
  const regionEdge = Math.max(r.width * width, r.height * height);
  return Math.min(1, maxEdge / regionEdge, MAX_LOADED_EDGE / Math.max(width, height));
}

/** A normalized region in whole pixels of a `width` × `height` image. */
export function regionInPixels(region: Rect, width: number, height: number): Rect {
  const x = Math.max(0, Math.floor(region.x * width));
  const y = Math.max(0, Math.floor(region.y * height));
  const right = Math.min(width, Math.ceil((region.x + region.width) * width));
  const bottom = Math.min(height, Math.ceil((region.y + region.height) * height));
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) };
}

/** A pixel rectangle rounded to whole pixels and clamped inside a `width` × `height` image. */
export function clampRegion(r: Rect, width: number, height: number): Rect {
  const x = Math.min(width - 1, Math.max(0, Math.round(r.x)));
  const y = Math.min(height - 1, Math.max(0, Math.round(r.y)));
  const right = Math.min(width, Math.max(x + 1, Math.round(r.x + r.width)));
  const bottom = Math.min(height, Math.max(y + 1, Math.round(r.y + r.height)));
  return { x, y, width: right - x, height: bottom - y };
}
