import * as DialogPrimitive from '@radix-ui/react-dialog';
import { X } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '../lib/cn.ts';

export function Button({ className, variant = 'secondary', ...props }: ComponentProps<'button'> & {
  variant?: 'primary' | 'secondary' | 'text' | 'danger';
}) {
  return <button className={cn(
    variant === 'primary' ? 'button primary' : variant === 'secondary' ? 'button' : variant === 'text' ? 'text-button' : 'button danger-text',
    className,
  )} {...props} />;
}

export function IconButton({ label, className, ...props }: ComponentProps<'button'> & { label: string }) {
  return <button className={cn('icon-button', className)} type="button" aria-label={label} {...props}><X aria-hidden="true" /></button>;
}

export function Dialog({ open, onOpenChange, title, description, children, className, trigger }: {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  className?: string;
  trigger?: ReactNode;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      {trigger ? <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger> : null}
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="dialog-backdrop" />
        <DialogPrimitive.Content className={cn('app-dialog', className)}>
          <header className="dialog-heading">
            <DialogPrimitive.Title asChild><h2>{title}</h2></DialogPrimitive.Title>
            <DialogPrimitive.Close asChild><IconButton label="关闭" /></DialogPrimitive.Close>
          </header>
          {description ? <DialogPrimitive.Description asChild><p className="muted small">{description}</p></DialogPrimitive.Description> : null}
          {children}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export function EmptyNote({ children }: { children: ReactNode }) {
  return <p className="empty-note">{children}</p>;
}

export function StatusTag({ status, children }: { status: string; children: ReactNode }) {
  return <span className={cn('status-tag', status)}>{children}</span>;
}
