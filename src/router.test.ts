import { describe, expect, it } from 'vitest';
import { parseRoute, routeHref } from './router.ts';

describe('parseRoute', () => {
  it('parses known routes', () => {
    expect(parseRoute('#/capture')).toBe('capture');
    expect(parseRoute('#/review')).toBe('review');
    expect(parseRoute('#gallery')).toBe('gallery');
    expect(parseRoute('#/gallery/123')).toBe('gallery');
  });

  it('rejects unknown or empty hashes', () => {
    expect(parseRoute('')).toBeUndefined();
    expect(parseRoute('#/')).toBeUndefined();
    expect(parseRoute('#/settings')).toBeUndefined();
  });

  it('builds hrefs that round-trip', () => {
    expect(parseRoute(routeHref('review'))).toBe('review');
  });
});
