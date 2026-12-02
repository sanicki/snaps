import { describe, expect, it } from 'vitest';
import { liveObjectCount, release, Scope, withScope, withScopeAsync } from './scope.ts';

class Fake {
  deleted = 0;
  delete(): void {
    this.deleted++;
  }
}

describe('Scope', () => {
  it('deletes every tracked object exactly once', () => {
    const before = liveObjectCount();
    const a = new Fake();
    const b = new Fake();
    withScope((s) => {
      s.track(a);
      s.track(b);
      s.track(a); // tracking twice is harmless
      expect(liveObjectCount()).toBe(before + 2);
    });
    expect(a.deleted).toBe(1);
    expect(b.deleted).toBe(1);
    expect(liveObjectCount()).toBe(before);
  });

  it('deletes on throw', () => {
    const a = new Fake();
    expect(() =>
      withScope((s) => {
        s.track(a);
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(a.deleted).toBe(1);
    expect(liveObjectCount()).toBe(0);
  });

  it('keeps, adopts and releases objects across scopes', () => {
    const a = new Fake();
    const kept = withScope((s) => s.keep(s.track(a)));
    expect(a.deleted).toBe(0);
    expect(liveObjectCount()).toBe(1);
    withScope((s) => s.adopt(kept));
    expect(a.deleted).toBe(1);
    expect(liveObjectCount()).toBe(0);

    const b = new Fake();
    const keptB = withScope((s) => s.keep(s.track(b)));
    release(keptB);
    expect(b.deleted).toBe(1);
    expect(liveObjectCount()).toBe(0);
  });

  it('frees early and rejects use after dispose', () => {
    const scope = new Scope();
    const a = scope.track(new Fake());
    scope.free(a);
    expect(a.deleted).toBe(1);
    scope.dispose();
    const late = new Fake();
    expect(() => scope.track(late)).toThrow();
    expect(late.deleted).toBe(1);
    expect(liveObjectCount()).toBe(0);
  });

  it('async scopes delete after the promise settles', async () => {
    const a = new Fake();
    await withScopeAsync(async (s) => {
      s.track(a);
      await Promise.resolve();
      expect(a.deleted).toBe(0);
    });
    expect(a.deleted).toBe(1);
  });
});
