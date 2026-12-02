import { useEffect, useState } from 'preact/hooks';

/**
 * Hash routes, so a refresh on any view loads index.html and never hits a
 * GitHub Pages 404.
 */
export const ROUTES = ['capture', 'review', 'gallery'] as const;
export type Route = (typeof ROUTES)[number];
export const DEFAULT_ROUTE: Route = 'capture';

export function parseRoute(hash: string): Route | undefined {
  const name = hash.replace(/^#\/?/, '').split(/[/?]/)[0];
  return ROUTES.find((r) => r === name);
}

export function routeHref(route: Route): string {
  return `#/${route}`;
}

/** Current route; unknown or empty hashes are replaced with the default. */
export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() => parseRoute(location.hash) ?? DEFAULT_ROUTE);

  useEffect(() => {
    const sync = (): void => {
      const parsed = parseRoute(location.hash);
      if (parsed) setRoute(parsed);
      else history.replaceState(null, '', routeHref(DEFAULT_ROUTE));
    };
    sync();
    window.addEventListener('hashchange', sync);
    return () => {
      window.removeEventListener('hashchange', sync);
    };
  }, []);

  return route;
}
