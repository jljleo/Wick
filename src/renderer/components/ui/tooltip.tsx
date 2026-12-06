import type { ComponentProps, ReactNode } from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cn } from '../../lib/cn.ts';

export const TooltipProvider = TooltipPrimitive.Provider;
export const Tooltip = TooltipPrimitive.Root;
export const TooltipTrigger = TooltipPrimitive.Trigger;
export const TooltipPortal = TooltipPrimitive.Portal;

export function TooltipContent({
  className,
  side = 'bottom',
  sideOffset = 6,
  ...props
}: ComponentProps<typeof TooltipPrimitive.Content>) {
  return (
    <TooltipPrimitive.Content
      side={side}
      sideOffset={sideOffset}
      className={cn(
        'z-90 flex items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2 py-1 text-[12px] font-medium text-[var(--text-primary)] shadow-[var(--shadow-popover)] select-none',
        className,
      )}
      {...props}
    />
  );
}

export interface AppTooltipProps {
  label: string;
  shortcut?: string;
  children: ReactNode;
}

export function AppTooltip({ label, shortcut, children }: AppTooltipProps) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipPortal>
        <TooltipContent>
          <span>{label}</span>
          {shortcut && (
            <kbd className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-sans text-[12px] text-[var(--text-secondary)]">
              {shortcut}
            </kbd>
          )}
        </TooltipContent>
      </TooltipPortal>
    </Tooltip>
  );
}
