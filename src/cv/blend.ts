/**
 * Stage 4: glare removal by a per-pixel low percentile across aligned frames.
 *
 * Glare only ever adds light, and it moves between frames, so for each pixel
 * the frames ranked by luminance put glare at the top. Taking the 25th
 * percentile (not the minimum) also rejects dark outliers such as slight
 * misalignment at edges or a shadow in one frame. The RGB value is copied
 * whole from the chosen frame so colors are never mixed across frames.
 *
 * OpenCV.js has no stack percentile, and holding every aligned frame would
 * cost N full-resolution images, so this is a streaming pass over typed
 * arrays: each pixel keeps only its K lowest candidates (K = 2 for 5 frames).
 */

/** Rank (0-based, ascending luminance) of the 25th percentile among n values. */
export function percentileRank(n: number): number {
  return n <= 0 ? 0 : Math.round(0.25 * (n - 1));
}

export class PercentileAccumulator {
  readonly width: number;
  readonly height: number;
  /** Candidates kept per pixel. */
  readonly keep: number;
  private readonly lum: Uint8Array;
  private readonly rgb: Uint8Array;
  private readonly count: Uint8Array;

  /** `maxFrames` bounds how many lowest candidates must be kept per pixel. */
  constructor(width: number, height: number, maxFrames: number) {
    if (maxFrames < 1 || maxFrames > 255) throw new Error('maxFrames must be 1..255');
    this.width = width;
    this.height = height;
    this.keep = percentileRank(maxFrames) + 1;
    const pixels = width * height;
    this.lum = new Uint8Array(pixels * this.keep);
    this.rgb = new Uint8Array(pixels * this.keep * 3);
    this.count = new Uint8Array(pixels);
  }

  /**
   * Adds one aligned RGBA frame. `valid` (one byte per pixel, nonzero =
   * valid) excludes the black borders from warping; omit it for the
   * reference frame, which is valid everywhere.
   */
  add(rgba: Uint8Array, valid?: Uint8Array): void {
    const pixels = this.width * this.height;
    if (rgba.length !== pixels * 4) throw new Error('Frame size does not match accumulator');
    if (valid && valid.length !== pixels) throw new Error('Mask size does not match accumulator');
    const { keep, lum, rgb, count } = this;
    for (let p = 0; p < pixels; p++) {
      if (valid?.[p] === 0) continue;
      const o = p * 4;
      const r = rgba[o]!;
      const g = rgba[o + 1]!;
      const b = rgba[o + 2]!;
      // Rec. 601 luma in integer math.
      const y = (77 * r + 150 * g + 29 * b) >> 8;
      const n = count[p]!;
      const base = p * keep;
      // Insertion into the sorted list of the K lowest candidates.
      let slot = Math.min(n, keep);
      while (slot > 0 && lum[base + slot - 1]! > y) slot--;
      if (slot < keep) {
        const last = Math.min(n, keep - 1);
        for (let k = last; k > slot; k--) {
          lum[base + k] = lum[base + k - 1]!;
          const to = (base + k) * 3;
          const from = to - 3;
          rgb[to] = rgb[from]!;
          rgb[to + 1] = rgb[from + 1]!;
          rgb[to + 2] = rgb[from + 2]!;
        }
        lum[base + slot] = y;
        const t = (base + slot) * 3;
        rgb[t] = r;
        rgb[t + 1] = g;
        rgb[t + 2] = b;
      }
      if (n < 255) count[p] = n + 1;
    }
  }

  /** Writes the blended result as opaque RGBA (black where no frame was valid). */
  result(out: Uint8Array): void {
    const pixels = this.width * this.height;
    if (out.length !== pixels * 4) throw new Error('Output size does not match accumulator');
    const { keep, rgb, count } = this;
    for (let p = 0; p < pixels; p++) {
      const n = count[p]!;
      const o = p * 4;
      if (n === 0) {
        out[o] = 0;
        out[o + 1] = 0;
        out[o + 2] = 0;
      } else {
        const t = (p * keep + Math.min(percentileRank(n), keep - 1)) * 3;
        out[o] = rgb[t]!;
        out[o + 1] = rgb[t + 1]!;
        out[o + 2] = rgb[t + 2]!;
      }
      out[o + 3] = 255;
    }
  }
}
