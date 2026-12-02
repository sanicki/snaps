import { describe, expect, it } from 'vitest';
import { brand } from '../config/brand.ts';
import { buildScheme, contrastRatio, hexToLch, toneColor, type ColorRole } from './palette.ts';

const SEEDS = [brand.seedColor, '#6750a4', '#b3261e', '#006e1c', '#7f7f7f', '#ffd400'];

// Text pairs need 4.5:1; UI graphics (outline, focus ring) need 3:1.
const TEXT_PAIRS: [ColorRole, ColorRole][] = [
  ['on-primary', 'primary'],
  ['on-primary-container', 'primary-container'],
  ['on-secondary', 'secondary'],
  ['on-secondary-container', 'secondary-container'],
  ['on-error', 'error'],
  ['on-error-container', 'error-container'],
  ['inverse-on-surface', 'inverse-surface'],
  ['primary', 'surface'],
  ['primary', 'surface-container'],
  ['error', 'surface'],
  ...(
    [
      'surface',
      'surface-container-lowest',
      'surface-container-low',
      'surface-container',
      'surface-container-high',
      'surface-container-highest',
    ] as const
  ).flatMap((bg): [ColorRole, ColorRole][] => [
    ['on-surface', bg],
    ['on-surface-variant', bg],
  ]),
];
const GRAPHIC_PAIRS: [ColorRole, ColorRole][] = [
  ['outline', 'surface'],
  ['outline', 'surface-container-high'],
  ['primary', 'surface-container-highest'],
];

describe('MD3 palette generation', () => {
  it('sets tone as CIELAB lightness', () => {
    for (const tone of [0, 10, 40, 80, 98, 100]) {
      expect(hexToLch(toneColor(280, 40, tone)).l).toBeCloseTo(tone, 0);
    }
  });

  for (const seed of SEEDS) {
    for (const mode of ['light', 'dark'] as const) {
      it(`meets WCAG contrast for seed ${seed} (${mode})`, () => {
        const scheme = buildScheme(seed, mode);
        for (const [fg, bg] of TEXT_PAIRS) {
          expect(contrastRatio(scheme[fg], scheme[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(4.5);
        }
        for (const [fg, bg] of GRAPHIC_PAIRS) {
          expect(contrastRatio(scheme[fg], scheme[bg]), `${fg} on ${bg}`).toBeGreaterThanOrEqual(3);
        }
      });
    }
  }
});
