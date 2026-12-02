import { useEffect, useState } from 'preact/hooks';
import { announce } from './announcer.ts';
import { Icon } from './Icon.tsx';
import type { IconName } from './icon-data.ts';
import {
  applyThemeMode,
  loadThemeMode,
  nextThemeMode,
  saveThemeMode,
  type ThemeMode,
} from '../theme/theme-mode.ts';

const LABELS: Record<ThemeMode, string> = { system: 'System', light: 'Light', dark: 'Dark' };
const ICONS: Record<ThemeMode, IconName> = {
  system: 'brightnessAuto',
  light: 'lightMode',
  dark: 'darkMode',
};

function safeStorage(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** Icon button cycling System → Light → Dark; the choice persists. */
export function ThemeToggle() {
  const [mode, setMode] = useState<ThemeMode>(() => loadThemeMode(safeStorage()));

  useEffect(() => {
    applyThemeMode(document.documentElement, mode);
  }, [mode]);

  const next = nextThemeMode(mode);
  return (
    <button
      type="button"
      class="icon-btn state-layer"
      data-testid="theme-toggle"
      data-mode={mode}
      aria-label={`Theme: ${LABELS[mode]}. Switch to ${LABELS[next]}`}
      title={`Theme: ${LABELS[mode]}`}
      onClick={() => {
        setMode(next);
        saveThemeMode(safeStorage(), next);
        announce(`Theme set to ${LABELS[next]}`);
      }}
    >
      <Icon name={ICONS[mode]} />
    </button>
  );
}
