import { useEffect, useRef } from 'preact/hooks';
import { brand } from './config/brand.ts';
import { useRoute, type Route } from './router.ts';
import { LiveRegion } from './ui/LiveRegion.tsx';
import { Snackbar } from './ui/Snackbar.tsx';
import { DESTINATIONS, NavBar } from './ui/NavBar.tsx';
import { ThemeToggle } from './ui/ThemeToggle.tsx';
import { CaptureView } from './views/CaptureView.tsx';
import { GalleryView } from './views/GalleryView.tsx';
import { ReviewView } from './views/ReviewView.tsx';

function viewLabel(route: Route): string {
  return DESTINATIONS.find((d) => d.route === route)?.label ?? route;
}

export function App() {
  const route = useRoute();
  // Don't steal focus on first load; do move it to the view title afterwards.
  const navigated = useRef(false);
  const firstRoute = useRef(route);
  if (route !== firstRoute.current) navigated.current = true;
  const focusTitle = navigated.current;

  useEffect(() => {
    document.title = `${viewLabel(route)} · ${brand.name}`;
  }, [route]);

  return (
    <div class="app">
      <a class="skip-link" href="#main" onClick={(e) => {
        e.preventDefault();
        document.getElementById('main')?.focus();
      }}>
        Skip to content
      </a>
      <header class="top-app-bar">
        <span class="top-app-bar__title">{brand.name}</span>
        <ThemeToggle />
      </header>
      <main id="main" class="app-main" tabIndex={-1}>
        {route === 'capture' && <CaptureView focusTitle={focusTitle} />}
        {route === 'review' && <ReviewView focusTitle={focusTitle} />}
        {route === 'gallery' && <GalleryView focusTitle={focusTitle} />}
      </main>
      <Snackbar />
      <NavBar current={route} />
      <LiveRegion />
    </div>
  );
}
