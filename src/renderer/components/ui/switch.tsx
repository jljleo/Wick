import type { JSX } from 'react';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { cn } from '../../lib/cn.ts';

export interface SwitchProps {
  id?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
  className?: string;
}

export function Switch({
  id,
  checked,
  disabled,
  onCheckedChange,
  ariaLabel,
  className,
}: SwitchProps): JSX.Element {
  return (
    <CheckboxPrimitive.Root
      id={id}
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onCheckedChange={value => onCheckedChange(value === true)}
      className={cn(
        'relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border-0 bg-[var(--text-muted)]/75 p-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] data-[state=checked]:bg-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50',
        className,
      )}
    >
      <span
        className={cn(
          'pointer-events-none block h-4 w-4 rounded-full shadow-xs transition-[transform,background-color] duration-150',
          checked ? 'translate-x-[19px] bg-[var(--accent-foreground)]' : 'translate-x-[3px] bg-white',
        )}
      />
    </CheckboxPrimitive.Root>
  );
}
