import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown2, Monitor, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { AttachmentRemoveButton, FileContextTiles } from './FileContextBar.tsx';
import { Button } from './ui/button.tsx';
import { Dialog, DialogClose, DialogContent, DialogOverlay, DialogPortal, DialogTitle } from './ui/dialog.tsx';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.tsx';

const IMAGE_EXTENSION_RE = /\.(?:png|jpe?g|gif|webp)$/i;
// 只有宿主真正能解码的位图算图片；svg 之类带 image/ 前缀的文件会在下游失败。
const IMAGE_MIME_RE = /^image\/(?:png|jpeg|jpg|webp|gif)$/i;
const REVEAL_TILE = { block: 'nearest', inline: 'nearest', container: 'nearest' } as const;

/** Shared mixed-drop classifier: everything that is not a decodable bitmap is a local file Context. */
export function isImageFile(file: File): boolean {
  return IMAGE_MIME_RE.test(file.type) || IMAGE_EXTENSION_RE.test(file.name);
}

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

// 正在投递的图片要留到对账结束才能清理，但不能出现在下一条草稿或再次发送。
export function useDraftImageContext(scope: ScreenInputScope) {
  const context = useAppStore(state => state.screenContexts[scope]);
  const submissions = useAppStore(state => state.submittedByRun);
  return useMemo(() => {
    if (!context?.stagedImages.length || !context.submitted) return context;
    const sent = new Set(Object.values(submissions).filter(item => item.scope === scope).flatMap(item => item.imageIds));
    return { ...context, stagedImages: context.stagedImages.filter(image => !sent.has(image.id)) };
  }, [context, scope, submissions]);
}

export function ImageContextBar({
  scope,
  compact = false,
  chipsOnly = false,
  disabled = false,
  onWindowPickerOpenChange,
  onPreviewOpenChange,
}: {
  scope: ScreenInputScope;
  compact?: boolean;
  chipsOnly?: boolean;
  disabled?: boolean;
  onWindowPickerOpenChange?: (open: boolean) => void;
  onPreviewOpenChange?: (open: boolean) => void;
}) {
  const context = useDraftImageContext(scope);
  const captureScreen = useAppStore(state => state.captureScreen);
  const listScreenWindows = useAppStore(state => state.listScreenWindows);
  const discardStagedImage = useAppStore(state => state.discardStagedImage);
  const clearScreenError = useAppStore(state => state.clearScreenError);
  const [windowPickerOpen, setWindowPickerOpen] = useState(false);
  const [previewId, setPreviewId] = useState<string | null>(null);
  const images = context?.stagedImages ?? [];
  const files = useAppStore(state => state.fileContexts[scope]?.items) ?? [];
  const attachmentCount = images.length + files.length;
  const hasAttachments = attachmentCount > 0;
  const preview = images.find(image => image.id === previewId);
  const tray = useRef<HTMLDivElement>(null);
  const lastImage = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  const [fileBoundary, setFileBoundary] = useState<Element | null>(null);
  const newestImageId = images.at(-1)?.id;
  const newestFileId = files.at(-1)?.id;
  const previousFileId = useRef<string | undefined>(undefined);

  useLayoutEffect(() => {
    const row = tray.current;
    const container = row?.parentElement;
    if (!row || !container) return;
    // 岛窗的透明区域也属于视口，文件名提示只能落在抽屉内。
    setFileBoundary(compact ? row.closest('.island-drawer') : null);
    // 用整行宽度判断，避免计数挤窄附件栏后无法消失。
    const measure = () => setOverflow(row.scrollWidth > container.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    return () => observer.disconnect();
  }, [compact, images.length, files.length]);

  useLayoutEffect(() => {
    const row = tray.current;
    if (!row || (!overflow && row.scrollWidth > row.clientWidth)) return;
    // 文件排在图片之后。追加图片时只滚到图片末尾，避免被后面的文件挤出视口。
    if (overflow) {
      const image = lastImage.current;
      row.scrollLeft = image && newestFileId && newestFileId === previousFileId.current
        ? image.offsetLeft + image.offsetWidth + 4 - row.clientWidth
        : row.scrollWidth;
    }
    previousFileId.current = newestFileId;
  }, [newestImageId, newestFileId, overflow]);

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
    <div className="flex w-full min-w-0 flex-wrap items-center" hidden={chipsOnly && !hasAttachments && !context?.error}>
      {images.length > 0 && (
        <span role="status" className="sr-only">将发送 {images.length} 张图片</span>
      )}
      <div ref={tray} role="group" aria-label="待发送附件"
        onFocus={event => {
          // Tab 可能只露出半个移除键。让整项滚入附件栏，避免鼠标按下时移动目标。
          if (overflow && event.target.matches('button:focus-visible')) {
            event.target.parentElement?.scrollIntoView(REVEAL_TILE);
          }
        }}
        className={cn('relative flex min-w-0 flex-1 scroll-px-1 items-center gap-1.5 overflow-x-auto', hasAttachments && (compact ? 'p-1' : 'p-2'))}>
        {!chipsOnly && <div className="inline-flex shrink-0 items-center">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={disabled || context?.busy}
            className="h-8 w-8 p-0"
            title="看屏幕"
            onClick={() => void captureScreen(scope, { mode: 'cursor-display' })}
          >
            <Monitor size={17} strokeWidth={1.5} aria-hidden="true" />
            <span className="sr-only">看屏幕</span>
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
                className="h-8 w-5"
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
                    className="flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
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
        </div>}

        {images.map(image => (
          <div key={image.id} ref={image.id === newestImageId ? lastImage : undefined}
            className={cn('relative aspect-square', compact ? 'w-14 shrink-0' : 'w-16 min-w-[60px]')}>
            <button
              type="button"
              aria-label={`预览图片 ${image.label}`}
              title={image.label}
              className="absolute inset-0 size-full rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
              onClick={() => setPreview(image.id)}
            >
              <img
                src={image.previewDataUrl}
                alt=""
                className="size-full rounded-lg border border-[var(--border-subtle)] object-cover"
              />
              <span className="sr-only">{image.label}</span>
            </button>
            <AttachmentRemoveButton
              kind="图片"
              label={image.label}
              onRemove={() => void discardStagedImage(scope, image.id)}
            />
          </div>
        ))}
        {files.length > 0 && (
          <FileContextTiles items={files} scope={scope} compact={compact} boundary={fileBoundary} overflow={overflow} />
        )}
      </div>

      {overflow && hasAttachments && (
        <span aria-hidden="true" className="shrink-0 px-2 text-xs text-[var(--text-muted)]">共 {attachmentCount} {files.length ? '项' : '张'}</span>
      )}
      {context?.error && (
        <div
          role="alert"
          className="flex max-h-24 basis-full flex-wrap items-center gap-2 overflow-y-auto p-1 text-[12px] text-[var(--status-red)]"
        >
          <span className="min-w-0 flex-1 wrap-anywhere">{context.error}</span>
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
            <DialogTitle className="mb-2 truncate pr-8 text-[14px] font-medium" title={preview?.label}>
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

