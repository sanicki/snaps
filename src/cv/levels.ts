/**
 * Auto levels: stretches the scan so its darkest and brightest tones reach
 * near black and white, like a camera app's (and PhotoScan's) tone mapping.
 * Measured on the cropped print only, so the table around it doesn't count.
 * The same linear map is applied to R, G and B, so colors keep their
 * balance. The stretch is limited (never compressing, at most 2× gain) so
 * a genuinely dark or low-key photo stays dark.
 */
import { luma } from './softmin.ts';

export interface Levels {
  readonly black: number;
  readonly white: number;
}

const MAX_GAIN = 2;

/** Black and white points from luma percentiles (0.5% and 99.5% by default). */
export function measureLevels(rgba: Uint8Array, low = 0.005, high = 0.995): Levels {
  const hist = new Uint32Array(256);
  let n = 0;
  for (let o = 0; o < rgba.length; o += 4) {
    hist[luma(rgba[o]!, rgba[o + 1]!, rgba[o + 2]!)]!++;
    n++;
  }
  const at = (q: number): number => {
    const target = q * n;
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v]!;
      if (acc >= target) return v;
    }
    return 255;
  };
  return { black: at(low), white: at(high) };
}

/** The map actually used: a limited stretch of the measured levels. */
export function limitLevels({ black, white }: Levels): Levels {
  const b = Math.min(black, 60);
  let w = Math.max(white, 120);
  if (w <= b) return { black: 0, white: 255 };
  // Cap the gain: keep the black point (lifted blacks are haze) and hold
  // the white point back instead.
  const minSpan = 255 / MAX_GAIN;
  if (w - b < minSpan) w = Math.min(255, b + minSpan);
  return { black: b, white: w };
}

/** Applies a levels stretch in place. */
export function applyLevels(rgba: Uint8Array, levels: Levels): void {
  const { black, white } = limitLevels(levels);
  if (black <= 0 && white >= 255) return;
  const scale = 255 / (white - black);
  const lut = new Uint8Array(256);
  for (let v = 0; v < 256; v++) lut[v] = Math.max(0, Math.min(255, Math.round((v - black) * scale)));
  for (let o = 0; o < rgba.length; o += 4) {
    rgba[o] = lut[rgba[o]!]!;
    rgba[o + 1] = lut[rgba[o + 1]!]!;
    rgba[o + 2] = lut[rgba[o + 2]!]!;
  }
}
