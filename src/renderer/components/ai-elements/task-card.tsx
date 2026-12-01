import { AlertTriangle, CheckCircle, Clock, Expand, X } from 'reicon-react';
import type { TaskDetail, TaskSummary } from '../../../storage/workspace-contract.ts';
import { needsBrowserOutcomeReview } from '../../store/app-store.ts';
import { SafeMarkdown } from '../SafeMarkdown.tsx';
import { Badge, type BadgeVariant } from '../ui/badge.tsx';
import { Button } from '../ui/button.tsx';
import { Progress } from '../ui/progress.tsx';

export const TASK_STATUS_META: Record<TaskSummary['status'], { label: string; variant: BadgeVariant }> = {
  idle: { label: '待命', variant: 'idle' },
  running: { label: '进行中', variant: 'run' },
  waiting: { label: '等待处理', variant: 'wait' },
  paused: { label: '已暂停', variant: 'wait' },
  succeeded: { label: '已完成', variant: 'done' },
  failed: { label: '失败', variant: 'error' },
  cancelled: { label: '已停止', variant: 'idle' },
  interrupted: { label: '已中断', variant: 'idle' },
};

export interface TaskCardProps {
  task: TaskSummary;
  detail?: TaskDetail;
  thumbnail: string | null;
  onSelectTask: (id: string | null) => void;
  onOpenQuickLook?: (id: string) => void;
}

export function TaskCard({ task, detail, thumbnail, onSelectTask, onOpenQuickLook }: TaskCardProps) {
  const status = TASK_STATUS_META[task.status];
  const question = detail?.messages.findLast(message => message.role === 'user');
  const reply = detail?.messages.findLast(message => message.role === 'assistant');
  const steps = detail?.events.filter(event => event.text.trim()).slice(-3) ?? [];
  const earlierMessageCount = detail
    ? Math.max(0, detail.messages.length - (question ? 1 : 0) - (reply && reply.id !== question?.id ? 1 : 0))
    : 0;
  const pendingReview = needsBrowserOutcomeReview(task);
  const pendingCount = task.pending.length + (pendingReview ? 1 : 0);
  const terminalStopped = task.status === 'failed' || task.status === 'cancelled' || task.status === 'interrupted';

  return (
    <article className="permanent-card rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 shadow-[var(--shadow-card)] transition-colors hover:border-[var(--border-strong)]">
      <div className="flex items-start justify-between gap-3">
        <strong className="min-w-0 truncate text-[14px] font-semibold tracking-tight text-[var(--text-primary)]">
          {task.title}
        </strong>
        <div className="flex shrink-0 items-center gap-1.5">
          {pendingCount > 0 && <Badge variant="wait">{`需处理 ${pendingCount}`}</Badge>}
          <Badge variant={status.variant}>{status.label}</Badge>
        </div>
      </div>

      {task.error && (
        <p className="mt-2 mb-0 rounded-lg border border-[rgba(240,110,123,0.28)] bg-[rgba(240,110,123,0.1)] px-2.5 py-1.5 text-[12px] text-[var(--status-red)]">
          {task.error}
        </p>
      )}

      {steps.length > 0 && (
        <div className="mt-2.5 space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)]/65 p-2.5">
          <Progress
            ariaLabel="任务进度"
            max={1}
            value={task.status === 'succeeded' || terminalStopped ? 1 : undefined}
            active={task.status === 'running'}
            tone={task.status === 'failed' ? 'error' : task.status === 'cancelled' || task.status === 'interrupted' ? 'muted' : 'accent'}
          />
          <ul className="m-0 list-none space-y-1.5 p-0">
            {steps.map(step => (
              <li key={step.id} className="flex items-start gap-2 text-[12px] text-[var(--text-secondary)]">
                {task.status === 'succeeded' ? (
                  <CheckCircle size={13} className="mt-0.5 shrink-0 text-[var(--status-green)]" aria-hidden="true" />
                ) : task.status === 'failed' ? (
                  <AlertTriangle size={13} className="mt-0.5 shrink-0 text-[var(--status-red)]" aria-hidden="true" />
                ) : task.status === 'cancelled' || task.status === 'interrupted' ? (
                  <X size={13} className="mt-0.5 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                ) : (
                  <Clock size={13} className="mt-0.5 shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                )}
                <span className="min-w-0 break-words">{step.text}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {(question || reply || thumbnail) && (
        <div className="mt-2.5 flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 space-y-1.5">
            {earlierMessageCount > 0 && (
              <span className="inline-block text-[11px] text-[var(--text-muted)]">{`还有 ${earlierMessageCount} 条历史消息`}</span>
            )}
            {question && (
              <div className="rounded-lg bg-[var(--bg-elevated)]/70 px-3 py-2 text-[12.5px]">
                <strong className="mb-0.5 block text-[11px] font-medium text-[var(--text-muted)]">你</strong>
                <SafeMarkdown content={question.text} />
              </div>
            )}
            {reply && (
              <div className="max-h-[220px] overflow-hidden text-[13px]">
                <strong className="mb-0.5 block text-[11px] font-medium text-[var(--accent-text)]">WALLA</strong>
                <SafeMarkdown content={reply.text} />
              </div>
            )}
          </div>
          {thumbnail && (
            <button
              type="button"
              className="permanent-thumbnail group shrink-0 overflow-hidden rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] p-0 transition-transform hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
              aria-label="预览任务截图"
              onClick={() => onOpenQuickLook?.(task.id)}
            >
              <img src={thumbnail} alt="任务截图" className="block h-[84px] w-[128px] object-cover" />
            </button>
          )}
        </div>
      )}

      <div className="permanent-card-actions mt-2.5 flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-2.5">
        <Button type="button" variant="secondary" size="sm" onClick={() => onOpenQuickLook?.(task.id)}>
          <Expand size={12} aria-hidden="true" />
          <span>直接预览</span>
        </Button>
        <Button type="button" variant="ghost" size="sm" onClick={() => onSelectTask(task.id)}>
          完整报告与对话
        </Button>
      </div>
    </article>
  );
}
