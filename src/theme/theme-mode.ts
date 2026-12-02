/**
 * User theme preference. "system" follows prefers-color-scheme; light and
 * dark force a scheme via <html data-theme>. Persisted in localStorage
 * (a per-device convenience, safe to lose).
 */
export const THEME_MODES = ['system', 'light', 'dark'] as const;
export type ThemeMode = (typeof THEME_MODES)[number];

const STORAGE_KEY = 'theme-mode';

export function nextThemeMode(mode: ThemeMode): ThemeMode {
  const i = THEME_MODES.indexOf(mode);
  return THEME_MODES[(i + 1) % THEME_MODES.length] ?? 'system';
}

export function isThemeMode(value: unknown): value is ThemeMode {
  return typeof value === 'string' && (THEME_MODES as readonly string[]).includes(value);
}

export function loadThemeMode(storage: Pick<Storage, 'getItem'> | undefined): ThemeMode {
  try {
    const stored = storage?.getItem(STORAGE_KEY);
    return isThemeMode(stored) ? stored : 'system';
  } catch {
    return 'system';
  }
}

export function saveThemeMode(storage: Pick<Storage, 'setItem'> | undefined, mode: ThemeMode): void {
  try {
    storage?.setItem(STORAGE_KEY, mode);
  } catch {
    // Storage can be unavailable (private mode, blocked site data); the
    // choice then lasts for this session only.
  }
}

/** Applies a mode to the document root. */
export function applyThemeMode(root: HTMLElement, mode: ThemeMode): void {
  if (mode === 'system') delete root.dataset.theme;
  else root.dataset.theme = mode;
}
