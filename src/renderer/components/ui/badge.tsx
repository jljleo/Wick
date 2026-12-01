import type { HTMLAttributes } from 'react';
import { cn } from '../../lib/cn.ts';

export type BadgeVariant = 'idle' | 'run' | 'wait' | 'done' | 'error' | 'accent';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const variantClasses: Record<BadgeVariant, string> = {
  idle: 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border-subtle)]',
  run: 'bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent-solid)]/25',
  wait: 'pill-wait bg-[var(--accent-soft)] text-[var(--status-amber)] border-[var(--accent-solid)]/30',
  done: 'bg-[rgba(60,197,135,0.14)] text-[var(--status-green)] border-[rgba(60,197,135,0.28)]',
  error: 'bg-[rgba(240,110,123,0.14)] text-[var(--status-red)] border-[rgba(240,110,123,0.28)]',
  accent: 'bg-[var(--accent-soft)] text-[var(--accent-text)] border-[var(--accent-solid)]/25',
};

export function Badge({ variant = 'idle', className, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-tight whitespace-nowrap',
        variantClasses[variant],
        className,
      )}
      {...props}
    />
  );
}
