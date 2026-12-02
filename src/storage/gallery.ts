/** Saved scans: metadata + thumbnail in one database, full images in another. */
import { createStore, del, entries, get, set } from 'idb-keyval';
import { IMAGES_DB, IMAGES_STORE, META_DB, META_STORE, type GalleryMeta } from './schema.ts';

const meta = createStore(META_DB, META_STORE);
const images = createStore(IMAGES_DB, IMAGES_STORE);

export interface SavedScan {
  readonly meta: GalleryMeta;
  readonly image: Blob;
}

export function newScanId(now = Date.now()): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `${now.toString(36)}-${random}`;
}

export async function saveScan(scan: SavedScan): Promise<void> {
  // Image first: a meta row must never point at a missing image.
  await set(scan.meta.id, scan.image, images);
  await set(scan.meta.id, scan.meta, meta);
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
  const [m, image] = await Promise.all([get<GalleryMeta>(id, meta), get<Blob>(id, images)]);
  await del(id, meta);
  await del(id, images);
  return m && image ? { meta: m, image } : undefined;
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
