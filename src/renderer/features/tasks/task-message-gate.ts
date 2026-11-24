import type { TaskSubmission, TaskSummary } from '../../../workspace-contract.ts';
import { api } from '../../lib/api.ts';
import type { SendTransaction } from '../../stores/shell.ts';

export type CommandDockTaskAction = {
  mode: 'send' | 'steer' | 'intervene' | 'blocked';
  allowed: boolean;
  reason: string;
  draftKey: string;
  transactionKey: string;
  kind: 'message' | 'intervention';
};

export function isTaskActive(task: TaskSummary | undefined | null): boolean {
  return !!task?.participants.some(participant =>
    ['starting', 'running', 'stopping'].includes(participant.status));
}

export function isBrowserOutcomeBlocked(task: TaskSummary | undefined | null): boolean {
  if (!task?.browserOutcomeUncertain) return false;
  const outcomeRunId = task.latestRun?.id ?? null;
  return task.browserOutcomeReviewedRunId !== outcomeRunId;
}

// Shared by the modal and the inline Task Space composer. This is only a UI gate:
// the host remains the authority for task/session ownership and execution state.
export function taskMessageGate(
  task: TaskSummary | undefined,
  sessionId: string,
  workspaceBusy: boolean,
): { allowed: boolean; reason: string } {
  if (!task) return { allowed: false, reason: '任务尚未读取' };
  if (task.archivedAt) return { allowed: false, reason: '请先取消归档，再继续任务' };
  const isActive = isTaskActive(task);
  const target = task.participants.find(participant => participant.sessionId === sessionId);
  if (!target) return { allowed: false, reason: '目标 Agent 不属于此任务' };
  if (task.pending.length) return { allowed: false, reason: '请先处理待办' };
  if (task.paused) return { allowed: false, reason: '任务已暂停，可调整并继续' };
  if (isActive) return { allowed: false, reason: '执行中，先暂停再调整要求' };
  if (workspaceBusy) return { allowed: false, reason: '另一项任务正在执行' };
  return { allowed: true, reason: '' };
}

/**
 * Resolves the single bottom CommandDock's allowed action for an existing task,
 * unifying normal sends, paused intervention, and running pause-and-steer while
 * keeping uncommitted drafts visible across task state transitions.
 */
export function commandDockTaskAction(
  task: TaskSummary | undefined | null,
  sessionId: string,
  workspaceBusy: boolean,
): CommandDockTaskAction {
  if (!task) {
    return {
      mode: 'blocked',
      allowed: false,
      reason: '任务尚未读取',
      draftKey: '',
      transactionKey: '',
      kind: 'message',
    };
  }
  const active = isTaskActive(task);
  const interveneKey = `${task.id}/intervene`;
  const messageKey = sessionId ? `${task.id}/${sessionId}` : '';
  const useIntervene = task.paused || active;
  const draftKey = messageKey || interveneKey;
  const transactionKey = useIntervene ? interveneKey : messageKey;
  const kind = useIntervene ? 'intervention' : 'message';

  if (task.archivedAt) {
    return { mode: 'blocked', allowed: false, reason: '请先取消归档，再继续任务', draftKey, transactionKey, kind };
  }
  if (isBrowserOutcomeBlocked(task)) {
    return {
      mode: 'blocked',
      allowed: false,
      reason: '浏览器动作结果待核对；先查看工作记录与截图，确认后才能继续',
      draftKey,
      transactionKey,
      kind,
    };
  }
  if (task.pending.length) {
    return { mode: 'blocked', allowed: false, reason: '请先处理待办', draftKey, transactionKey: messageKey, kind: 'message' };
  }
  if (task.paused) {
    if (workspaceBusy) {
      return { mode: 'blocked', allowed: false, reason: '另一项任务正在执行', draftKey, transactionKey: interveneKey, kind: 'intervention' };
    }
    return { mode: 'intervene', allowed: true, reason: '', draftKey, transactionKey: interveneKey, kind: 'intervention' };
  }
  if (active) {
    return { mode: 'steer', allowed: true, reason: '', draftKey, transactionKey: interveneKey, kind: 'intervention' };
  }
  if (!task.participants.some(participant => participant.sessionId === sessionId)) {
    return { mode: 'blocked', allowed: false, reason: '目标 Agent 不属于此任务', draftKey, transactionKey: messageKey, kind: 'message' };
  }
  if (workspaceBusy) {
    return { mode: 'blocked', allowed: false, reason: '另一项任务正在执行', draftKey, transactionKey: messageKey, kind: 'message' };
  }
  return { mode: 'send', allowed: true, reason: '', draftKey, transactionKey: messageKey, kind: 'message' };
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
