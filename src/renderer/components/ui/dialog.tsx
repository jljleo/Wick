import * as DialogPrimitive from '@radix-ui/react-dialog';
import { useRef } from 'react';
import type * as React from 'react';
import { cn } from '../../lib/cn.ts';
import { AppIcon, X } from './icon.tsx';

const Dialog = DialogPrimitive.Root;
const DialogTrigger = DialogPrimitive.Trigger;
const DialogClose = DialogPrimitive.Close;

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return <DialogPrimitive.Overlay data-slot="dialog-overlay" className={cn('app-dialog-overlay', className)} {...props} />;
}

function DialogContent({ className, children, closeLabel = '关闭', showCloseButton = true, closeData, ...props }:
  React.ComponentProps<typeof DialogPrimitive.Content> & {
    closeLabel?: string;
    showCloseButton?: boolean;
    closeData?: string;
  }) {
  const opener = useRef<HTMLElement | null>(null);
  return (
    <DialogPrimitive.Portal>
      <DialogOverlay />
      <DialogPrimitive.Content data-slot="dialog-content" className={cn('app-dialog', className)} {...props}
        onEscapeKeyDown={event => {
          if (event.isComposing || event.keyCode === 229) {
            event.preventDefault();
            return;
          }
          props.onEscapeKeyDown?.(event);
        }}
        onOpenAutoFocus={event => {
          opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          props.onOpenAutoFocus?.(event);
        }}
        onCloseAutoFocus={event => {
          props.onCloseAutoFocus?.(event);
          if (!event.defaultPrevented && opener.current?.isConnected) {
            event.preventDefault();
            opener.current.focus({ preventScroll: true });
          }
          opener.current = null;
        }}>
        {children}
        {showCloseButton ? <DialogPrimitive.Close asChild>
          <button type="button" className="app-dialog__close" aria-label={closeLabel} data-close={closeData}>
            <AppIcon icon={X} />
          </button>
        </DialogPrimitive.Close> : null}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

function DialogHeader({ className, ...props }: React.ComponentProps<'header'>) {
  return <header data-slot="dialog-header" className={cn('dialog-heading', className)} {...props} />;
}

function DialogFooter({ className, ...props }: React.ComponentProps<'footer'>) {
  return <footer data-slot="dialog-footer" className={cn('dialog-actions', className)} {...props} />;
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn(className)} {...props} />;
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return <DialogPrimitive.Description data-slot="dialog-description" className={cn('muted small', className)} {...props} />;
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogTitle,
  DialogTrigger,
};
