import type { ButtonHTMLAttributes, ComponentProps, Ref } from 'react';
import * as PopoverPrimitive from '@radix-ui/react-popover';
import { cn } from '../../lib/cn.ts';

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;
export const PopoverAnchor = PopoverPrimitive.Anchor;
export const PopoverClose = PopoverPrimitive.Close;
export const PopoverPortal = PopoverPrimitive.Portal;

export function PopoverContent({
  className,
  sideOffset = 6,
  collisionPadding = 8,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Content>) {
  return (
    <PopoverPortal>
      <PopoverPrimitive.Content
        sideOffset={sideOffset}
        collisionPadding={collisionPadding}
        className={cn(
          'z-50 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-1.5 text-[var(--text-primary)] shadow-[var(--shadow-popover)] focus:outline-none',
          className,
        )}
        {...props}
      />
    </PopoverPortal>
  );
}

export function PopoverMenuItem({
  tone = 'default',
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  tone?: 'default' | 'danger';
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      type={type}
      className={cn(
        'flex w-full items-center gap-2 rounded-lg px-3 py-1.5 text-left text-[12px] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60 disabled:pointer-events-none disabled:opacity-45',
        tone === 'danger'
          ? 'text-[var(--status-red)] hover:bg-[var(--danger-soft)]'
          : 'text-[var(--text-primary)] hover:bg-[var(--bg-hover)]',
        className,
      )}
      {...props}
    />
  );
}
