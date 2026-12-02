/** Debug export: the scan's raw capture frames plus what the camera reported, as one ZIP. */
import { brand } from '../config/brand.ts';
import { downloadBlob, exportFileName } from '../gallery/export.ts';
import { getCaptureLog } from '../state/capture-log.ts';
import { getCvClient } from './cv-client.ts';
import { makeZip, type ZipEntry } from './zip.ts';

/** Builds and downloads the ZIP. Returns the number of frames, 0 if they're gone. */
export async function downloadRawFrames(): Promise<number> {
  const frames = await getCvClient().exportFrames();
  if (frames.length === 0) return 0;
  const entries: ZipEntry[] = [];
  for (const [i, f] of frames.entries()) {
    entries.push({ name: `frame-${String(i + 1)}.jpg`, data: new Uint8Array(await f.jpeg.arrayBuffer()) });
  }
  const info = {
    app: brand.name,
    exportedAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    devicePixelRatio: window.devicePixelRatio,
    screen: { width: screen.width, height: screen.height },
    frames: frames.map((f, i) => ({ file: `frame-${String(i + 1)}.jpg`, width: f.width, height: f.height })),
    capture: getCaptureLog(),
  };
  entries.push({ name: 'capture.json', data: new TextEncoder().encode(JSON.stringify(info, null, 2)) });
  const zip = new Blob([makeZip(entries)], { type: 'application/zip' });
  downloadBlob(zip, exportFileName(new Date(), 'png').replace(/\.png$/, '-raw-frames.zip'));
  return frames.length;
}
