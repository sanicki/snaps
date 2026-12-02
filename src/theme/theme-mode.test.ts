import { describe, expect, it } from 'vitest';
import { loadThemeMode, nextThemeMode, saveThemeMode } from './theme-mode.ts';

function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => {
      map.clear();
    },
    getItem: (k) => map.get(k) ?? null,
    key: (i) => [...map.keys()][i] ?? null,
    removeItem: (k) => map.delete(k),
    setItem: (k, v) => map.set(k, v),
  };
}

describe('theme mode', () => {
  it('cycles System, Light, Dark', () => {
    expect(nextThemeMode('system')).toBe('light');
    expect(nextThemeMode('light')).toBe('dark');
    expect(nextThemeMode('dark')).toBe('system');
  });

  it('persists and restores the choice', () => {
    const storage = memoryStorage();
    expect(loadThemeMode(storage)).toBe('system');
    saveThemeMode(storage, 'dark');
    expect(loadThemeMode(storage)).toBe('dark');
  });

  it('ignores invalid or unavailable storage', () => {
    const storage = memoryStorage();
    storage.setItem('theme-mode', 'sepia');
    expect(loadThemeMode(storage)).toBe('system');
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadThemeMode(throwing)).toBe('system');
    expect(() => {
      saveThemeMode(throwing, 'light');
    }).not.toThrow();
  });
});
