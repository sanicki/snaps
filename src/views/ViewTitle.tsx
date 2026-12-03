import { useEffect, useRef } from 'preact/hooks';

interface ViewTitleProps {
  readonly children: string;
  /** Move focus here on mount (after in-app navigation, not on first load). */
  readonly focusOnMount: boolean;
  /** Kept for screen readers only, where the screen already shows its name. */
  readonly hidden?: boolean;
}

/**
 * The view's single h1. After navigation it takes focus, so screen readers
 * announce the new view and keyboard users start at its top.
 */
export function ViewTitle({ children, focusOnMount, hidden = false }: ViewTitleProps) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (focusOnMount) ref.current?.focus();
  }, [focusOnMount]);
  return (
    <h1 ref={ref} class={hidden ? 'view__title visually-hidden' : 'view__title headline-small'} tabIndex={-1}>
      {children}
    </h1>
  );
}
