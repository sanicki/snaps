/**
 * IndexedDB layout. idb-keyval keeps one object store per database, so each
 * kind of record gets its own database. Tests seed these directly, so the
 * names live here as the single source of truth.
 */
import type { Quad, Rotation, RejectedFrame } from '../cv/protocol.ts';

export const DRAFT_DB = 'snaps-draft';
export const DRAFT_STORE = 'draft';
export const DRAFT_KEY = 'current';

/** Metadata and thumbnails: small, read in bulk for the gallery grid. */
export const META_DB = 'snaps-gallery-meta';
export const META_STORE = 'meta';

/** Full-resolution images: large, read one at a time. */
export const IMAGES_DB = 'snaps-gallery-images';
export const IMAGES_STORE = 'images';

/** What Review needs to show a processed scan. */
export interface ScanInfo {
  /** Working resolution of the blend. */
  readonly width: number;
  readonly height: number;
  /** Detected (or full-frame) corners in working pixels. */
  readonly corners: Quad;
  readonly cornersDetected: boolean;
  readonly accepted: readonly number[];
  readonly rejected: readonly RejectedFrame[];
  /** Frames captured, including rejected ones. */
  readonly frameCount: number;
  readonly durationMs: number;
}

export interface Edits {
  readonly corners: Quad;
  readonly rotation: Rotation;
  readonly clahe: boolean;
  /** Auto levels; drafts saved before it existed read as on. */
  readonly autoLevels?: boolean;
}

/** The scan being reviewed, kept so a refresh on Review restores it. */
export interface DraftRecord {
  readonly version: 1;
  /** Blended image at working resolution (PNG). */
  readonly blended: Blob;
  /** Frame 1 at working resolution (PNG), for before/after. */
  readonly reference: Blob;
  readonly info: ScanInfo;
  readonly edits: Edits;
  readonly savedAt: number;
}

export interface GalleryMeta {
  readonly id: string;
  readonly createdAt: number;
  readonly width: number;
  readonly height: number;
  readonly frameCount: number;
  /** Size of the full image in bytes. */
  readonly bytes: number;
  readonly type: 'image/png';
  readonly thumbnail: Blob;
}
