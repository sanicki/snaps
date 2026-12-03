import { Icon } from './Icon.tsx';
import type { IconName } from './icon-data.ts';
import { routeHref, type Route } from '../router.ts';

interface Destination {
  readonly route: Route;
  readonly label: string;
  readonly icon: IconName;
  readonly activeIcon: IconName;
}

/**
 * Two destinations. Review isn't one: it's a step of scanning (it opens when
 * processing finishes) or of editing a saved scan (Edit in the gallery).
 */
export const DESTINATIONS: readonly Destination[] = [
  { route: 'capture', label: 'Scan', icon: 'photoCamera', activeIcon: 'photoCameraFilled' },
  { route: 'gallery', label: 'My Scans', icon: 'photoLibrary', activeIcon: 'photoLibraryFilled' },
];

/** MD3 navigation bar (compact) / rail (expanded); layout lives in shell.css. */
export function NavBar({ current }: { readonly current: Route }) {
  return (
    <nav class="nav" aria-label="Main">
      <ul class="nav__list">
        {DESTINATIONS.map((d) => {
          const active = d.route === current;
          return (
            <li class="nav__item" key={d.route}>
              <a class="nav__link" href={routeHref(d.route)} aria-current={active ? 'page' : undefined}>
                <span class="nav__indicator state-layer">
                  <Icon name={active ? d.activeIcon : d.icon} />
                </span>
                <span>{d.label}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
