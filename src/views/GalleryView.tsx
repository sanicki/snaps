import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { downloadBlob, encodeAs, exportFileName, formatBytes, shareOrDownload, type ExportFormat } from '../gallery/export.ts';
import { useDownloadFormat } from '../state/preferences.ts';
import { routeHref } from '../router.ts';
import { hasUnsavedScan, openSavedScan } from '../state/session.ts';
import { deleteScan, listScans, loadScanImage, saveScan } from '../storage/gallery.ts';
import type { GalleryMeta } from '../storage/schema.ts';
import { announce } from '../ui/announcer.ts';
import { Dialog } from '../ui/Dialog.tsx';
import { Icon } from '../ui/Icon.tsx';
import { showSnackbar } from '../ui/snackbar.ts';
import { ViewTitle } from './ViewTitle.tsx';

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });

export function scanLabel(meta: GalleryMeta): string {
  return `Scan from ${dateFormat.format(meta.createdAt)}`;
}

/** Object URLs for thumbnails, revoked when the list changes or on unmount. */
function useThumbnailUrls(items: readonly GalleryMeta[]): ReadonlyMap<string, string> {
  const [urls, setUrls] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    const map = new Map(items.map((m) => [m.id, URL.createObjectURL(m.thumbnail)]));
    setUrls(map);
    return () => {
      for (const url of map.values()) URL.revokeObjectURL(url);
    };
  }, [items]);
  return urls;
}

export function GalleryView({ focusTitle }: { readonly focusTitle: boolean }) {
  const [items, setItems] = useState<GalleryMeta[] | undefined>();
  const [unsaved, setUnsaved] = useState(false);
  const [selected, setSelected] = useState<GalleryMeta | undefined>();
  const [confirming, setConfirming] = useState<GalleryMeta | undefined>();
  // A saved scan to open in Review once the user agrees to drop the unsaved one there.
  const [replacing, setReplacing] = useState<GalleryMeta | undefined>();
  const thumbs = useThumbnailUrls(items ?? []);

  const refresh = useCallback(async () => {
    const [list, hasUnsaved] = await Promise.all([listScans(), hasUnsavedScan()]);
    setItems(list);
    setUnsaved(hasUnsaved);
  }, []);

  useEffect(() => {
    refresh().catch(() => {
      setItems([]);
    });
  }, [refresh]);

  const remove = async (meta: GalleryMeta): Promise<void> => {
    setConfirming(undefined);
    setSelected(undefined);
    const removed = await deleteScan(meta.id);
    await refresh();
    showSnackbar('Scan deleted', {
      label: 'Undo',
      run: () => {
        if (!removed) return;
        void saveScan(removed)
          .then(refresh)
          .then(() => {
            announce('Scan restored');
          });
      },
    });
  };

  const openInReview = async (meta: GalleryMeta): Promise<void> => {
    setReplacing(undefined);
    setSelected(undefined);
    announce('Opening the scan for editing');
    if (await openSavedScan(meta.id)) location.hash = routeHref('review');
    else showSnackbar("This scan was saved before editing was possible, so it can't be adjusted.");
  };

  const edit = async (meta: GalleryMeta): Promise<void> => {
    if (await hasUnsavedScan()) setReplacing(meta);
    else await openInReview(meta);
  };

  return (
    <section class="view" aria-labelledby="gallery-title">
      <div id="gallery-title">
        <ViewTitle focusOnMount={focusTitle}>Gallery</ViewTitle>
      </div>

      {unsaved && (
        <div class="card card-filled continue-card">
          <p class="body-medium">You have a scan in Review that isn't saved yet.</p>
          <a class="btn btn-tonal state-layer" href={routeHref('review')}>
            <Icon name="cropRotate" />
            Continue
          </a>
        </div>
      )}

      {items === undefined ? (
        <p class="body-medium on-surface-variant">Loading scans…</p>
      ) : items.length === 0 ? (
        <div class="card card-outlined empty-state">
          <div class="empty-state__icon">
            <Icon name="photoLibrary" />
          </div>
          <h2 class="title-large">No scans yet</h2>
          <p class="body-medium on-surface-variant">Scans you save are kept on this device and appear here.</p>
          <a class="btn btn-tonal state-layer" href={routeHref('capture')}>
            <Icon name="photoCamera" />
            Scan a photo
          </a>
        </div>
      ) : (
        <>
        <p class="body-medium on-surface-variant">Tap a scan to edit, share or delete it.</p>
        <ul class="gallery-grid" aria-label={`${String(items.length)} saved ${items.length === 1 ? 'scan' : 'scans'}`}>
          {items.map((meta) => (
            <li key={meta.id}>
              <button
                type="button"
                class="gallery-item state-layer"
                aria-label={`${scanLabel(meta)}, ${String(meta.width)} by ${String(meta.height)}`}
                data-testid="gallery-item"
                onClick={() => {
                  setSelected(meta);
                }}
              >
                <img src={thumbs.get(meta.id)} alt="" class="gallery-item__thumb" />
                <span class="gallery-item__date label-medium">{dateFormat.format(meta.createdAt)}</span>
              </button>
            </li>
          ))}
        </ul>
        </>
      )}


      <ScanDialog
        meta={selected}
        onClose={() => {
          setSelected(undefined);
        }}
        onDelete={(meta) => {
          setConfirming(meta);
        }}
        onEdit={(meta) => void edit(meta)}
      />

      <Dialog
        open={replacing !== undefined}
        onClose={() => {
          setReplacing(undefined);
        }}
        labelledBy="confirm-replace-title"
        describedBy="confirm-replace-text"
        testId="confirm-replace"
      >
        <h2 id="confirm-replace-title" class="headline-small">
          Discard the unsaved scan?
        </h2>
        <p id="confirm-replace-text" class="body-medium on-surface-variant">
          Review has a scan you haven't saved. Editing this one replaces it.
        </p>
        <div class="dialog__actions">
          <button
            type="button"
            class="btn btn-text state-layer"
            onClick={() => {
              setReplacing(undefined);
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            class="btn btn-filled state-layer"
            onClick={() => {
              if (replacing) void openInReview(replacing);
            }}
          >
            Discard and edit
          </button>
        </div>
      </Dialog>

      <Dialog
        open={confirming !== undefined}
        onClose={() => {
          setConfirming(undefined);
        }}
        labelledBy="confirm-delete-title"
        describedBy="confirm-delete-text"
        testId="confirm-delete"
      >
        <h2 id="confirm-delete-title" class="headline-small">
          Delete this scan?
        </h2>
        <p id="confirm-delete-text" class="body-medium on-surface-variant">
          It will be removed from this device. You can undo right after.
        </p>
        <div class="dialog__actions">
          <button
            type="button"
            class="btn btn-text state-layer"
            onClick={() => {
              setConfirming(undefined);
            }}
          >
            Cancel
          </button>
          <button
            type="button"
            class="btn btn-filled btn-danger state-layer"
            onClick={() => {
              if (confirming) void remove(confirming);
            }}
          >
            <Icon name="delete" />
            Delete
          </button>
        </div>
      </Dialog>
    </section>
  );
}

interface ScanDialogProps {
  readonly meta: GalleryMeta | undefined;
  readonly onClose: () => void;
  readonly onDelete: (meta: GalleryMeta) => void;
  readonly onEdit: (meta: GalleryMeta) => void;
}

/** A saved scan with its export actions. */
function ScanDialog({ meta, onClose, onDelete, onEdit }: ScanDialogProps) {
  const [url, setUrl] = useState<string | undefined>();
  const image = useRef<Blob | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const format = useDownloadFormat();

  useEffect(() => {
    image.current = undefined;
    setUrl(undefined);
    if (!meta) return;
    let objectUrl: string | undefined;
    let cancelled = false;
    void loadScanImage(meta.id).then((blob) => {
      if (cancelled || !blob) return;
      image.current = blob;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [meta]);

  const exportAs = async (format: ExportFormat, share: boolean): Promise<void> => {
    const blob = image.current;
    if (!blob || !meta || busy) return;
    setBusy(true);
    try {
      const encoded = await encodeAs(blob, format);
      const name = exportFileName(new Date(meta.createdAt), format);
      if (share) {
        const outcome = await shareOrDownload(encoded, name);
        if (outcome === 'downloaded') announce(`Sharing isn't available here, so ${name} was downloaded`);
        else if (outcome === 'shared') announce('Shared');
      } else {
        downloadBlob(encoded, name);
        announce(`Downloading ${name}`);
      }
    } catch (e) {
      announce(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={meta !== undefined}
      onClose={onClose}
      labelledBy="scan-dialog-title"
      describedBy="scan-dialog-details"
      class="dialog--fullscreen"
      testId="scan-dialog"
    >
      {meta && (
        <>
          <div class="viewer__header">
            <button type="button" class="icon-btn state-layer" aria-label="Close" onClick={onClose}>
              <Icon name="arrowBack" />
            </button>
            <div class="viewer__title">
              <h2 id="scan-dialog-title" class="title-medium">
                {scanLabel(meta)}
              </h2>
              <p id="scan-dialog-details" class="body-small on-surface-variant">
                {String(meta.width)}×{String(meta.height)} · {formatBytes(meta.bytes)} · {String(meta.frameCount)} frames
              </p>
            </div>
          </div>
          <div class="viewer__image">
            {url ? (
              <img src={url} alt={scanLabel(meta)} width={meta.width} height={meta.height} />
            ) : (
              <p class="body-medium on-surface-variant">Loading…</p>
            )}
          </div>
          <div class="viewer__actions">
            {meta.editable === true && (
              <button
                type="button"
                class="tool-btn state-layer"
                onClick={() => {
                  onEdit(meta);
                }}
              >
                <Icon name="edit" />
                <span class="label-medium">Edit</span>
              </button>
            )}
            <button type="button" class="tool-btn state-layer" aria-disabled={!url || busy} onClick={() => void exportAs('png', true)}>
              <Icon name="share" />
              <span class="label-medium">Share</span>
            </button>
            <button
              type="button"
              class="tool-btn state-layer"
              aria-disabled={!url || busy}
              aria-label={`Download ${format === 'png' ? 'PNG' : 'JPEG'}`}
              onClick={() => void exportAs(format, false)}
            >
              <Icon name="download" />
              <span class="label-medium" aria-hidden="true">
                Download
              </span>
            </button>
            <button
              type="button"
              class="tool-btn tool-btn--danger state-layer"
              onClick={() => {
                onDelete(meta);
              }}
            >
              <Icon name="delete" />
              <span class="label-medium">Delete</span>
            </button>
          </div>
        </>
      )}
    </Dialog>
  );
}
