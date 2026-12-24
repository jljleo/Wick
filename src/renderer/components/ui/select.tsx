import type { ComponentProps } from 'react';
import * as SelectPrimitive from '@radix-ui/react-select';
import { Check, ChevronDown } from 'reicon-react';
import { cn } from '../../lib/cn.ts';

const EMPTY = '__none__';

export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;
export const SelectIcon = SelectPrimitive.Icon;
export const SelectPortal = SelectPrimitive.Portal;
export function SelectViewport(props: ComponentProps<typeof SelectPrimitive.Viewport>) {
  return <SelectPrimitive.Viewport {...props} nonce={window.wick?.cspNonce} />;
}
export const SelectItemText = SelectPrimitive.ItemText;
export const SelectItemIndicator = SelectPrimitive.ItemIndicator;

export function SelectTrigger({
  className,
  unstyled = false,
  ...props
}: ComponentProps<typeof SelectPrimitive.Trigger> & { unstyled?: boolean }) {
  return (
    <SelectPrimitive.Trigger
      className={
        unstyled
          ? className
          : cn(
              'inline-flex h-8 min-w-[136px] items-center justify-between gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 text-[14px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-50',
              className,
            )
      }
      {...props}
    />
  );
}

export function SelectContent({
  className,
  unstyled = false,
  position = 'popper',
  sideOffset = 4,
  ...props
}: ComponentProps<typeof SelectPrimitive.Content> & { unstyled?: boolean }) {
  return (
    <SelectPrimitive.Content
      position={position}
      sideOffset={sideOffset}
      className={
        unstyled
          ? className
          : cn(
              'z-80 max-h-[280px] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-1 text-[var(--text-primary)] shadow-[var(--shadow-popover)]',
              className,
            )
      }
      {...props}
    />
  );
}

export function SelectItem({
  className,
  unstyled = false,
  ...props
}: ComponentProps<typeof SelectPrimitive.Item> & { unstyled?: boolean }) {
  return (
    <SelectPrimitive.Item
      className={
        unstyled
          ? className
          : cn(
              'relative flex cursor-pointer items-center justify-between gap-2 rounded-lg py-1.5 pr-7 pl-2 text-[12px] text-[var(--text-primary)] outline-none select-none data-[highlighted]:bg-[var(--bg-hover)] data-[state=checked]:font-medium',
              className,
            )
      }
      {...props}
    />
  );
}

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
    <Select
      value={value || EMPTY}
      disabled={disabled}
      onValueChange={next => onChange(next === EMPTY ? '' : next)}
    >
      <SelectTrigger aria-label={label} className={className}>
        <span className="truncate">
          <SelectValue />
        </span>
        <SelectIcon className="shrink-0 text-[var(--text-muted)]">
          <ChevronDown size={14} aria-hidden="true" />
        </SelectIcon>
      </SelectTrigger>
      <SelectPortal>
        <SelectContent>
          <SelectViewport className="max-h-[270px] overflow-y-auto">
            {options.map(option => {
              const itemValue = option.value || EMPTY;
              return (
                <SelectItem key={itemValue} value={itemValue}>
                  <SelectItemText>{option.label}</SelectItemText>
                  <SelectItemIndicator className="absolute right-2 inline-flex items-center text-[var(--accent-text)]">
                    <Check size={13} aria-hidden="true" />
                  </SelectItemIndicator>
                </SelectItem>
              );
            })}
          </SelectViewport>
        </SelectContent>
      </SelectPortal>
    </Select>
  );
}
