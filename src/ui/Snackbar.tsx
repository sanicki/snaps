import { useEffect, useRef } from 'preact/hooks';
import { Icon } from './Icon.tsx';
import { dismissSnackbar, useSnackbar } from './snackbar.ts';

/** Renders the current snackbar above the navigation bar. */
export function Snackbar() {
  const message = useSnackbar();
  const ref = useRef<HTMLDivElement>(null);
  const held = useRef(false);

  useEffect(() => {
    if (!message) return;
    held.current = false;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = (): void => {
      timer = setTimeout(() => {
        // Never pull it away while someone is focused on or hovering it.
        if (held.current) schedule();
        else dismissSnackbar(message.id);
      }, message.durationMs);
    };
    schedule();
    return () => {
      clearTimeout(timer);
    };
  }, [message]);

  if (!message) return null;
  const hold = (on: boolean) => () => {
    held.current = on;
  };
  return (
    <div
      ref={ref}
      class="snackbar"
      data-testid="snackbar"
      onFocusIn={hold(true)}
      onFocusOut={hold(false)}
      onPointerEnter={hold(true)}
      onPointerLeave={hold(false)}
    >
      <p class="body-medium snackbar__text">{message.text}</p>
      {message.action && (
        <button
          type="button"
          class="btn btn-text snackbar__action state-layer"
          onClick={() => {
            message.action?.run();
            dismissSnackbar(message.id);
          }}
        >
          {message.action.label}
        </button>
      )}
      <button
        type="button"
        class="icon-btn snackbar__close state-layer"
        aria-label="Dismiss"
        onClick={() => {
          dismissSnackbar(message.id);
        }}
      >
        <Icon name="close" />
      </button>
    </div>
  );
}
