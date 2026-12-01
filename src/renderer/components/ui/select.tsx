import * as Select from '@radix-ui/react-select';
import { Check, ChevronDown } from 'reicon-react';
import { cn } from '../../lib/cn.ts';

const EMPTY = '__none__';

export interface SelectOption {
  value: string;
  label: string;
}

export interface AppSelectProps {
  label: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}

export function AppSelect({ label, value, options, onChange, disabled = false, className }: AppSelectProps) {
  return (
    <Select.Root
      value={value || EMPTY}
      disabled={disabled}
      onValueChange={next => onChange(next === EMPTY ? '' : next)}
    >
      <Select.Trigger
        aria-label={label}
        className={cn(
          'inline-flex h-8 min-w-[136px] items-center justify-between gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 text-[13px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60 disabled:cursor-not-allowed disabled:opacity-50',
          className,
        )}
      >
        <span className="truncate">
          <Select.Value />
        </span>
        <Select.Icon className="shrink-0 text-[var(--text-muted)]">
          <ChevronDown size={14} aria-hidden="true" />
        </Select.Icon>
      </Select.Trigger>
      <Select.Portal>
        <Select.Content
          position="popper"
          sideOffset={4}
          className="z-80 max-h-[280px] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-1 text-[var(--text-primary)] shadow-[var(--shadow-popover)]"
        >
          <Select.Viewport className="max-h-[270px] overflow-y-auto">
            {options.map(option => {
              const itemValue = option.value || EMPTY;
              return (
                <Select.Item
                  key={itemValue}
                  value={itemValue}
                  className="relative flex cursor-pointer items-center justify-between gap-2 rounded-lg py-1.5 pr-7 pl-2 text-[12.5px] text-[var(--text-primary)] outline-none select-none data-[highlighted]:bg-[var(--bg-hover)] data-[state=checked]:font-medium"
                >
                  <Select.ItemText>{option.label}</Select.ItemText>
                  <Select.ItemIndicator className="absolute right-2 inline-flex items-center text-[var(--accent-text)]">
                    <Check size={13} aria-hidden="true" />
                  </Select.ItemIndicator>
                </Select.Item>
              );
            })}
          </Select.Viewport>
        </Select.Content>
      </Select.Portal>
    </Select.Root>
  );
}
