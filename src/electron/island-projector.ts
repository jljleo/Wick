import type { OfferRecord, OfferSourceKind } from '../core/proactivity-contract.ts';
import type { CommitmentRecord } from '../core/proactivity-contract.ts';
import type { PendingAction, TaskStatus, TaskSummary } from '../storage/workspace-contract.ts';

/**
 * The single pure surface decision for the companion island. No Electron, fs or module-level mutable
 * state lives here: every call derives the whole projection from its input, which keeps host wiring,
 * window topology tests and the renderer on one contract.
 */
export type IslandSurface =
  | 'desktop_control' | 'stealth' | 'voice_listening' | 'drop_zone'
  | 'input' | 'approval' | 'delivery' | 'offer' | 'live_tasks' | 'hover_peek' | 'idle';

/** Lower number wins; `voice_listening` and `drop_zone` share the drag/voice level by design. */
export const ISLAND_SURFACE_PRIORITY: Record<IslandSurface, number> = {
  desktop_control: 1,
  stealth: 2,
  voice_listening: 3,
  drop_zone: 3,
  input: 4,
  approval: 5,
  delivery: 6,
  offer: 7,
  live_tasks: 8,
  hover_peek: 9,
  idle: 10,
};

export type IslandSurfaceInputs = {
  stealth: boolean;
  desktopControlActive: boolean;
  voiceListeningActive: boolean;
  dragInWakeZone: boolean;
  drawerOpen: boolean;
  hovering: boolean;
};

/** Only the task fields that can create an approval, an unread delivery or a live-task hint. */
export type IslandTaskSnapshot = Pick<
  TaskSummary,
  'id' | 'title' | 'archivedAt' | 'status' | 'pending' | 'browserOutcomeUncertain'
  | 'latestRun' | 'browserOutcomeReviewedRunId' | 'updatedAt' | 'action' | 'error'
>;

export type IslandPendingIntervention = {
  taskId: string;
  title: string;
  summary: string;
  interventionKey: string;
  /** Strictly monotonic live arrival sequence; lowest (oldest) wins FIFO focus. */
  arrivalSeq?: number;
  /** ISO fallback timestamp for persisted pre-restart interventions without a live sequence. */
  occurredAt?: string;
};

export type ProjectedOfferAction = {
  id: string;
  label: string;
  kind: 'open_workbench' | 'dispatch_home' | 'dispatch_task';
  taskId: string | null;
};

export type ProjectedOfferCard = {
  offerId: string;
  taskId: string | null;
  sourceKind: OfferSourceKind;
  category: string;
  title: string;
  reason: string;
  preview: string;
  actions: ProjectedOfferAction[];
  expiresAt: string;
  /** True only when the Tier-1 auto-popup was collapsed; the offer still lives in `groupedQueue.offers`. */
  collapsed: boolean;
};

export type IslandApprovalCard = {
  kind: 'approval';
  taskId: string;
  title: string;
  summary: string;
  interventionKey: string;
};

export type IslandDeliveryCard = {
  kind: 'delivery';
  taskId: string;
  title: string;
  summary: string;
  status: TaskStatus;
  reviewRequired: boolean;
  mergedOffer?: ProjectedOfferCard | null;
};

export type IslandOfferCard = { kind: 'offer'; offer: ProjectedOfferCard };

export type IslandFocusCard = IslandApprovalCard | IslandDeliveryCard | IslandOfferCard;

export type IslandGroupedQueue = {
  approvals: IslandApprovalCard[];
  deliveries: IslandDeliveryCard[];
  /** Excludes offers already merged into a delivery card; collapsed offers stay here. */
  offers: ProjectedOfferCard[];
};

export type IslandProjection = {
  surface: IslandSurface;
  priority: number;
  focusCard: IslandFocusCard | null;
  /** Total actionable items across approvals + deliveries + unmerged offers. */
  pendingCount: number;
  /** `Math.max(0, pendingCount - (focusCard ? 1 : 0))`, i.e. what the `+N` badge shows. */
  overflowCount: number;
  groupedQueue: IslandGroupedQueue;
};

export type IslandProjectorInput = {
  tasks?: readonly IslandTaskSnapshot[];
  unreadTaskIds?: readonly string[];
  pendingInterventions?: readonly IslandPendingIntervention[];
  activeOffers?: readonly OfferRecord[];
  /** Accepted for the host feed; ticket 03 turns due commitments into offers before projection. */
  dueCommitments?: readonly CommitmentRecord[];
  focusedTaskId?: string | null;
  /** Workbench focus alone never clears unread; it only suppresses approval/hover auto-popups. */
  workbenchFocused?: boolean;
  collapsedOfferIds?: readonly string[];
  dismissedInterventionKey?: string | null;
  /** Currently focused approval card key; keeps focus pinned on arrival of newer interventions. */
  currentFocusInterventionKey?: string | null;
  homeTaskId?: string | null;
  /** Explicit live-task hint for callers that only track booleans (legacy controller environment). */
  hasActiveTasks?: boolean;
  /** ISO time used to withdraw expired offers; omitted means "trust the caller filtered them". */
  now?: string;
  island: IslandSurfaceInputs;
};

export type DeliveryKeys = { review: boolean; pendingKeys: string[] };

const ACTIVE_STATUSES = new Set<TaskStatus>(['running', 'waiting']);

function reviewRequired(item: IslandTaskSnapshot): boolean {
  return item.browserOutcomeUncertain
    && item.latestRun !== null
    && item.latestRun.id !== item.browserOutcomeReviewedRunId;
}

export function deliveryKeys(item: IslandTaskSnapshot): DeliveryKeys {
  const review = reviewRequired(item);
  const pendingKeys = item.pending.flatMap(entry => [
    entry.plan && `plan:${entry.plan.planId}:${entry.plan.revision}`,
    entry.request && `request:${entry.request.requestId}`,
    entry.approval && `approval:${entry.approval.approvalId}`,
  ].filter((key): key is string => Boolean(key)));
  return { review, pendingKeys };
}

export function interventionKeys(item: IslandTaskSnapshot): string[] {
  const keys = deliveryKeys(item);
  return [
    ...(keys.review && item.latestRun ? [`review:${item.latestRun.id}`] : []),
    ...keys.pendingKeys,
  ].map(key => `${item.id}:${key}`);
}

export function collectUnreadDeliveryIds(
  previous: readonly IslandTaskSnapshot[],
  current: readonly IslandTaskSnapshot[],
  homeTaskId: string | null,
): string[] {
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
  /** Workbench focus no longer clears everything; only `focusedTaskId` is consumed item-by-item. */
  workbenchFocused?: boolean;
  focusedTaskId?: string | null;
};

export type DeliveryObservation = { unreadIds: string[] };

export function summarizeIslandEnvironment(tasks: readonly IslandTaskSnapshot[], homeTaskId: string | null): {
  hasActiveTasks: boolean;
  hasPendingIntervention: boolean;
  pendingInterventionKey: string | null;
} {
  const workTasks = tasks.filter(task => !task.archivedAt && task.id !== homeTaskId);
  const pendingKeys = [...new Set(workTasks.flatMap(interventionKeys))].sort();
  return {
    hasActiveTasks: workTasks.some(task => ACTIVE_STATUSES.has(task.status)),
    hasPendingIntervention: pendingKeys.length > 0,
    pendingInterventionKey: pendingKeys.length ? pendingKeys.join('\n') : null,
  };
}

/** Incremental observer: keeps the previous snapshot so callers never hold module state. */
export function createDeliveryObserver() {
  let previous: IslandTaskSnapshot[] = [];
  return {
    reset(tasks: readonly IslandTaskSnapshot[] = []) { previous = [...tasks]; },
    observe(current: readonly IslandTaskSnapshot[], options: DeliveryObservationOptions): DeliveryObservation {
      const ids = collectUnreadDeliveryIds(previous, current, options.homeTaskId);
      previous = [...current];
      // Per-item read: only the task the workbench is actively viewing counts as read immediately.
      const unreadIds = options.workbenchFocused && options.focusedTaskId
        ? ids.filter(id => id !== options.focusedTaskId)
        : ids;
      return { unreadIds };
    },
  };
}

function approvalSummary(entry: PendingAction): string {
  return entry.approval?.actionSummary?.trim()
    || entry.request?.prompt?.trim()
    || entry.plan?.summary?.trim()
    || '等待你的处理。';
}

function comparePendingInterventions(left: IslandPendingIntervention, right: IslandPendingIntervention): number {
  const leftSeq = left.arrivalSeq;
  const rightSeq = right.arrivalSeq;
  if (leftSeq !== undefined || rightSeq !== undefined) {
    if (leftSeq === undefined) return 1;
    if (rightSeq === undefined) return -1;
    if (leftSeq !== rightSeq) return leftSeq - rightSeq;
  }
  const leftAt = left.occurredAt ?? '';
  const rightAt = right.occurredAt ?? '';
  if (leftAt !== rightAt) return leftAt.localeCompare(rightAt);
  return left.interventionKey.localeCompare(right.interventionKey);
}

/**
 * Merge live FIFO waiters with persisted Plan/Input/review cards. Live arrival order is authoritative;
 * persisted entries retain the original event timestamp instead of the task's latest mutation time.
 */
export function mergeIslandPendingInterventions(input: {
  tasks: readonly IslandTaskSnapshot[];
  liveInterventions: readonly IslandPendingIntervention[];
}): IslandPendingIntervention[] {
  const pending: IslandPendingIntervention[] = [];
  const seenKeys = new Set<string>();
  for (const live of input.liveInterventions) {
    if (seenKeys.has(live.interventionKey)) continue;
    seenKeys.add(live.interventionKey);
    pending.push({ ...live });
  }
  for (const task of input.tasks) {
    if (task.archivedAt) continue;
    for (const entry of task.pending) {
      if (!entry.approval && !entry.request && !entry.plan) continue;
      const keyTail = entry.approval
        ? `approval:${entry.approval.approvalId}`
        : entry.request
          ? `request:${entry.request.requestId}`
          : `plan:${entry.plan!.planId}:${entry.plan!.revision}`;
      const interventionKey = `${task.id}:${keyTail}`;
      if (seenKeys.has(interventionKey)) continue;
      seenKeys.add(interventionKey);
      pending.push({
        taskId: task.id,
        title: task.title,
        summary: approvalSummary(entry),
        interventionKey,
        occurredAt: entry.occurredAt ?? task.updatedAt,
      });
    }
    if (reviewRequired(task) && task.latestRun) {
      const interventionKey = `${task.id}:review:${task.latestRun.id}`;
      if (seenKeys.has(interventionKey)) continue;
      seenKeys.add(interventionKey);
      pending.push({
        taskId: task.id,
        title: task.title,
        summary: '浏览器执行结果需要核对。',
        interventionKey,
        occurredAt: task.latestRun.finishedAt ?? task.latestRun.startedAt,
      });
    }
  }
  return pending;
}

function derivedApprovals(workTasks: readonly IslandTaskSnapshot[]): IslandApprovalCard[] {
  const sorted = [...workTasks].sort((left, right) =>
    left.updatedAt.localeCompare(right.updatedAt) || left.id.localeCompare(right.id));
  const cards: IslandApprovalCard[] = [];
  const seen = new Set<string>();
  for (const task of sorted) {
    for (const entry of task.pending) {
      if (!entry.approval && !entry.request && !entry.plan) continue;
      const keyTail = entry.approval
        ? `approval:${entry.approval.approvalId}`
        : entry.request
          ? `request:${entry.request.requestId}`
          : `plan:${entry.plan!.planId}:${entry.plan!.revision}`;
      const interventionKey = `${task.id}:${keyTail}`;
      if (seen.has(interventionKey)) continue;
      seen.add(interventionKey);
      cards.push({
        kind: 'approval',
        taskId: task.id,
        title: task.title,
        summary: approvalSummary(entry),
        interventionKey,
      });
    }
    if (reviewRequired(task) && task.latestRun) {
      const interventionKey = `${task.id}:review:${task.latestRun.id}`;
      if (!seen.has(interventionKey)) {
        seen.add(interventionKey);
        cards.push({
          kind: 'approval',
          taskId: task.id,
          title: task.title,
          summary: '浏览器执行结果需要核对。',
          interventionKey,
        });
      }
    }
  }
  return cards;
}

function deliverySummary(task: IslandTaskSnapshot | undefined, review: boolean): string {
  if (!task) return '任务已结束，等待查看。';
  return task.error?.trim() || task.action?.trim() || (review ? '浏览器执行结果需要核对。' : '任务已结束，等待查看。');
}

function projectOffer(offer: OfferRecord, collapsed: boolean): ProjectedOfferCard {
  return {
    offerId: offer.id,
    taskId: offer.taskId,
    sourceKind: offer.sourceKind,
    category: offer.category,
    title: offer.title,
    reason: offer.reason,
    preview: offer.preview,
    actions: offer.actions.map(action => ({
      id: action.id,
      label: action.label,
      kind: action.kind,
      taskId: action.taskId ?? null,
    })),
    expiresAt: offer.expiresAt,
    collapsed,
  };
}

/** An offer withdraws when expired or when its bound task was archived/deleted between projections. */
function offerStillValid(offer: OfferRecord, now: string | undefined, existingTaskIds: ReadonlySet<string>, tasksProvided: boolean): boolean {
  if (offer.status !== 'active') return false;
  if (now && offer.expiresAt <= now) return false;
  if (tasksProvided && offer.invalidation.boundTaskId && !existingTaskIds.has(offer.invalidation.boundTaskId)) return false;
  return true;
}

export function projectIslandSurface(input: IslandProjectorInput): IslandProjection {
  const tasks = input.tasks ?? [];
  const homeTaskId = input.homeTaskId ?? null;
  const workTasks = tasks.filter(task => !task.archivedAt && task.id !== homeTaskId);
  const taskById = new Map(workTasks.map(task => [task.id, task]));
  const existingTaskIds = new Set(tasks.filter(task => !task.archivedAt).map(task => task.id));
  const tasksProvided = input.tasks !== undefined;
  const workbenchFocused = input.workbenchFocused === true;
  const focusedTaskId = workbenchFocused ? input.focusedTaskId ?? null : null;
  const unreadSet = new Set((input.unreadTaskIds ?? []).filter(id => id !== homeTaskId));
  if (tasksProvided) {
    // Archived or deleted tasks are absent from the active set; their unread marks cannot linger.
    for (const id of [...unreadSet]) if (!existingTaskIds.has(id)) unreadSet.delete(id);
  }
  if (focusedTaskId) unreadSet.delete(focusedTaskId);

  const validOffers = (input.activeOffers ?? [])
    .filter(offer => offerStillValid(offer, input.now, existingTaskIds, tasksProvided))
    .sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  const collapsed = new Set(input.collapsedOfferIds ?? []);
  const projectedOffers = validOffers.map(offer => projectOffer(offer, collapsed.has(offer.id)));
  const offerByTaskId = new Map<string, ProjectedOfferCard>();
  for (const offer of projectedOffers) {
    if (offer.taskId && !offerByTaskId.has(offer.taskId)) offerByTaskId.set(offer.taskId, offer);
  }

  const deliveries: IslandDeliveryCard[] = [];
  const knownDeliveryTasks = workTasks
    .filter(task => unreadSet.has(task.id))
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  for (const task of knownDeliveryTasks) {
    deliveries.push({
      kind: 'delivery',
      taskId: task.id,
      title: task.title,
      summary: deliverySummary(task, reviewRequired(task)),
      status: task.status,
      reviewRequired: reviewRequired(task),
      mergedOffer: offerByTaskId.get(task.id) ?? null,
    });
  }
  for (const id of unreadSet) {
    if (taskById.has(id)) continue;
    deliveries.push({
      kind: 'delivery',
      taskId: id,
      title: '后台任务',
      summary: deliverySummary(undefined, false),
      status: 'succeeded',
      reviewRequired: false,
      mergedOffer: offerByTaskId.get(id) ?? null,
    });
  }

  const approvals: IslandApprovalCard[] = input.pendingInterventions?.length
    ? [...input.pendingInterventions]
      .sort(comparePendingInterventions)
      .map(item => ({
        kind: 'approval' as const,
        taskId: item.taskId,
        title: item.title,
        summary: item.summary,
        interventionKey: item.interventionKey,
      }))
    : derivedApprovals(workTasks);

  const mergedOfferIds = new Set(deliveries.flatMap(card => card.mergedOffer ? [card.mergedOffer.offerId] : []));
  const unmergedOffers = projectedOffers.filter(offer => !mergedOfferIds.has(offer.offerId));

  const dismissedKey = input.dismissedInterventionKey ?? null;
  const visibleApprovals = approvals.filter(card => card.interventionKey !== dismissedKey);
  // Canonical priority: an undismissed approval always outranks delivery and offer, even while the
  // workbench is focused (workbench focus only consumes the focused task's own unread delivery).
  const approvalActive = visibleApprovals.length > 0;
  const deliveryActive = deliveries.length > 0;
  const uncollapsedOffer = unmergedOffers.find(offer => !offer.collapsed) ?? null;
  const offerActive = uncollapsedOffer !== null;
  const hasActiveTasks = input.hasActiveTasks
    ?? workTasks.some(task => ACTIVE_STATUSES.has(task.status));

  let surface: IslandSurface;
  if (input.island.desktopControlActive) surface = 'desktop_control';
  else if (input.island.stealth) surface = 'stealth';
  else if (input.island.voiceListeningActive) surface = 'voice_listening';
  else if (input.island.dragInWakeZone) surface = 'drop_zone';
  else if (input.island.drawerOpen) surface = 'input';
  else if (approvalActive) surface = 'approval';
  else if (deliveryActive) surface = 'delivery';
  else if (offerActive) surface = 'offer';
  else if (hasActiveTasks) surface = 'live_tasks';
  else if (input.island.hovering && !workbenchFocused) surface = 'hover_peek';
  else surface = 'idle';

  let focusCard: IslandFocusCard | null = null;
  if (surface === 'approval') {
    const pinned = input.currentFocusInterventionKey
      ? visibleApprovals.find(card => card.interventionKey === input.currentFocusInterventionKey) ?? null
      : null;
    focusCard = pinned ?? visibleApprovals[0] ?? null;
  } else if (surface === 'delivery') focusCard = deliveries[0] ?? null;
  else if (surface === 'offer' && uncollapsedOffer) focusCard = { kind: 'offer', offer: uncollapsedOffer };

  const pendingCount = approvals.length + deliveries.length + unmergedOffers.length;
  return {
    surface,
    priority: ISLAND_SURFACE_PRIORITY[surface],
    focusCard,
    pendingCount,
    overflowCount: Math.max(0, pendingCount - (focusCard ? 1 : 0)),
    groupedQueue: {
      approvals,
      deliveries,
      offers: unmergedOffers,
    },
  };
}
