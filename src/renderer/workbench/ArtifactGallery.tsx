import { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, X } from 'reicon-react';
import type { TaskDetail } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { Button } from '../components/ui/button.tsx';
import { getCachedScreenshot, rememberScreenshot } from '../lib/screenshot-cache.ts';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from '../components/ui/dialog.tsx';

type Screenshot = { key: string; sessionId: string; eventId: number; path: string };

export function ArtifactGallery({ detail, eventIds }: { detail: TaskDetail; eventIds?: number[] }) {
  const [images, setImages] = useState<Record<string, string | null>>({});
  const [selected, setSelected] = useState<string | null>(null);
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
  }, [detail.task.id]);

  const includedEvents = eventIds ? new Set(eventIds) : null;
  const items: Screenshot[] = detail.events
    .filter(event => !includedEvents || includedEvents.has(event.id))
    .flatMap(event => {
      const browserPath = event.browserAction?.screenshot;
      const browserItems: Screenshot[] = browserPath ? [{
        key: `${event.agentId}:${event.id}:browser:${browserPath}`,
        sessionId: event.agentId,
        eventId: event.id,
        path: browserPath,
      }] : [];
      const screenItems: Screenshot[] = (event.screenAttachments ?? []).flatMap(attachment =>
        attachment.path ? [{
          key: `${event.agentId}:${event.id}:screen:${attachment.id}:${attachment.path}`,
          sessionId: event.agentId,
          eventId: event.id,
          path: attachment.path,
        }] : [],
      );
      return [...browserItems, ...screenItems];
    });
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
  const moveSelection = (delta: number) => {
    if (navigable.length <= 1 || selectedIndex < 0) return;
    const next = navigable[(selectedIndex + delta + navigable.length) % navigable.length];
    if (next) setSelected(next.key);
  };

  if (!items.length) return null;

  return (
    <section className="artifact-gallery mt-1" aria-label="任务截图">
      {!eventIds && <h2 className="mt-0 mb-2.5 text-[14px] font-semibold text-[var(--text-secondary)]">任务截图</h2>}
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
              className="overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0 shadow-[var(--shadow-control)] transition-transform hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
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
            <div className="mt-4 flex justify-end">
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
