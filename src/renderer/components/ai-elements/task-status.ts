import type { TaskSummary } from '../../../storage/workspace-contract.ts';
import { needsBrowserOutcomeReview } from '../../store/app-store.ts';
import type { BadgeVariant } from '../ui/badge.tsx';

export type TaskStatusMeta = { label: string; variant: BadgeVariant };

export const TASK_STATUS_META: Record<TaskSummary['status'], TaskStatusMeta> = {
  idle: { label: '待命', variant: 'idle' },
  queued: { label: '排队中', variant: 'wait' },
  running: { label: '执行中', variant: 'run' },
  waiting: { label: '等待处理', variant: 'wait' },
  paused: { label: '已暂停', variant: 'wait' },
  succeeded: { label: '已完成', variant: 'done' },
  failed: { label: '失败', variant: 'error' },
  cancelled: { label: '已停止', variant: 'idle' },
  interrupted: { label: '已中断', variant: 'idle' },
};

export function getTaskStatusMeta(task: TaskSummary): TaskStatusMeta {
  return needsBrowserOutcomeReview(task)
    ? { label: '待核对浏览器结果', variant: 'wait' }
    : TASK_STATUS_META[task.status];
}
