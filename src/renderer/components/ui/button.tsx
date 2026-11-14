import * as React from 'react';
import { cn } from '../../lib/cn.ts';

// Adapted from the MIT-licensed shadcn/ui new-york Button component.
// Keep the variants scoped to the current design tokens, with no new dependencies.
const variants = {
  default: 'bg-primary text-primary-foreground hover:opacity-90',
  secondary: 'bg-[var(--neutral-bg)] text-foreground hover:bg-[var(--hover-bg)]',
  outline: 'border border-border bg-card text-foreground hover:bg-[var(--hover-bg)]',
  ghost: 'text-foreground hover:bg-[var(--hover-bg)]',
  destructive: 'bg-danger text-white hover:opacity-90',
} as const;
const sizes = {
  default: 'h-9 px-4 py-2',
  sm: 'h-8 px-3',
  icon: 'size-8',
} as const;

function Button({ className, variant = 'default', size = 'default', type = 'button', ...props }:
  React.ComponentProps<'button'> & {
    variant?: keyof typeof variants;
    size?: keyof typeof sizes;
  }) {
  return <button data-slot="button" type={type}
    className={cn(
      'inline-flex shrink-0 items-center justify-center gap-2 rounded-md border-0 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:pointer-events-none disabled:opacity-50',
      variants[variant], sizes[size], className,
    )} {...props} />;
}
export { Button };
