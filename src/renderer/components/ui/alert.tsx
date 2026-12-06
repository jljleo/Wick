import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn.ts';

export type AlertVariant = 'danger' | 'warning' | 'info';

export interface AlertProps extends HTMLAttributes<HTMLElement> {
  variant?: AlertVariant;
  as?: 'div' | 'p';
}

const variantClasses: Record<AlertVariant, string> = {
  danger: 'rounded-lg bg-[var(--danger-soft)] px-4 py-2 text-[12px] text-[var(--status-red)]',
  warning: 'rounded-xl bg-[var(--accent-soft)] px-4 py-2 text-[12px] text-[var(--status-amber)]',
  info: 'rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2 text-[12px] text-[var(--text-secondary)]',
};

export function Alert({
  variant = 'danger',
  as = 'div',
  role = 'alert',
  className,
  ...props
}: AlertProps) {
  const classes = cn(variantClasses[variant], as === 'p' && 'm-0', className);
  if (as === 'p') {
    return <p role={role} className={classes} {...props} />;
  }
  return <div role={role} className={classes} {...props} />;
}
