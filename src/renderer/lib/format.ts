import type { ParticipantView, TaskStatus } from '../../workspace-contract.ts';

export const taskStatusLabels: Record<TaskStatus, string> = {
  idle: '尚未开始',
  running: '运行中',
  waiting: '等待你',
  paused: '已暂停',
  succeeded: '已完成',
  failed: '失败',
  cancelled: '已取消',
  interrupted: '已中断',
};

export const participantStatusLabels: Record<ParticipantView['status'], string> = {
  exited: '已退出',
  starting: '启动中',
  idle: '空闲',
  running: '运行中',
  stopping: '停止中',
  failed: '失败',
  interrupted: '已中断',
};

export const roleLabels = { general: '通用 Agent', manager: 'Manager', specialist: '领域 Agent' } as const;
export const toolLabels = { repository: '仓库', browser: '浏览器', delegate: '委派' } as const;

export const formatTime = (at: string | null | undefined) => at
  ? new Date(at).toLocaleString('zh-CN', { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
  : '';

export const formatTokens = (count: number | null | undefined) =>
  new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(count ?? 0);

export const isActive = (participant: Pick<ParticipantView, 'status'>) =>
  ['starting', 'running', 'stopping'].includes(participant.status);

export const taskIsActive = (task: { participants: ParticipantView[] }) => task.participants.some(isActive);
