import type { InputHTMLAttributes, Ref, TextareaHTMLAttributes } from 'react';
import { cn } from '../../lib/cn.ts';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  ref?: Ref<HTMLInputElement>;
}

export function Input({ className, ...props }: InputProps) {
  return (
    <input
      className={cn(
        'h-8 w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-app)] px-3 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus-visible:outline-none focus-visible:border-[var(--accent-solid)] focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/20 disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  ref?: Ref<HTMLTextAreaElement>;
}

export function Textarea({ className, ...props }: TextareaProps) {
  return (
    <textarea
      className={cn(
        'w-full min-w-0 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-app)] px-3 py-2 text-[14px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors duration-150 focus-visible:outline-none focus-visible:border-[var(--accent-solid)] focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/20 disabled:opacity-50',
        className,
      )}
      {...props}
    />
  );
}
