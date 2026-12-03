import { useEffect, useRef, useState } from 'preact/hooks';
import { frameQuad, type Quad } from '../cv/geometry.ts';
import type { Rotation } from '../cv/protocol.ts';
import { CvError, getCvClient, type RenderOptions, type RenderedImage } from '../lib/cv-client.ts';
import { CompareSlider } from '../review/CompareSlider.tsx';
import { CornerEditor } from '../review/CornerEditor.tsx';
import { routeHref } from '../router.ts';
import { currentSource, discardScan, markSaved, reloadIntoWorker, restoreDraft, updateEdits, useScanResult, type ScanResult } from '../state/session.ts';
import { getScanMeta, newScanId, requestPersistence, saveScan } from '../storage/gallery.ts';
import { DEVICE_COPY_QUALITY, downloadBlob, exportFileName, isIOS, shareOrDownload, toJpeg } from '../gallery/export.ts';
import type { Edits } from '../storage/schema.ts';
import { announce } from '../ui/announcer.ts';
import { Icon } from '../ui/Icon.tsx';
import { showSnackbar } from '../ui/snackbar.ts';
import { ViewTitle } from './ViewTitle.tsx';
import { DebugExport } from '../ui/DebugExport.tsx';
import { LOW_RESOLUTION_PIXELS } from '../camera/grab.ts';
import { getCaptureLog } from '../state/capture-log.ts';

// Sharp enough for phone screens (about 3 device pixels per CSS pixel).
const PREVIEW_EDGE = 1600;
const EDIT_DEBOUNCE_MS = 180;

/** "Frame 3 couldn't be aligned and was left out." */
export function rejectedNote(result: ScanResult): string | undefined {
  const names = result.info.rejected.map((r) => String(r.index + 1));
  const last = names.pop();
  if (last === undefined) return undefined;
  const list = names.length === 0 ? `Frame ${last}` : `Frames ${names.join(', ')} and ${last}`;
  return `${list} couldn't be aligned and ${names.length === 0 ? 'was' : 'were'} left out.`;
}

/** Renders through the worker, reloading the stored draft once if the worker lost the result. */
async function renderWithRecovery(options: RenderOptions): Promise<RenderedImage> {
  try {
    return await getCvClient().render(options);
  } catch (error) {
    if (error instanceof CvError && error.code === 'no-result' && (await reloadIntoWorker())) {
      return getCvClient().render(options);
    }
    throw error;
  }
}

/** An object URL that is revoked when replaced or unmounted. */
function useObjectUrl(): [string | undefined, (blob: Blob | undefined) => void] {
  const [url, setUrl] = useState<string | undefined>();
  const ref = useRef<string | undefined>(undefined);
  useEffect(
    () => () => {
      if (ref.current) URL.revokeObjectURL(ref.current);
    },
    [],
  );
  return [
    url,
    (blob) => {
      if (ref.current) URL.revokeObjectURL(ref.current);
      ref.current = blob ? URL.createObjectURL(blob) : undefined;
      setUrl(ref.current);
    },
  ];
}

export function ReviewView({ focusTitle }: { readonly focusTitle: boolean }) {
  const result = useScanResult();
  const [restoring, setRestoring] = useState(result === undefined);

  useEffect(() => {
    if (result) return;
    let cancelled = false;
    restoreDraft()
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setRestoring(false);
      });
    return () => {
      cancelled = true;
    };
  }, [result]);

  return (
    <section class="view view--review" aria-labelledby="review-title">
      <div id="review-title">
        <ViewTitle focusOnMount={focusTitle}>Review and adjust</ViewTitle>
      </div>
      {result ? (
        <ReviewEditor key={`${result.scanId ?? 'new'}-${String(result.info.durationMs)}-${String(result.info.width)}`} result={result} />
      ) : restoring ? (
        <p class="body-medium on-surface-variant">Restoring your scan…</p>
      ) : (
        <div class="card card-outlined empty-state">
          <div class="empty-state__icon">
            <Icon name="cropRotate" />
          </div>
          <h2 class="title-large">Nothing to review yet</h2>
          <p class="body-medium on-surface-variant">
            After you capture a photo from a few angles, you can fine-tune its corners, rotate it and
            compare it with the original here.
          </p>
          <a class="btn btn-filled state-layer" href={routeHref('capture')}>
            <Icon name="photoCamera" />
            Start a capture
          </a>
        </div>
      )}
    </section>
  );
}

function ReviewEditor({ result }: { readonly result: ScanResult }) {
  const { info } = result;
  const [edits, setEdits] = useState<Edits>(result.initialEdits);
  const [editUrl, setEditBlob] = useObjectUrl();
  const [beforeUrl, setBeforeBlob] = useObjectUrl();
  const [afterUrl, setAfterBlob] = useObjectUrl();
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number } | undefined>();
  const [updating, setUpdating] = useState(false);
  const [saving, setSaving] = useState(false);
  // The saved scan this is (reopened from the gallery, or saved once already):
  // saving again updates it.
  const [savedId, setSavedId] = useState(result.scanId);
  const [error, setError] = useState<string | undefined>();
  const generation = useRef(0);

  // The full frame for the corner editor, once per scan.
  useEffect(() => {
    let cancelled = false;
    renderWithRecovery({
      source: 'result',
      corners: frameQuad(info.width, info.height),
      rotation: 0,
      clahe: false,
      format: 'image/jpeg',
      quality: 0.9,
      maxEdge: PREVIEW_EDGE,
    })
      .then((image) => {
        if (!cancelled) setEditBlob(image.blob);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [info]);

  // Stage 5 (and CLAHE) re-runs on the cached blend whenever the edits change.
  useEffect(() => {
    const id = ++generation.current;
    setUpdating(true);
    const timer = setTimeout(() => {
      const common = { corners: edits.corners, rotation: edits.rotation, format: 'image/jpeg' as const, quality: 0.9, maxEdge: PREVIEW_EDGE };
      (async () => {
        const after = await renderWithRecovery({ ...common, source: 'result', clahe: edits.clahe, autoLevels: edits.autoLevels ?? true });
        const before = await renderWithRecovery({ ...common, source: 'reference', clahe: false });
        if (id !== generation.current) return;
        setAfterBlob(after.blob);
        setBeforeBlob(before.blob);
        setPreviewSize({ width: after.width, height: after.height });
        setUpdating(false);
      })().catch((e: unknown) => {
        if (id === generation.current) {
          setError(e instanceof Error ? e.message : String(e));
          setUpdating(false);
        }
      });
    }, EDIT_DEBOUNCE_MS);
    updateEdits(edits);
    return () => {
      clearTimeout(timer);
    };
  }, [edits]);

  const rotate = (by: 90 | -90): void => {
    const rotation = (((edits.rotation + by) % 360) + 360) % 360 as Rotation;
    setEdits({ ...edits, rotation });
    announce(`Rotated to ${String(rotation)} degrees`);
  };

  const save = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    announce(savedId ? 'Saving changes' : 'Saving to gallery');
    try {
      const base = {
        source: 'result' as const,
        corners: edits.corners,
        rotation: edits.rotation,
        clahe: edits.clahe,
        autoLevels: edits.autoLevels ?? true,
      };
      const full = await renderWithRecovery({ ...base, format: 'image/png' });
      const thumb = await renderWithRecovery({ ...base, format: 'image/jpeg', quality: 0.8, maxEdge: 360 });
      const existing = savedId ? await getScanMeta(savedId) : undefined;
      const id = existing?.id ?? newScanId();
      const source = await currentSource(edits);
      await saveScan({
        ...(source ? { source } : {}),
        meta: {
          id,
          createdAt: existing?.createdAt ?? Date.now(),
          width: full.width,
          height: full.height,
          frameCount: info.accepted.length,
          bytes: full.blob.size,
          type: 'image/png',
          thumbnail: thumb.blob,
        },
        image: full.blob,
      });
      void requestPersistence();
      markSaved(id);
      setSavedId(id);
      const savedText = existing ? 'Changes saved' : 'Saved to gallery';
      // Also put a copy where the phone's photos are. A web app can't write
      // to the camera roll itself: on Android a downloaded image shows up in
      // the gallery (Downloads); on iOS only the share sheet's "Save Image"
      // reaches Photos, and it needs a fresh tap, so it's offered instead.
      const fileName = exportFileName(new Date(), 'jpeg');
      const copy = await toJpeg(full.blob, DEVICE_COPY_QUALITY);
      if (isIOS()) {
        showSnackbar(savedText, {
          label: 'Save to Photos',
          run: () => {
            void shareOrDownload(copy, fileName);
          },
        });
      } else {
        downloadBlob(copy, fileName);
        showSnackbar(`${savedText} and to your photos (Downloads)`, {
          label: 'View',
          run: () => {
            location.hash = routeHref('gallery');
          },
        });
      }
    } catch (e) {
      const message = `Saving failed: ${e instanceof Error ? e.message : String(e)}`;
      setError(message);
      announce(message);
    } finally {
      setSaving(false);
    }
  };

  const note = rejectedNote(result);
  const firstFrame = getCaptureLog().frames[0];
  // The capture log describes the latest capture, not a reopened saved scan.
  const lowResolution = result.scanId === undefined && firstFrame !== undefined && firstFrame.width * firstFrame.height < LOW_RESOLUTION_PIXELS;
  return (
    <>
      {lowResolution && (
        <p class="card card-filled body-medium" data-testid="low-resolution">
          This browser captured only {String(firstFrame.width)}×{String(firstFrame.height)} (
          {(firstFrame.width * firstFrame.height / 1e6).toFixed(1)} MP
          {firstFrame.method === 'video-frame' ? ' video frames' : ''}), so the scan will be soft. Chrome on
          Android can take full-resolution photos.
        </p>
      )}
      {note && (
        <p class="card card-filled body-medium" data-testid="rejected-note">
          {note}
        </p>
      )}
      {!info.cornersDetected && (
        <p class="card card-filled body-medium">
          The photo's edges weren't found automatically. Drag the corners onto them.
        </p>
      )}
      {error && (
        <p class="card card-filled body-medium" role="alert">
          {error}
        </p>
      )}

      <div class="review-layout">
        <section class="review-panel" aria-labelledby="corners-title">
          <h2 id="corners-title" class="title-medium">
            Corners
          </h2>
          {editUrl ? (
            <CornerEditor
              imageUrl={editUrl}
              width={info.width}
              height={info.height}
              corners={edits.corners}
              onChange={(corners: Quad) => {
                setEdits((e) => ({ ...e, corners }));
              }}
            />
          ) : (
            <p class="body-medium on-surface-variant">Preparing…</p>
          )}
        </section>

        <section class="review-panel" aria-labelledby="compare-title" aria-busy={updating}>
          <h2 id="compare-title" class="title-medium">
            Result
          </h2>
          {beforeUrl && afterUrl && previewSize ? (
            <CompareSlider beforeUrl={beforeUrl} afterUrl={afterUrl} width={previewSize.width} height={previewSize.height} />
          ) : (
            <p class="body-medium on-surface-variant">Preparing preview…</p>
          )}
          <p class="body-small on-surface-variant">
            Blended from {String(info.accepted.length)} of {String(info.frameCount)} frames at {String(info.width)}×
            {String(info.height)}
            {updating ? ' · Updating…' : ''}
          </p>
        </section>
      </div>

      <div class="review-toolbar" role="group" aria-label="Adjust and save">
        <button type="button" class="btn btn-tonal state-layer" onClick={() => {
          rotate(-90);
        }}>
          <Icon name="rotateLeft" />
          Rotate left
        </button>
        <button type="button" class="btn btn-tonal state-layer" onClick={() => {
          rotate(90);
        }}>
          <Icon name="rotateRight" />
          Rotate right
        </button>
        <button
          type="button"
          role="switch"
          class="switch state-layer"
          aria-checked={edits.autoLevels ?? true}
          onClick={() => {
            const on = !(edits.autoLevels ?? true);
            setEdits({ ...edits, autoLevels: on });
            announce(on ? 'Auto levels on' : 'Auto levels off');
          }}
        >
          <span class="switch__track" aria-hidden="true">
            <span class="switch__thumb" />
          </span>
          <span class="label-large">Auto levels</span>
        </button>
        <button
          type="button"
          role="switch"
          class="switch state-layer"
          aria-checked={edits.clahe}
          onClick={() => {
            setEdits({ ...edits, clahe: !edits.clahe });
            announce(edits.clahe ? 'Contrast enhancement off' : 'Contrast enhancement on');
          }}
        >
          <span class="switch__track" aria-hidden="true">
            <span class="switch__thumb" />
          </span>
          <span class="label-large">Enhance contrast</span>
        </button>
      </div>
      <DebugExport />
      <div class="review-actions">
        <button
          type="button"
          class="btn btn-outlined state-layer"
          onClick={() => {
            // A saved scan is kept: closing only leaves the editor.
            void discardScan().then(() => {
              announce(savedId ? 'Closed' : 'Scan discarded');
            });
            location.hash = routeHref(result.scanId ? 'gallery' : 'capture');
          }}
        >
          <Icon name={result.scanId ? 'close' : 'refresh'} />
          {result.scanId ? 'Close' : 'Retake'}
        </button>
        <button
          type="button"
          class="btn btn-filled state-layer"
          aria-disabled={saving}
          onClick={() => void save()}
        >
          <Icon name="save" />
          {saving ? 'Saving…' : savedId ? 'Save changes' : 'Save to gallery'}
        </button>
      </div>
    </>
  );
}
