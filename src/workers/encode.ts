import type { ImageFormat } from '../cv/protocol.ts';
import type { Mat } from '../cv/types.ts';

/** True when this worker can encode images itself. */
export function canEncodeInWorker(): boolean {
  return typeof OffscreenCanvas !== 'undefined' && 'convertToBlob' in OffscreenCanvas.prototype;
}

/** Copies an RGBA Mat out of the WASM heap (its data view is only valid until the next allocation). */
export function copyPixels(rgba: Mat): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(rgba.cols * rgba.rows * 4);
  out.set(rgba.data);
  return out;
}

/** Encodes RGBA pixels with OffscreenCanvas.convertToBlob. */
export async function encodeInWorker(
  pixels: Uint8ClampedArray<ArrayBuffer>,
  width: number,
  height: number,
  format: ImageFormat,
  quality?: number,
): Promise<Blob> {
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('2D OffscreenCanvas is unavailable');
  ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
  return canvas.convertToBlob(format === 'image/jpeg' ? { type: format, quality: quality ?? 0.92 } : { type: format });
}
