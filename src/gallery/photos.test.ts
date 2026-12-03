import { describe, expect, it, vi } from 'vitest';
import { photosRoute, saveToPhotos, type PickerWindow, type SavePickerHandle } from './photos.ts';

const android = { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7)', maxTouchPoints: 5 };
const iphone = { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5 };

function fakeHandle(written: Blob[], failWrite = false): SavePickerHandle {
  return {
    createWritable: () =>
      Promise.resolve({
        write: (b: Blob) => (failWrite ? Promise.reject(new Error('disk full')) : (written.push(b), Promise.resolve())),
        close: () => Promise.resolve(),
      }),
  };
}

describe('photosRoute', () => {
  it('uses the share sheet on iOS, the save picker where it exists, else a download', () => {
    const picker: PickerWindow = { showSaveFilePicker: () => Promise.reject(new Error('unused')) };
    expect(photosRoute(picker, iphone)).toBe('share');
    expect(photosRoute(picker, android)).toBe('picker');
    expect(photosRoute({}, android)).toBe('download');
  });
});

describe('saveToPhotos', () => {
  const image = new Blob(['jpeg'], { type: 'image/jpeg' });

  it('opens the picker at Pictures, before the image is ready, and writes it there', async () => {
    const written: Blob[] = [];
    let resolveImage: (b: Blob) => void = () => undefined;
    const pending = new Promise<Blob>((r) => {
      resolveImage = r;
    });
    const showSaveFilePicker = vi.fn(() => Promise.resolve(fakeHandle(written)));
    const download = vi.fn();
    const outcome = saveToPhotos(pending, 'snaps-1.jpg', 'jpeg', { win: { showSaveFilePicker }, download });
    // Called synchronously: the picker needs the tap that started the save.
    expect(showSaveFilePicker).toHaveBeenCalledWith(
      expect.objectContaining({ suggestedName: 'snaps-1.jpg', startIn: 'pictures' }),
    );
    resolveImage(image);
    expect(await outcome).toBe('saved');
    expect(written).toEqual([image]);
    expect(download).not.toHaveBeenCalled();
  });

  it('reports a cancelled picker without downloading', async () => {
    const download = vi.fn();
    const win: PickerWindow = { showSaveFilePicker: () => Promise.reject(new DOMException('cancelled', 'AbortError')) };
    expect(await saveToPhotos(Promise.resolve(image), 'a.jpg', 'jpeg', { win, download })).toBe('cancelled');
    expect(download).not.toHaveBeenCalled();
  });

  it('downloads when the picker is blocked, missing or the write fails', async () => {
    for (const win of [
      { showSaveFilePicker: () => Promise.reject(new DOMException('no gesture', 'SecurityError')) },
      {},
      { showSaveFilePicker: () => Promise.resolve(fakeHandle([], true)) },
    ] satisfies PickerWindow[]) {
      const download = vi.fn();
      expect(await saveToPhotos(Promise.resolve(image), 'a.jpg', 'jpeg', { win, download })).toBe('downloaded');
      expect(download).toHaveBeenCalledWith(image, 'a.jpg');
    }
  });
});
