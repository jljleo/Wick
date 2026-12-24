import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { OfferRecord } from '../src/core/proactivity-contract.ts';
import type { IslandTaskSnapshot } from '../src/electron/island-projector.ts';
import {
  collectUnreadDeliveryIds,
  createDeliveryObserver,
  ISLAND_SURFACE_PRIORITY,
  mergeIslandPendingInterventions,
  projectIslandSurface,
} from '../src/electron/island-projector.ts';
import type {
  IslandProjectorInput,
  IslandSurfaceInputs,
} from '../src/electron/island-projector.ts';

const IDLE: IslandSurfaceInputs = {
  stealth: false,
  desktopControlActive: false,
  voiceListeningActive: false,
  dragInWakeZone: false,
  drawerOpen: false,
  hovering: false,
};

const TASK_A = '11111111-1111-4111-8111-111111111111';
const TASK_B = '22222222-2222-4222-8222-222222222222';
const TASK_C = '33333333-3333-4333-8333-333333333333';

function task(id: string, overrides: Partial<IslandTaskSnapshot> = {}): IslandTaskSnapshot {
  return {
    id,
    title: `任务 ${id.slice(0, 4)}`,
    status: 'succeeded',
    archivedAt: null,
    updatedAt: '2026-12-13T08:00:00.000Z',
    action: '已完成',
    error: null,
    pending: [],
    browserOutcomeUncertain: false,
    latestRun: null,
    browserOutcomeReviewedRunId: null,
    ...overrides,
  };
}

function offer(overrides: Partial<OfferRecord> = {}): OfferRecord {
  return {
    id: '99999999-9999-4999-8999-999999999999',
    sourceKind: 'task_settled',
    dedupKey: 'task-settled:demo',
    evidenceFingerprint: 'fingerprint-1',
    category: 'follow_up',
    taskId: TASK_B,
    title: '要不要继续跟进？',
    reason: '任务刚刚结束，直接相关。',
    actions: [{ id: 'ask', label: '让 Wick 继续', kind: 'dispatch_home', prompt: '继续' }],
    preview: '可以继续追问细节。',
    invalidation: { expiresAt: '2026-12-14T08:00:00.000Z', boundTaskId: TASK_B },
    status: 'active',
    expiresAt: '2026-12-14T08:00:00.000Z',
    surfacedAt: null,
    respondedAt: null,
    createdAt: '2026-12-13T08:01:00.000Z',
    ...overrides,
  };
}

function input(overrides: Partial<IslandProjectorInput> = {}): IslandProjectorInput {
  return {
    // Omitted means "tasks not provided"; an explicit [] is an authoritative empty task list.
    tasks: undefined,
    unreadTaskIds: [],
    pendingInterventions: [],
    activeOffers: [],
    dueCommitments: [],
    focusedTaskId: null,
    workbenchFocused: false,
    collapsedOfferIds: [],
    dismissedInterventionKeys: new Set(),
    homeTaskId: null,
    island: IDLE,
    ...overrides,
  };
}

// Deterministic LCG so property loops are reproducible without an external module.
function lcg(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

test('外部执行进入安静的后台实况，回执不增加待办，语音与输入仍优先', () => {
  const receipt = { executor: 'Codex' as const, projectPath: '/shop', userRawText: '修复登录',
    externalSessionId: 'session', dispatchId: 'dispatch', receiptState: 'running' as const, deliveryMode: 'started' as const };
  const state = { externalReceipts: [receipt], tasks: [], hasActiveTasks: false };
  const checking = { ...receipt, receiptState: 'completed' as const, checkingEvidence: true as const };
  const midway = projectIslandSurface(input({ externalReceipts: [checking] }));
  assert.equal(midway.surface, 'live_tasks');
  assert.equal(midway.pendingCount, 0);
  assert.equal(midway.focusCard, null);
  assert.equal(projectIslandSurface(input({ quiet: true, externalReceipts: [checking] })).surface, 'idle');
  assert.equal(projectIslandSurface(input({ externalReceipts: [{ ...receipt, receiptState: 'completed' }] })).surface, 'idle');
  const live = projectIslandSurface(input(state));
  assert.equal(live.surface, 'live_tasks');
  assert.equal(live.pendingCount, 0);
  assert.equal(live.focusCard, null);
  assert.equal(projectIslandSurface(input({ ...state, island: { ...IDLE, drawerOpen: true } })).surface, 'input');
  assert.equal(projectIslandSurface(input({ ...state, island: { ...IDLE, voiceListeningActive: true } })).surface, 'voice_listening');
  assert.equal(projectIslandSurface(input({ externalReceipts: [{ ...receipt, receiptState: 'unknown' }] })).surface, 'idle');
});

test('strict 10-level priority: desktop_control > stealth > voice/drop_zone > input > approval > delivery > offer > live_tasks > hover_peek > idle', () => {
  const cases: Array<[Partial<IslandSurfaceInputs>, string, number]> = [
    [{ desktopControlActive: true, stealth: true, voiceListeningActive: true, dragInWakeZone: true, drawerOpen: true }, 'desktop_control', 1],
    [{ stealth: true, voiceListeningActive: true, dragInWakeZone: true, drawerOpen: true }, 'stealth', 2],
    [{ voiceListeningActive: true, dragInWakeZone: true, drawerOpen: true }, 'voice_listening', 3],
    [{ dragInWakeZone: true, drawerOpen: true }, 'drop_zone', 3],
    [{ drawerOpen: true }, 'input', 4],
    [{}, 'idle', 10],
  ];
  for (const [flags, surface, priority] of cases) {
    const projection = projectIslandSurface(input({ island: { ...IDLE, ...flags } }));
    assert.equal(projection.surface, surface, JSON.stringify(flags));
    assert.equal(projection.priority, priority, JSON.stringify(flags));
    assert.equal(ISLAND_SURFACE_PRIORITY[projection.surface as keyof typeof ISLAND_SURFACE_PRIORITY], priority);
  }

  const approval = projectIslandSurface(input({
    tasks: [task(TASK_A, {
      status: 'waiting',
      pending: [{ sessionId: 's', agentName: 'Wick', plan: null, request: null, approval: {
        approvalId: 'a-1', phase: 'requested', capability: 'desktop_click', actionSummary: '点击确认',
        targetApp: 'Notes', riskReason: '不可逆写入',
      } }],
    })],
    unreadTaskIds: [TASK_B],
  }));
  assert.equal(approval.surface, 'approval');
  assert.equal(approval.priority, 5);
  assert.equal(approval.focusCard?.kind, 'approval');

  const delivery = projectIslandSurface(input({
    tasks: [task(TASK_B, { status: 'waiting' })],
    unreadTaskIds: [TASK_B],
    island: { ...IDLE, hovering: true },
  }));
  assert.equal(delivery.surface, 'delivery');
  assert.equal(delivery.priority, 6);

  const offerOnly = projectIslandSurface(input({
    tasks: [task(TASK_B, { status: 'waiting' })],
    activeOffers: [offer()],
    island: { ...IDLE, hovering: true },
  }));
  assert.equal(offerOnly.surface, 'offer');
  assert.equal(offerOnly.priority, 7);

  const live = projectIslandSurface(input({
    tasks: [task(TASK_C, { status: 'running' })],
    island: { ...IDLE, hovering: true },
  }));
  assert.equal(live.surface, 'live_tasks');
  assert.equal(live.priority, 8);

  const hover = projectIslandSurface(input({ island: { ...IDLE, hovering: true } }));
  assert.equal(hover.surface, 'hover_peek');
  assert.equal(hover.priority, 9);
});

test('priority suppression holds for random flag combinations', () => {
  const random = lcg(0x5151);
  const keys: Array<keyof IslandSurfaceInputs> = [
    'stealth', 'desktopControlActive', 'voiceListeningActive', 'dragInWakeZone', 'drawerOpen', 'permissionSetupActive', 'hovering',
  ];
  for (let index = 0; index < 500; index += 1) {
    const flags = { ...IDLE };
    for (const key of keys) flags[key] = random() < 0.35;
    const hasApproval = random() < 0.35;
    const hasOffer = random() < 0.5;
    const hasDelivery = random() < 0.5;
    const projection = projectIslandSurface(input({
      tasks: [task(TASK_B), task(TASK_C, { status: 'running' })],
      pendingInterventions: hasApproval ? [{ taskId: TASK_A, title: '审批', summary: '确认', interventionKey: 'approval-rand' }] : [],
      unreadTaskIds: hasDelivery ? [TASK_B] : [],
      activeOffers: hasOffer ? [offer()] : [],
      island: flags,
    }));
    if (flags.desktopControlActive) assert.equal(projection.surface, 'desktop_control');
    else if (flags.stealth) assert.equal(projection.surface, 'stealth');
    else if (flags.voiceListeningActive) assert.equal(projection.surface, 'voice_listening');
    else if (flags.dragInWakeZone) assert.equal(projection.surface, 'drop_zone');
    else if (flags.drawerOpen) assert.equal(projection.surface, 'input');
    else if (hasApproval) assert.equal(projection.surface, 'approval');
    else if (flags.permissionSetupActive) assert.equal(projection.surface, 'permission_setup');

    if (projection.surface === 'desktop_control' || projection.surface === 'stealth'
      || projection.surface === 'voice_listening' || projection.surface === 'drop_zone'
      || projection.surface === 'input') {
      assert.notEqual(projection.focusCard?.kind, 'offer', JSON.stringify({ flags, projection }));
      assert.notEqual(projection.focusCard?.kind, 'delivery', JSON.stringify({ flags, projection }));
    }
  }
});

test('approval security gate outranks permission setup, which outranks delivery/offer/hover', () => {
  const withApproval = projectIslandSurface(input({
    pendingInterventions: [{ taskId: TASK_A, title: '审批', summary: '确认', interventionKey: 'approval-1' }],
    island: { ...IDLE, permissionSetupActive: true },
  }));
  assert.equal(withApproval.surface, 'approval');
  assert.equal(ISLAND_SURFACE_PRIORITY.permission_setup, 5.5);

  const overDelivery = projectIslandSurface(input({
    tasks: [task(TASK_B)],
    unreadTaskIds: [TASK_B],
    activeOffers: [offer()],
    island: { ...IDLE, permissionSetupActive: true, hovering: true },
  }));
  assert.equal(overDelivery.surface, 'permission_setup');
});

test('per-item read: workbench focus on task A never clears unread delivery for task B', () => {
  const tasks = [task(TASK_A), task(TASK_B, { updatedAt: '2026-12-13T08:05:00.000Z' })];
  const visibleOnA = projectIslandSurface(input({
    tasks,
    unreadTaskIds: [TASK_B],
    workbenchFocused: true,
    focusedTaskId: TASK_A,
  }));
  assert.equal(visibleOnA.surface, 'delivery');
  assert.equal(visibleOnA.focusCard?.kind, 'delivery');
  assert.equal(visibleOnA.groupedQueue.deliveries[0]?.taskId, TASK_B);
  assert.equal(visibleOnA.pendingCount, 1);

  const focusedOnB = projectIslandSurface(input({
    tasks,
    unreadTaskIds: [TASK_B],
    workbenchFocused: true,
    focusedTaskId: TASK_B,
  }));
  assert.equal(focusedOnB.groupedQueue.deliveries.length, 0);
  assert.equal(focusedOnB.pendingCount, 0);
  assert.equal(focusedOnB.surface, 'idle');

  const unfocusedWorkbench = projectIslandSurface(input({
    tasks,
    unreadTaskIds: [TASK_B],
    workbenchFocused: false,
    focusedTaskId: TASK_B,
  }));
  assert.equal(unfocusedWorkbench.surface, 'delivery', '折叠状态的工作台不消费逐条已读');
});

test('same-task delivery + offer merges into one delivery composite and converges with no residue', () => {
  const tasks = [task(TASK_B)];
  const merged = projectIslandSurface(input({
    tasks,
    unreadTaskIds: [TASK_B],
    activeOffers: [offer()],
  }));
  assert.equal(merged.surface, 'delivery');
  assert.equal(merged.focusCard?.kind, 'delivery');
  const card = merged.focusCard;
  assert.ok(card && card.kind === 'delivery');
  assert.equal(card.mergedOffer?.offerId, offer().id);
  assert.equal(merged.pendingCount, 1);
  assert.equal(merged.groupedQueue.deliveries.length, 1);
  assert.equal(merged.groupedQueue.deliveries[0]?.mergedOffer?.offerId, offer().id);
  assert.deepEqual(merged.groupedQueue.offers, [], 'merged offer must not appear twice');

  const readDelivery = projectIslandSurface(input({
    tasks,
    unreadTaskIds: [],
    activeOffers: [offer()],
  }));
  assert.equal(readDelivery.surface, 'offer');
  assert.equal(readDelivery.focusCard?.kind, 'offer');
  assert.equal(readDelivery.pendingCount, 1);
  assert.equal(readDelivery.groupedQueue.offers.length, 1);

  const nothing = projectIslandSurface(input({
    tasks,
    unreadTaskIds: [],
    activeOffers: [],
  }));
  assert.equal(nothing.surface, 'idle');
  assert.equal(nothing.focusCard, null);
  assert.equal(nothing.pendingCount, 0);
  assert.equal(nothing.overflowCount, 0);
  assert.deepEqual(nothing.groupedQueue, { approvals: [], deliveries: [], offers: [] });
});

test('invalidated or expired offers withdraw automatically', () => {
  const now = '2026-12-13T09:00:00.000Z';
  const expired = projectIslandSurface(input({
    tasks: [task(TASK_B)],
    activeOffers: [offer({ expiresAt: '2026-12-13T08:30:00.000Z', invalidation: { expiresAt: '2026-12-13T08:30:00.000Z', boundTaskId: TASK_B } })],
    now,
  }));
  assert.equal(expired.surface, 'idle');
  assert.deepEqual(expired.groupedQueue.offers, []);

  const stale = offer({ id: '88888888-8888-4888-8888-888888888888', invalidation: { expiresAt: '2026-12-14T08:00:00.000Z', boundTaskId: TASK_C }, taskId: TASK_C });
  const archivedBound = projectIslandSurface(input({
    tasks: [task(TASK_C, { archivedAt: '2026-12-13T08:30:00.000Z' })],
    activeOffers: [stale],
    now,
  }));
  assert.equal(archivedBound.surface, 'idle');
  assert.equal(archivedBound.pendingCount, 0);
});

test('explicit empty task list withdraws bound offers and prunes unread ids while omitted tasks stays legacy', () => {
  const staleOffer = offer();
  const withArchived = projectIslandSurface(input({
    tasks: [task(TASK_B, { archivedAt: '2026-12-13T08:30:00.000Z' })],
    unreadTaskIds: [TASK_B],
    activeOffers: [staleOffer],
    now: '2026-12-13T09:00:00.000Z',
  }));
  assert.equal(withArchived.surface, 'idle');
  assert.equal(withArchived.pendingCount, 0);

  const withEmpty = projectIslandSurface(input({
    tasks: [],
    unreadTaskIds: [TASK_B],
    activeOffers: [staleOffer],
    now: '2026-12-13T09:00:00.000Z',
  }));
  assert.equal(withEmpty.surface, 'idle', 'last archived/deleted task with [] must withdraw its bound offer');
  assert.equal(withEmpty.pendingCount, 0);
  assert.deepEqual(withEmpty.groupedQueue, { approvals: [], deliveries: [], offers: [] });

  const omitted = projectIslandSurface(input({
    tasks: undefined,
    unreadTaskIds: [TASK_B],
    activeOffers: [staleOffer],
    now: '2026-12-13T09:00:00.000Z',
  }));
  assert.equal(omitted.surface, 'delivery');
  assert.equal(omitted.pendingCount, 1, 'omitted task list keeps legacy unread delivery support');
});

test('Tier-1 collapse only hides the offer popup: queue, count and mutes are untouched', () => {
  const collapsed = projectIslandSurface(input({
    tasks: [task(TASK_C, { status: 'running' }), task(TASK_B)],
    activeOffers: [offer()],
    collapsedOfferIds: [offer().id],
  }));
  assert.equal(collapsed.surface, 'live_tasks');
  assert.equal(collapsed.focusCard, null);
  assert.equal(collapsed.pendingCount, 1, 'collapsed offer still counts for the badge');
  assert.equal(collapsed.overflowCount, 1);
  assert.equal(collapsed.groupedQueue.offers.length, 1, 'collapse never removes the offer from the queue');

  const withoutActive = projectIslandSurface(input({
    tasks: [task(TASK_B)],
    activeOffers: [offer()],
    collapsedOfferIds: [offer().id],
  }));
  assert.equal(withoutActive.surface, 'idle');
  assert.equal(withoutActive.pendingCount, 1);
  assert.equal(withoutActive.overflowCount, 1);
});

test('dismissed approvals keep the drawer queue but stop re-popping the auto card', () => {
  const tasks = [task(TASK_A, {
    status: 'paused',
    pending: [{ sessionId: 's', agentName: 'Wick', plan: null, request: null, approval: {
      approvalId: 'a-1', phase: 'requested', capability: 'desktop_click', actionSummary: '点击确认',
      targetApp: 'Notes', riskReason: '不可逆写入',
    } }],
  })];
  const first = projectIslandSurface(input({ tasks }));
  const key = first.groupedQueue.approvals[0]?.interventionKey;
  assert.ok(key);
  assert.equal(first.surface, 'approval');
  const dismissed = projectIslandSurface(input({ tasks, dismissedInterventionKeys: new Set([key]) }));
  assert.equal(dismissed.surface, 'idle');
  assert.equal(dismissed.focusCard, null);
  assert.equal(dismissed.pendingCount, 1);
  assert.equal(dismissed.groupedQueue.approvals.length, 1);
});

test('grouped queue orders approvals oldest-first FIFO while deliveries and offers stay newest-first', () => {
  const tasks = [
    task(TASK_A, {
      updatedAt: '2026-12-13T08:01:00.000Z',
      status: 'waiting',
      pending: [{ sessionId: 's', agentName: 'Wick', plan: null, request: null, approval: {
        approvalId: 'old', phase: 'requested', capability: 'desktop_click', actionSummary: '旧审批',
        targetApp: 'Notes', riskReason: 'r',
      } }],
    }),
    task(TASK_B, {
      updatedAt: '2026-12-13T08:02:00.000Z',
      status: 'waiting',
      pending: [{ sessionId: 's', agentName: 'Wick', plan: null, request: null, approval: {
        approvalId: 'new', phase: 'requested', capability: 'desktop_click', actionSummary: '新审批',
        targetApp: 'Notes', riskReason: 'r',
      } }],
    }),
    task(TASK_C, { updatedAt: '2026-12-13T08:03:00.000Z' }),
  ];
  const projection = projectIslandSurface(input({
    tasks,
    unreadTaskIds: [TASK_C],
    activeOffers: [offer({ taskId: TASK_A, id: 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1' })],
  }));
  assert.deepEqual(projection.groupedQueue.approvals.map(card => card.interventionKey), [
    's:approval:old',
    's:approval:new',
  ]);
  assert.deepEqual(projection.groupedQueue.deliveries.map(card => card.taskId), [TASK_C]);
  assert.deepEqual(projection.groupedQueue.offers.map(card => card.offerId), ['aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1']);
  assert.equal(projection.pendingCount, 4);
  assert.equal(projection.overflowCount, 3);
  assert.equal(projection.focusCard?.kind, 'approval');
  assert.equal(projection.focusCard.interventionKey, 's:approval:old');
});

test('一个旧任务的两个会话同 ID 不合并，恢复与实时按会话、版本去重', () => {
  const proposal = (sessionId: string, revision: number) => ({
    sessionId, agentName: 'Wick', request: null, plan: {
      planId: 'shared', revision, phase: 'proposed' as const, change: 'material' as const,
      summary: '方案', details: '详情', reason: '原因', basis: '依据',
    },
  });
  const a = task(TASK_A, { pending: [proposal('one', 1)] });
  const b = task(TASK_A, { pending: [proposal('two', 1)] });
  assert.deepEqual(collectUnreadDeliveryIds([a], [b], null), [TASK_A]);
  const tasks = [task(TASK_A, { pending: [...a.pending, ...b.pending, proposal('one', 2)] })];
  const liveInterventions = [{ taskId: TASK_A, title: '甲', summary: '新版', interventionKey: 'one:plan:shared:2', arrivalSeq: 1 }];
  const merged = mergeIslandPendingInterventions({ tasks, liveInterventions });
  assert.deepEqual(merged.map(item => item.interventionKey), ['one:plan:shared:2', 'one:plan:shared:1', 'two:plan:shared:1']);
  assert.equal(projectIslandSurface({ tasks, island: IDLE }).groupedQueue.approvals.length, 3);
});

test('持久化待办合并保留事件原始 occurredAt，后续任务更新不会重排 FIFO', () => {
  const older = task(TASK_A, {
    title: '较早方案',
    updatedAt: '2026-12-15T12:00:00.000Z',
    pending: [{ sessionId: 'session-a', agentName: 'Wick', request: null, approval: null,
      occurredAt: '2026-12-15T09:00:00.000Z',
      plan: { planId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', revision: 1, change: 'material',
        summary: '先到方案', details: '先到', reason: '需要确认', basis: '测试依据', phase: 'proposed' } }],
  });
  const newer = task(TASK_B, {
    title: '较晚提问',
    updatedAt: '2026-12-15T10:00:00.000Z',
    pending: [{ sessionId: 'session-b', agentName: 'Wick', plan: null, approval: null,
      occurredAt: '2026-12-15T10:00:00.000Z',
      request: { requestId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', kind: 'input', prompt: '后到提问', options: [] } }],
  });
  const merged = mergeIslandPendingInterventions({ tasks: [newer, older], liveInterventions: [] });
  assert.deepEqual(merged.map(item => item.occurredAt), [
    '2026-12-15T10:00:00.000Z',
    '2026-12-15T09:00:00.000Z',
  ]);
  const projected = projectIslandSurface(input({ pendingInterventions: merged }));
  assert.deepEqual(projected.groupedQueue.approvals.map(card => card.interventionKey), [
    `session-a:plan:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa:1`,
    `session-b:request:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb`,
  ]);
});

test('FIFO arrivalSeq ordering, anti-hijack focus stability, out-of-order resolution and persisted fallback', () => {
  const homeId = '00000000-0000-4000-8000-000000000000';
  const itemA = {
    taskId: TASK_A, title: '任务 A', summary: '删除临时目录',
    interventionKey: `${TASK_A}:approval:a1`, arrivalSeq: 1, occurredAt: '2026-12-15T09:00:01.000Z',
  };
  const itemB = {
    taskId: TASK_B, title: '任务 B', summary: '执行命令',
    interventionKey: `${TASK_B}:approval:b2`, arrivalSeq: 2, occurredAt: '2026-12-15T09:00:02.000Z',
  };
  const itemHome = {
    taskId: homeId, title: 'Wick · 专属对话', summary: '前台点击发送',
    interventionKey: `${homeId}:approval:h3`, arrivalSeq: 3, occurredAt: '2026-12-15T09:00:03.000Z',
  };

  // 1. 先到达 A，随后到达 B 与 Home：队首始终固定为最早到达的 A，overflowCount 正确累加
  const step1 = projectIslandSurface(input({ pendingInterventions: [itemA], homeTaskId: homeId }));
  assert.equal(step1.focusCard?.kind, 'approval');
  assert.equal(step1.focusCard.interventionKey, itemA.interventionKey);
  assert.equal(step1.overflowCount, 0);

  const step2 = projectIslandSurface(input({
    pendingInterventions: [itemHome, itemB, itemA],
    currentFocusInterventionKey: step1.focusCard.interventionKey,
    homeTaskId: homeId,
  }));
  assert.deepEqual(step2.groupedQueue.approvals.map(c => c.interventionKey), [
    itemA.interventionKey, itemB.interventionKey, itemHome.interventionKey,
  ]);
  assert.equal(step2.focusCard?.kind, 'approval');
  assert.equal(step2.focusCard.interventionKey, itemA.interventionKey);
  assert.equal(step2.pendingCount, 3);
  assert.equal(step2.overflowCount, 2);

  // 2. 防误点：即使当前焦点是 itemB 且新来了一个更低 arrivalSeq / 更早时间戳的项，焦点仍锁定在 itemB
  const pinned = projectIslandSurface(input({
    pendingInterventions: [itemA, itemB, itemHome],
    currentFocusInterventionKey: itemB.interventionKey,
    homeTaskId: homeId,
  }));
  assert.equal(pinned.focusCard?.kind, 'approval');
  assert.equal(pinned.focusCard.interventionKey, itemB.interventionKey);

  // 3. 工作台乱序处理非队首 itemB 后，itemB 从队列消失且队首焦点 itemA 不受影响
  const afterOutOfOrder = projectIslandSurface(input({
    pendingInterventions: [itemA, itemHome],
    currentFocusInterventionKey: itemA.interventionKey,
    homeTaskId: homeId,
  }));
  assert.deepEqual(afterOutOfOrder.groupedQueue.approvals.map(c => c.interventionKey), [
    itemA.interventionKey, itemHome.interventionKey,
  ]);
  assert.equal(afterOutOfOrder.focusCard?.kind, 'approval');
  assert.equal(afterOutOfOrder.focusCard.interventionKey, itemA.interventionKey);
  assert.equal(afterOutOfOrder.overflowCount, 1);

  // 4. 处理队首 itemA 后，焦点立即顺延至下一个最早未决项 itemHome
  const afterHeadResolved = projectIslandSurface(input({
    pendingInterventions: [itemHome],
    currentFocusInterventionKey: itemA.interventionKey,
    homeTaskId: homeId,
  }));
  assert.equal(afterHeadResolved.focusCard?.kind, 'approval');
  assert.equal(afterHeadResolved.focusCard.interventionKey, itemHome.interventionKey);
  assert.equal(afterHeadResolved.overflowCount, 0);

  // 5. 重启恢复的持久化 Plan/Input（无 arrivalSeq）按 occurredAt 最早优先稳定排序，同时间按 key 字典序兜底
  const persisted = projectIslandSurface(input({
    pendingInterventions: [
      { taskId: TASK_B, title: 'B', summary: '较晚提问', interventionKey: `${TASK_B}:request:r2`, occurredAt: '2026-12-14T10:05:00.000Z' },
      { taskId: TASK_C, title: 'C', summary: '同时 B', interventionKey: `${TASK_C}:plan:p2:1`, occurredAt: '2026-12-14T10:00:00.000Z' },
      { taskId: TASK_A, title: 'A', summary: '同时 A', interventionKey: `${TASK_A}:plan:p1:1`, occurredAt: '2026-12-14T10:00:00.000Z' },
    ],
  }));
  assert.deepEqual(persisted.groupedQueue.approvals.map(c => c.interventionKey), [
    `${TASK_A}:plan:p1:1`,
    `${TASK_C}:plan:p2:1`,
    `${TASK_B}:request:r2`,
  ]);
  assert.equal(persisted.focusCard?.kind, 'approval');
  assert.equal(persisted.focusCard.interventionKey, `${TASK_A}:plan:p1:1`);
});

test('projection invariants hold for randomized inputs', () => {
  const random = lcg(0xc0ffee);
  const statuses: Array<IslandTaskSnapshot['status']> = ['idle', 'running', 'waiting', 'paused', 'succeeded', 'failed', 'cancelled', 'interrupted'];
  for (let index = 0; index < 400; index += 1) {
    const tasks = [TASK_A, TASK_B, TASK_C].map((id, position) => task(id, {
      status: statuses[Math.floor(random() * statuses.length)]!,
      archivedAt: random() < 0.15 ? '2026-12-13T08:30:00.000Z' : null,
      updatedAt: `2026-12-13T08:0${position}:00.000Z`,
      pending: random() < 0.3 ? [{ sessionId: 's', agentName: 'Wick', plan: null, request: null, approval: {
        approvalId: `a-${position}`, phase: 'requested', capability: 'desktop_click',
        actionSummary: '审批', targetApp: 'Notes', riskReason: 'r',
      } }] : [],
    }));
    const unreadTaskIds = tasks.filter(() => random() < 0.4).map(item => item.id);
    const activeOffers = [offer({ id: 'aaaaaaa1-aaaa-4aaa-8aaa-aaaaaaaaaaa1', taskId: TASK_B })].filter(() => random() < 0.5);
    const collapsedOfferIds = activeOffers.length && random() < 0.2 ? [activeOffers[0]!.id] : [];
    const island: IslandSurfaceInputs = {
      stealth: random() < 0.1,
      desktopControlActive: random() < 0.05,
      voiceListeningActive: random() < 0.1,
      dragInWakeZone: random() < 0.1,
      drawerOpen: random() < 0.1,
      hovering: random() < 0.2,
    };
    const projection = projectIslandSurface(input({
      tasks,
      unreadTaskIds,
      activeOffers,
      island,
      focusedTaskId: random() < 0.3 ? TASK_B : null,
      workbenchFocused: random() < 0.5,
      collapsedOfferIds,
      now: '2026-12-13T09:00:00.000Z',
      homeTaskId: null,
    }));

    const { approvals, deliveries, offers } = projection.groupedQueue;
    assert.equal(projection.pendingCount, approvals.length + deliveries.length + offers.length);
    assert.equal(projection.overflowCount, Math.max(0, projection.pendingCount - (projection.focusCard ? 1 : 0)));
    assert.ok(projection.priority >= 1 && projection.priority <= 10);
    if (projection.surface === 'approval') assert.equal(projection.focusCard?.kind, 'approval');
    else if (projection.surface === 'delivery') assert.equal(projection.focusCard?.kind, 'delivery');
    else if (projection.surface === 'offer') assert.equal(projection.focusCard?.kind, 'offer');
    else assert.equal(projection.focusCard, null);
    const blockedByHigher = island.desktopControlActive || island.stealth || island.voiceListeningActive
      || island.dragInWakeZone || island.drawerOpen;
    if (!blockedByHigher && approvals.length > 0) {
      assert.equal(projection.surface, 'approval', 'an undismissed approval always suppresses delivery/offer');
    }
    for (const delivery of deliveries) {
      assert.notEqual(delivery.taskId, projection.groupedQueue.offers.find(item => item.taskId === delivery.taskId)?.taskId);
      assert.ok(tasks.some(item => item.id === delivery.taskId && !item.archivedAt));
    }
    assert.equal(new Set(offers.map(item => item.offerId)).size, offers.length);
  }
});

test('delivery observation keeps the legacy diff rules but no mainVisible blanket suppression', () => {
  const running = task('work', { status: 'running' });
  const failed = task('work', { status: 'failed' });
  assert.deepEqual(collectUnreadDeliveryIds([running], [failed], null), ['work']);
  assert.deepEqual(collectUnreadDeliveryIds([running], [failed], 'work'), []);

  const observer = createDeliveryObserver();
  observer.reset([running]);
  assert.deepEqual(observer.observe([failed], {
    homeTaskId: null, workbenchFocused: false, focusedTaskId: null,
  }).unreadIds, ['work']);

  const second = createDeliveryObserver();
  second.reset([running]);
  assert.deepEqual(second.observe([failed], {
    homeTaskId: null, workbenchFocused: true, focusedTaskId: TASK_A,
  }).unreadIds, ['work'], 'workbench on task A does not swallow task B delivery');
  const third = createDeliveryObserver();
  third.reset([running]);
  assert.deepEqual(third.observe([failed], {
    homeTaskId: null, workbenchFocused: true, focusedTaskId: 'work',
  }).unreadIds, [], 'the delivery of the task already on screen is read immediately');
});

test('同一任务刚产生的待办只计一次，收起后也不变成结果', () => {
  const pending = { taskId: TASK_A, interventionKey: 's:input:new', title: '修登录', summary: '等待用户答复' };
  for (const dismissedInterventionKeys of [new Set<string>(), new Set([pending.interventionKey])]) {
    const projection = projectIslandSurface(input({
      tasks: [task(TASK_A, { status: 'waiting' }), task(TASK_B)],
      unreadTaskIds: [TASK_A, TASK_B], pendingInterventions: [pending], dismissedInterventionKeys,
    }));
    assert.deepEqual(projection.groupedQueue.deliveries.map(card => card.taskId), [TASK_B]);
    assert.equal(projection.pendingCount, 2);
    assert.equal(projection.overflowCount, 1);
  }
});
