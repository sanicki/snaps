/**
 * Stage 4: glare removal by a soft minimum over aligned frames.
 *
 * Glare only adds light and moves between frames, so the darkest observed
 * value at each pixel is usually glare-free. A hard per-pixel minimum makes
 * visible seams wherever the chosen frame changes, because corresponding
 * pixels differ slightly in brightness between frames. Like PhotoScan, this
 * computes the *expected* minimum instead: each frame's color is weighted by
 * exp(-(Y - Ymin) / T), so frames close to the darkest one blend smoothly
 * (which also averages out noise) while glare, far brighter, gets ~0 weight.
 * Each frame's weight is also scaled by how far the pixel is from that
 * frame's warped boundary, so frame edges fade in instead of cutting in.
 *
 * Streaming: Ymin isn't known until every frame has been seen, so weights
 * are kept relative to the running minimum and rescaled when it drops (the
 * log-sum-exp trick). The result is exact and only per-pixel sums are held,
 * never the frame stack.
 */

/** Default temperature, in 8-bit luma levels. */
export const SOFTMIN_TEMPERATURE = 6;

/** Rec. 601 luma in integer math, as used for ranking. */
export function luma(r: number, g: number, b: number): number {
  return (77 * r + 150 * g + 29 * b) >> 8;
}

export class SoftMinAccumulator {
  readonly width: number;
  readonly height: number;
  /** exp(-d / T) for luma differences d = 0..255. */
  private readonly decay: Float32Array;
  /** Running minimum luma per pixel (255 + 1 = unset). */
  private readonly min: Uint16Array;
  /** Sum of weights per pixel, relative to the running minimum. */
  private readonly weight: Float32Array;
  /** Weighted color sums (RGB) per pixel. */
  private readonly color: Float32Array;

  constructor(width: number, height: number, temperature = SOFTMIN_TEMPERATURE) {
    if (!(temperature > 0)) throw new Error('temperature must be positive');
    this.width = width;
    this.height = height;
    this.decay = new Float32Array(256).map((_, d) => Math.exp(-d / temperature));
    const pixels = width * height;
    this.min = new Uint16Array(pixels).fill(256);
    this.weight = new Float32Array(pixels);
    this.color = new Float32Array(pixels * 3);
  }

  /**
   * Adds one aligned RGBA frame. `weights` (0..1 per pixel) is the frame's
   * confidence, e.g. 0 outside the warped frame and ramping up away from its
   * boundary; omit it for the reference frame (weight 1 everywhere).
   */
  add(rgba: Uint8Array, weights?: Float32Array): void {
    const pixels = this.width * this.height;
    if (rgba.length !== pixels * 4) throw new Error('Frame size does not match accumulator');
    if (weights && weights.length !== pixels) throw new Error('Weight size does not match accumulator');
    const { decay, min, weight, color } = this;
    for (let p = 0; p < pixels; p++) {
      const b = weights ? weights[p]! : 1;
      if (b <= 0) continue;
      const o = p * 4;
      const r = rgba[o]!;
      const g = rgba[o + 1]!;
      const bl = rgba[o + 2]!;
      const y = luma(r, g, bl);
      const m = min[p]!;
      const c = p * 3;
      let w: number;
      if (y < m) {
        // New darkest value: shrink what's accumulated so far relative to it.
        if (m <= 255) {
          const k = decay[m - y]!;
          weight[p]! *= k;
          color[c]! *= k;
          color[c + 1]! *= k;
          color[c + 2]! *= k;
        }
        min[p] = y;
        w = b;
      } else {
        w = b * decay[y - m]!;
      }
      weight[p]! += w;
      color[c]! += w * r;
      color[c + 1]! += w * g;
      color[c + 2]! += w * bl;
    }
  }

  /** Writes the blend as opaque RGBA (black where no frame contributed). */
  result(out: Uint8Array): void {
    const pixels = this.width * this.height;
    if (out.length !== pixels * 4) throw new Error('Output size does not match accumulator');
    const { weight, color } = this;
    for (let p = 0; p < pixels; p++) {
      const w = weight[p]!;
      const o = p * 4;
      const c = p * 3;
      if (w > 0) {
        out[o] = Math.round(color[c]! / w);
        out[o + 1] = Math.round(color[c + 1]! / w);
        out[o + 2] = Math.round(color[c + 2]! / w);
      } else {
        out[o] = out[o + 1] = out[o + 2] = 0;
      }
      out[o + 3] = 255;
    }
  }
}

/**
 * Per-pixel frame weights from a validity mask's distance transform:
 * 0 outside the warped frame, ramping linearly to 1 over `ramp` pixels from
 * its boundary. `distance` is cv.distanceTransform output (CV_32F).
 */
export function boundaryWeights(distance: Float32Array, ramp: number): Float32Array {
  const out = new Float32Array(distance.length);
  const inv = 1 / Math.max(1, ramp);
  for (let i = 0; i < distance.length; i++) out[i] = Math.min(1, distance[i]! * inv);
  return out;
}
