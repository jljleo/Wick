import { useEffect, useRef, type ReactNode } from 'react';

export function NativeDialog({ id, open, onOpenChange, titleId, descriptionId, className, data, restoreFocus = true, children }: {
  id: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  titleId?: string;
  descriptionId?: string;
  className?: string;
  data?: Record<string, string | undefined>;
  restoreFocus?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const wasOpen = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      dialog.showModal();
      wasOpen.current = true;
      if (!dialog.contains(document.activeElement)) dialog.focus();
    } else if (!open && dialog.open) {
      const origin = returnFocus.current;
      wasOpen.current = false;
      dialog.close();
      if (restoreFocus) requestAnimationFrame(() => {
        if (!openRef.current && origin?.isConnected) origin.focus({ preventScroll: true });
      });
    }
  }, [open, restoreFocus]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    const handleClose = () => {
      if (!wasOpen.current || dialog.open) return;
      wasOpen.current = false;
      if (openRef.current) onOpenChange(false);
      if (restoreFocus) requestAnimationFrame(() => {
        if (!openRef.current && returnFocus.current?.isConnected) returnFocus.current.focus({ preventScroll: true });
      });
    };
    dialog.addEventListener('close', handleClose);
    return () => dialog.removeEventListener('close', handleClose);
  }, [onOpenChange, restoreFocus]);

  return (
    <dialog
      ref={ref}
      id={id}
      className={className}
      {...data}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onKeyDown={event => {
        if (event.key !== 'Escape') return;
        event.preventDefault();
        event.stopPropagation();
        onOpenChange(false);
      }}
      onCancel={event => {
        event.preventDefault();
        onOpenChange(false);
      }}
    >
      {children}
    </dialog>
  );
}
