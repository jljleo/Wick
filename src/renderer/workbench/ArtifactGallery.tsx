import { Fragment, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'reicon-react';
import type { TaskDetail } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { Button } from '../components/ui/button.tsx';
import { MaterialButton } from '../components/MaterialButton.tsx';
import { getCachedScreenshot, rememberScreenshot } from '../lib/screenshot-cache.ts';
import { extractEventScreenshots, extractEventFileArtifacts, type EventScreenshot } from '../lib/event-artifacts.ts';
import { formatUiError } from '../lib/errors.ts';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '../components/ui/dialog.tsx';

export function ArtifactGallery({ detail, eventIds }: { detail: TaskDetail; eventIds?: number[] }) {
  const [images, setImages] = useState<Record<string, string | null>>({});
  const [selected, setSelected] = useState<string | null>(null);
  const [feedback, setFeedback] = useState('');
  const [busy, setBusy] = useState(false);
  const fetchedRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const activeTaskIdRef = useRef(detail.task.id);
  if (activeTaskIdRef.current !== detail.task.id) {
    activeTaskIdRef.current = detail.task.id;
  }

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    fetchedRef.current.clear();
    setSelected(null);
    setImages({});
    setFeedback('');
    setBusy(false);
  }, [detail.task.id]);

  const includedEvents = eventIds ? new Set(eventIds) : null;
  const scopedEvents = detail.events.filter(event => !includedEvents || includedEvents.has(event.id));
  const items: EventScreenshot[] = scopedEvents.flatMap(extractEventScreenshots);
  const files = scopedEvents.flatMap(extractEventFileArtifacts);
  const fingerprint = items.map(item => item.key).join('\n');

  useEffect(() => {
    const taskId = detail.task.id;
    for (const item of items) {
      const cacheKey = `${taskId}:${item.key}`;
      const cached = getCachedScreenshot(cacheKey);
      if (cached !== undefined) {
        setImages(current => (current[item.key] === cached ? current : { ...current, [item.key]: cached }));
        continue;
      }
      if (fetchedRef.current.has(cacheKey)) continue;
      fetchedRef.current.add(cacheKey);
      void getDesktopApi()
        .getTaskScreenshot({ taskId, sessionId: item.sessionId, eventId: item.eventId, path: item.path })
        .then(src => {
          rememberScreenshot(cacheKey, src);
          if (mountedRef.current && activeTaskIdRef.current === taskId) {
            setImages(current => ({ ...current, [item.key]: src }));
          }
        })
        .catch(() => {
          if (mountedRef.current && activeTaskIdRef.current === taskId) {
            setImages(current => ({ ...current, [item.key]: null }));
          }
        });
    }
  }, [detail.task.id, fingerprint]);

  const navigable = items.filter(item => Boolean(images[item.key]));
  const selectedIndex = selected ? navigable.findIndex(item => item.key === selected) : -1;
  const selectedImage = navigable[selectedIndex];
  const moveSelection = (delta: number) => {
    if (navigable.length <= 1 || selectedIndex < 0) return;
    const next = navigable[(selectedIndex + delta + navigable.length) % navigable.length];
    if (next) setSelected(next.key);
  };

  const labelFor = (path: string) => path.split('/').pop() || path;

  const act = async (action: () => Promise<void>, success: string) => {
    if (busy) return;
    const taskId = detail.task.id;
    setBusy(true);
    setFeedback('');
    try {
      await action();
      if (mountedRef.current && activeTaskIdRef.current === taskId) setFeedback(success);
    } catch (caught) {
      if (mountedRef.current && activeTaskIdRef.current === taskId) setFeedback(formatUiError(caught).message);
    } finally {
      if (mountedRef.current && activeTaskIdRef.current === taskId) setBusy(false);
    }
  };

  if (!items.length && !files.length) return null;

  return (
    <section className="artifact-gallery mt-1" aria-label="任务产物">
      {!eventIds && items.length > 0 && (
        <h2 className="mt-0 mb-2.5 text-[14px] font-semibold text-[var(--text-secondary)]">任务截图</h2>
      )}
      <div className="artifact-grid flex flex-wrap gap-2.5">
        {items.map(item =>
          images[item.key] === null ? (
            <span
              key={item.key}
              role="status"
              className="inline-flex h-[85px] w-[130px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-muted)]"
            >
              截图不可用
            </span>
          ) : images[item.key] ? (
            <button
              type="button"
              key={item.key}
              onClick={() => setSelected(item.key)}
              aria-label="预览截图"
              className="overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0 shadow-[var(--shadow-control)] transition-transform hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)]"
            >
              <img
                src={images[item.key] ?? ''}
                alt="任务截图"
                className="block h-[85px] w-[130px] object-cover"
                onError={() => setImages(current => ({ ...current, [item.key]: null }))}
              />
            </button>
          ) : (
            <span
              key={item.key}
              className="inline-flex h-[85px] w-[130px] items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-muted)]"
            >
              加载截图…
            </span>
          ),
        )}
      </div>

      {files.length > 0 && (
        <div className="mt-4">
          <h3 className="mt-0 mb-2 text-[14px] font-semibold text-[var(--text-secondary)]">本地文件</h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {files.map(file => {
              const label = labelFor(file.path);
              return (
                <li
                  key={file.key}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2"
                >
                  <span className="min-w-0 space-y-0.5 wrap-anywhere">
                    <span className="block text-[14px] font-medium text-[var(--text-primary)]">{label}</span>
                    {file.path !== label && (
                      <span className="block text-[12px] text-[var(--text-muted)]">
                        {file.path.split(/(?<=\/)/).map((part, index) => (
                          <Fragment key={index}>{part}<wbr /></Fragment>
                        ))}
                      </span>
                    )}
                  </span>
                  <span className="flex shrink-0 flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-label={`在访达中显示 ${label}`}
                      disabled={busy}
                      onClick={() => void act(
                        () => getDesktopApi().revealLocalPath({ taskId: detail.task.id, path: file.path, mode: 'reveal' }),
                        '',
                      )}
                    >
                      在访达中显示
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      aria-label={`快速预览 ${label}`}
                      disabled={busy}
                      onClick={() => void act(
                        () => getDesktopApi().revealLocalPath({ taskId: detail.task.id, path: file.path, mode: 'open' }),
                        '',
                      )}
                    >
                      快速预览
                    </Button>
                    {file.backupId && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        aria-label={`恢复 ${label} 的改前版本`}
                        disabled={busy}
                        onClick={() => void act(async () => {
                          await getDesktopApi().restoreFileBackup({
                            taskId: detail.task.id, backupId: file.backupId!,
                          });
                        }, `已恢复 ${label} 的改前版本。`)}
                      >
                        恢复改前版本
                      </Button>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {feedback && (
        <p role="status" className="m-0 mt-3 text-[12px] text-[var(--text-secondary)]">{feedback}</p>
      )}

      <Dialog
        open={selected !== null}
        onOpenChange={open => {
          if (!open) setSelected(null);
        }}
      >
        <DialogPortal>
          <DialogOverlay className="workbench-overlay" layer="nested" />
          <DialogContent
            layer="nested"
            className="workbench-dialog artifact-dialog w-[min(900px,calc(100vw-32px))]"
            onEscapeKeyDown={event => {
              event.stopPropagation();
            }}
            onKeyDown={event => {
              if (event.key === 'ArrowLeft') {
                event.preventDefault();
                moveSelection(-1);
              } else if (event.key === 'ArrowRight') {
                event.preventDefault();
                moveSelection(1);
              } else if (event.key === 'Escape') {
                event.stopPropagation();
              }
            }}
          >
            <div className="mb-3 flex items-center justify-between gap-3">
              <div>
                <DialogTitle>截图预览</DialogTitle>
                <DialogDescription className="sr-only">截图预览</DialogDescription>
              </div>
              <div className="flex items-center gap-2">
                {navigable.length > 1 && selectedIndex >= 0 && (
                  <div className="flex items-center gap-1.5 text-[12px] text-[var(--text-secondary)]">
                    <Button type="button" variant="secondary" size="icon-sm" aria-label="上一张截图" onClick={() => moveSelection(-1)}>
                      <ChevronLeft size={14} aria-hidden="true" />
                    </Button>
                    <span className="min-w-[40px] text-center tabular-nums">{`${selectedIndex + 1} / ${navigable.length}`}</span>
                    <Button type="button" variant="secondary" size="icon-sm" aria-label="下一张截图" onClick={() => moveSelection(1)}>
                      <ChevronRight size={14} aria-hidden="true" />
                    </Button>
                  </div>
                )}
                <DialogClose asChild>
                  <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭截图预览" title="关闭">
                    <X size={14} aria-hidden="true" />
                  </Button>
                </DialogClose>
              </div>
            </div>
            {selected && images[selected] && (
              <div className="flex min-h-[200px] items-center justify-center rounded-xl bg-[var(--bg-app)]/70 p-2">
                <img
                  src={images[selected]}
                  alt="截图预览"
                  className="mx-auto block max-h-[60vh] min-h-[160px] max-w-full rounded-lg border border-[var(--border-subtle)] object-contain"
                />
              </div>
            )}
            <div className="mt-4 flex justify-end gap-2">
              {selectedImage && <MaterialButton source={{ kind: 'image', taskId: detail.task.id,
                sessionId: selectedImage.sessionId, eventId: selectedImage.eventId, path: selectedImage.path }} />}
              <DialogClose asChild>
                <Button type="button" variant="secondary" size="sm">
                  关闭
                </Button>
              </DialogClose>
            </div>
          </DialogContent>
        </DialogPortal>
      </Dialog>
    </section>
  );
}
