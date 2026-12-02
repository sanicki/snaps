import { routeHref } from '../router.ts';
import { Icon } from '../ui/Icon.tsx';
import { ViewTitle } from './ViewTitle.tsx';

/** Placeholder review view: shown before any scan has been captured. */
export function ReviewView({ focusTitle }: { readonly focusTitle: boolean }) {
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
