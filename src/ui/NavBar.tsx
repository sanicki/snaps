import { Icon } from './Icon.tsx';
import type { IconName } from './icon-data.ts';
import { routeHref, type Route } from '../router.ts';

interface Destination {
  readonly route: Route;
  readonly label: string;
  readonly icon: IconName;
  readonly activeIcon: IconName;
}

export const DESTINATIONS: readonly Destination[] = [
  { route: 'capture', label: 'Capture', icon: 'photoCamera', activeIcon: 'photoCameraFilled' },
  { route: 'review', label: 'Review', icon: 'cropRotate', activeIcon: 'cropRotateFilled' },
  { route: 'gallery', label: 'Gallery', icon: 'photoLibrary', activeIcon: 'photoLibraryFilled' },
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
              <a
                class="nav__link"
                href={routeHref(d.route)}
                aria-current={active ? 'page' : undefined}
              >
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
