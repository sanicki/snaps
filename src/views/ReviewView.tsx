import { useEffect, useState } from 'preact/hooks';
import { getCvClient } from '../lib/cv-client.ts';
import { routeHref } from '../router.ts';
import { setScanResult, useScanResult, type ScanResult } from '../state/session.ts';
import { announce } from '../ui/announcer.ts';
import { Icon } from '../ui/Icon.tsx';
import { ViewTitle } from './ViewTitle.tsx';

/** "Frame 3 couldn't be aligned and was left out." */
function rejectedNote(result: ScanResult): string | undefined {
  const rejected = result.processed.rejected;
  if (rejected.length === 0) return undefined;
  const names = rejected.map((r) => String(r.index + 1));
  const last = names.pop() ?? '';
  const list = names.length === 0 ? `Frame ${last}` : `Frames ${names.join(', ')} and ${last}`;
  return `${list} couldn't be aligned and ${names.length === 0 ? 'was' : 'were'} left out.`;
}

/** Shows the glare-free result. Corner, rotation and contrast controls come in milestone 5. */
export function ReviewView({ focusTitle }: { readonly focusTitle: boolean }) {
  const result = useScanResult();
  const [preview, setPreview] = useState<{ url: string; width: number; height: number } | undefined>();
  const [error, setError] = useState<string | undefined>();

  useEffect(() => {
    if (!result) return;
    let url: string | undefined;
    let cancelled = false;
    getCvClient()
      .render({
        source: 'result',
        corners: result.processed.corners,
        rotation: 0,
        clahe: false,
        format: 'image/jpeg',
        quality: 0.9,
        maxEdge: 1600,
      })
      .then((image) => {
        if (cancelled) return;
        url = URL.createObjectURL(image.blob);
        setPreview({ url, width: image.width, height: image.height });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [result]);

  if (!result) {
    return (
      <section class="view" aria-labelledby="review-title">
        <div id="review-title">
          <ViewTitle focusOnMount={focusTitle}>Review and adjust</ViewTitle>
        </div>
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
      </section>
    );
  }

  const note = rejectedNote(result);
  const { processed } = result;
  return (
    <section class="view" aria-labelledby="review-title">
      <div id="review-title">
        <ViewTitle focusOnMount={focusTitle}>Review and adjust</ViewTitle>
      </div>
      {note && (
        <p class="card card-filled body-medium" data-testid="rejected-note">
          {note}
        </p>
      )}
      {!processed.cornersDetected && (
        <p class="card card-filled body-medium">
          The photo's edges weren't found automatically, so the whole frame is shown.
        </p>
      )}
      <figure class="review-result">
        {preview ? (
          <img
            src={preview.url}
            width={preview.width}
            height={preview.height}
            alt="Glare-free scan of your photo"
            data-testid="review-result"
          />
        ) : (
          <p class="body-medium on-surface-variant">{error ?? 'Preparing preview…'}</p>
        )}
        <figcaption class="body-small on-surface-variant">
          Blended from {String(processed.accepted.length)} of {String(result.frameCount)} frames at{' '}
          {String(processed.width)}×{String(processed.height)} in {(processed.durationMs / 1000).toFixed(1)} s.
        </figcaption>
      </figure>
      <div class="review-actions">
        <button
          type="button"
          class="btn btn-outlined state-layer"
          onClick={() => {
            void getCvClient().reset();
            setScanResult(undefined);
            announce('Scan discarded');
            location.hash = routeHref('capture');
          }}
        >
          <Icon name="refresh" />
          Retake
        </button>
      </div>
    </section>
  );
}
