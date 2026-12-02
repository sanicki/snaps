/**
 * Corner smoothing and stability for the live overlay. Detection jitters by
 * a pixel or two between frames; an exponential moving average steadies the
 * drawn outline, and a short history tells when the print has held still.
 * All coordinates are normalized (0..1).
 */
import type { Point, Quad } from '../cv/geometry.ts';

export interface SmootherOptions {
  /** Weight of the newest detection (0..1). */
  readonly alpha: number;
  /** A corner jump larger than this (normalized) restarts smoothing. */
  readonly resetDistance: number;
  /** Consecutive misses before the quad is dropped. */
  readonly maxMisses: number;
}

const DEFAULTS: SmootherOptions = { alpha: 0.45, resetDistance: 0.12, maxMisses: 4 };

const dist = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);
const CORNERS = [0, 1, 2, 3] as const;

/** Largest distance between corresponding corners. */
function maxCornerDistance(a: Quad, b: Quad): number {
  return Math.max(...CORNERS.map((i) => dist(a[i], b[i])));
}

export class QuadSmoother {
  private current: Quad | undefined;
  private misses = 0;
  private readonly options: SmootherOptions;

  constructor(options: Partial<SmootherOptions> = {}) {
    this.options = { ...DEFAULTS, ...options };
  }

  get quad(): Quad | undefined {
    return this.current;
  }

  /** Feeds one detection result (undefined when nothing was found). */
  update(detected: Quad | undefined): Quad | undefined {
    if (!detected) {
      this.misses++;
      if (this.misses > this.options.maxMisses) this.current = undefined;
      return this.current;
    }
    this.misses = 0;
    const prev = this.current;
    if (!prev || maxCornerDistance(detected, prev) > this.options.resetDistance) {
      this.current = detected;
    } else {
      const a = this.options.alpha;
      const lerp = (from: Point, to: Point): Point => ({ x: from.x + a * (to.x - from.x), y: from.y + a * (to.y - from.y) });
      this.current = [lerp(prev[0], detected[0]), lerp(prev[1], detected[1]), lerp(prev[2], detected[2]), lerp(prev[3], detected[3])];
    }
    return this.current;
  }

  reset(): void {
    this.current = undefined;
    this.misses = 0;
  }
}

export interface StabilityOptions {
  /** How long the quad must hold still (ms). */
  readonly durationMs: number;
  /** Max corner movement within that window (normalized). */
  readonly tolerance: number;
}

/** Reports whether the quad stayed within `tolerance` for `durationMs`. */
export class StabilityTracker {
  private history: { t: number; quad: Quad }[] = [];
  private readonly options: StabilityOptions;

  constructor(options: Partial<StabilityOptions> = {}) {
    this.options = { durationMs: 500, tolerance: 0.015, ...options };
  }

  update(quad: Quad | undefined, now: number): boolean {
    if (!quad) {
      this.history = [];
      return false;
    }
    this.history.push({ t: now, quad });
    // Keep just enough history to cover the window.
    while ((this.history[1]?.t ?? Infinity) <= now - this.options.durationMs) this.history.shift();
    const first = this.history[0];
    if (!first || now - first.t < this.options.durationMs) return false;
    return this.history.every((h) => maxCornerDistance(h.quad, quad) <= this.options.tolerance);
  }

  reset(): void {
    this.history = [];
  }
}

export function quadCenter(quad: Quad): Point {
  return { x: quad.reduce((s, p) => s + p.x, 0) / 4, y: quad.reduce((s, p) => s + p.y, 0) / 4 };
}
