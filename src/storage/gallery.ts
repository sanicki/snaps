/** Saved scans: metadata + thumbnail in one database, full images in another. */
import { createStore, del, entries, get, set } from 'idb-keyval';
import { IMAGES_DB, IMAGES_STORE, META_DB, META_STORE, SOURCES_DB, SOURCES_STORE, type GalleryMeta, type PhotosCopy, type ScanSource } from './schema.ts';

const meta = createStore(META_DB, META_STORE);
const images = createStore(IMAGES_DB, IMAGES_STORE);
const sources = createStore(SOURCES_DB, SOURCES_STORE);

export interface SavedScan {
  readonly meta: GalleryMeta;
  readonly image: Blob;
  /** For re-editing; `meta.editable` says whether one is stored. */
  readonly source?: ScanSource;
}

export function newScanId(now = Date.now()): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${now.toString(36)}-${random}`;
}

/** Saves a new scan, or replaces the one with the same id. */
export async function saveScan(scan: SavedScan): Promise<void> {
  // Image and source first: a meta row must never point at missing data.
  if (scan.source) await set(scan.meta.id, scan.source, sources);
  await set(scan.meta.id, scan.image, images);
  await set(scan.meta.id, { ...scan.meta, editable: scan.source !== undefined }, meta);
  if (!scan.source) await del(scan.meta.id, sources);
}

/** Records that a copy of the scan was put in the device's photos or downloads. */
export async function markCopied(id: string, to: PhotosCopy['to'], now = Date.now()): Promise<GalleryMeta | undefined> {
  const current = await get<GalleryMeta>(id, meta);
  if (!current) return undefined;
  const updated: GalleryMeta = { ...current, copiedTo: { to, at: now } };
  await set(id, updated, meta);
  return updated;
}

export async function getScanMeta(id: string): Promise<GalleryMeta | undefined> {
  return get<GalleryMeta>(id, meta);
}

export async function loadScanSource(id: string): Promise<ScanSource | undefined> {
  const source = await get<ScanSource>(id, sources);
  return source?.version === 1 ? source : undefined;
}

/** All saved scans' metadata, newest first. */
export async function listScans(): Promise<GalleryMeta[]> {
  const rows = await entries<string, GalleryMeta>(meta);
  return rows.map(([, m]) => m).sort((a, b) => b.createdAt - a.createdAt);
}

export async function loadScanImage(id: string): Promise<Blob | undefined> {
  return get<Blob>(id, images);
}

/** Deletes a scan and returns it, so the deletion can be undone. */
export async function deleteScan(id: string): Promise<SavedScan | undefined> {
  const [m, image, source] = await Promise.all([get<GalleryMeta>(id, meta), get<Blob>(id, images), loadScanSource(id)]);
  await del(id, meta);
  await del(id, images);
  await del(id, sources);
  return m && image ? { meta: m, image, ...(source ? { source } : {}) } : undefined;
}

export interface StorageInfo {
  readonly usage: number | undefined;
  readonly quota: number | undefined;
  readonly persisted: boolean | undefined;
}

export async function storageInfo(): Promise<StorageInfo> {
  const storage = (navigator as Partial<Navigator>).storage;
  const [estimate, persisted] = await Promise.all([
    storage?.estimate ? storage.estimate().catch(() => undefined) : undefined,
    storage?.persisted ? storage.persisted().catch(() => undefined) : undefined,
  ]);
  return { usage: estimate?.usage, quota: estimate?.quota, persisted };
}

/** Asks the browser to keep this site's data (called after the first save). */
export async function requestPersistence(): Promise<boolean | undefined> {
  const storage = (navigator as Partial<Navigator>).storage;
  if (!storage?.persist) return undefined;
  try {
    if (await storage.persisted()) return true;
    return await storage.persist();
  } catch {
    return undefined;
  }
}
