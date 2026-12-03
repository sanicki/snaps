import { useEffect, useRef, useState } from 'preact/hooks';
import { frameQuad, type Quad } from '../cv/geometry.ts';
import type { Rotation } from '../cv/protocol.ts';
import { CvError, getCvClient, type RenderOptions, type RenderedImage } from '../lib/cv-client.ts';
import { CornerEditor } from '../review/CornerEditor.tsx';
import { routeHref } from '../router.ts';
import { currentSource, discardScan, markSaved, reloadIntoWorker, restoreDraft, updateEdits, useScanResult, type ScanResult } from '../state/session.ts';
import { getScanMeta, markCopied, newScanId, requestPersistence, saveScan } from '../storage/gallery.ts';
import { exportFileName } from '../gallery/export.ts';
import { encodeForPhotos, photosRoute, saveToPhotos, shareToPhotos, type PhotosOutcome } from '../gallery/photos.ts';
import { getPhotoFormat } from '../state/preferences.ts';
import { Dialog } from '../ui/Dialog.tsx';
import type { Edits } from '../storage/schema.ts';
import { announce } from '../ui/announcer.ts';
import { Icon } from '../ui/Icon.tsx';
import { showSnackbar } from '../ui/snackbar.ts';
import { ViewTitle } from './ViewTitle.tsx';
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

const ENHANCE_LEVELS = ['off', 'auto', 'strong'] as const;
type EnhanceLevel = (typeof ENHANCE_LEVELS)[number];
const ENHANCE_LABELS: Record<EnhanceLevel, string> = { off: 'Off', auto: 'Auto', strong: 'Strong' };
/** Auto is auto levels; Strong adds CLAHE local contrast. */
const ENHANCE_EDITS: Record<EnhanceLevel, Pick<Edits, 'autoLevels' | 'clahe'>> = {
  off: { autoLevels: false, clahe: false },
  auto: { autoLevels: true, clahe: false },
  strong: { autoLevels: true, clahe: true },
};

export function enhanceLevel(edits: Pick<Edits, 'autoLevels' | 'clahe'>): EnhanceLevel {
  if (edits.clahe) return 'strong';
  return (edits.autoLevels ?? true) ? 'auto' : 'off';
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
        {/* The top app bar shows "Review". */}
        <ViewTitle focusOnMount={focusTitle} hidden>
          Review
        </ViewTitle>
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
  // iOS: the share sheet needs a tap of its own once the image is ready.
  const [sharePrompt, setSharePrompt] = useState<{ id: string; image: Blob; fileName: string } | undefined>();
  // One image area: the result, or the full frame with corner handles.
  // Start on the corners when the edges weren't found.
  const [mode, setMode] = useState<'result' | 'corners'>(info.cornersDetected ? 'result' : 'corners');
  // The original (frame 1) instead of the result: toggled, or while held.
  const [showOriginal, setShowOriginal] = useState(false);
  const [holding, setHolding] = useState(false);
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

  /** Records where the copy went and says so. */
  const reportPhotos = async (id: string, outcome: PhotosOutcome, retry: () => void): Promise<void> => {
    if (outcome === 'saved') {
      await markCopied(id, 'photos');
      showSnackbar('Saved to your Photos', { label: 'My scans', run: () => (location.hash = routeHref('gallery')) });
    } else if (outcome === 'downloaded') {
      await markCopied(id, 'downloads');
      showSnackbar('Saved to your Downloads folder', { label: 'My scans', run: () => (location.hash = routeHref('gallery')) });
    } else {
      showSnackbar("Kept in My scans, but not in your Photos yet", { label: 'Save to Photos', run: retry });
    }
  };

  /**
   * Saves the scan in My scans and puts a copy in the device's photos. The
   * save picker needs this tap, so it opens first, while the scan renders.
   */
  const save = async (): Promise<void> => {
    if (saving) return;
    setSaving(true);
    announce('Saving to your Photos');
    const format = getPhotoFormat();
    const fileName = exportFileName(new Date(), format);
    const route = photosRoute();
    let deliver: (image: Blob) => void = () => undefined;
    let fail: (error: unknown) => void = () => undefined;
    const forPhotos = new Promise<Blob>((resolve, reject) => {
      deliver = resolve;
      fail = reject;
    });
    const photos = route === 'share' ? undefined : saveToPhotos(forPhotos, fileName, format);
    photos?.catch(() => undefined);
    try {
      const base = {
        source: 'result' as const,
        corners: edits.corners,
        rotation: edits.rotation,
        clahe: edits.clahe,
        autoLevels: edits.autoLevels ?? true,
      };
      const full = await renderWithRecovery({ ...base, format: 'image/png' });
      const copy = encodeForPhotos(full.blob, format);
      copy.then(deliver, fail);
      const thumb = await renderWithRecovery({ ...base, format: 'image/jpeg', quality: 0.8, maxEdge: 360 });
      const existing = savedId ? await getScanMeta(savedId) : undefined;
      const id = existing?.id ?? newScanId();
      const source = await currentSource(edits);
      // Saved again with edits: any earlier copy in Photos is out of date.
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
      const image = await copy;
      const retry = (): void => {
        void saveToPhotos(Promise.resolve(image), fileName, format).then((o) => reportPhotos(id, o, retry));
      };
      if (photos) await reportPhotos(id, await photos, retry);
      else setSharePrompt({ id, image, fileName });
    } catch (e) {
      fail(e);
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
  const lowResolution =
    result.scanId === undefined && firstFrame !== undefined && firstFrame.width * firstFrame.height < LOW_RESOLUTION_PIXELS;
  const enhance = enhanceLevel(edits);
  const original = showOriginal || holding;
  const shownUrl = original ? beforeUrl : afterUrl;

  return (
    <>
      <div class="review-stage" aria-busy={updating}>
        {mode === 'corners' ? (
          editUrl ? (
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
          )
        ) : shownUrl && previewSize ? (
          <figure
            class="review-result"
            style={{ '--aspect': String(previewSize.width / previewSize.height) }}
            onPointerDown={(e) => {
              if (e.button === 0) setHolding(true);
            }}
            onPointerUp={() => {
              setHolding(false);
            }}
            onPointerCancel={() => {
              setHolding(false);
            }}
            onPointerLeave={() => {
              setHolding(false);
            }}
            onContextMenu={(e) => {
              e.preventDefault(); // long press shows the original, not the image menu
            }}
          >
            <img
              src={shownUrl}
              width={previewSize.width}
              height={previewSize.height}
              alt={original ? 'The original first frame, before glare removal' : 'The scan, cropped and glare-free'}
              data-testid="review-result"
              draggable={false}
            />
            {original && <span class="review-result__tag label-medium">Original</span>}
          </figure>
        ) : (
          <p class="body-medium on-surface-variant">Preparing preview…</p>
        )}
      </div>

      <div class="review-notes body-small on-surface-variant">
        <p>
          {mode === 'corners'
            ? 'Drag the corners to the photo\'s edges.'
            : `Glare-free from ${String(info.accepted.length)} of ${String(info.frameCount)} frames. Hold the photo to see the original.`}
          {updating ? ' Updating…' : ''}
        </p>
        {note && <p data-testid="rejected-note">{note}</p>}
        {!info.cornersDetected && <p>The photo's edges weren't found automatically.</p>}
        {lowResolution && (
          <p data-testid="low-resolution">
            Captured at only {String(firstFrame.width)}×{String(firstFrame.height)} (
            {((firstFrame.width * firstFrame.height) / 1e6).toFixed(1)} MP
            {firstFrame.method === 'video-frame' ? ', video frames' : ''}), so the scan will be soft.
          </p>
        )}
        {error && (
          <p class="review-notes__error" role="alert">
            {error}
          </p>
        )}
      </div>

      <div class="review-tools" role="group" aria-label="Adjust">
        <button
          type="button"
          class="tool-btn state-layer"
          aria-pressed={mode === 'corners'}
          onClick={() => {
            const next = mode === 'corners' ? 'result' : 'corners';
            setMode(next);
            announce(next === 'corners' ? 'Adjusting corners' : 'Showing the result');
          }}
        >
          <Icon name={mode === 'corners' ? 'check' : 'cropRotate'} />
          <span class="label-medium">{mode === 'corners' ? 'Done' : 'Corners'}</span>
        </button>
        <button
          type="button"
          class="tool-btn state-layer"
          aria-label="Rotate right"
          onClick={() => {
            rotate(90);
          }}
        >
          <Icon name="rotateRight" />
          <span class="label-medium" aria-hidden="true">
            Rotate
          </span>
        </button>
        <button
          type="button"
          class="tool-btn state-layer"
          aria-pressed={showOriginal}
          aria-label="Show original"
          disabled={mode === 'corners'}
          onClick={() => {
            setShowOriginal(!showOriginal);
          }}
        >
          <Icon name="contrast" />
          <span class="label-medium" aria-hidden="true">
            Original
          </span>
        </button>
      </div>

      <fieldset class="segmented" aria-describedby="enhance-hint">
        <legend class="label-large">Enhance</legend>
        {ENHANCE_LEVELS.map((level) => (
          <label key={level} class="segmented__option state-layer">
            <input
              type="radio"
              name="enhance"
              value={level}
              checked={enhance === level}
              onChange={() => {
                setEdits({ ...edits, ...ENHANCE_EDITS[level] });
                announce(`Enhance: ${ENHANCE_LABELS[level]}`);
              }}
            />
            <span class="label-large">{ENHANCE_LABELS[level]}</span>
          </label>
        ))}
        <span id="enhance-hint" class="visually-hidden">
          Auto stretches brightness and contrast; Strong also brings out detail in flat areas.
        </span>
      </fieldset>

      <div class="review-bar">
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
        <button type="button" class="btn btn-filled state-layer" aria-disabled={saving} onClick={() => void save()}>
          <Icon name="addPhotoAlternate" />
          {saving ? 'Saving…' : 'Save to Photos'}
        </button>
      </div>

      <Dialog
        open={sharePrompt !== undefined}
        onClose={() => {
          setSharePrompt(undefined);
        }}
        labelledBy="share-prompt-title"
        describedBy="share-prompt-text"
        testId="share-prompt"
      >
        <h2 id="share-prompt-title" class="headline-small">
          One more step
        </h2>
        <p id="share-prompt-text" class="body-medium on-surface-variant">
          Tap <strong>Save to Photos</strong> below, then choose <strong>Save Image</strong>.
        </p>
        <div class="dialog__actions">
          <button
            type="button"
            class="btn btn-text state-layer"
            onClick={() => {
              setSharePrompt(undefined);
              showSnackbar('Kept in My scans, but not in your Photos yet');
            }}
          >
            Not now
          </button>
          <button
            type="button"
            class="btn btn-filled state-layer"
            onClick={() => {
              const prompt = sharePrompt;
              if (!prompt) return;
              setSharePrompt(undefined);
              void shareToPhotos(prompt.image, prompt.fileName).then((outcome) =>
                reportPhotos(prompt.id, outcome, () => {
                  setSharePrompt(prompt);
                }),
              );
            }}
          >
            <Icon name="addPhotoAlternate" />
            Save to Photos
          </button>
        </div>
      </Dialog>
    </>
  );
}
