import { useImperativeHandle, useLayoutEffect, useRef, useState, type FormEventHandler, type FormHTMLAttributes, type ReactNode, type Ref, type TextareaHTMLAttributes } from 'react';
import { ArrowUp, Check, Globe, Plus, X } from 'reicon-react';
import type { BrowserTarget } from '../../../electron/contract.ts';
import { cn } from '../../lib/cn.ts';
import { Button } from '../ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../ui/popover.tsx';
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
          'rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-3 shadow-[var(--shadow-composer)] transition-[border-color,box-shadow] duration-150 focus-within:border-[var(--accent-solid)]/65 focus-within:ring-2 focus-within:ring-[var(--accent-solid)]/15',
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
        'block min-h-[40px] w-full resize-none border-0 bg-transparent px-1 py-1 text-[14px] leading-6 text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-50',
        className,
      )}
    />
  );
}

export type BrowserChoice = { target: BrowserTarget; label: string; active?: boolean };

function sameTarget(a: BrowserTarget | undefined, b: BrowserTarget): boolean {
  return a?.browserId === b.browserId && a.tabId === b.tabId;
}

export function BrowserContextPicker({
  choices,
  value,
  onChange,
  disabled = false,
  triggerLabel,
}: {
  choices: BrowserChoice[];
  value?: BrowserTarget;
  onChange: (target: BrowserTarget) => void;
  disabled?: boolean;
  triggerLabel?: string;
}) {
  const [open, setOpen] = useState(false);
  const label = triggerLabel ?? '附加网页';
  return (
    <TooltipProvider delayDuration={350}>
      <Popover open={open} onOpenChange={setOpen}>
        <AppTooltip label={label}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size={triggerLabel ? 'sm' : 'icon-sm'}
              aria-label={label}
              disabled={disabled}
              className={triggerLabel ? 'gap-1.5' : 'text-[var(--text-secondary)]'}
            >
              <Plus size={15} aria-hidden="true" />
              {triggerLabel && <span>{triggerLabel}</span>}
            </Button>
          </PopoverTrigger>
        </AppTooltip>
        <PopoverContent
          side="top"
          align="start"
          sideOffset={8}
          className="max-w-[min(360px,calc(100vw-32px))]"
        >
          <div role="listbox" aria-label="选择网页" className="grid max-h-[240px] gap-0.5 overflow-y-auto">
            {choices.map(choice => (
              <button
                type="button"
                role="option"
                aria-selected={sameTarget(value, choice.target)}
                key={`${choice.target.browserId}:${choice.target.tabId}`}
                className="flex w-full items-center justify-between gap-3 rounded-lg px-2.5 py-2 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                onClick={() => {
                  onChange(choice.target);
                  setOpen(false);
                }}
              >
                <span className="min-w-0 truncate">{choice.label}</span>
                {sameTarget(value, choice.target) && <Check size={13} className="shrink-0 text-[var(--accent-text)]" aria-hidden="true" />}
              </button>
            ))}
            {!choices.length && <p className="m-0 px-2.5 py-2 text-[12px] text-[var(--text-muted)]">暂无可用网页</p>}
          </div>
        </PopoverContent>
      </Popover>
    </TooltipProvider>
  );
}

export function BrowserContextChip({
  label,
  stale = false,
  onRemove,
  onFocus,
}: {
  label: string;
  stale?: boolean;
  onRemove: () => void;
  onFocus?: () => void;
}) {
  return (
    <div className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--bg-elevated)] py-0.5 pl-2.5 pr-1 text-[12px] text-[var(--text-secondary)]">
      <Globe size={12} className="shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
      <span className="min-w-0 truncate" title={label}>{stale ? '原附加网页已关闭' : label}</span>
      {onFocus && !stale && (
        <Button type="button" variant="ghost" size="xs" onClick={onFocus}>定位标签页</Button>
      )}
      <Button type="button" variant="ghost" size="icon-sm" className="h-6 w-6" aria-label="移除网页" onClick={onRemove}>
        <X size={11} aria-hidden="true" />
      </Button>
    </div>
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
