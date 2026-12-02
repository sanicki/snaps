import { useEffect, useState } from 'preact/hooks';
import { getCvClient, type CvLoadState } from '../lib/cv-client.ts';
import { Icon } from '../ui/Icon.tsx';
import { ViewTitle } from './ViewTitle.tsx';

function describe(state: CvLoadState): string {
  switch (state.status) {
    case 'loading':
      return state.phase === 'download'
        ? `Downloading image engine… ${String(Math.round(state.fraction * 100))}%`
        : 'Starting image engine…';
    case 'ready':
      return `Image engine ready (OpenCV ${state.opencvVersion})`;
    case 'error':
      return `Image engine failed to load: ${state.message}`;
  }
}

/** Placeholder capture view: viewfinder area, engine status and shutter. */
export function CaptureView({ focusTitle }: { readonly focusTitle: boolean }) {
  const [cvState, setCvState] = useState<CvLoadState>(() => getCvClient().state);
  useEffect(() => getCvClient().subscribe(setCvState), []);
  const progress = cvState.status === 'loading' && cvState.phase === 'download' ? cvState.fraction : undefined;

  return (
    <section class="view" aria-labelledby="capture-title">
      <div id="capture-title">
        <ViewTitle focusOnMount={focusTitle}>Capture</ViewTitle>
      </div>

      <div class="viewfinder">
        <div class="viewfinder__overlay viewfinder__overlay--top">
          <p class="body-medium">Camera preview appears here.</p>
        </div>
        <div class="viewfinder__overlay viewfinder__overlay--bottom">
          <p class="body-medium" data-testid="cv-status" data-state={cvState.status}>
            {describe(cvState)}
          </p>
          {progress !== undefined && (
            <progress
              class="viewfinder__progress"
              max={1}
              value={progress}
              aria-label="Image engine download"
            />
          )}
        </div>
      </div>

      <div class="capture-actions">
        <button
          type="button"
          class="btn btn-filled state-layer capture-actions__shutter"
          aria-disabled="true"
          aria-describedby="capture-hint"
        >
          <Icon name="photoCamera" />
          Capture frame
        </button>
        <p id="capture-hint" class="body-medium on-surface-variant">
          Camera capture is coming in a later version.
        </p>
      </div>
    </section>
  );
}
