import { routeHref } from '../router.ts';
import { Icon } from '../ui/Icon.tsx';
import { ViewTitle } from './ViewTitle.tsx';

/** Placeholder gallery view: empty state and the iOS storage note. */
export function GalleryView({ focusTitle }: { readonly focusTitle: boolean }) {
  return (
    <section class="view" aria-labelledby="gallery-title">
      <div id="gallery-title">
        <ViewTitle focusOnMount={focusTitle}>Gallery</ViewTitle>
      </div>
      <div class="card card-outlined empty-state">
        <div class="empty-state__icon">
          <Icon name="photoLibrary" />
        </div>
        <h2 class="title-large">No scans yet</h2>
        <p class="body-medium on-surface-variant">
          Scans you save are kept on this device and appear here.
        </p>
        <a class="btn btn-tonal state-layer" href={routeHref('capture')}>
          <Icon name="photoCamera" />
          Scan a photo
        </a>
      </div>
      <aside class="card card-filled" aria-labelledby="storage-note-title">
        <h2 id="storage-note-title" class="title-small">About storage</h2>
        <p class="body-medium on-surface-variant">
          Scans never leave your device. On iPhone and iPad, Safari may clear saved scans after a
          while unless you add this app to your Home Screen.
        </p>
      </aside>
    </section>
  );
}
