import { useImperativeHandle, useLayoutEffect, useRef, type FormEventHandler, type FormHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';
import { ArrowUp } from 'reicon-react';
import { cn } from '../../lib/cn.ts';
import { Button } from '../ui/button.tsx';
import { AppTooltip, TooltipProvider } from '../ui/tooltip.tsx';

export interface PromptInputProps extends Omit<FormHTMLAttributes<HTMLFormElement>, 'children' | 'onSubmit'> {
  onSubmit: FormEventHandler<HTMLFormElement>;
  children: ReactNode;
  className?: string;
}

export function PromptInput({ onSubmit, children, className, ...props }: PromptInputProps) {
  return (
    <TooltipProvider delayDuration={350}>
      <form
        {...props}
        onSubmit={onSubmit}
        className={cn(
          'rounded-[20px] border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3 pb-3 pt-4 shadow-[var(--shadow-composer)] transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--focus-ring)] focus-within:ring-2 focus-within:ring-[var(--focus-ring)]/15',
          className,
        )}
      >
        {children}
      </form>
    </TooltipProvider>
  );
}

export function PromptInputToolbar({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mt-2 flex flex-wrap items-center justify-between gap-2', className)}>{children}</div>;
}

export interface PromptInputTextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {
  ref?: Ref<HTMLTextAreaElement>;
}

function autoSizeTextarea(element: HTMLTextAreaElement) {
  element.style.height = '0px';
  const height = Math.max(40, Math.min(160, element.scrollHeight));
  element.style.height = `${height}px`;
  element.style.overflowY = element.scrollHeight > 160 ? 'auto' : 'hidden';
}

export function PromptInputTextarea({ ref, className, value, ...props }: PromptInputTextareaProps) {
  const innerRef = useRef<HTMLTextAreaElement>(null);
  useImperativeHandle(ref, () => innerRef.current!, []);

  useLayoutEffect(() => {
    if (innerRef.current) autoSizeTextarea(innerRef.current);
  }, [value]);

  useLayoutEffect(() => {
    const element = innerRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => autoSizeTextarea(element));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <textarea
      {...props}
      ref={innerRef}
      value={value}
      rows={1}
      className={cn(
        'block min-h-[40px] w-full resize-none border-0 bg-transparent px-2 py-1 text-[16px] leading-6 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-50',
        className,
      )}
    />
  );
}

export function ComposerCharacterCount({ length, limit }: { length: number; limit: number }) {
  if (length <= limit * 0.8) return null;
  return <span aria-live="polite" className="shrink-0 text-[12px] text-[var(--text-muted)] tabular-nums">{length} / {limit}</span>;
}

export function ComposerSendButton({ label = '发送', disabled, variant = 'primary' }: { label?: string; disabled?: boolean; variant?: 'primary' | 'secondary' }) {
  return (
    <AppTooltip label={label}>
      <Button
        type="submit"
        variant={variant}
        size="icon"
        aria-label={label}
        disabled={disabled}
        className="workbench-primary shrink-0 rounded-full"
      >
        <ArrowUp size={16} aria-hidden="true" />
      </Button>
    </AppTooltip>
  );
}
