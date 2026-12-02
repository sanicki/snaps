import type { Page } from '@playwright/test';
import {
  DRAFT_DB,
  DRAFT_KEY,
  DRAFT_STORE,
  IMAGES_DB,
  IMAGES_STORE,
  META_DB,
  META_STORE,
} from '../src/storage/schema.ts';

export interface SeedOptions {
  /** Store a draft so Review opens with a scan. */
  readonly draft?: boolean;
  /** Number of saved gallery scans. */
  readonly gallery?: number;
}

/**
 * Seeds IndexedDB the way the app stores scans (idb-keyval: one object store
 * per database, value under a key), using images drawn in the page. Lets
 * Review and Gallery be audited without running the camera or pipeline.
 * Call after a first navigation (to be on the app's origin), then reload.
 */
export async function seedScans(page: Page, options: SeedOptions): Promise<void> {
  await page.evaluate(
    async ({ options, names }) => {
      const W = 800;
      const H = 600;
      async function picture(glare: boolean, w = W, h = H): Promise<Blob> {
        const c = new OffscreenCanvas(w, h);
        const g = c.getContext('2d');
        if (!g) throw new Error('no 2d context');
        g.fillStyle = '#3a3c40';
        g.fillRect(0, 0, w, h);
        g.save();
        g.scale(w / W, h / H);
        g.fillStyle = '#efefef';
        g.fillRect(140, 100, 520, 400);
        let seed = 5;
        const r = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
        for (let i = 0; i < 120; i++) {
          g.fillStyle = `hsl(${String(r() * 360)} 60% ${String(30 + r() * 40)}%)`;
          g.fillRect(160 + r() * 460, 120 + r() * 340, 10 + r() * 40, 10 + r() * 30);
        }
        if (glare) {
          const grad = g.createRadialGradient(420, 260, 0, 420, 260, 90);
          grad.addColorStop(0, 'rgba(255,255,255,1)');
          grad.addColorStop(1, 'rgba(255,255,255,0)');
          g.fillStyle = grad;
          g.fillRect(0, 0, W, H);
        }
        g.restore();
        return c.convertToBlob({ type: 'image/png' });
      }

      function put(db: string, store: string, key: string, value: unknown): Promise<void> {
        return new Promise((resolve, reject) => {
          const req = indexedDB.open(db);
          req.onupgradeneeded = () => {
            if (!req.result.objectStoreNames.contains(store)) req.result.createObjectStore(store);
          };
          req.onerror = () => {
            reject(req.error ?? new Error('open failed'));
          };
          req.onsuccess = () => {
            const tx = req.result.transaction(store, 'readwrite');
            tx.objectStore(store).put(value, key);
            tx.oncomplete = () => {
              req.result.close();
              resolve();
            };
            tx.onerror = () => {
              reject(tx.error ?? new Error('put failed'));
            };
          };
        });
      }

      const corners = [
        { x: 140, y: 100 },
        { x: 660, y: 100 },
        { x: 660, y: 500 },
        { x: 140, y: 500 },
      ];
      if (options.draft) {
        await put(names.DRAFT_DB, names.DRAFT_STORE, names.DRAFT_KEY, {
          version: 1,
          blended: await picture(false),
          reference: await picture(true),
          info: {
            width: W,
            height: H,
            corners,
            cornersDetected: true,
            accepted: [0, 1, 2, 4],
            rejected: [{ index: 3, reason: 'too-few-inliers' }],
            frameCount: 5,
            durationMs: 1234,
          },
          edits: { corners, rotation: 0, clahe: false },
          savedAt: Date.now(),
        });
      }
      for (let i = 0; i < (options.gallery ?? 0); i++) {
        const id = `seed-${String(i)}`;
        const image = await picture(false, 520, 400);
        await put(names.IMAGES_DB, names.IMAGES_STORE, id, image);
        await put(names.META_DB, names.META_STORE, id, {
          id,
          createdAt: Date.UTC(2026, 10, 20 + i, 15, 30),
          width: 520,
          height: 400,
          frameCount: 5,
          bytes: image.size,
          type: 'image/png',
          thumbnail: await picture(false, 180, 140),
        });
      }
    },
    {
      options,
      names: { DRAFT_DB, DRAFT_KEY, DRAFT_STORE, IMAGES_DB, IMAGES_STORE, META_DB, META_STORE },
    },
  );
}
