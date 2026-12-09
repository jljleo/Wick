import type { Store } from './store.ts';
import type { PendingAction, TaskDetail, TaskRecord, TaskStatus, TaskSummary, UsageTotals } from './workspace-contract.ts';
import type { AgentStoredEvent, AgentTurn } from '../core/agent-contract.ts';

/** Capability-owned judgement of an unconfirmed external side effect; storage stays adapter-agnostic. */
export type SideEffectReview = (run: AgentTurn | null, events: AgentStoredEvent[] | undefined) => boolean;

export function taskSummary(store: Store, taskId: string, isSideEffectUncertain: SideEffectReview,
  preload?: { task?: TaskRecord; usage?: UsageTotals | null }): TaskSummary {
  const task = preload?.task ?? store.workspace.task(taskId);
  const members = store.workspace.participants(taskId);
  const records = members.map(member => store.agents.get(member.sessionId));
  const identity = new Map(members.map(member => [member.sessionId, member]));
  const events = store.agents.pending(members.map(member => member.sessionId));
  const pending: PendingAction[] = events.flatMap(event => {
    const member = identity.get(event.agentId);
    return member ? [{
      sessionId: member.sessionId,
      agentName: member.agent.name,
      request: event.interaction?.request ?? null,
      plan: event.plan ?? null,
    }] : [];
  });
  const latestRun = records.flatMap(record => {
    const run = store.agents.latestRun(record.id);
    return run ? [run] : [];
  }).filter(run => run.senderAgentId === null)
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;
  // A settled Run can only be outcome-uncertain when it failed or was interrupted; skip the parse.
  const latestRunEvents = latestRun && ['failed', 'cancelled', 'interrupted'].includes(latestRun.status)
    ? store.agents.eventsForRun(latestRun.agentId, latestRun.id) : undefined;
  const latestRunOutcomeUncertain = latestRun
    ? task.browserOutcomeReviewedRunId === latestRun.id || isSideEffectUncertain(latestRun, latestRunEvents)
    : false;
  const active = records.find(record => ['starting', 'running', 'stopping'].includes(record.status));
  const failed = records.find(record => record.status === 'failed'
    && (!latestRun || record.id === latestRun.agentId));
  const latestRunRecord = latestRun ? records.find(record => record.id === latestRun.agentId) : undefined;
  const interruptedRecord = records.find(record => record.status === 'interrupted');
  const latestRunAction = latestRun
    ? (latestRun.status === 'succeeded'
      ? latestRun.result?.slice(0, 200)
      : (latestRun.error?.slice(0, 200) ?? latestRunRecord?.action ?? latestRun.result?.slice(0, 200)))
    : undefined;
  let status: TaskStatus = 'idle';
  if (task.paused) status = 'paused';
  else if (pending.length) status = 'waiting';
  else if (active) status = 'running';
  else if (failed) status = 'failed';
  else if (latestRun) {
    status = latestRun.status === 'succeeded' ? 'succeeded'
      : latestRun.status === 'running' ? 'running' : latestRun.status;
  } else if (interruptedRecord) status = 'interrupted';
  return {
    ...task,
    updatedAt: records.reduce((at, record) => record.updatedAt > at ? record.updatedAt : at, task.updatedAt),
    status,
    action: pending[0]?.request?.prompt ?? pending[0]?.plan?.summary
      ?? active?.action ?? failed?.action ?? latestRunAction ?? interruptedRecord?.action ?? '尚未执行',
    error: failed?.error ?? latestRun?.error ?? null,
    failure: latestRun?.failure ?? null,
    latestRun,
    browserOutcomeUncertain: latestRunOutcomeUncertain,
    participants: members.map((member, index) => {
      const record = records[index]!;
      return {
        sessionId: member.sessionId,
        name: member.agent.name,
        model: member.agent.model,
        toolIds: [...member.agent.toolIds],
        skillIds: [...member.agent.skillIds],
        status: record.status,
        action: record.action,
        error: record.error,
      };
    }),
    pending,
    usage: preload?.usage !== undefined ? preload.usage : store.workspace.taskUsage(task.id),
  };
}

export function taskDetail(store: Store, taskId: string, isSideEffectUncertain: SideEffectReview): TaskDetail {
  const task = taskSummary(store, taskId, isSideEffectUncertain);
  const names = new Map(task.participants.map(member => [member.sessionId, member.name]));
  const history = store.agents.participantHistory([...names.keys()]);
  const latestRunEvents = task.browserOutcomeUncertain && task.latestRun
    ? store.agents.eventsForRun(task.latestRun.agentId, task.latestRun.id)
    : [];
  const events = new Map(history.events.map(event => [event.id, event]));
  for (const event of latestRunEvents) events.set(event.id, event);
  return {
    task,
    messageCursor: store.agents.messageCursor([...names.keys()]),
    messages: history.messages.map(message => ({
      ...message,
      agentName: names.get(message.sessionId)!,
      senderName: message.senderAgentId ? names.get(message.senderAgentId) ?? null : null,
    })),
    events: [...events.values()].sort((a, b) => a.id - b.id),
    runs: history.runs,
  };
}
