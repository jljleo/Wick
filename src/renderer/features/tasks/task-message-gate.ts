import type { TaskSubmission, TaskSummary } from '../../../workspace-contract.ts';
import { api } from '../../lib/api.ts';
import type { SendTransaction } from '../../stores/shell.ts';

// Shared by the modal and the inline Task Space composer. This is only a UI gate:
// the host remains the authority for task/session ownership and execution state.
export function taskMessageGate(
  task: TaskSummary | undefined,
  sessionId: string,
  workspaceBusy: boolean,
): { allowed: boolean; reason: string } {
  if (!task) return { allowed: false, reason: '任务尚未读取' };
  if (task.archivedAt) return { allowed: false, reason: '请先取消归档，再继续任务' };
  const isActive = task.participants.some(participant =>
    ['starting', 'running', 'stopping'].includes(participant.status));
  const target = task.participants.find(participant => participant.sessionId === sessionId);
  if (!target) return { allowed: false, reason: '目标 Agent 不属于此任务' };
  if (task.pending.length) return { allowed: false, reason: '请先处理待办' };
  if (task.paused) return { allowed: false, reason: '任务已暂停，可调整并继续' };
  if (isActive) return { allowed: false, reason: '执行中，先暂停再调整要求' };
  if (workspaceBusy) return { allowed: false, reason: '另一项任务正在执行' };
  return { allowed: true, reason: '' };
}

export async function taskMessageSubmission(transaction: SendTransaction): Promise<TaskSubmission | 'unknown'> {
  try {
    return await api.getTaskSubmission({
      taskId: transaction.taskId,
      sessionId: transaction.sessionId,
      requestId: transaction.requestId,
      kind: transaction.kind,
      text: transaction.text,
      messageBaseline: transaction.messageBaseline,
    });
  } catch {
    return 'unknown';
  }
}
