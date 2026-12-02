/**
 * Normalizes a deploy base path so it always starts and ends with "/".
 * `actions/configure-pages` reports `base_path` without a trailing slash
 * ("/snaps" for project sites, "" for <user>.github.io), so both forms
 * have to be accepted.
 */
export function normalizeBasePath(raw: string | undefined): string {
  const trimmed = (raw ?? '').trim();
  if (trimmed === '' || trimmed === '/') return '/';
  const withoutSlashes = trimmed.replace(/^\/+|\/+$/g, '');
  return `/${withoutSlashes}/`;
}
