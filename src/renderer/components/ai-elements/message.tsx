import { type ReactNode } from 'react';
import { Box, Check, Copy } from 'reicon-react';
import { useCopyFeedback } from '../../hooks/use-copy-feedback.ts';
import { cn } from '../../lib/cn.ts';
import { SafeMarkdown } from '../SafeMarkdown.tsx';
import { Button } from '../ui/button.tsx';

export interface MessageProps {
  role: 'user' | 'assistant' | 'system';
  content: string;
  label?: string;
  className?: string;
  footer?: ReactNode;
}

export function Message({ role, content, label, className, footer }: MessageProps) {
  const { copied, copy } = useCopyFeedback();

  const copyMessage = () => {
    if (!content.trim()) return;
    void copy(content);
  };

  if (role === 'user') {
    return (
      <article className={cn('message message-user group/message flex min-w-0 flex-col items-end gap-1', className)}>
        <div className="flex items-center gap-1.5 px-1">
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="复制消息"
            className="h-5 w-5 opacity-0 transition-opacity group-hover/message:opacity-100 group-focus-within/message:opacity-100 focus-visible:opacity-100"
            onClick={copyMessage}
          >
            {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
          </Button>
          <span className="text-[12px] font-medium text-[var(--text-muted)]">
            {label ?? '你'}
          </span>
        </div>
        <div className="max-w-[82%] min-w-0 rounded-xl rounded-tr-sm border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-4 py-2.5 text-[var(--text-primary)] shadow-[var(--shadow-control)]">
          <SafeMarkdown content={content} />
        </div>
        {footer}
      </article>
    );
  }

  return (
    <article className={cn('message group/message flex min-w-0 flex-col items-start gap-2', `message-${role}`, className)}>
      <div className="flex items-center gap-2">
        <span className="inline-flex h-5 w-5 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
          <Box size={12} aria-hidden="true" />
        </span>
        <strong className="text-[12px] font-semibold text-[var(--text-secondary)]">
          {label ?? (role === 'assistant' ? 'WALLA' : '系统')}
        </strong>
        {content.trim() && (
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="复制回复"
            className="h-5 w-5 opacity-0 transition-opacity group-hover/message:opacity-100 group-focus-within/message:opacity-100 focus-visible:opacity-100"
            onClick={copyMessage}
          >
            {copied ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
          </Button>
        )}
      </div>
      <div className="w-full min-w-0 max-w-[74ch] pl-7">
        <SafeMarkdown content={content} />
        {footer}
      </div>
    </article>
  );
}
