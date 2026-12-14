import type { Store } from './store.ts';
import type {
  HomeDetail, HomeTaskRef, PendingAction, TaskArtifactRef, TaskDetail, TaskOutcomeSnapshot, TaskRecord, TaskStatus,
  TaskSummary, UsageTotals,
} from './workspace-contract.ts';
import { TASK_OUTCOME_MAX_ARTIFACTS, TASK_OUTCOME_SUMMARY_MAX_CHARS } from './workspace-contract.ts';
import type { AgentStoredEvent, AgentTurn } from '../core/agent-contract.ts';

export type {
  TaskArtifactRef, TaskOutcomeSnapshot,
} from './workspace-contract.ts';

/** Capability-owned judgement of an unconfirmed external side effect; storage stays adapter-agnostic. */
export type SideEffectReview = (run: AgentTurn | null, events: AgentStoredEvent[] | undefined) => boolean;

export function taskSummary(store: Store, taskId: string, isSideEffectUncertain: SideEffectReview,
  preload?: { task?: TaskRecord; usage?: UsageTotals | null; queued?: boolean }): TaskSummary {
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
      approval: event.approval ?? null,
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
  else if (preload?.queued) status = 'queued';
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
    action: pending[0]?.request?.prompt ?? pending[0]?.plan?.summary ?? pending[0]?.approval?.actionSummary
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

export function taskDetail(store: Store, taskId: string, isSideEffectUncertain: SideEffectReview,
  options: { queued?: boolean } = {}): TaskDetail {
  const task = taskSummary(store, taskId, isSideEffectUncertain, { queued: options.queued });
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

export function homeDetail(store: Store, homeTaskId: string, isSideEffectUncertain: SideEffectReview,
  options: { queued?: boolean; queuedTaskIds?: Set<string> } = {}): HomeDetail {
  const detail = taskDetail(store, homeTaskId, isSideEffectUncertain, options);
  const tasks = new Map(store.workspace.tasks().map(task => [task.id, task]));
  const summaries = new Map<string, TaskSummary>();
  const summaryFor = (taskId: string) => {
    if (!summaries.has(taskId)) summaries.set(taskId, taskSummary(store, taskId, isSideEffectUncertain,
      options.queuedTaskIds ? { queued: options.queuedTaskIds.has(taskId) } : undefined));
    return summaries.get(taskId)!;
  };
  const dispatchEvents = store.agents.taskDispatchEvents(store.workspace.task(homeTaskId).primarySessionId);
  const reassigned = new Set(dispatchEvents.flatMap(event => event.taskDispatch?.kind === 'reassigned'
    && event.taskDispatch.targetRunId ? [event.taskDispatch.targetRunId] : []));
  const refs: HomeTaskRef[] = dispatchEvents.flatMap(event => {
    const dispatch = event.taskDispatch;
    if (!dispatch) return [];
    const refs = dispatch.taskIds.map(taskId => {
      const task = tasks.get(taskId);
      return task
        ? { taskId, title: task.title, status: summaryFor(taskId).status, archived: task.archivedAt !== null }
        : { taskId, title: '已删除的任务', status: 'deleted' as const, archived: false };
    });
    const target = dispatch.targetTaskId ? tasks.get(dispatch.targetTaskId) : undefined;
    const canReassign = dispatch.kind === 'continued' && Boolean(target) && !target!.home
      && !reassigned.has(dispatch.targetRunId ?? '');
    return [{
      dispatchId: dispatch.dispatchId, eventId: event.id, at: event.at, kind: dispatch.kind,
      tasks: refs, canReassign,
      ...(dispatch.targetTaskId ? { targetTaskId: dispatch.targetTaskId } : {}),
      ...(dispatch.targetRunId ? { targetRunId: dispatch.targetRunId } : {}),
      ...(dispatch.supersededByTaskId ? { supersededByTaskId: dispatch.supersededByTaskId } : {}),
    }];
  });
  return { ...detail, home: detail.task, taskRefs: refs };
}

/** Collapse whitespace and clamp to a summary budget without ever exceeding it in UTF-16 length. */
function boundedText(value: string, maxChars: number): string {
  const collapsed = value.replace(/\s+/g, ' ').trim();
  if (collapsed.length <= maxChars) return collapsed;
  // Budget by UTF-16 length so astral characters (emoji) cannot exceed the Zod `.max()` bound.
  let bounded = '';
  for (const char of collapsed) {
    if (bounded.length + char.length > maxChars) break;
    bounded += char;
  }
  return bounded;
}

function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

/** Artifact-like evidence persisted on the Run timeline, oldest-first in event order. */
function artifactRefs(events: AgentStoredEvent[]): TaskArtifactRef[] {
  const refs: TaskArtifactRef[] = [];
  for (const event of events) {
    for (const attachment of event.screenAttachments ?? []) {
      if (attachment.path) {
        refs.push({ kind: 'screenshot', name: boundedText(attachment.label, 200) || basename(attachment.path),
          relativePath: attachment.path, at: event.at });
      }
    }
    const browserScreenshot = event.browserAction?.screenshot;
    if (browserScreenshot) {
      refs.push({ kind: 'screenshot', name: '网页截图', relativePath: browserScreenshot, at: event.at });
    }
    const fileAction = event.localFileAction;
    if (fileAction?.outcome === 'completed' && ['write', 'edit'].includes(fileAction.action)) {
      const path = fileAction.path ?? fileAction.absolutePath;
      if (path) {
        refs.push({ kind: 'file', name: boundedText(basename(path), 200) || '本地文件',
          relativePath: fileAction.path ?? null, at: event.at });
      }
    }
    const logPath = event.commandAction?.logPath;
    if (logPath) {
      refs.push({ kind: 'report', name: boundedText(basename(logPath), 200) || '命令日志',
        relativePath: logPath, at: event.at });
    }
  }
  return refs;
}

/**
 * Read-only "what happened in this Task?" projection: latest Run conclusion, blocking Intervention reason and
 * delivered Artifacts. It never writes, starts a Run, calls a model or opens an Approval; ProactivityModule
 * reuses it for `TaskSettled` / `CommitmentDue` evidence.
 */
export function readTaskOutcome(
  store: Store,
  taskId: string,
  isSideEffectUncertain: SideEffectReview,
  options: { queued?: boolean; maxSummaryChars?: number; maxArtifacts?: number } = {},
): TaskOutcomeSnapshot {
  const summary = taskSummary(store, taskId, isSideEffectUncertain, options.queued === undefined
    ? undefined : { queued: options.queued });
  const maxSummaryChars = Math.max(1, Math.min(options.maxSummaryChars ?? TASK_OUTCOME_SUMMARY_MAX_CHARS,
    TASK_OUTCOME_SUMMARY_MAX_CHARS));
  const maxArtifacts = Math.max(0, Math.min(options.maxArtifacts ?? TASK_OUTCOME_MAX_ARTIFACTS,
    TASK_OUTCOME_MAX_ARTIFACTS));
  const latest = summary.latestRun;
  const pending = summary.pending[0];
  const pendingReason = pending
    ? boundedText(pending.approval?.actionSummary ?? pending.plan?.summary ?? pending.request?.prompt ?? '',
      maxSummaryChars) || null
    : null;
  let outcomeSummary: string;
  if (!latest) outcomeSummary = '尚未执行';
  else if (pendingReason) outcomeSummary = `等待处理：${pendingReason}`;
  else if (latest.status === 'succeeded') outcomeSummary = latest.result?.trim() || '已完成';
  else if (latest.status === 'failed') outcomeSummary = latest.error?.trim() || '执行失败';
  else if (latest.status === 'cancelled') outcomeSummary = latest.error?.trim() || '已取消';
  else if (latest.status === 'interrupted') outcomeSummary = latest.error?.trim() || '已中断';
  else outcomeSummary = '正在执行';
  if (summary.browserOutcomeUncertain) outcomeSummary = `${outcomeSummary}（浏览器结果未经确认）`;

  const sessionIds = summary.participants.map(member => member.sessionId);
  // participantHistory is the existing batched read (newest 500 events per Task), so the 12 references really
  // are the most recent ones without a per-Task message scan.
  const events = sessionIds.length ? store.agents.participantHistory(sessionIds).events : [];
  const all = artifactRefs(events);
  const seen = new Set<string>();
  const artifacts: TaskArtifactRef[] = [];
  for (let index = all.length - 1; index >= 0 && artifacts.length < maxArtifacts; index -= 1) {
    const ref = all[index]!;
    const key = `${ref.kind}\u0000${ref.relativePath ?? ref.name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    artifacts.push(ref);
  }
  const artifactCount = new Set(all.map(ref => `${ref.kind}\u0000${ref.relativePath ?? ref.name}`)).size;

  return {
    taskId: summary.id,
    title: summary.title,
    status: summary.status,
    archived: summary.archivedAt !== null,
    updatedAt: summary.updatedAt,
    latestRunId: latest?.id ?? null,
    latestRunStatus: latest?.status ?? null,
    outcomeSummary: boundedText(outcomeSummary, maxSummaryChars),
    pendingReason,
    browserOutcomeUncertain: summary.browserOutcomeUncertain,
    artifactCount,
    artifacts,
  };
}
