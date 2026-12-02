import { useEffect, useState } from 'preact/hooks';
import { brand } from './config/brand.ts';
import { getCvClient, type CvLoadState } from './lib/cv-client.ts';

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

/** Milestone 1 shell: proves the build, base path, worker and offline cache. */
export function App() {
  const [cvState, setCvState] = useState<CvLoadState>(() => getCvClient().state);

  useEffect(() => getCvClient().subscribe(setCvState), []);

  return (
    <>
      <header>
        <h1>{brand.name}</h1>
      </header>
      <main>
        <p>{brand.description}</p>
        <p role="status" data-testid="cv-status" data-state={cvState.status}>
          {describe(cvState)}
        </p>
      </main>
    </>
  );
}
