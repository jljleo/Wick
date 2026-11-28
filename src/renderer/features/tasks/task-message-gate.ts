import type { AgentStoredEvent } from '../../../core/agent-contract.ts';
import type { TaskSubmission, TaskSummary } from '../../../storage/workspace-contract.ts';
import { api } from '../../lib/api.ts';
import type { SendTransaction } from '../../stores/shell.ts';

export interface CompanionTimeline {
  visibleSteps: AgentStoredEvent[];
  stepCount: number;
}

function isNoisyTimelineEvent(event: AgentStoredEvent): boolean {
  if (event.browserAction) return false;
  const text = event.text.trim();
  return /^Agent\s*·/.test(text)
    || /^浏览器执行(?:已开始|完成)/.test(text)
    || /^浏览器动作(?:开始|完成)$/.test(text);
}

export function buildCompanionTimeline(events: AgentStoredEvent[] | undefined): CompanionTimeline {
  const visibleSteps = (events ?? []).filter(event =>
    event.kind !== 'message' && !event.usage && !isNoisyTimelineEvent(event));
  const browserStepCount = visibleSteps.filter(event => Boolean(event.browserAction)).length;

  return {
    visibleSteps,
    stepCount: browserStepCount || visibleSteps.length,
  };
}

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
