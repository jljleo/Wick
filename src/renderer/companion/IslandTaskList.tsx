import type { JSX } from 'react';
import { Expand, Eye, Message, Pause, X } from 'reicon-react';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { Badge } from '../components/ui/badge.tsx';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import { needsBrowserOutcomeReview } from '../store/app-store.ts';
import { formatRelativeTime } from '../lib/format-time.ts';

function taskSummaryText(task: TaskSummary, fallback: string): string {
  if (needsBrowserOutcomeReview(task)) return '请核对浏览器执行结果';
  if (task.pending.length) return `${task.pending.length} 项待处理`;
  return task.failure?.detail || task.error || task.action || fallback;
}

/** 灵动岛的任务列表：只看进度与快捷操作，真正的任务详情仍在工作台。 */
export function IslandTaskList({
  tasks,
  onIntervene,
  onAsk,
  onPreview,
  onOpenWorkbench,
}: {
  tasks: TaskSummary[];
  onIntervene: (taskId: string, action: 'pause' | 'cancel') => void;
  onAsk: (taskId: string) => void;
  onPreview: (taskId: string) => void;
  onOpenWorkbench: (taskId?: string) => void;
}): JSX.Element {
  return (
    <div className="island-task-list" aria-label="工作任务">
      {tasks.length ? tasks.map(task => {
        const status = getTaskStatusMeta(task);
        return (
          <article className="island-task-card" key={task.id}>
            <div className="island-task-heading">
              <strong className="island-task-title">{task.title}</strong>
              <Badge variant={status.variant}>{status.label}</Badge>
            </div>
            <p className="island-task-summary">{taskSummaryText(task, status.label)}</p>
            <div className="island-task-meta">
              <span>{formatRelativeTime(task.updatedAt)}</span>
              <div className="island-task-actions">
                {(task.status === 'running' || task.status === 'queued') && (
                  <>
                    {task.status === 'running' && (
                      <button type="button" className="island-text-button island-task-secondary" onClick={() => onIntervene(task.id, 'pause')}>
                        <Pause size={12} aria-hidden="true" />
                        <span>暂停</span>
                      </button>
                    )}
                    <button type="button" className="island-text-button island-task-secondary" onClick={() => onIntervene(task.id, 'cancel')}>
                      <X size={12} aria-hidden="true" />
                      <span>{task.status === 'queued' ? '取消排队' : '取消'}</span>
                    </button>
                  </>
                )}
                <button type="button" className="island-text-button island-task-secondary" onClick={() => onAsk(task.id)}>
                  <Message size={12} aria-hidden="true" />
                  <span>追问</span>
                </button>
                <button type="button" className="island-text-button island-task-secondary" onClick={() => onPreview(task.id)}>
                  <Eye size={12} aria-hidden="true" />
                  <span>预览</span>
                </button>
                <button type="button" className="island-text-button" onClick={() => onOpenWorkbench(task.id)}>
                  <Expand size={12} aria-hidden="true" />
                  <span>在工作台展开</span>
                </button>
              </div>
            </div>
          </article>
        );
      }) : (
        <div className="island-task-empty">
          <strong>还没有工作任务</strong>
          <span>在「对话」里向 WALLA 派单，进度会实时出现在这里。</span>
        </div>
      )}
    </div>
  );
}
