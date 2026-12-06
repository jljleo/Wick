import { useEffect, useRef, useState } from 'react';
import { Check, ChevronRight } from 'reicon-react';
import type { TaskDetail } from '../../storage/workspace-contract.ts';
import { Progress } from '../components/ui/progress.tsx';
import { ArtifactGallery } from './ArtifactGallery.tsx';

const TRACE_KIND_LABELS: Record<string, string> = {
  status: '状态', message: '消息', command: '命令', change: '进展', error: '异常',
};

const BROWSER_OUTCOME_LABELS: Record<string, string> = {
  completed: '已完成', failed: '失败',
};

export function ExecutionTimeline({
  detail,
  runId,
  onToggle,
}: {
  detail: TaskDetail;
  runId: string | null;
  onToggle?: () => void;
}) {
  const run = runId ? detail.runs.find(item => item.id === runId) : undefined;
  const active = run?.status === 'running'
    || (runId !== null && detail.task.status === 'running' && detail.task.latestRun?.id === runId);
  const events = detail.events.filter(event => event.runId === runId);
  const steps = events.filter(event => event.text.trim());
  const latest = steps.at(-1);
  const screenshotCount = events.reduce(
    (count, event) => count
      + (event.browserAction?.screenshot ? 1 : 0)
      + (event.screenAttachments?.filter(attachment => attachment.path !== null).length ?? 0),
    0,
  );
  const [open, setOpen] = useState(active);
  const [expandedOnce, setExpandedOnce] = useState(active);
  const wasActive = useRef(active);

  useEffect(() => {
    if (wasActive.current && !active) setOpen(false);
    wasActive.current = active;
  }, [active]);

  if (!events.length && !active) return null;
  const summary = active
    ? `正在执行 · ${latest?.text ?? '等待执行进展'}`
    : `已执行 ${steps.length} 步${screenshotCount ? ` · 含 ${screenshotCount} 张截图` : ''}`;

  return (
    <details
      className="execution-trace rounded-xl bg-[var(--bg-elevated)]/35 text-[12px] text-[var(--text-secondary)]"
      open={open}
      onToggle={event => {
        if (event.currentTarget.open) setExpandedOnce(true);
        setOpen(event.currentTarget.open);
        onToggle?.();
      }}
    >
      <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 font-medium text-[var(--text-primary)] select-none [&::-webkit-details-marker]:hidden">
        {active ? (
          <span className="h-2 w-2 shrink-0 animate-pulse rounded-full bg-[var(--accent-solid)]" aria-hidden="true" />
        ) : (
          <Check size={13} className="shrink-0 text-[var(--status-green)]" aria-hidden="true" />
        )}
        <span className="min-w-0 flex-1 truncate">{summary}</span>
        <ChevronRight size={13} className={`shrink-0 transition-transform ${open ? 'rotate-90' : ''}`} aria-hidden="true" />
      </summary>
      {active && <Progress ariaLabel="当前执行进度" active className="mx-3 mb-2 h-1 w-[calc(100%-24px)]" />}
      {(open || expandedOnce) && (
        <div hidden={!open}>
          <ol className="m-0 list-none space-y-2 px-3 pb-3">
            {steps.map(event => {
              const ephemeralScreenCount = event.screenAttachments?.filter(
                attachment => attachment.ephemeral && attachment.path === null,
              ).length ?? 0;
              return (
                <li key={event.id} className="border-l border-[var(--border-subtle)] pl-3 break-words">
                  <div className="flex flex-wrap items-start gap-2 py-0.5">
                    <span className="rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 text-[12px] font-medium text-[var(--text-muted)]">
                      {TRACE_KIND_LABELS[event.kind] ?? event.kind}
                    </span>
                    <span className="min-w-0 flex-1">{event.text}</span>
                    {event.browserAction && (
                      <small className="text-[12px] text-[var(--accent-text)]">
                        浏览器 · {BROWSER_OUTCOME_LABELS[event.browserAction.outcome] ?? event.browserAction.outcome}
                      </small>
                    )}
                    {ephemeralScreenCount > 0 && (
                      <small className="text-[12px] text-[var(--text-muted)]">
                        已仅当轮发送 {ephemeralScreenCount} 张图片（未落盘）
                      </small>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
          {screenshotCount > 0 && (
            <div className="px-3 pb-3">
              <ArtifactGallery detail={detail} eventIds={events.map(event => event.id)} />
            </div>
          )}
        </div>
      )}
    </details>
  );
}
