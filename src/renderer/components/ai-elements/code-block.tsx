import { type ReactNode } from 'react';
import { Check, Copy } from 'reicon-react';
import { useCopyFeedback } from '../../hooks/use-copy-feedback.ts';
import { cn } from '../../lib/cn.ts';
import { Button } from '../ui/button.tsx';

export interface CodeBlockProps {
  text: string;
  language?: string;
  children: ReactNode;
}

export function CodeBlock({ text, language, children }: CodeBlockProps) {
  const { status, copy } = useCopyFeedback();

  return (
    <div className="code-block group/code-block my-3 overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)]">
      <div className="flex items-center justify-between px-3.5 pt-2 pb-0">
        <span className="font-mono text-[11px] font-medium text-[var(--text-muted)]">
          {language || 'code'}
        </span>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          aria-label="复制代码"
          disabled={!text.trim()}
          className={cn(
            'h-6 px-2 text-[11px] transition-opacity',
            status === 'copied' || status === 'failed'
              ? 'opacity-100'
              : 'opacity-0 group-hover/code-block:opacity-100 group-focus-within/code-block:opacity-100 focus-visible:opacity-100',
          )}
          onClick={() => void copy(text)}
        >
          {status === 'copied' ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
          <span>{status === 'copied' ? '已复制' : status === 'failed' ? '复制失败' : '复制'}</span>
        </Button>
      </div>
      <pre className="m-0 overflow-x-auto px-3.5 pt-1 pb-3 font-mono text-[12.5px] leading-relaxed text-[var(--text-primary)]">
        {children}
      </pre>
    </div>
  );
}
