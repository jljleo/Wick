import type { ComponentProps } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { cn } from '../../lib/cn.ts';

export function DialogOverlay({ className, ...props }: ComponentProps<typeof Dialog.Overlay>) {
  return (
    <Dialog.Overlay
      className={cn('fixed inset-0 z-70 bg-black/55 backdrop-blur-[2px]', className)}
      {...props}
    />
  );
}

export function DialogContent({ className, ...props }: ComponentProps<typeof Dialog.Content>) {
  return (
    <Dialog.Content
      className={cn(
        'fixed top-1/2 left-1/2 z-80 max-h-[88vh] w-[min(520px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-popover)] focus:outline-none',
        className,
      )}
      {...props}
    />
  );
}

export function AlertDialogOverlay({ className, ...props }: ComponentProps<typeof AlertDialog.Overlay>) {
  return (
    <AlertDialog.Overlay
      className={cn('fixed inset-0 z-70 bg-black/55 backdrop-blur-[2px]', className)}
      {...props}
    />
  );
}

export function AlertDialogContent({ className, ...props }: ComponentProps<typeof AlertDialog.Content>) {
  return (
    <AlertDialog.Content
      className={cn(
        'fixed top-1/2 left-1/2 z-80 max-h-[85vh] w-[min(440px,calc(100vw-32px))] -translate-x-1/2 -translate-y-1/2 overflow-auto rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-6 text-[var(--text-primary)] shadow-[var(--shadow-popover)] focus:outline-none',
        className,
      )}
      {...props}
    />
  );
}
