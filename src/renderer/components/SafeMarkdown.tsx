import { useEffect, useRef, useState, type JSX, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import rehypeHighlight from 'rehype-highlight';
import remarkGfm from 'remark-gfm';
import { Globe, Copy, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { CodeBlock } from './ai-elements/code-block.tsx';
import { Button } from './ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.tsx';

export interface SafeMarkdownProps {
  content: string;
  className?: string;
}

function extractNodeText(node: unknown): string {
  if (!node || typeof node !== 'object') return '';
  const record = node as { type?: string; value?: string; children?: unknown[] };
  if (record.type === 'text' && typeof record.value === 'string') return record.value;
  if (Array.isArray(record.children)) return record.children.map(extractNodeText).join('');
  return '';
}

function safeHrefHostname(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

function SafeLink({ href, children }: { href: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showNotice = (message: string) => {
    setNotice(message);
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setNotice('');
    }, 2000);
  };

  useEffect(() => () => {
    if (timerRef.current) clearTimeout(timerRef.current);
  }, []);

  return (
    <Popover
      open={open}
      onOpenChange={nextOpen => {
        setOpen(nextOpen);
        if (!nextOpen) setNotice('');
      }}
    >
      <PopoverTrigger asChild>
        <a
          href={href}
          onClick={event => {
            event.preventDefault();
            setOpen(current => !current);
          }}
        >
          {children}
        </a>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={6}
        collisionPadding={12}
        role="region"
        aria-label="外部链接操作"
        className="z-[95] flex max-w-[min(460px,calc(100vw-32px))] flex-col gap-1.5 px-3 py-2 text-[12px]"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-[var(--text-secondary)]" title={href}>
            <strong className="mr-1.5 font-sans font-medium text-[var(--text-primary)]">{safeHrefHostname(href)}</strong>
            {href}
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            <Button
              type="button"
              variant="primary"
              size="xs"
              onClick={() =>
                void getDesktopApi()
                  .openExternalUrl({ url: href })
                  .then(() => {
                    setOpen(false);
                    setNotice('');
                  })
                  .catch(caught => showNotice(formatUiError(caught).message || '打开失败'))
              }
            >
              <Globe size={11} aria-hidden="true" />
              <span>打开链接</span>
            </Button>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() =>
                void navigator.clipboard
                  .writeText(href)
                  .then(() => showNotice('已复制链接'))
                  .catch(() => showNotice('复制失败'))
              }
            >
              <Copy size={11} aria-hidden="true" />
              <span>复制链接</span>
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-6 w-6 text-[var(--text-muted)]"
              aria-label="关闭链接菜单"
              onClick={() => setOpen(false)}
            >
              <X size={11} aria-hidden="true" />
            </Button>
          </div>
        </div>
        {notice && (
          <span
            aria-live="polite"
            className="inline-flex self-start rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[12px] text-[var(--text-secondary)]"
          >
            {notice}
          </span>
        )}
      </PopoverContent>
    </Popover>
  );
}

export function SafeMarkdown({ content, className }: SafeMarkdownProps): JSX.Element {
  return (
    <div className={className ? `safe-markdown ${className}` : 'safe-markdown'}>
      <ReactMarkdown
        skipHtml
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[[rehypeHighlight, { plainText: ['txt', 'text', 'plain'] }]]}
        urlTransform={url => (/^https?:\/\//i.test(url) ? url : '')}
        components={{
          a: ({ href, children }) =>
            href && /^https?:\/\//i.test(href) ? (
              <SafeLink href={href}>{children}</SafeLink>
            ) : (
              <span>{children}</span>
            ),
          img: ({ alt }) => (
            <span className="inline-flex items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[12px] text-[var(--text-muted)]">
              {`[图片: ${alt?.trim() || '已隐藏外部图片'}]`}
            </span>
          ),
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto">
              <table>{children}</table>
            </div>
          ),
          pre: ({ node, children }) => {
            const code = node?.children[0];
            const classNames = code?.type === 'element' ? code.properties?.className : undefined;
            const rawClass = Array.isArray(classNames) ? classNames.find(item => typeof item === 'string' && item.startsWith('language-')) : undefined;
            const language = typeof rawClass === 'string' ? rawClass.slice('language-'.length) : undefined;
            const text = extractNodeText(code ?? node);
            return (
              <CodeBlock text={text} language={language}>
                {children}
              </CodeBlock>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
