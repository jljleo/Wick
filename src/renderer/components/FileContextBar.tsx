import { useEffect, useState } from 'react';
import { Folder, X } from 'reicon-react';
import type { StagedFileContextView } from '../../local/local-contract.ts';
import { cn } from '../lib/cn.ts';
import { useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { Button } from './ui/button.tsx';
import { Tooltip, TooltipContent, TooltipPortal, TooltipProvider, TooltipTrigger } from './ui/tooltip.tsx';

export function AttachmentRemoveButton({ kind, label, onRemove }: {
  kind: '文件' | '图片';
  label: string;
  onRemove: () => void;
}) {
  const name = `移除${kind} ${label}`;
  return (
    <Button type="button" variant="ghost" size="icon-sm" aria-label={name} title={kind === '图片' ? name : undefined}
      className="absolute top-0 right-0 size-6 rounded-full border-4 bg-black/75 bg-clip-padding text-white hover:bg-black/90 hover:text-white"
      onClick={event => {
        event.currentTarget.closest('form, .island-composer-row')?.querySelector('textarea')?.focus({ preventScroll: true });
        onRemove();
      }}>
      <X size={12} strokeWidth={2.2} aria-hidden="true" />
    </Button>
  );
}

function Paper({ label }: { label: string }) {
  const extension = label.match(/.+\.([a-z0-9]{1,4})$/i)?.[1]?.toUpperCase() ?? 'FILE';
  return (
    <svg aria-hidden="true" viewBox="0 0 36 48" className="h-4/5 w-3/5 -translate-x-0.5">
      <path fill="#f5f5f5" d="M3 0h22l11 11v34q0 3-3 3H3q-3 0-3-3V3q0-3 3-3Z" />
      <path fill="#bdbdbd" d="M25 0v8q0 3 3 3h8Z" />
      <path stroke="#b5b5b5" strokeWidth="1.3" d="M5 10h13M5 15h13M5 20h25M5 25h20" />
      <text x="18" y="41" textAnchor="middle" fontSize="10" fontWeight="700" fill="#292929">{extension}</text>
    </svg>
  );
}

export function FileContextTiles({ items, scope, compact, boundary, overflow }: {
  items: StagedFileContextView[];
  scope: ScreenInputScope;
  compact: boolean;
  boundary: Element | null;
  overflow: boolean;
}) {
  const discardFileContext = useAppStore(state => state.discardFileContext);
  const [focused, setFocused] = useState<{ id: string; tile: HTMLElement } | null>(null);
  const [inView, setInView] = useState(true);
  const [hovered, setHovered] = useState<string | null>(null);
  // 抽屉决定提示放在哪，附件栏决定焦点文件是否可见。Tab 自动滚入和手动滑出都要跟随。
  useEffect(() => {
    if (!overflow || !focused) return;
    const observer = new IntersectionObserver(entries => setInView(Boolean(entries.at(-1)?.isIntersecting)), {
      root: focused.tile.parentElement,
      rootMargin: '0px -1px',
    });
    observer.observe(focused.tile);
    return () => observer.disconnect();
  }, [focused, overflow]);
  const shown = hovered ?? (!overflow || inView ? focused?.id : null);
  return (
    <TooltipProvider delayDuration={350} disableHoverableContent>
      {items.map(item => (
        <Tooltip key={item.id} open={shown === item.id}
          onOpenChange={open => setHovered(open ? item.id : null)}>
          <TooltipTrigger asChild onFocus={event => setFocused({ id: item.id, tile: event.currentTarget })} onBlur={() => setFocused(null)}>
            <div className={cn('relative flex shrink-0 items-center justify-center rounded-xl bg-neutral-600', compact ? 'size-14' : 'size-16')}>
              {item.kind === 'directory' ? <>
                <Folder className="size-2/3 text-neutral-100" strokeWidth={1.5} aria-hidden="true" />
                <span className="sr-only">文件夹</span>
              </> : <Paper label={item.label} />}
              <span className="sr-only">{item.label}</span>
              <span className="sr-only">只读</span>
              <AttachmentRemoveButton kind="文件" label={item.label} onRemove={() => void discardFileContext(scope, item.id)} />
            </div>
          </TooltipTrigger>
          <TooltipPortal>
            <TooltipContent side={compact ? 'right' : 'top'} collisionBoundary={boundary ?? undefined}
              collisionPadding={4} hideWhenDetached={overflow} onEscapeKeyDown={() => setFocused(null)}
              className={cn('pointer-events-none max-w-[min(32rem,var(--radix-tooltip-content-available-width))] leading-4 wrap-anywhere', compact && 'bg-black text-white')}>
              {item.label} · 只读
            </TooltipContent>
          </TooltipPortal>
        </Tooltip>
      ))}
    </TooltipProvider>
  );
}

export function FileContextErrors({ scope }: { scope: ScreenInputScope }) {
  const context = useAppStore(state => state.fileContexts[scope]);
  const clearFileContextError = useAppStore(state => state.clearFileContextError);
  const rejected = context?.rejected ?? [];
  if (!rejected.length && !context?.error) return null;
  return (
    <div className="max-h-24 min-w-0 max-w-full space-y-1.5 overflow-y-auto wrap-anywhere">
      {rejected.length > 0 && (
        <div role="alert" className="flex flex-wrap items-start gap-2 text-[12px] text-[var(--status-red)]">
          <span className="min-w-0 flex-1">
            未附带：{rejected.map(item => `${item.path}（${item.reason}）`).join('；')}
          </span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-6 w-6"
            aria-label="关闭文件提示"
            onClick={() => clearFileContextError(scope)}
          >
            <X size={11} aria-hidden="true" />
          </Button>
        </div>
      )}

      {context?.error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--status-red)]">
          <span className="min-w-0 flex-1">{context.error}</span>
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-6 w-6"
            aria-label="关闭文件提示"
            onClick={() => clearFileContextError(scope)}
          >
            <X size={11} aria-hidden="true" />
          </Button>
        </div>
      )}
    </div>
  );
}
