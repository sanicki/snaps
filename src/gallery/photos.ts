/**
 * Putting a scan in the device's photos. A web app can't write to the
 * camera roll itself, so each platform gets the closest route:
 *
 * - `picker`: the browser's save dialog (Chrome on Android and desktop),
 *   opened at the Pictures folder. One tap on Save, and the photo app lists
 *   the file.
 * - `share`: iPhone and iPad. Only the share sheet's "Save Image" reaches
 *   Photos, and the share sheet needs the image ready when it's tapped.
 * - `download`: everything else. The file goes to Downloads (Android's photo
 *   apps list that folder too).
 */
import { DEVICE_COPY_QUALITY, downloadBlob, encodeAs, isIOS, shareOrDownload, type ExportFormat } from './export.ts';

export type PhotosRoute = 'picker' | 'share' | 'download';

/** What the app knows happened: saved (to Photos), downloaded, or nothing. */
export type PhotosOutcome = 'saved' | 'downloaded' | 'cancelled';

interface SaveFilePickerOptions {
  readonly suggestedName?: string;
  readonly startIn?: 'pictures' | 'downloads' | 'documents' | 'desktop';
  readonly types?: readonly { readonly description: string; readonly accept: Record<string, readonly string[]> }[];
}

interface WritableFile {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
}

export interface SavePickerHandle {
  createWritable(): Promise<WritableFile>;
}

export interface PickerWindow {
  showSaveFilePicker?: (options: SaveFilePickerOptions) => Promise<SavePickerHandle>;
}

export function photosRoute(
  win: PickerWindow = window as unknown as PickerWindow,
  nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator,
): PhotosRoute {
  if (isIOS(nav)) return 'share';
  return typeof win.showSaveFilePicker === 'function' ? 'picker' : 'download';
}

/** The image as it's saved to Photos or sent: JPEG at 0.95, or the PNG. */
export function encodeForPhotos(blob: Blob, format: ExportFormat): Promise<Blob> {
  return encodeAs(blob, format, DEVICE_COPY_QUALITY);
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export interface SaveDeps {
  readonly win?: PickerWindow;
  readonly download?: (blob: Blob, fileName: string) => void;
}

/**
 * Saves to the device's photos with the save picker, or downloads where
 * there's no picker or it fails. Call it straight from a tap handler, before
 * any other `await`: the picker needs the tap. `image` can still be
 * rendering; the picker opens meanwhile.
 */
export async function saveToPhotos(
  image: Promise<Blob>,
  fileName: string,
  format: ExportFormat,
  { win = window as unknown as PickerWindow, download = downloadBlob }: SaveDeps = {},
): Promise<PhotosOutcome> {
  const picker = win.showSaveFilePicker;
  if (typeof picker === 'function') {
    let handle: SavePickerHandle | undefined;
    try {
      handle = await picker.call(win, {
        suggestedName: fileName,
        startIn: 'pictures',
        types: [
          format === 'png'
            ? { description: 'PNG image', accept: { 'image/png': ['.png'] } }
            : { description: 'JPEG image', accept: { 'image/jpeg': ['.jpg', '.jpeg'] } },
        ],
      });
    } catch (error) {
      if (isAbort(error)) {
        image.catch(() => undefined);
        return 'cancelled';
      }
      // Blocked or unsupported here: fall through to a download.
    }
    if (handle) {
      const blob = await image;
      try {
        const file = await handle.createWritable();
        await file.write(blob);
        await file.close();
        return 'saved';
      } catch {
        // Couldn't write where it was pointed: download instead.
      }
    }
  }
  download(await image, fileName);
  return 'downloaded';
}

/**
 * iPhone and iPad: opens the share sheet, where "Save Image" puts the photo
 * in Photos. Needs a tap of its own, with `image` already encoded.
 */
export async function shareToPhotos(image: Blob, fileName: string): Promise<PhotosOutcome> {
  const outcome = await shareOrDownload(image, fileName);
  return outcome === 'shared' ? 'saved' : outcome;
}
