import { describe, expect, it } from 'vitest';
import { normalizeBasePath } from './base-path.ts';

describe('normalizeBasePath', () => {
  it('defaults to the root', () => {
    expect(normalizeBasePath(undefined)).toBe('/');
    expect(normalizeBasePath('')).toBe('/');
    expect(normalizeBasePath('/')).toBe('/');
  });

  it('adds missing leading and trailing slashes', () => {
    expect(normalizeBasePath('/snaps')).toBe('/snaps/');
    expect(normalizeBasePath('snaps')).toBe('/snaps/');
    expect(normalizeBasePath('/snaps/')).toBe('/snaps/');
    expect(normalizeBasePath('//nested/path//')).toBe('/nested/path/');
  });
});
