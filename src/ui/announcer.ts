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
