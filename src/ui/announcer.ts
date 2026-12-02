import { useEffect, useState } from 'preact/hooks';

/**
 * App-wide polite live region. Views call `announce()` on state changes; a
 * message identical to the last one is dropped, so repeated renders or
 * per-frame updates never re-announce the same state.
 */
type Listener = (message: string) => void;

const listeners = new Set<Listener>();
let last = '';

export function announce(message: string): void {
  if (message === last) return;
  last = message;
  for (const listener of listeners) listener(message);
}

let throttleTimer: ReturnType<typeof setTimeout> | undefined;
let throttledPending: string | undefined;
let lastThrottledAt = 0;

/**
 * For fast-changing progress (pipeline stages): announces at most once per
 * `intervalMs`, always ending on the latest message so the final state is
 * read out.
 */
export function announceThrottled(message: string, intervalMs = 1500): void {
  const now = Date.now();
  if (now - lastThrottledAt >= intervalMs && !throttleTimer) {
    lastThrottledAt = now;
    announce(message);
    return;
  }
  throttledPending = message;
  throttleTimer ??= setTimeout(() => {
    throttleTimer = undefined;
    lastThrottledAt = Date.now();
    if (throttledPending !== undefined) announce(throttledPending);
    throttledPending = undefined;
  }, Math.max(0, intervalMs - (now - lastThrottledAt)));
}

/** Drops a pending throttled message (e.g. when an immediate one supersedes it). */
export function cancelThrottled(): void {
  if (throttleTimer) clearTimeout(throttleTimer);
  throttleTimer = undefined;
  throttledPending = undefined;
}

/** Lets the same message be announced again (e.g. after a view change). */
export function resetAnnouncements(): void {
  last = '';
}

export function useAnnouncement(): string {
  const [message, setMessage] = useState(last);
  useEffect(() => {
    listeners.add(setMessage);
    return () => {
      listeners.delete(setMessage);
    };
  }, []);
  return message;
}
