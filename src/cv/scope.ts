/**
 * Memory discipline for OpenCV.js objects.
 *
 * Every cv.Mat, vector, matcher etc. lives in the WASM heap and must be
 * freed with `.delete()`; the JS garbage collector never does it. All CV code
 * allocates through a Scope, which deletes everything it tracked when the
 * scope ends, even if the code throws.
 *
 * A global counter of live tracked objects backs the unit tests' leak
 * checks and the worker's debug output.
 */

export interface Deletable {
  delete(): unknown;
}

let liveCount = 0;
let peakLiveCount = 0;

/** Number of tracked OpenCV objects that haven't been deleted yet. */
export function liveObjectCount(): number {
  return liveCount;
}

/** Highest live count seen since the last reset (debug aid). */
export function peakLiveObjectCount(): number {
  return peakLiveCount;
}

export function resetPeakLiveObjectCount(): void {
  peakLiveCount = liveCount;
}

export class Scope {
  private readonly objects = new Set<Deletable>();
  private disposed = false;

  /** Registers an object for deletion when the scope ends and returns it. */
  track<T extends Deletable>(object: T): T {
    if (this.disposed) {
      object.delete();
      throw new Error('Scope already disposed');
    }
    if (!this.objects.has(object)) {
      this.objects.add(object);
      liveCount++;
      peakLiveCount = Math.max(peakLiveCount, liveCount);
    }
    return object;
  }

  /**
   * Detaches an object so it survives this scope (e.g. a result Mat).
   * It still counts as live; the new owner must `adopt` it into another
   * scope or free it with `release()`.
   */
  keep<T extends Deletable>(object: T): T {
    if (!this.objects.delete(object)) throw new Error('keep(): object is not tracked by this scope');
    return object;
  }

  /** Takes ownership of an object previously detached with `keep`. */
  adopt<T extends Deletable>(object: T): T {
    if (this.disposed) throw new Error('Scope already disposed');
    this.objects.add(object);
    return object;
  }

  /** Deletes one tracked object early, e.g. a large intermediate. */
  free(object: Deletable): void {
    if (!this.objects.delete(object)) throw new Error('free(): object is not tracked by this scope');
    deleteCounted(object);
  }

  /** Deletes every tracked object. Safe to call more than once. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    let firstError: unknown;
    for (const object of this.objects) {
      try {
        deleteCounted(object);
      } catch (error) {
        firstError ??= error;
      }
    }
    this.objects.clear();
    if (firstError !== undefined) {
      throw firstError instanceof Error ? firstError : new Error('Failed to delete an OpenCV object', { cause: firstError });
    }
  }
}

function deleteCounted(object: Deletable): void {
  liveCount--;
  object.delete();
}

/** Frees an object that was detached with `Scope.keep`. */
export function release(object: Deletable): void {
  deleteCounted(object);
}

/** Runs `fn` with a fresh scope and deletes everything it tracked afterwards. */
export function withScope<T>(fn: (scope: Scope) => T): T {
  const scope = new Scope();
  try {
    return fn(scope);
  } finally {
    scope.dispose();
  }
}

/** Async variant of `withScope`; objects are deleted once the promise settles. */
export async function withScopeAsync<T>(fn: (scope: Scope) => Promise<T>): Promise<T> {
  const scope = new Scope();
  try {
    return await fn(scope);
  } finally {
    scope.dispose();
  }
}
