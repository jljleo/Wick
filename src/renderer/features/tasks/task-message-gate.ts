import type { TaskSummary } from '../../../workspace-contract.ts';

// Shared by the modal and the inline Task Space composer. This is only a UI gate:
// the host remains the authority for task/session ownership and execution state.
export function taskMessageGate(
  task: TaskSummary | undefined,
  sessionId: string,
  archivedDefinitionIds: ReadonlySet<string>,
  workspaceBusy: boolean,
): { allowed: boolean; reason: string } {
  if (!task) return { allowed: false, reason: '任务尚未读取' };
  const isActive = task.participants.some(participant =>
    ['starting', 'running', 'stopping'].includes(participant.status));
  const target = task.participants.find(participant => participant.sessionId === sessionId);
  if (!target) return { allowed: false, reason: '目标 Agent 不属于此任务' };
  if (task.pending.length) return { allowed: false, reason: '请先处理待办' };
  if (task.paused) return { allowed: false, reason: '任务已暂停，可调整并继续' };
  if (isActive) return { allowed: false, reason: '执行中，先暂停再调整要求' };
  if (workspaceBusy) return { allowed: false, reason: '另一项任务正在执行' };
  if (archivedDefinitionIds.has(target.definitionId)) return { allowed: false, reason: '该 Agent 配置已停用，重新启用后可继续' };
  return { allowed: true, reason: '' };
}
