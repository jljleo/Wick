import { WickMark } from './WickMark.tsx';
import type { JSX } from 'react';
import type { IslandDisplayForm } from '../../electron/island-machine.ts';
import type { IslandProjection } from '../../electron/island-projector.ts';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { groupReceipts } from './island-receipts.ts';
import { cardLine } from '../../shared/brief.ts';

export interface IslandLiveWingsProps {
  tasks: TaskSummary[];
  receipts?: IslandProjection['externalReceipts'];
  form: IslandDisplayForm;
  onOpenTasks: (id: string) => void;
}

const statusLabel: Record<TaskSummary['status'], string> = {
  idle: '待命',
  running: '执行中',
  waiting: '等你处理',
  paused: '已暂停',
  succeeded: '已完成',
  failed: '已失败',
  cancelled: '已取消',
  interrupted: '已中断',
};

type LiveTask = Pick<TaskSummary, 'id' | 'title' | 'action' | 'status'>;

function taskLabel(task: LiveTask): string {
  return `${task.title}：${task.action || statusLabel[task.status]}`;
}

export function IslandLiveWings({ tasks, receipts = [], form, onOpenTasks }: IslandLiveWingsProps): JSX.Element {
  // 最近更新的任务优先占左翼，否则两边会长期停在最早的旧任务上。
  const liveTasks: LiveTask[] = tasks
    .filter(task => task.status === 'running' || task.status === 'waiting')
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt))
    .map(({ id, title, action, status }) => ({
      id, status, title: cardLine(title, '后台任务'), action: cardLine(action ?? '', statusLabel[status]),
    }));
  for (const { sessionId, label, items } of groupReceipts(receipts)) {
    const latest = items.findLast(item => item.receiptState === 'running' || item.checkingEvidence);
    if (!latest) continue;
    liveTasks.push({ id: 'codex:' + sessionId, title: label, status: latest.unreachable ? 'waiting' : 'running',
      action: latest.unreachable ? '进度未确认' : latest.checkingEvidence ? '正在核对证据'
        : latest.deliveryMode === 'appended_current_turn' ? '已收到补充' : '执行中' });
  }
  const [primary, secondary] = liveTasks;
  const primaryAction = primary && (primary.action || statusLabel[primary.status]);
  const secondaryAction = secondary && (secondary.action || statusLabel[secondary.status]);
  const repeated = primary?.status === 'running' && secondary?.status === 'running'
    && primaryAction === secondaryAction && (primaryAction === '正在处理消息' || primaryAction === '执行中');
  return (
    <div className="island-wings-grid" aria-label="后台任务实况">
      <button
        type="button"
        className="island-wing"
        aria-label={primary ? taskLabel(primary) : '后台任务'}
        title={primary && taskLabel(primary)}
        onClick={() => onOpenTasks(primary?.id ?? '')}
      >
        <WickMark mood={primary?.status === 'waiting' ? 'waiting' : 'running'} />
        <span className="island-wing-copy">
          <span className="island-wing-title">{primary?.title ?? '后台任务'}</span>
          {secondary && !repeated && <span className="island-wing-meta">{primaryAction}</span>}
        </span>
        {repeated && <span className="island-pulse-dot" aria-hidden="true" />}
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
        title={secondary ? taskLabel(secondary) : primaryAction}
        onClick={() => onOpenTasks(secondary?.id ?? primary?.id ?? '')}
      >
        <span className="island-wing-copy">
          <span className="island-wing-title">{secondary?.title ?? primaryAction ?? '暂无进行中的任务'}</span>
          {secondary && !repeated && <span className="island-wing-meta">{secondaryAction}</span>}
          {!secondary && <span className="sr-only">{liveTasks.length} 项任务</span>}
        </span>
        {secondary && <span className={secondary.status === 'waiting' ? 'island-glow-dot' : 'island-pulse-dot'} aria-hidden="true" />}
        {liveTasks.length > 2 && <span className="island-wing-count">+{liveTasks.length - 2}</span>}
      </button>
    </div>
  );
}
