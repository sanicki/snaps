/** Sharing and downloading scans. */
import { brand } from '../config/brand.ts';

export type ExportFormat = 'png' | 'jpeg';

const pad = (n: number): string => String(n).padStart(2, '0');

/** e.g. "snaps-20261202-143005.png" */
export function exportFileName(date: Date, format: ExportFormat): string {
  const stamp =
    `${String(date.getFullYear())}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
  const slug = brand.shortName.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  return `${slug}-${stamp}.${format === 'png' ? 'png' : 'jpg'}`;
}

export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes)) return 'unknown';
  if (bytes < 1024) return `${String(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i] ?? 'TB'}`;
}

/** Re-encodes an image blob as JPEG (quality 0.92) on the main thread. */
export async function toJpeg(blob: Blob, quality = 0.92): Promise<Blob> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D canvas is unavailable');
  // JPEG has no alpha: start from white rather than black.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (out) => {
        canvas.width = canvas.height = 1;
        if (out) resolve(out);
        else reject(new Error('JPEG encoding failed'));
      },
      'image/jpeg',
      quality,
    );
  });
}

export async function encodeAs(blob: Blob, format: ExportFormat, quality = 0.92): Promise<Blob> {
  return format === 'png' ? blob : toJpeg(blob, quality);
}

export function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.append(a);
  a.click();
  a.remove();
  // Give the browser time to start the download before revoking.
  setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 30_000);
}

export type ShareOutcome = 'shared' | 'downloaded' | 'cancelled';

/**
 * Shares the image through the system share sheet when files can be
 * shared; otherwise downloads it.
 */
export async function shareOrDownload(blob: Blob, fileName: string): Promise<ShareOutcome> {
  const file = new File([blob], fileName, { type: blob.type });
  const nav = navigator as Partial<Navigator>;
  if (nav.share && nav.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: brand.name });
      return 'shared';
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
      // Other failures (e.g. NotAllowedError without a gesture): download instead.
    }
  }
  downloadBlob(blob, fileName);
  return 'downloaded';
}

/**
 * True on iPhone and iPad (iPadOS reports itself as a Mac with touch). There,
 * a download goes to Files, and only the share sheet's "Save Image" puts a
 * photo in Photos.
 */
export function isIOS(nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.userAgent.includes('Macintosh') && nav.maxTouchPoints > 1);
}

/** Quality for the copy saved to the device's photos (a camera-roll JPEG). */
export const DEVICE_COPY_QUALITY = 0.95;
