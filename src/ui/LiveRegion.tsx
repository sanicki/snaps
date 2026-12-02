import { useAnnouncement } from './announcer.ts';

/** Renders the shared polite live region; mount once in the shell. */
export function LiveRegion() {
  const message = useAnnouncement();
  return (
    <div class="visually-hidden" aria-live="polite" aria-atomic="true" data-testid="live-region">
      {message}
    </div>
  );
}
