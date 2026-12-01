import type { ButtonHTMLAttributes, Ref } from 'react';
import { cn } from '../../lib/cn.ts';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'subtle';
export type ButtonSize = 'xs' | 'sm' | 'md' | 'icon' | 'icon-sm';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  ref?: Ref<HTMLButtonElement>;
}

const variantClasses: Record<ButtonVariant, string> = {
  primary:
    'bg-[var(--accent-solid)] text-[var(--accent-foreground)] border border-transparent font-semibold shadow-xs hover:bg-[var(--accent-hover)] disabled:bg-[var(--bg-elevated)] disabled:text-[var(--text-muted)] disabled:border-[var(--border-subtle)] disabled:shadow-none disabled:opacity-100',
  secondary:
    'bg-[var(--bg-elevated)] text-[var(--text-primary)] border border-[var(--border-strong)] shadow-2xs hover:bg-[var(--bg-hover)] disabled:opacity-45',
  subtle:
    'bg-[var(--bg-card)] text-[var(--text-secondary)] border border-[var(--border-subtle)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-45',
  ghost:
    'bg-transparent text-[var(--text-secondary)] border border-transparent hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] disabled:opacity-45',
  danger:
    'bg-[#B82E3F] text-white border border-transparent font-medium shadow-xs hover:bg-[#A02333] disabled:opacity-45',
};

const sizeClasses: Record<ButtonSize, string> = {
  xs: 'h-6 px-2 text-[11.5px] rounded-md gap-1',
  sm: 'h-7 px-3 text-[12px] rounded-lg gap-1.5',
  md: 'h-8 px-3 text-[13px] rounded-lg gap-1.5',
  icon: 'h-8 w-8 p-0 rounded-lg',
  'icon-sm': 'h-7 w-7 p-0 rounded-lg',
};

export function Button({
  variant = 'secondary',
  size = 'md',
  className,
  type = 'button',
  ...props
}: ButtonProps) {
  return (
    <button
      type={type}
      className={cn(
        'inline-flex items-center justify-center whitespace-nowrap select-none transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60',
        variantClasses[variant],
        sizeClasses[size],
        className,
      )}
      {...props}
    />
  );
}
