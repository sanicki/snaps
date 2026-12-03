import { useCallback, useEffect, useRef, useState } from 'preact/hooks';
import { exportFileName, formatBytes, shareOrDownload } from '../gallery/export.ts';
import { encodeForPhotos, photosRoute, saveToPhotos, shareToPhotos, type PhotosOutcome } from '../gallery/photos.ts';
import { usePhotoFormat } from '../state/preferences.ts';
import { routeHref } from '../router.ts';
import { hasUnsavedScan, openSavedScan } from '../state/session.ts';
import { deleteScan, listScans, loadScanImage, markCopied, saveScan } from '../storage/gallery.ts';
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

/** Where the scan's copy is, in plain words. */
export function copyStatus(meta: Pick<GalleryMeta, 'copiedTo'>): string {
  switch (meta.copiedTo?.to) {
    case 'photos':
    case 'downloads':
      return 'Saved to device';
    default:
      return 'Not saved to device';
  }
}

function CopyStatus({ meta, id }: { readonly meta: GalleryMeta; readonly id?: string }) {
  const copied = meta.copiedTo !== undefined;
  return (
    <span id={id} class={copied ? 'copy-status copy-status--done label-medium' : 'copy-status label-medium'}>
      <Icon name={copied ? 'check' : 'info'} />
      {copyStatus(meta)}
    </span>
  );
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
        <ViewTitle focusOnMount={focusTitle}>My Scans</ViewTitle>
      </div>

      {unsaved && (
        <div class="card card-filled continue-card">
          <p class="body-medium">You have a scan in Review that isn't in My Scans yet.</p>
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
        <p class="body-medium on-surface-variant">
          Tap a scan to save, share, edit, or delete
        </p>
        <ul class="gallery-grid" aria-label={`${String(items.length)} saved ${items.length === 1 ? 'scan' : 'scans'}`}>
          {items.map((meta) => (
            <li key={meta.id}>
              <button
                type="button"
                class="gallery-item state-layer"
                data-testid="gallery-item"
                onClick={() => {
                  setSelected(meta);
                }}
                // Long-press opens the scan, with its own actions, instead of
                // the browser's image menu.
                onContextMenu={(e) => {
                  e.preventDefault();
                  setSelected(meta);
                }}
              >
                <img src={thumbs.get(meta.id)} alt="" class="gallery-item__thumb no-callout" draggable={false} />
                <span class="gallery-item__date label-medium">
                  <span class="visually-hidden">Scan from </span>
                  {dateFormat.format(meta.createdAt)}
                  <span class="visually-hidden">,</span>
                </span>
                <CopyStatus meta={meta} />
                <span class="visually-hidden">
                  , {String(meta.width)} by {String(meta.height)}
                </span>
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
        onCopied={(meta) => {
          setSelected(meta);
          void refresh();
        }}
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
  /** The scan's copy status changed. */
  readonly onCopied: (meta: GalleryMeta) => void;
}

/** A saved scan, full screen, with what can be done with it. */
function ScanDialog({ meta, onClose, onDelete, onEdit, onCopied }: ScanDialogProps) {
  const [url, setUrl] = useState<string | undefined>();
  // The image encoded for Save and Share, started as soon as it loads:
  // the share sheet on iOS needs it ready when the button is tapped.
  const encoded = useRef<{ promise: Promise<Blob>; value?: Blob } | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const format = usePhotoFormat();

  useEffect(() => {
    encoded.current = undefined;
    setUrl(undefined);
    if (!meta) return;
    let objectUrl: string | undefined;
    let cancelled = false;
    void loadScanImage(meta.id).then((blob) => {
      if (cancelled || !blob) return;
      const entry: { promise: Promise<Blob>; value?: Blob } = { promise: encodeForPhotos(blob, format) };
      entry.promise.then(
        (value) => {
          entry.value = value;
        },
        () => undefined,
      );
      encoded.current = entry;
      objectUrl = URL.createObjectURL(blob);
      setUrl(objectUrl);
    });
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // Only the scan matters here; meta changes when its status is updated.
  }, [meta?.id, format]);

  const fileName = (): string => exportFileName(new Date(meta?.createdAt ?? Date.now()), format);

  const record = async (outcome: PhotosOutcome): Promise<void> => {
    if (!meta) return;
    if (outcome === 'cancelled') {
      announce('Not saved');
      return;
    }
    const updated = await markCopied(meta.id, outcome === 'saved' ? 'photos' : 'downloads');
    announce(outcome === 'saved' ? 'Saved to device' : 'Saved to your Downloads folder');
    if (updated) onCopied(updated);
  };

  const saveCopy = (): void => {
    const entry = encoded.current;
    if (!entry || !meta || busy) return;
    setBusy(true);
    // No await before this: the save picker and the share sheet need the tap.
    const outcome =
      photosRoute() === 'share'
        ? entry.value
          ? shareToPhotos(entry.value, fileName())
          : entry.promise.then((blob) => shareToPhotos(blob, fileName()))
        : saveToPhotos(entry.promise, fileName(), format);
    void outcome
      .then(record)
      .catch((e: unknown) => {
        announce(`Saving failed: ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const share = (): void => {
    const entry = encoded.current;
    if (!entry || busy) return;
    setBusy(true);
    const sending = entry.value ? shareOrDownload(entry.value, fileName()) : entry.promise.then((b) => shareOrDownload(b, fileName()));
    void sending
      .then((outcome) => {
        if (outcome === 'downloaded') announce("Sharing isn't available here, so the scan was downloaded");
        else if (outcome === 'shared') announce('Shared');
      })
      .catch((e: unknown) => {
        announce(`Sharing failed: ${e instanceof Error ? e.message : String(e)}`);
      })
      .finally(() => {
        setBusy(false);
      });
  };

  return (
    <Dialog
      open={meta !== undefined}
      onClose={onClose}
      labelledBy="scan-dialog-title"
      describedBy="scan-dialog-status"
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
              <CopyStatus meta={meta} id="scan-dialog-status" />
            </div>
          </div>
          <div class="viewer__image">
            {url ? (
              <img
                src={url}
                alt={scanLabel(meta)}
                width={meta.width}
                height={meta.height}
                class="no-callout"
                draggable={false}
                onContextMenu={(e) => {
                  e.preventDefault();
                }}
              />
            ) : (
              <p class="body-medium on-surface-variant">Loading…</p>
            )}
          </div>
          <p class="viewer__details body-small on-surface-variant">
            {String(meta.width)}×{String(meta.height)} · {formatBytes(meta.bytes)} · {String(meta.frameCount)} frames
          </p>
          <div class="viewer__actions">
            <button type="button" class="tool-btn tool-btn--primary state-layer" aria-disabled={!url || busy} onClick={saveCopy}>
              <Icon name="download" />
              <span class="label-medium">Save</span>
            </button>
            <button type="button" class="tool-btn state-layer" aria-disabled={!url || busy} onClick={share}>
              <Icon name="share" />
              <span class="label-medium">Share</span>
            </button>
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
