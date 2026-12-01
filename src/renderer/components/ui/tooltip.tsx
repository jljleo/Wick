import type { ReactNode } from 'react';
import * as Tooltip from '@radix-ui/react-tooltip';

export interface AppTooltipProps {
  label: string;
  shortcut?: string;
  children: ReactNode;
}

export function AppTooltip({ label, shortcut, children }: AppTooltipProps) {
  return (
    <Tooltip.Root>
      <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
      <Tooltip.Portal>
        <Tooltip.Content
          side="bottom"
          sideOffset={6}
          className="z-90 flex items-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-card)] px-2 py-1 text-[11.5px] font-medium text-[var(--text-primary)] shadow-[var(--shadow-popover)] select-none"
        >
          <span>{label}</span>
          {shortcut && (
            <kbd className="rounded border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 font-sans text-[10.5px] text-[var(--text-secondary)]">
              {shortcut}
            </kbd>
          )}
        </Tooltip.Content>
      </Tooltip.Portal>
    </Tooltip.Root>
  );
}
