import type { TaskSummary } from '../storage/workspace-contract.ts';

/** Delivery judgement only needs the fields that can create an unread task or a bubble. */
export type DeliveryTask = Pick<TaskSummary, 'id' | 'archivedAt' | 'status' | 'pending' | 'browserOutcomeUncertain' | 'latestRun' | 'browserOutcomeReviewedRunId'>;

export type DeliveryKeys = { review: boolean; pendingKeys: string[] };

export function deliveryKeys(item: DeliveryTask): DeliveryKeys {
  const review = item.browserOutcomeUncertain && item.latestRun !== null && item.latestRun.id !== item.browserOutcomeReviewedRunId;
  const pendingKeys = item.pending.flatMap(entry => [
    entry.plan && `plan:${entry.plan.planId}:${entry.plan.revision}`,
    entry.request && `request:${entry.request.requestId}`,
    entry.approval && `approval:${entry.approval.approvalId}`,
  ].filter((key): key is string => Boolean(key)));
  return { review, pendingKeys };
}

export function interventionKeys(item: DeliveryTask): string[] {
  const keys = deliveryKeys(item);
  return [
    ...(keys.review && item.latestRun ? [`review:${item.latestRun.id}`] : []),
    ...keys.pendingKeys,
  ].map(key => `${item.id}:${key}`);
}

export function collectUnreadDeliveryIds(previous: DeliveryTask[], current: DeliveryTask[], homeTaskId: string | null): string[] {
  const before = new Map(previous.map(task => [task.id, task]));
  const ids: string[] = [];
  for (const task of current) {
    if (task.archivedAt || task.id === homeTaskId) continue;
    const old = before.get(task.id);
    const nowKeys = deliveryKeys(task);
    if (!old) {
      if (nowKeys.review || nowKeys.pendingKeys.length > 0) ids.push(task.id);
      continue;
    }
    const oldKeys = deliveryKeys(old);
    const prevPending = new Set(oldKeys.pendingKeys);
    if ((old.status === 'running' && ['succeeded', 'failed', 'waiting'].includes(task.status))
      || (!oldKeys.review && nowKeys.review)
      || nowKeys.pendingKeys.some(key => !prevPending.has(key))) {
      ids.push(task.id);
    }
  }
  return ids;
}

export type DeliveryObservationOptions = {
  homeTaskId: string | null;
  mainVisible: boolean;
};

export type DeliveryObservation = {
  unreadIds: string[];
};

export function summarizeIslandEnvironment(tasks: DeliveryTask[], homeTaskId: string | null): {
  hasActiveTasks: boolean;
  hasPendingIntervention: boolean;
  pendingInterventionKey: string | null;
} {
  const workTasks = tasks.filter(task => !task.archivedAt && task.id !== homeTaskId);
  const pendingKeys = [...new Set(workTasks.flatMap(interventionKeys))].sort();
  return {
    hasActiveTasks: workTasks.some(task => task.status === 'running' || task.status === 'waiting' || task.status === 'queued'),
    hasPendingIntervention: pendingKeys.length > 0,
    pendingInterventionKey: pendingKeys.length ? pendingKeys.join('\n') : null,
  };
}

/** Incremental observer: keeps the previous snapshot so callers never hold module state. */
export function createDeliveryObserver() {
  let previous: DeliveryTask[] = [];
  return {
    reset(tasks: DeliveryTask[] = []) { previous = tasks; },
    observe(current: DeliveryTask[], options: DeliveryObservationOptions): DeliveryObservation {
      const unreadIds = options.mainVisible ? [] : collectUnreadDeliveryIds(previous, current, options.homeTaskId);
      previous = current;
      return { unreadIds };
    },
  };
}
