import { interventionKey } from './intervention-key.ts';
import { UserError } from './domain.ts';
import type { Store } from './store.ts';
import type {
  HomeDetail, HomeTaskRef, PendingAction, TaskArtifactRef, TaskDetail, TaskOutcomeSnapshot, TaskRecord, TaskStatus,
  TaskSummary, UsageTotals,
} from './workspace-contract.ts';
import { TASK_OUTCOME_MAX_ARTIFACTS, TASK_OUTCOME_SUMMARY_MAX_CHARS } from './workspace-contract.ts';
import type { AgentStoredEvent, AgentTurn } from './agent-contract.ts';

export type {
  TaskArtifactRef, TaskOutcomeSnapshot,
} from './workspace-contract.ts';

/** Capability-owned judgement of an unconfirmed external side effect; storage stays adapter-agnostic. */
export type SideEffectReview = (run: AgentTurn | null, events: AgentStoredEvent[] | undefined) => boolean;

const UNCERTAIN_RUN_STATUSES = new Set<AgentTurn['status']>(['failed', 'cancelled', 'interrupted']);

type SummaryBatchOptions = {
  usage?: Map<string, UsageTotals | null>;
};

function buildTaskSummariesWithEvents(
  store: Store,
  tasks: readonly TaskRecord[],
  isSideEffectUncertain: SideEffectReview,
  options: SummaryBatchOptions = {},
): Array<{ summary: TaskSummary; latestRunEvents: AgentStoredEvent[] | undefined }> {
  if (!tasks.length) return [];
  const participantsByTask = store.workspace.participantsForTasks(tasks.map(task => task.id));
  const allSessionIds: string[] = [];
  for (const task of tasks) {
    for (const member of participantsByTask.get(task.id) ?? []) allSessionIds.push(member.sessionId);
  }
  const recordsById = store.agents.getMany(allSessionIds);
  const allPending = store.agents.pending(allSessionIds, 'display');
  const pendingBySession = new Map<string, AgentStoredEvent[]>();
  for (const event of allPending) {
    let list = pendingBySession.get(event.agentId);
    if (!list) {
      list = [];
      pendingBySession.set(event.agentId, list);
    }
    list.push(event);
  }
  const latestRunsBySession = store.agents.latestRuns(allSessionIds);
  const usageMap = options.usage
    ?? (tasks.length === 1
      ? new Map<string, UsageTotals | null>([[tasks[0]!.id, store.workspace.taskUsage(tasks[0]!.id)]])
      : store.workspace.taskUsageAll());

  const prepared = tasks.map(task => {
    const members = participantsByTask.get(task.id) ?? [];
    const records = members.map(member => {
      const record = recordsById.get(member.sessionId);
      if (!record) throw new UserError('找不到该任务会话。', 404);
      return record;
    });
    const latestRun = records.flatMap(record => {
      const run = latestRunsBySession.get(record.id);
      return run ? [run] : [];
    }).filter(run => run.senderAgentId === null)
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0] ?? null;
    return { task, members, records, latestRun };
  });

  const runPairsToFetch: Array<{ agentId: string; runId: string }> = [];
  for (const item of prepared) {
    if (item.latestRun && UNCERTAIN_RUN_STATUSES.has(item.latestRun.status)) {
      runPairsToFetch.push({ agentId: item.latestRun.agentId, runId: item.latestRun.id });
    }
  }
  const { eventsByRun, incompleteRuns } = store.agents.eventsForRuns(runPairsToFetch);

  return prepared.map(({ task, members, records, latestRun }) => {
    const identity = new Map(members.map(member => [member.sessionId, member]));
    const taskPendingEvents = members.flatMap(member => pendingBySession.get(member.sessionId) ?? [])
      .sort((a, b) => a.id - b.id);
    const pending: PendingAction[] = taskPendingEvents.flatMap(event => {
      const member = identity.get(event.agentId);
      return member ? [{
        sessionId: member.sessionId, runId: event.runId,
        interventionKey: interventionKey(event.agentId, event.interaction ?? event.plan ?? event.approval!),
        agentName: member.agent.name,
        occurredAt: event.at,
        request: event.interaction?.request ?? null,
        plan: event.plan ?? null,
        approval: event.approval ?? null,
      }] : [];
    });
    // A settled Run can only be outcome-uncertain when it failed or was interrupted; skip the parse.
    const latestRunEvents = latestRun && UNCERTAIN_RUN_STATUSES.has(latestRun.status)
      ? (eventsByRun.get(`${latestRun.agentId}\u0000${latestRun.id}`) ?? [])
      : undefined;
    const latestRunOutcomeUncertain = latestRun
      ? task.browserOutcomeReviewedRunId === latestRun.id || incompleteRuns.has(latestRun.id)
        || isSideEffectUncertain(latestRun, latestRunEvents)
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
    const summary: TaskSummary = {
      ...task,
      updatedAt: records.reduce((at, record) => record.updatedAt > at ? record.updatedAt : at, task.updatedAt),
      status,
      action: pending[0]?.request?.prompt ?? pending[0]?.plan?.summary ?? pending[0]?.approval?.actionSummary
        ?? active?.action ?? failed?.action ?? latestRunAction ?? interruptedRecord?.action ?? '尚未执行',
      error: failed?.error ?? latestRun?.error ?? null,
      failure: latestRun?.failure ?? null,
      latestRun,
      browserOutcomeUncertain: latestRunOutcomeUncertain,
      ...(latestRunOutcomeUncertain && latestRun && task.browserOutcomeReviewedRunId !== latestRun.id
        ? { reviewInterventionKey: interventionKey(latestRun.agentId, { reviewRunId: latestRun.id }) } : {}),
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
      usage: usageMap.get(task.id) ?? null,
    };
    return { summary, latestRunEvents };
  });
}

export function taskSummaries(
  store: Store,
  tasks: readonly TaskRecord[],
  isSideEffectUncertain: SideEffectReview,
  options: SummaryBatchOptions = {},
): TaskSummary[] {
  return buildTaskSummariesWithEvents(store, tasks, isSideEffectUncertain, options).map(item => item.summary);
}

export function taskSummary(store: Store, taskId: string, isSideEffectUncertain: SideEffectReview,
  preload?: { task?: TaskRecord; usage?: UsageTotals | null }): TaskSummary {
  const task = preload?.task ?? store.workspace.task(taskId);
  const options: SummaryBatchOptions = {
    ...(preload?.usage !== undefined ? { usage: new Map([[task.id, preload.usage]]) } : {}),
  };
  return buildTaskSummariesWithEvents(store, [task], isSideEffectUncertain, options)[0]!.summary;
}

export function taskDetail(store: Store, taskId: string, isSideEffectUncertain: SideEffectReview): TaskDetail {
  const record = store.workspace.task(taskId);
  const { summary: task, latestRunEvents: preloadedRunEvents } = buildTaskSummariesWithEvents(
    store,
    [record],
    isSideEffectUncertain,
  )[0]!;
  const names = new Map(task.participants.map(member => [member.sessionId, member.name]));
  const history = store.agents.participantHistory([...names.keys()]);
  const latestRunEvents = task.browserOutcomeUncertain && task.latestRun
    ? (preloadedRunEvents ?? store.agents.eventsForRun(task.latestRun.agentId, task.latestRun.id))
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

export function dispatchItems(events: AgentStoredEvent[], receipts = events) {
  const byTarget = new Map(receipts.flatMap(({ runId, dispatchReceipt: item }) =>
    item ? [[`${runId}:${item.dispatchId}:${item.taskId}`, item] as const] : []));
  return events.flatMap(({ runId, taskDispatch: dispatch, id }) => dispatch
    ? dispatch.taskIds.map(taskId => {
      const receipt = byTarget.get(`${runId}:${dispatch.dispatchId}:${taskId}`);
      return { eventId: id, kind: dispatch.kind, dispatchId: dispatch.dispatchId, taskId,
        sessionId: receipt?.sessionId ?? null, runId: receipt?.runId ?? (dispatch.kind === 'continued' ? dispatch.targetRunId ?? null : null),
        outcome: receipt?.outcome ?? 'unknown' as const };
    }) : []);
}

export function homeDetail(store: Store, homeTaskId: string, isSideEffectUncertain: SideEffectReview): HomeDetail {
  const detail = taskDetail(store, homeTaskId, isSideEffectUncertain);
  const tasks = new Map(store.workspace.tasks().map(task => [task.id, task]));
  const dispatchEvents = store.agents.taskDispatchEvents(detail.task.primarySessionId);
  const receipts = store.agents.dispatchReceipts(detail.task.primarySessionId,
    dispatchEvents.map(event => event.taskDispatch!.dispatchId));
  const outcomes = new Map(dispatchItems(dispatchEvents, receipts).map(item => [`${item.eventId}:${item.taskId}`, item.outcome]));
  const referencedTasks: TaskRecord[] = [];
  const seenReferenced = new Set<string>();
  for (const event of dispatchEvents) {
    for (const taskId of event.taskDispatch?.taskIds ?? []) {
      if (seenReferenced.has(taskId)) continue;
      const targetTask = tasks.get(taskId);
      if (targetTask) {
        seenReferenced.add(taskId);
        referencedTasks.push(targetTask);
      }
    }
  }
  const summaries = new Map(
    taskSummaries(store, referencedTasks, isSideEffectUncertain).map(summary => [summary.id, summary]),
  );
  const reassigned = new Set(dispatchEvents.flatMap(({ taskDispatch: item }) =>
    item?.kind === 'reassigned' ? [item.supersedesDispatchId ?? item.targetRunId] : []));
  const refs: HomeTaskRef[] = dispatchEvents.flatMap(event => {
    const dispatch = event.taskDispatch;
    if (!dispatch) return [];
    const refs = dispatch.taskIds.map(taskId => {
      const task = tasks.get(taskId);
      const outcome = outcomes.get(`${event.id}:${taskId}`)!;
      return task
        ? { taskId, outcome, title: task.title, status: summaries.get(taskId)!.status, archived: task.archivedAt !== null }
        : { taskId, outcome, title: '已删除的任务', status: 'deleted' as const, archived: false };
    });
    const target = dispatch.targetTaskId ? tasks.get(dispatch.targetTaskId) : undefined;
    const canReassign = dispatch.kind === 'continued' && Boolean(target) && !target!.home
      && !reassigned.has(dispatch.dispatchId) && !(dispatch.targetRunId && reassigned.has(dispatch.targetRunId));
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

function isFileWrite(file: AgentStoredEvent['localFileAction']): file is NonNullable<typeof file> {
  return file?.outcome === 'completed' && (file.action === 'write' || file.action === 'edit');
}

function artifactSummary(events: AgentStoredEvent[], limit: number) {
  const refs = new Map<string, TaskArtifactRef>();
  for (const event of events) {
    const add = (kind: TaskArtifactRef['kind'], path: string, label?: string, relativePath: string | null = path) => {
      // Keep the full identity for deduplication only. Two grants may contain the same basename.
      const key = `${kind}\u0000${path}`;
      refs.delete(key);
      refs.set(key, {
        sessionId: event.agentId, runId: event.runId, at: event.at, kind,
        name: boundedText(label?.trim() || basename(path), 200),
        relativePath: relativePath && !/^(?:[\\/]|[a-z]:[\\/])/i.test(relativePath) ? relativePath : null,
      });
    };
    for (const attachment of event.screenAttachments ?? []) {
      if (attachment.path) add('screenshot', attachment.path, attachment.label);
    }
    const screenshot = event.browserAction?.screenshot;
    if (screenshot) add('screenshot', screenshot, '网页截图');
    const file = event.localFileAction;
    if (isFileWrite(file)) {
      const path = file.absolutePath ?? file.path;
      if (path) add('file', path, file.path && basename(file.path), file.path ?? null);
    }
    if (event.commandAction?.logPath) add('report', event.commandAction.logPath);
  }
  return { artifactCount: refs.size, artifacts: limit ? [...refs.values()].reverse().slice(0, limit) : [] };
}

function describeRun(summary: TaskSummary, run: AgentTurn | null, uncertain: boolean, maxChars: number, exact = false) {
  // Legacy unbound gates still block the current session, but cannot prove anything about a specific Run.
  const pending = run && (summary.pending.find(item => item.sessionId === run.agentId && item.runId === run.id)
    ?? (!exact && run.status === 'running' && summary.pending.find(item => item.sessionId === run.agentId && !item.runId)));
  const pendingReason = pending
    ? boundedText(pending.approval?.actionSummary ?? pending.plan?.summary ?? pending.request?.prompt ?? '', maxChars) || null
    : null;
  let text: string;
  if (!run) text = '尚未执行';
  else if (pendingReason) text = `等待处理：${pendingReason}`;
  else if (run.status === 'succeeded') text = run.result?.trim() || '已完成';
  else if (run.status === 'failed') text = run.error?.trim() || '执行失败';
  else if (run.status === 'cancelled') text = run.error?.trim() || '已取消';
  else if (run.status === 'interrupted') text = run.error?.trim() || '已中断';
  else text = '正在执行';
  if (uncertain) {
    const warning = '（浏览器结果未经确认）';
    text = boundedText(text, maxChars - warning.length) + warning;
  }
  return { outcomeSummary: boundedText(text, maxChars), pendingReason, browserOutcomeUncertain: uncertain };
}

function recentArtifacts(store: Store, summary: TaskSummary, limit: number) {
  return artifactSummary(store.agents.recentEvents(summary.participants.map(member => member.sessionId)), limit);
}

export function readTaskListOutcomes(store: Store, tasks: TaskRecord[], review: SideEffectReview) {
  return taskSummaries(store, tasks, review).map(summary => ({
    taskId: summary.id, title: summary.title, status: summary.status, updatedAt: summary.updatedAt,
    outcomeSummary: describeRun(summary, summary.latestRun, summary.browserOutcomeUncertain,
      TASK_OUTCOME_SUMMARY_MAX_CHARS).outcomeSummary,
    artifactCount: recentArtifacts(store, summary, 0).artifactCount,
  }));
}

/** Only the host may select a dispatch target. An invalid pair never falls back to the latest Run. */
export function readTaskOutcome(
  store: Store,
  taskId: string,
  isSideEffectUncertain: SideEffectReview,
  options: { maxSummaryChars?: number; maxArtifacts?: number; target?: { sessionId: string; runId: string } } = {},
): TaskOutcomeSnapshot {
  const { summary, latestRunEvents } = buildTaskSummariesWithEvents(
    store, [store.workspace.task(taskId)], isSideEffectUncertain,
  )[0]!;
  const maxChars = Math.max(1, Math.min(options.maxSummaryChars ?? TASK_OUTCOME_SUMMARY_MAX_CHARS,
    TASK_OUTCOME_SUMMARY_MAX_CHARS));
  const limit = Math.max(0, Math.min(options.maxArtifacts ?? TASK_OUTCOME_MAX_ARTIFACTS, TASK_OUTCOME_MAX_ARTIFACTS));
  const { target } = options;
  const latest = summary.latestRun;
  const run = !target ? latest : summary.participants.some(member => member.sessionId === target.sessionId)
    ? store.agents.turn(target.sessionId, target.runId) : null;
  const isLatest = run && run.id === latest?.id;
  const events = run ? (isLatest && latestRunEvents) || store.agents.eventsForRun(run.agentId, run.id) : [];
  const uncertain = isLatest ? summary.browserOutcomeUncertain
    : !!run && (summary.browserOutcomeReviewedRunId === run.id || isSideEffectUncertain(run, events));
  const description = describeRun(summary, run, uncertain, maxChars, !!target);
  if (target && !run) description.outcomeSummary = boundedText('无法确认指定轮次', maxChars);
  return {
    taskId: summary.id, title: summary.title, status: summary.status,
    archived: summary.archivedAt !== null, updatedAt: summary.updatedAt,
    latestRunId: latest?.id ?? null, latestRunStatus: latest?.status ?? null,
    ...description, ...recentArtifacts(store, summary, limit),
    runEvidence: run ? {
      sessionId: run.agentId, runId: run.id, status: run.status, ...artifactSummary(events, limit),
      hasFileWrites: events.some(event => isFileWrite(event.localFileAction)),
    } : null,
  };
}
