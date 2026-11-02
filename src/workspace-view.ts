import type { Store } from './store.ts';
import type { PendingAction, TaskDetail, TaskStatus, TaskSummary } from './workspace-contract.ts';

export function taskSummary(store: Store, taskId: string): TaskSummary {
  const task = store.workspace.task(taskId);
  const members = store.workspace.participants(taskId);
  const records = members.map(member => store.agents.get(task.projectId, member.sessionId));
  const events = store.agents.pending(task.projectId);
  const pending: PendingAction[] = [];
  for (const member of members) {
    for (const event of events.filter(event => event.agentId === member.sessionId)) {
      pending.push({ sessionId: member.sessionId, agentName: member.definition.name,
        request: event.interaction?.request ?? null, plan: event.plan ?? null });
    }
  }
  const latestRun = records.flatMap(record => {
    const run = store.agents.latestRun(task.projectId, record.id);
    return run ? [run] : [];
  }).filter(run => run.senderAgentId === null).sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;
  const active = records.find(record => ['starting', 'running', 'stopping'].includes(record.status));
  const failed = records.find(record => record.status === 'failed' && (!latestRun || record.id === latestRun.agentId));
  let status: TaskStatus = 'idle';
  if (task.paused) status = 'paused';
  else if (pending.length) status = 'waiting';
  else if (active) status = 'running';
  else if (failed) status = 'failed';
  else if (latestRun) status = latestRun.status === 'succeeded' ? 'succeeded' : latestRun.status === 'running' ? 'running' : latestRun.status;
  else if (records.some(record => record.status === 'interrupted')) status = 'interrupted';
  return {
    ...task, updatedAt: records.reduce((at, record) => record.updatedAt > at ? record.updatedAt : at, task.updatedAt),
    status, action: pending[0]?.request?.prompt ?? pending[0]?.plan?.summary ?? active?.action ?? failed?.action ?? latestRun?.result?.slice(0, 200) ?? '尚未执行',
    error: failed?.error ?? latestRun?.error ?? null, latestRun,
    participants: members.map((member, index) => {
      const record = records[index]!;
      return { sessionId: member.sessionId, definitionId: member.definitionId, name: member.definition.name,
        role: member.definition.role, model: record.model, toolIds: member.definition.toolIds,
        skillIds: member.definition.skillIds, status: record.status, action: record.action, error: record.error };
    }), pending, usage: store.workspace.taskUsage(task.id),
  };
}

export function taskDetail(store: Store, taskId: string): TaskDetail {
  const task = taskSummary(store, taskId);
  const names = new Map(task.participants.map(member => [member.sessionId, member.name]));
  const history = store.agents.participantHistory([...names.keys()]);
  return { task, messages: history.messages.map(message => ({ ...message,
    agentName: names.get(message.sessionId)!, senderName: message.senderAgentId ? names.get(message.senderAgentId) ?? '协作 Agent' : null })),
    events: history.events, runs: history.runs };
}
