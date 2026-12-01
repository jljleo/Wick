import type { JSX } from 'react';
import * as Checkbox from '@radix-ui/react-checkbox';
import { cn } from '../lib/cn.ts';

export interface ToggleSwitchProps {
  id?: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
  ariaLabel?: string;
}

export function ToggleSwitch({ id, checked, disabled, onCheckedChange, ariaLabel }: ToggleSwitchProps): JSX.Element {
  return (
    <Checkbox.Root
      id={id}
      checked={checked}
      disabled={disabled}
      aria-label={ariaLabel}
      onCheckedChange={value => onCheckedChange(value === true)}
      className={cn(
        'relative inline-flex h-[22px] w-[38px] shrink-0 items-center rounded-full border-0 bg-[var(--border-strong)] p-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60 data-[state=checked]:bg-[var(--accent-solid)] disabled:cursor-not-allowed disabled:opacity-50',
      )}
    >
      <span
        className={cn(
          'pointer-events-none block h-4 w-4 rounded-full bg-white shadow-xs transition-transform duration-150',
          checked ? 'translate-x-[19px]' : 'translate-x-[3px]',
        )}
      />
    </Checkbox.Root>
  );
}
