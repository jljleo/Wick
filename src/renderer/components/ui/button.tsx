import * as React from 'react';
import { cn } from '../../lib/cn.ts';

// Adapted from the MIT-licensed shadcn/ui new-york Button component.
// Keep the variants scoped to the current design tokens, with no new dependencies.
const variants = {
  default: 'border-0 bg-primary text-primary-foreground hover:opacity-90 disabled:bg-[var(--disabled-bg)] disabled:text-[var(--disabled-fg)] disabled:opacity-100',
  secondary: 'border-0 bg-[var(--neutral-bg)] text-foreground hover:bg-[var(--hover-bg)] disabled:bg-[var(--disabled-bg)] disabled:text-[var(--disabled-fg)] disabled:opacity-100',
  outline: 'border border-border bg-card text-foreground hover:bg-[var(--hover-bg)] disabled:bg-[var(--paper)] disabled:border-[var(--line)] disabled:text-[var(--disabled-fg)] disabled:opacity-100',
  ghost: 'border-0 bg-transparent text-foreground hover:bg-[var(--hover-bg)] disabled:text-[var(--disabled-fg)] disabled:opacity-100',
  destructive: 'border-0 bg-danger text-white hover:opacity-90 disabled:bg-[var(--disabled-bg)] disabled:text-[var(--disabled-fg)] disabled:opacity-100',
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
      'inline-flex shrink-0 items-center justify-center gap-2 rounded-[8px] text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:pointer-events-none',
      variants[variant], sizes[size], className,
    )} {...props} />;
}
export { Button };
