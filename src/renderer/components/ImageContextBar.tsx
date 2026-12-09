import { useEffect, useRef, useState } from 'react';
import { ArrowDown2, Monitor, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { Button } from './ui/button.tsx';
import { Dialog, DialogClose, DialogContent, DialogOverlay, DialogPortal, DialogTitle } from './ui/dialog.tsx';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.tsx';

export async function imageFilesFromDataTransfer(dataTransfer: DataTransfer | null): Promise<File[]> {
  if (!dataTransfer) return [];
  const items = Array.from(dataTransfer.items ?? [])
    .filter(item => item.kind === 'file')
    .flatMap(item => {
      const file = item.getAsFile();
      return file ? [file] : [];
    });
  const seen = new Set<string>();
  const files: File[] = [];
  for (const file of [...dataTransfer.files, ...items]) {
    const path = getDesktopApi().getPathForFile(file);
    const identity = path
      ? `path:${path}`
      : `content:${file.name}:${Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())))
        .map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    files.push(file);
  }
  return files;
}

export function ImageContextBar({
  scope,
  compact = false,
  disabled = false,
  supportsImage = true,
  onOpenModelSettings,
  onWindowPickerOpenChange,
  onPreviewOpenChange,
}: {
  scope: ScreenInputScope;
  compact?: boolean;
  disabled?: boolean;
  supportsImage?: boolean;
  onOpenModelSettings?: () => void;
  onWindowPickerOpenChange?: (open: boolean) => void;
  onPreviewOpenChange?: (open: boolean) => void;
}) {
  const context = useAppStore(state => state.screenContexts[scope]);
  const captureScreen = useAppStore(state => state.captureScreen);
  const listScreenWindows = useAppStore(state => state.listScreenWindows);
  const discardStagedImage = useAppStore(state => state.discardStagedImage);
  const clearScreenError = useAppStore(state => state.clearScreenError);
  const [windowPickerOpen, setWindowPickerOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const images = context?.stagedImages ?? [];
  const preview = images.find(image => image.id === previewId);
  const unsupported = images.length > 0 && !supportsImage;

  const openWindowPicker = (open: boolean) => {
    setWindowPickerOpen(open);
    onWindowPickerOpenChange?.(open);
    if (open) {
      void listScreenWindows(scope).then(ok => {
        if (!ok) {
          setWindowPickerOpen(false);
          onWindowPickerOpenChange?.(false);
        }
      });
    }
  };
  const setPreview = (next: string | null) => {
    setPreviewId(next);
    onPreviewOpenChange?.(next !== null);
  };

  // 卸载时必须把两个弹层的开启状态交回去，否则岛窗会以为还有浮层开着而拒绝 Esc。
  const callbacksRef = useRef({ onPreviewOpenChange, onWindowPickerOpenChange });
  callbacksRef.current = { onPreviewOpenChange, onWindowPickerOpenChange };
  useEffect(() => () => {
    callbacksRef.current.onPreviewOpenChange?.(false);
    callbacksRef.current.onWindowPickerOpenChange?.(false);
  }, []);
  useEffect(() => {
    // 预览中的图片被外部删除时，弹层已经不可见，状态也必须同步复位。
    if (previewId && !preview) {
      setPreviewId(null);
      onPreviewOpenChange?.(false);
    }
  }, [onPreviewOpenChange, preview, previewId]);

  return (
    <div className="w-full space-y-1.5">
      <div className={cn('flex min-w-0 flex-wrap items-center gap-1.5', compact && 'max-h-[66px] overflow-y-auto')}>
        <div className="inline-flex shrink-0 overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled || context?.busy}
            className="h-6 rounded-none pr-2"
            onClick={() => void captureScreen(scope, { mode: 'cursor-display' })}
          >
            <Monitor size={12} aria-hidden="true" />
            <span>看屏幕</span>
          </Button>
          <Popover open={windowPickerOpen} onOpenChange={openWindowPicker}>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="选择特定窗口"
                title="选择特定窗口"
                disabled={disabled || context?.busy}
                className="h-6 w-6 rounded-none border-l border-l-[var(--border-subtle)]"
              >
                <ArrowDown2 size={11} aria-hidden="true" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              side={compact ? 'bottom' : 'top'}
              align="start"
              sideOffset={8}
              collisionPadding={8}
              className="max-h-[var(--radix-popover-content-available-height)] w-[min(340px,calc(100vw-32px))]"
            >
              <div role="listbox" aria-label="选择窗口" className="grid max-h-[min(300px,var(--radix-popover-content-available-height))] gap-1 overflow-y-auto">
                {context?.windows.map(source => (
                  <button
                    type="button"
                    role="option"
                    aria-selected="false"
                    key={source.id}
                    className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
                    onClick={() => {
                      openWindowPicker(false);
                      void captureScreen(scope, { mode: 'window', sourceId: source.id });
                    }}
                  >
                    <img
                      src={source.thumbnailDataUrl}
                      alt=""
                      className="h-10 w-16 shrink-0 rounded-lg border border-[var(--border-subtle)] object-cover"
                    />
                    <span className="min-w-0 truncate">{source.name}</span>
                  </button>
                ))}
                {!context?.windows.length && (
                  <p className="m-0 px-2.5 py-2 text-[12px] text-[var(--text-muted)]">
                    {context?.busy ? '正在读取窗口…' : '暂无可用窗口'}
                  </p>
                )}
              </div>
            </PopoverContent>
          </Popover>
        </div>

        {images.map(image => (
          <div
            key={image.id}
            className={cn(
              'inline-flex max-w-full items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] py-0.5 pl-1 pr-0.5 text-[12px] text-[var(--text-secondary)]',
              unsupported && 'border-[var(--status-amber)]/45',
            )}
          >
            <button
              type="button"
              aria-label={`预览图片 ${image.label}`}
              title={image.label}
              className="flex min-w-0 items-center gap-1.5 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
              onClick={() => setPreview(image.id)}
            >
              <img
                src={image.previewDataUrl}
                alt=""
                className="h-6 w-8 shrink-0 rounded-lg object-cover"
              />
              <span className="max-w-[150px] truncate">{image.label}</span>
            </button>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="h-6 w-6"
              aria-label={`移除图片 ${image.label}`}
              onClick={() => void discardStagedImage(scope, image.id)}
            >
              <X size={10} aria-hidden="true" />
            </Button>
          </div>
        ))}
      </div>

      {unsupported && (
        <div className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--status-amber)]">
          <span>当前模型不支持图片输入。</span>
          <Button type="button" variant="secondary" size="xs" onClick={onOpenModelSettings}>
            切换支持视觉的模型
          </Button>
        </div>
      )}

      {context?.error && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-[12px] text-[var(--status-red)]"
        >
          <span className="min-w-0 flex-1">{context.error}</span>
          {context.permissionError && (
            <Button
              type="button"
              variant="secondary"
              size="xs"
              onClick={() => void getDesktopApi().openScreenPermissionSettings()}
            >
              前往系统设置
            </Button>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            className="h-6 w-6"
            aria-label="关闭看屏提示"
            onClick={() => clearScreenError(scope)}
          >
            <X size={11} aria-hidden="true" />
          </Button>
        </div>
      )}

      <Dialog open={Boolean(preview)} onOpenChange={open => { if (!open) setPreview(null); }}>
        <DialogPortal>
          <DialogOverlay />
          <DialogContent
            className="w-[min(920px,calc(100vw-48px))] p-3"
            aria-describedby={undefined}
          >
            <DialogTitle className="mb-2 pr-8 text-[14px] font-medium">
              {preview?.label ?? '图片预览'}
            </DialogTitle>
            {preview && (
              <img
                src={preview.previewDataUrl}
                alt={preview.label}
                className="max-h-[72vh] w-full rounded-lg object-contain"
              />
            )}
            <DialogClose asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="关闭图片预览"
                className="absolute top-2.5 right-2.5"
              >
                <X size={14} aria-hidden="true" />
              </Button>
            </DialogClose>
          </DialogContent>
        </DialogPortal>
      </Dialog>
    </div>
  );
}

