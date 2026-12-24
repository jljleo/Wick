import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn.ts';

export type BadgeVariant = 'idle' | 'run' | 'wait' | 'done' | 'error' | 'accent';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const variantClasses: Record<BadgeVariant, string> = {
  idle: 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
  run: 'bg-[var(--accent-soft)] text-[var(--accent-text)] border-transparent',
  wait: 'pill-wait bg-[var(--status-amber)]/10 text-[var(--status-amber)] border-transparent',
  done: 'bg-[var(--status-green)]/10 text-[var(--status-green)] border-transparent',
  error: 'bg-[var(--danger-soft)] text-[var(--status-red)] border-[var(--danger-border)]',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent-text)] border-transparent',
};

export function Badge({ variant = 'idle', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[12px] font-medium leading-tight whitespace-nowrap',
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}
