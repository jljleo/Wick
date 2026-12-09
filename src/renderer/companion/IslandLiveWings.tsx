import type { JSX } from 'react';
import type { IslandDisplayForm } from '../../electron/island-machine.ts';
import type { TaskSummary } from '../../storage/workspace-contract.ts';

export interface IslandLiveWingsProps {
  tasks: TaskSummary[];
  form: IslandDisplayForm;
  onOpenTasks: () => void;
}

const statusLabel: Record<TaskSummary['status'], string> = {
  idle: '待命',
  queued: '排队中',
  running: '执行中',
  waiting: '等你处理',
  paused: '已暂停',
  succeeded: '已完成',
  failed: '已失败',
  cancelled: '已取消',
  interrupted: '已中断',
};

function taskLabel(task: TaskSummary): string {
  return `${task.title}：${task.action || statusLabel[task.status]}`;
}

export function IslandLiveWings({ tasks, form, onOpenTasks }: IslandLiveWingsProps): JSX.Element {
  // 最近更新的任务优先占左翼，否则两边会长期停在最早的旧任务上。
  const liveTasks = tasks
    .filter(task => task.status === 'running' || task.status === 'waiting')
    .slice()
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt));
  const [primary, secondary] = liveTasks;
  return (
    <div className="island-wings-grid" aria-label="后台任务实况">
      <button
        type="button"
        className="island-wing"
        aria-label={primary ? taskLabel(primary) : '后台任务'}
        onClick={onOpenTasks}
      >
        <span className={primary?.status === 'waiting' ? 'island-glow-dot' : 'island-pulse-dot'} aria-hidden="true" />
        <span className="island-wing-copy">
          <span className="island-wing-title">{primary?.title ?? '后台任务'}</span>
          <span className="island-wing-meta">{primary?.action || (primary ? statusLabel[primary.status] : '暂无进行中的任务')}</span>
        </span>
      </button>
      <div
        data-testid="island-notch-safe-zone"
        className="island-notch-safe-zone"
        aria-hidden="true"
        style={form === 'notch' ? { width: 'var(--island-notch-width)', pointerEvents: 'none' } : { pointerEvents: 'none' }}
        hidden={form === 'pill'}
      />
      <button
        type="button"
        className="island-wing island-wing-right"
        aria-label={secondary ? taskLabel(secondary) : `${liveTasks.length} 项后台任务`}
        onClick={onOpenTasks}
      >
        <span className="island-wing-copy">
          <span className="island-wing-title">{secondary?.title ?? `${liveTasks.length} 项任务`}</span>
          <span className="island-wing-meta">{secondary?.action || (secondary ? statusLabel[secondary.status] : '点击查看任务')}</span>
        </span>
        {secondary && <span className={secondary.status === 'waiting' ? 'island-glow-dot' : 'island-pulse-dot'} aria-hidden="true" />}
        {liveTasks.length > 2 && <span className="island-wing-count">+{liveTasks.length - 2}</span>}
      </button>
    </div>
  );
}
