import type { ComponentChildren } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

interface DialogProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly labelledBy: string;
  readonly describedBy?: string;
  readonly class?: string;
  readonly testId?: string;
  readonly children: ComponentChildren;
}

/**
 * Modal MD3 dialog on the native <dialog> element, which traps focus,
 * closes on Escape and restores focus to the opener.
 */
export function Dialog({ open, onClose, labelledBy, describedBy, class: className, testId, children }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      class={className ? `dialog ${className}` : 'dialog'}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      data-testid={testId}
      onClose={onClose}
      onClick={(e) => {
        // Clicking the backdrop (the dialog box itself, outside its content) closes it.
        if (e.target === ref.current) onClose();
      }}
    >
      <div class="dialog__content">{children}</div>
    </dialog>
  );
}
