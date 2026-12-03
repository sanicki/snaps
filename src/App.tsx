import { useEffect, useRef } from 'preact/hooks';
import { brand } from './config/brand.ts';
import { routeHref, useRoute, type Route } from './router.ts';
import { useScanResult } from './state/session.ts';
import { Icon } from './ui/Icon.tsx';
import { LiveRegion } from './ui/LiveRegion.tsx';
import { NavBar } from './ui/NavBar.tsx';
import { SettingsButton } from './ui/Settings.tsx';
import { Snackbar } from './ui/Snackbar.tsx';
import { CaptureView } from './views/CaptureView.tsx';
import { GalleryView } from './views/GalleryView.tsx';
import { ReviewView } from './views/ReviewView.tsx';

const VIEW_LABELS: Record<Route, string> = { capture: 'Scan', review: 'Review', gallery: 'My Scans' };

export function App() {
  const route = useRoute();
  const scan = useScanResult();
  // Don't steal focus on first load; do move it to the view title afterwards.
  const navigated = useRef(false);
  const firstRoute = useRef(route);
  if (route !== firstRoute.current) navigated.current = true;
  const focusTitle = navigated.current;

  useEffect(() => {
    document.title = `${VIEW_LABELS[route]} · ${brand.name}`;
  }, [route]);

  // Review belongs to Scan, or to My Scans when a saved scan is being edited.
  const fromGallery = scan?.scanId !== undefined;
  const navRoute: Route = route === 'review' ? (fromGallery ? 'gallery' : 'capture') : route;

  return (
    <div class={`app app--${route}`}>
      <a
        class="skip-link"
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById('main')?.focus();
        }}
      >
        Skip to content
      </a>
      {/* The camera view is full-screen, with its own settings button. */}
      {route !== 'capture' && (
        <header class="top-app-bar">
          {route === 'review' && (
            // Leaves Review without discarding: an unsaved scan can be continued later.
            <a class="icon-btn state-layer" href={routeHref(navRoute)} aria-label={fromGallery ? 'Back to My scans' : 'Back to scanning'}>
              <Icon name="arrowBack" />
            </a>
          )}
          <span class="top-app-bar__title">{route === 'review' ? VIEW_LABELS.review : brand.name}</span>
          <SettingsButton />
        </header>
      )}
      <main id="main" class="app-main" tabIndex={-1}>
        {route === 'capture' && <CaptureView focusTitle={focusTitle} />}
        {route === 'review' && <ReviewView focusTitle={focusTitle} />}
        {route === 'gallery' && <GalleryView focusTitle={focusTitle} />}
      </main>
      <Snackbar />
      {/* Review is a focused step: its own bar (Retake/Close, Save) replaces the navigation. */}
      {route !== 'review' && <NavBar current={navRoute} />}
      <LiveRegion />
    </div>
  );
}
