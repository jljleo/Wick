import type * as React from 'react';
import { cn } from '../../lib/cn.ts';

const variants = {
  default: 'border-transparent bg-primary text-primary-foreground',
  secondary: 'border-transparent bg-[var(--neutral-bg)] text-foreground',
  outline: 'border-border bg-card text-foreground',
  destructive: 'border-transparent bg-danger text-white',
} as const;

function Badge({ className, variant = 'default', ...props }: React.ComponentProps<'span'> & {
  variant?: keyof typeof variants;
}) {
  return <span data-slot="badge"
    className={cn('inline-flex w-fit shrink-0 items-center justify-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap', variants[variant], className)}
    {...props} />;
}

export { Badge };
