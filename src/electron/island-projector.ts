import { interventionKey as makeKey } from '../storage/intervention-key.ts';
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
  | 'permission_setup'
  | 'input' | 'approval' | 'delivery' | 'offer' | 'live_tasks' | 'hover_peek' | 'idle';

/** Lower number wins; `voice_listening` and `drop_zone` share the drag/voice level by design. */
export const ISLAND_SURFACE_PRIORITY: Record<IslandSurface, number> = {
  desktop_control: 1,
  stealth: 2,
  voice_listening: 3,
  drop_zone: 3,
  permission_setup: 5.5,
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
  permissionSetupActive?: boolean;
};

/** Only the task fields that can create an approval, an unread delivery or a live-task hint. */
export type IslandTaskSnapshot = Pick<
  TaskSummary,
  'id' | 'title' | 'archivedAt' | 'status' | 'pending' | 'browserOutcomeUncertain'
  | 'latestRun' | 'reviewInterventionKey' | 'browserOutcomeReviewedRunId' | 'updatedAt' | 'action' | 'error'
>;

export type IslandPendingIntervention = {
  external?: 'waiting' | 'approval' | 'input';
  questions?: import('../codex/codex-requests.ts').CodexQuestion[];
  canDecline?: boolean;
  sessionGrant?: string;
  persistentGrant?: string;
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
  external?: IslandPendingIntervention['external'];
  questions?: IslandPendingIntervention['questions'];
  canDecline?: boolean;
  sessionGrant?: string;
  persistentGrant?: string;
  taskId: string;
  title: string;
  summary: string;
  interventionKey: string;
};

export type IslandDeliveryCard = {
  external?: { projectName?: string; canOpenNative?: boolean; canVerifyMobile?: boolean; externalSessionId: string; turnId: string; verification: import('../storage/external-session-contract.ts').Verification };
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
  recentExternalDelivery?: IslandDeliveryCard;
  externalReceipts?: Array<Pick<import('../storage/external-session-contract.ts').ExternalDispatch,
    'withContext' | 'dispatchId' | 'externalSessionId' | 'receiptState' | 'deliveryMode' | 'userRawText'> & {
      executor: 'Codex'; title?: string; projectPath: string; sessionNumber?: number; checkingEvidence?: true; unreachable?: true; executionFailure?: 'failed' | 'interrupted';
    }>;
  surface: IslandSurface;
  priority: number;
  focusCard: IslandFocusCard | null;
  /** Total actionable items across approvals + deliveries + unmerged offers. */
  pendingCount: number;
  /** `Math.max(0, pendingCount - (focusCard ? 1 : 0))`, i.e. what the `+N` badge shows. */
  overflowCount: number;
  groupedQueue: IslandGroupedQueue;
};

export type IslandSelection = { kind: IslandFocusCard['kind']; key: string };

export function selectedIslandCard(queue: IslandGroupedQueue, item: IslandSelection): IslandFocusCard | undefined {
  if (item.kind === 'approval') return queue.approvals.find(card => card.interventionKey === item.key);
  if (item.kind === 'delivery') return queue.deliveries.find(card => card.taskId === item.key);
  const offer = queue.offers.find(card => card.offerId === item.key);
  return offer && { kind: 'offer', offer };
}

export type IslandProjectorInput = {
  selected?: IslandSelection;
  quiet?: boolean;
  externalReceipts?: IslandProjection['externalReceipts'];
  externalDeliveries?: readonly IslandDeliveryCard[];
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
  collapsedDeliveries?: ReadonlyMap<string, string | undefined>;
  dismissedInterventionKeys?: ReadonlySet<string>;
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

function pendingKey(entry: PendingAction) {
  const subject = entry.plan ?? entry.request ?? entry.approval;
  return subject && (entry.interventionKey ?? makeKey(entry.sessionId, subject));
}

function reviewKey(item: IslandTaskSnapshot) {
  if (!reviewRequired(item) || !item.latestRun) return null;
  return item.reviewInterventionKey ?? makeKey(item.latestRun.agentId, { reviewRunId: item.latestRun.id });
}

export function deliveryKeys(item: IslandTaskSnapshot): DeliveryKeys {
  const pendingKeys = item.pending.flatMap(entry => pendingKey(entry) ?? []);
  return { review: reviewRequired(item), pendingKeys };
}

export function interventionKeys(item: IslandTaskSnapshot): string[] {
  const review = reviewKey(item);
  return [...(review ? [review] : []), ...deliveryKeys(item).pendingKeys];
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
    const nowKeys = interventionKeys(task);
    if (!old) {
      if (nowKeys.length > 0) ids.push(task.id);
      continue;
    }
    const prevPending = new Set(interventionKeys(old));
    if ((old.status === 'running' && ['succeeded', 'failed', 'waiting'].includes(task.status))
      || nowKeys.some(key => !prevPending.has(key))) {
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
      const interventionKey = pendingKey(entry);
      if (!interventionKey || seenKeys.has(interventionKey)) continue;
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
      const interventionKey = reviewKey(task)!;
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

  const pending = input.pendingInterventions?.length
    ? input.pendingInterventions
    : mergeIslandPendingInterventions({ tasks: workTasks, liveInterventions: [] });
  // A waiting task marks its own intervention unread. It has no separate result to present.
  for (const item of pending) if (!item.external) unreadSet.delete(item.taskId);

  // Completed sessions drop out of receipts before their brief disappears.
  const sessionIds = new Set(input.externalReceipts?.map(item => item.externalSessionId));
  for (const item of pending) if (item.external) sessionIds.add(item.taskId);
  for (const card of input.externalDeliveries ?? []) if (card.external) sessionIds.add(card.external.externalSessionId);
  const numbers = new Map(Array.from(sessionIds, (id, i) => [id, i + 1] as const));
  const sessionTitle = (id: string, title: string) => {
    const number = numbers.get(id);
    return number && numbers.size > 1 ? title.replace(/^Codex · /, `Codex ${number} · `) : title;
  };
  const externalReceipts = numbers.size > 1
    ? input.externalReceipts?.map(item => ({ ...item, sessionNumber: numbers.get(item.externalSessionId) }))
    : input.externalReceipts;
  const externalDeliveries = input.externalDeliveries?.map(card => card.external
    ? { ...card, title: sessionTitle(card.external.externalSessionId, card.title) }
    : card);
  const recentExternalDelivery = input.island.drawerOpen
    ? externalDeliveries?.find(card => card.external?.verification.read) : undefined;
  const deliveries = externalDeliveries?.filter(card => !card.external?.verification.read) ?? [];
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

  const approvals: IslandApprovalCard[] = [...pending].sort(comparePendingInterventions)
    .map(({ taskId, title, summary, interventionKey, external, questions, canDecline, sessionGrant, persistentGrant }) => ({
      kind: 'approval', taskId, summary, interventionKey,
      title: external ? sessionTitle(taskId, title) : title,
      ...(external ? { external, questions, canDecline, sessionGrant, persistentGrant } : {}),
    }));

  const mergedOfferIds = new Set(deliveries.flatMap(card => card.mergedOffer ? [card.mergedOffer.offerId] : []));
  const unmergedOffers = projectedOffers.filter(offer => !mergedOfferIds.has(offer.offerId));

  const groupedQueue = { approvals, deliveries, offers: unmergedOffers };
  const selected = input.selected && selectedIslandCard(groupedQueue, input.selected);
  const visibleApprovals = approvals.filter(card => !input.dismissedInterventionKeys?.has(card.interventionKey));
  // Canonical priority: an undismissed approval always outranks delivery and offer, even while the
  // workbench is focused (workbench focus only consumes the focused task's own unread delivery).
  const approvalActive = visibleApprovals.length > 0;
  const nextDelivery = deliveries.find(card => !input.collapsedDeliveries?.has(card.taskId)
    || (card.mergedOffer && !card.mergedOffer.collapsed
      && card.mergedOffer.offerId !== input.collapsedDeliveries.get(card.taskId)));
  const uncollapsedOffer = unmergedOffers.find(offer => !offer.collapsed) ?? null;
  const offerActive = uncollapsedOffer !== null;
  const hasActiveTasks = (input.hasActiveTasks ?? workTasks.some(task => ACTIVE_STATUSES.has(task.status)))
    || input.externalReceipts?.some(item => item.receiptState === 'running' || item.checkingEvidence);

  let surface: IslandSurface;
  if (input.island.desktopControlActive) surface = 'desktop_control';
  else if (input.island.stealth) surface = 'stealth';
  else if (input.island.voiceListeningActive) surface = 'voice_listening';
  else if (input.island.dragInWakeZone) surface = 'drop_zone';
  else if (input.island.drawerOpen) surface = 'input';
  else if (selected) surface = selected.kind;
  else if (!input.quiet && approvalActive) surface = 'approval';
  else if (input.island.permissionSetupActive) surface = 'permission_setup';
  else if (!input.quiet && nextDelivery) surface = 'delivery';
  else if (!input.quiet && offerActive) surface = 'offer';
  else if (!input.quiet && hasActiveTasks) surface = 'live_tasks';
  else if (input.island.hovering && !workbenchFocused) surface = 'hover_peek';
  else surface = 'idle';

  let focusCard: IslandFocusCard | null = null;
  if (selected && surface === selected.kind) focusCard = selected;
  else if (surface === 'approval') {
    const pinned = input.currentFocusInterventionKey
      ? visibleApprovals.find(card => card.interventionKey === input.currentFocusInterventionKey) ?? null
      : null;
    focusCard = pinned ?? visibleApprovals[0] ?? null;
  } else if (surface === 'delivery') focusCard = nextDelivery ?? null;
  else if (surface === 'offer' && uncollapsedOffer) focusCard = { kind: 'offer', offer: uncollapsedOffer };

  const pendingCount = approvals.length + deliveries.length + unmergedOffers.length;
  return {
    surface,
    ...(recentExternalDelivery && { recentExternalDelivery }),
    ...(externalReceipts?.length ? { externalReceipts } : {}),
    priority: ISLAND_SURFACE_PRIORITY[surface],
    focusCard,
    pendingCount,
    overflowCount: Math.max(0, pendingCount - (focusCard ? 1 : 0)),
    groupedQueue,
  };
}
