import type { OpenCV } from '../types.ts';

interface Malloc {
  _malloc(bytes: number): number;
  _free(ptr: number): void;
}

/**
 * Address the allocator hands out for a large block. Leaked allocations
 * occupy heap space and push it upward; with no leaks it stays put. This
 * catches leaks that fit inside the already-grown heap, which the heap's
 * byte length alone (it only grows) would miss.
 */
export function heapProbe(cv: OpenCV, bytes = 32 * 1024 * 1024): number {
  const m = cv as unknown as Malloc;
  const ptr = m._malloc(bytes);
  if (ptr === 0) throw new Error('heap probe allocation failed');
  m._free(ptr);
  return ptr;
}
