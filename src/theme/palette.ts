/**
 * Material Design 3 color tokens generated from one seed color.
 *
 * MD3 defines a "tone" as CIELAB lightness (L*), and its contrast guarantees
 * come from tone differences alone. This module builds tonal palettes in
 * CIELAB LCh: hue and chroma come from the seed (fixed chroma for the
 * secondary/neutral palettes), and each tone sets L* exactly. Chroma is
 * reduced when needed to stay inside sRGB, which never changes L*, so
 * contrast between any two tones is the same as in the official HCT-based
 * generator. Hues differ slightly from HCT, which is only an aesthetic matter.
 */

export interface Lch {
  readonly l: number;
  readonly c: number;
  readonly h: number;
}

type Vec3 = readonly [number, number, number];

// D65 reference white.
const WHITE: Vec3 = [0.95047, 1, 1.08883];

export function hexToRgb(hex: string): Vec3 {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m?.[1]) throw new Error(`Invalid hex color: ${hex}`);
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex([r, g, b]: Vec3): string {
  const to = (v: number): string => Math.round(v).toString(16).padStart(2, '0');
  return `#${to(r)}${to(g)}${to(b)}`;
}

const toLinear = (v: number): number => {
  const s = v / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (v: number): number =>
  255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);

/** WCAG relative luminance of an sRGB color. */
export function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(toLinear) as unknown as Vec3;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG 2 contrast ratio between two colors (1 to 21). */
export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// CIELAB companding constants.
const EPS = 216 / 24389;
const KAPPA = 24389 / 27;

export function hexToLch(hex: string): Lch {
  const [r, g, b] = hexToRgb(hex).map(toLinear) as unknown as Vec3;
  const x = (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / WHITE[0];
  const y = (0.2126729 * r + 0.7151522 * g + 0.072175 * b) / WHITE[1];
  const z = (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / WHITE[2];
  const f = (t: number): number => (t > EPS ? Math.cbrt(t) : (KAPPA * t + 16) / 116);
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  const l = 116 * fy - 16;
  const a = 500 * (fx - fy);
  const bb = 200 * (fy - fz);
  const h = ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
  return { l, c: Math.hypot(a, bb), h };
}

/** Converts LCh to linear sRGB, or undefined if it falls outside the gamut. */
function lchToLinearRgb({ l, c, h }: Lch): Vec3 | undefined {
  const rad = (h * Math.PI) / 180;
  const fy = (l + 16) / 116;
  const fx = fy + (c * Math.cos(rad)) / 500;
  const fz = fy - (c * Math.sin(rad)) / 200;
  const inv = (t: number): number => (t ** 3 > EPS ? t ** 3 : (116 * t - 16) / KAPPA);
  const x = inv(fx) * WHITE[0];
  const y = (l > KAPPA * EPS ? fy ** 3 : l / KAPPA) * WHITE[1];
  const z = inv(fz) * WHITE[2];
  const rgb: Vec3 = [
    3.2404542 * x - 1.5371385 * y - 0.4985314 * z,
    -0.969266 * x + 1.8760108 * y + 0.041556 * z,
    0.0556434 * x - 0.2040259 * y + 1.0572252 * z,
  ];
  const tol = 1e-7;
  return rgb.every((v) => v >= -tol && v <= 1 + tol) ? rgb : undefined;
}

/**
 * Returns the sRGB color with lightness `tone` and the given hue, using the
 * requested chroma or the most chroma that fits in sRGB (binary search).
 */
export function toneColor(hue: number, chroma: number, tone: number): string {
  let lo = 0;
  let hi = chroma;
  let best = lchToLinearRgb({ l: tone, c: 0, h: hue }) ?? ([0, 0, 0] as Vec3);
  const exact = lchToLinearRgb({ l: tone, c: chroma, h: hue });
  if (exact) best = exact;
  else {
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      const rgb = lchToLinearRgb({ l: tone, c: mid, h: hue });
      if (rgb) {
        best = rgb;
        lo = mid;
      } else hi = mid;
    }
  }
  const clamp = (v: number): number => Math.min(255, Math.max(0, fromLinear(Math.min(1, Math.max(0, v)))));
  return rgbToHex(best.map(clamp) as unknown as Vec3);
}

export type PaletteName = 'primary' | 'secondary' | 'neutral' | 'neutralVariant' | 'error';

/** Hue and chroma of each tonal palette for a seed. */
export function paletteKeys(seed: string): Record<PaletteName, { hue: number; chroma: number }> {
  const s = hexToLch(seed);
  return {
    // Keep vivid seeds vivid; lift dull seeds so the primary still reads as a color.
    primary: { hue: s.h, chroma: Math.max(s.c, 40) },
    secondary: { hue: s.h, chroma: 16 },
    neutral: { hue: s.h, chroma: 4 },
    neutralVariant: { hue: s.h, chroma: 8 },
    error: { hue: 35, chroma: 75 },
  };
}

/** Token name → [palette, light tone, dark tone], following the MD3 baseline scheme. */
export const COLOR_ROLES = {
  primary: ['primary', 40, 80],
  'on-primary': ['primary', 100, 20],
  'primary-container': ['primary', 90, 30],
  'on-primary-container': ['primary', 10, 90],
  secondary: ['secondary', 40, 80],
  'on-secondary': ['secondary', 100, 20],
  'secondary-container': ['secondary', 90, 30],
  'on-secondary-container': ['secondary', 10, 90],
  surface: ['neutral', 98, 6],
  'surface-dim': ['neutral', 87, 6],
  'surface-bright': ['neutral', 98, 24],
  'surface-container-lowest': ['neutral', 100, 4],
  'surface-container-low': ['neutral', 96, 10],
  'surface-container': ['neutral', 94, 12],
  'surface-container-high': ['neutral', 92, 17],
  'surface-container-highest': ['neutral', 90, 22],
  'on-surface': ['neutral', 10, 90],
  'on-surface-variant': ['neutralVariant', 30, 80],
  'inverse-surface': ['neutral', 20, 90],
  'inverse-on-surface': ['neutral', 95, 20],
  'inverse-primary': ['primary', 80, 40],
  outline: ['neutralVariant', 50, 60],
  'outline-variant': ['neutralVariant', 80, 30],
  error: ['error', 40, 80],
  'on-error': ['error', 100, 20],
  'error-container': ['error', 90, 30],
  'on-error-container': ['error', 10, 90],
  scrim: ['neutral', 0, 0],
} as const satisfies Record<string, readonly [PaletteName, number, number]>;

export type ColorRole = keyof typeof COLOR_ROLES;
export type Scheme = Record<ColorRole, string>;

export function buildScheme(seed: string, mode: 'light' | 'dark'): Scheme {
  const keys = paletteKeys(seed);
  const scheme = {} as Record<ColorRole, string>;
  for (const [role, [palette, light, dark]] of Object.entries(COLOR_ROLES) as [
    ColorRole,
    (typeof COLOR_ROLES)[ColorRole],
  ][]) {
    const { hue, chroma } = keys[palette];
    scheme[role] = toneColor(hue, chroma, mode === 'light' ? light : dark);
  }
  return scheme;
}

function declarations(scheme: Scheme, indent: string): string {
  return Object.entries(scheme)
    .map(([role, value]) => `${indent}--md-sys-color-${role}: ${value};`)
    .join('\n');
}

/**
 * CSS for both schemes. The light scheme is the default; dark applies when
 * the OS prefers dark and the user hasn't forced light, or when forced dark
 * via `<html data-theme="dark">`.
 */
export function themeCss(seed: string): string {
  const light = buildScheme(seed, 'light');
  const dark = buildScheme(seed, 'dark');
  return `/* Generated from the brand seed color ${seed} by src/theme/palette.ts */
:root {
  color-scheme: light;
${declarations(light, '  ')}
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) {
    color-scheme: dark;
${declarations(dark, '    ')}
  }
}
:root[data-theme='dark'] {
  color-scheme: dark;
${declarations(dark, '  ')}
}
`;
}
