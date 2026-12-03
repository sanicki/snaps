import type { Page } from '@playwright/test';

/** What the fake save picker was asked for and given. */
export interface PickedFile {
  readonly suggestedName: string;
  readonly startIn: string;
  readonly type: string;
  readonly size: number;
}

/**
 * Replaces the browser's save picker (a native dialog Playwright can't
 * click) with one that "saves" at once and records what was written.
 * `mode: 'none'` removes the picker, so saving falls back to a download.
 */
export async function fakeSavePicker(page: Page, mode: 'save' | 'cancel' | 'none' = 'save'): Promise<void> {
  await page.addInitScript((m: string) => {
    const w = window as unknown as Record<string, unknown>;
    const saved: unknown[] = [];
    w.__picked = saved;
    if (m === 'none') {
      delete w.showSaveFilePicker;
      return;
    }
    w.showSaveFilePicker = (options: { suggestedName: string; startIn: string }) => {
      if (m === 'cancel') return Promise.reject(new DOMException('The user aborted a request.', 'AbortError'));
      return Promise.resolve({
        createWritable: () =>
          Promise.resolve({
            write: (blob: Blob) => {
              saved.push({ suggestedName: options.suggestedName, startIn: options.startIn, type: blob.type, size: blob.size });
              return Promise.resolve();
            },
            close: () => Promise.resolve(),
          }),
      });
    };
  }, mode);
}

export function pickedFiles(page: Page): Promise<PickedFile[]> {
  return page.evaluate(() => (window as unknown as { __picked: PickedFile[] }).__picked);
}
