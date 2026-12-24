import type { ComponentProps } from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';
import { cn } from '../../lib/cn.ts';

export const Tabs = TabsPrimitive.Root;

export function SegmentedTabsList({ className, ...props }: ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn(
        'inline-flex items-center gap-0.5 rounded-xl bg-[var(--border-subtle)]/65 p-0.5',
        className,
      )}
      {...props}
    />
  );
}

export function SegmentedTabsTrigger({ className, ...props }: ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        'inline-flex items-center justify-center rounded-lg px-3 py-1 text-[12px] font-medium text-[var(--text-secondary)] transition-colors duration-150 hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] hover:bg-[var(--bg-hover)] data-[state=active]:bg-[var(--bg-segment)] data-[state=active]:text-[var(--text-primary)] data-[state=active]:shadow-[var(--shadow-control)]',
        className,
      )}
      {...props}
    />
  );
}
