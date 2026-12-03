/**
 * Small per-device preferences kept in localStorage (safe to lose; reads and
 * writes never throw). Theme and the capture settings have their own keys
 * in theme-mode.ts and the capture controller.
 */
import { useEffect, useState } from 'preact/hooks';
import type { ExportFormat } from '../gallery/export.ts';

const FORMAT_KEY = 'download-format';
const listeners = new Set<(format: ExportFormat) => void>();

function storage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** The format for Download in the gallery; JPEG unless the user chose PNG. */
export function getDownloadFormat(): ExportFormat {
  try {
    return storage()?.getItem(FORMAT_KEY) === 'png' ? 'png' : 'jpeg';
  } catch {
    return 'jpeg';
  }
}

export function setDownloadFormat(format: ExportFormat): void {
  try {
    storage()?.setItem(FORMAT_KEY, format);
  } catch {
    // Unavailable storage: the choice lasts for this page only.
  }
  for (const l of listeners) l(format);
}

export function useDownloadFormat(): ExportFormat {
  const [format, setFormat] = useState(getDownloadFormat);
  useEffect(() => {
    listeners.add(setFormat);
    return () => {
      listeners.delete(setFormat);
    };
  }, []);
  return format;
}
