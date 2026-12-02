/**
 * Single source of truth for branding. Renaming the app should only touch
 * this file: the web manifest, the document <title> and in-app strings are
 * all generated from it. Icon paths are relative to the deploy base path.
 */
export interface BrandIcon {
  readonly src: string;
  readonly sizes: string;
  readonly type: string;
  readonly purpose: 'any' | 'maskable';
}

export interface Brand {
  readonly name: string;
  readonly shortName: string;
  readonly description: string;
  /** Seed color for the Material Design 3 tonal palettes (hex, #rrggbb). */
  readonly seedColor: string;
  /** Path of the scalable favicon, relative to the base path. */
  readonly favicon: string;
  /** iOS home-screen icon (180x180 PNG), relative to the base path. */
  readonly appleTouchIcon: string;
  readonly icons: readonly BrandIcon[];
}

export const brand: Brand = {
  name: 'Snaps',
  shortName: 'Snaps',
  description: 'Scan printed photos without glare by blending shots from several angles.',
  seedColor: '#3f6fb5',
  favicon: 'icons/icon.svg',
  appleTouchIcon: 'icons/apple-touch-icon-180.png',
  icons: [
    { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: 'icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
  ],
};
