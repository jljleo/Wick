import type { FormEventHandler, ReactNode } from 'react';
import { cn } from '../../lib/cn.ts';

export interface PromptInputProps {
  onSubmit: FormEventHandler<HTMLFormElement>;
  children: ReactNode;
  className?: string;
}

export function PromptInput({ onSubmit, children, className }: PromptInputProps) {
  return (
    <form
      onSubmit={onSubmit}
      className={cn(
        'rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-3 shadow-[var(--shadow-composer)] transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--accent-solid)]/65 focus-within:ring-2 focus-within:ring-[var(--accent-solid)]/15',
        className,
      )}
    >
      {children}
    </form>
  );
}

export function PromptInputToolbar({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('mt-2 flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[var(--border-subtle)]', className)}>
      {children}
    </div>
  );
}
