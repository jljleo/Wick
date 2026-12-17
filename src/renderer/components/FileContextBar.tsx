import { Document, Folder, X } from 'reicon-react';
import { cn } from '../lib/cn.ts';
import { useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { Button } from './ui/button.tsx';

/**
 * Read-only local file Context chips. Canonical paths stay in the main process; the renderer only
 * ever sees ids, labels and the rejection reasons the host chose to surface.
 */
export function FileContextBar({
  scope,
  taskId,
  compact = false,
  disabled = false,
}: {
  scope: ScreenInputScope;
  taskId?: string;
  compact?: boolean;
  disabled?: boolean;
}) {
  const context = useAppStore(state => state.fileContexts[scope]);
  const pickLocalFiles = useAppStore(state => state.pickLocalFiles);
  const discardFileContext = useAppStore(state => state.discardFileContext);
  const clearFileContextError = useAppStore(state => state.clearFileContextError);
  const items = context?.items ?? [];
  const rejected = context?.rejected ?? [];

  return (
    <div className="min-w-0 max-w-full space-y-1.5">
      <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', compact ? 'max-h-[66px] overflow-y-auto' : 'max-h-28 overflow-y-auto')}>
        <div className="inline-flex shrink-0 items-center">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled || context?.busy}
            className="h-8 w-8 p-0"
            title="文件"
            onClick={() => void pickLocalFiles(scope, 'file', taskId)}
          >
            <Document size={17} strokeWidth={1.5} aria-hidden="true" />
            <span className="sr-only">文件</span>
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled || context?.busy}
            className="h-8 w-8 p-0"
            title="文件夹"
            onClick={() => void pickLocalFiles(scope, 'directory', taskId)}
          >
            <Folder size={17} strokeWidth={1.5} aria-hidden="true" />
            <span className="sr-only">文件夹</span>
          </Button>
        </div>

        {items.map(item => (
          <div
            key={item.id}
            className="inline-flex max-w-full items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-0.5 pl-1.5 pr-0.5 text-[12px] text-[var(--text-secondary)]"
          >
            {item.kind === 'directory'
              ? <Folder size={11} aria-hidden="true" />
              : <Document size={11} aria-hidden="true" />}
            <span className="max-w-[150px] truncate" title={item.label}>{item.label}</span>
            <span className="shrink-0 text-[var(--text-muted)]">只读</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-6 w-6"
              aria-label={`移除文件 ${item.label}`}
              onClick={() => void discardFileContext(scope, item.id)}
            >
              <X size={10} aria-hidden="true" />
            </Button>
          </div>
        ))}
      </div>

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
