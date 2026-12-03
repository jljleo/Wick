import type { ComponentProps } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { cn } from '../../lib/cn.ts';

export function SegmentedTabsList({ className, ...props }: ComponentProps<typeof Tabs.List>) {
  return (
    <Tabs.List
      className={cn(
        'inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-0.5',
        className,
      )}
      {...props}
    />
  );
}

export function SegmentedTabsTrigger({ className, ...props }: ComponentProps<typeof Tabs.Trigger>) {
  return (
    <Tabs.Trigger
      className={cn(
        'inline-flex items-center justify-center rounded-lg px-3 py-1 text-[12px] font-medium text-[var(--text-secondary)] transition-all duration-150 hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60 data-[state=active]:bg-[var(--bg-card)] data-[state=active]:text-[var(--text-primary)] data-[state=active]:shadow-[var(--shadow-control)]',
        className,
      )}
      {...props}
    />
  );
}
