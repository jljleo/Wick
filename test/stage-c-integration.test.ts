import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';
import type { ModelInferencePort, SystemPowerPort } from '../src/core/cognition-contract.ts';
import { createProactivityModule } from '../src/core/proactivity-module.ts';
import { proactivitySettingsSchema, type ProactivitySettings } from '../src/core/proactivity-settings.ts';
import type { CommitmentRecord, OfferRecord } from '../src/core/proactivity-contract.ts';
import { ProactivityScheduler } from '../src/electron/proactivity-scheduler.ts';
import { projectIslandSurface } from '../src/electron/island-projector.ts';
import type { IslandTaskSnapshot } from '../src/electron/island-projector.ts';
import { registerIpcActions } from '../src/electron/ipc-actions.ts';
import type {
  IpcActionDependencies, ProactivityIpcPort, RegisterIpcAction,
} from '../src/electron/ipc-actions.ts';
import { withdrawTaskOffers } from '../src/electron/host-app.ts';
import { taskSummary } from '../src/storage/workspace-view.ts';
import { FakeRuntime, fixture } from './agent-fixture.ts';

const TASK_MODEL = { provider: 'fixture', model: 'model', thinkingLevel: 'medium' as const };
const ISLAND_IDLE = {
  stealth: false, desktopControlActive: false, voiceListeningActive: false,
  dragInWakeZone: false, drawerOpen: false, hovering: false,
};

function fakeClock(iso: string) {
  let current = new Date(iso);
  return {
    now: () => new Date(current),
    set(value: string) { current = new Date(value); },
    advance(ms: number) { current = new Date(current.getTime() + ms); },
  };
}

const power: SystemPowerPort = {
  snapshot: () => ({ idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: false }),
  onInterrupt: () => () => {},
};

function settingsFor(overrides: Partial<ProactivitySettings> = {}): ProactivitySettings {
  return proactivitySettingsSchema.parse({
    version: 1,
    enabled: true,
    sources: { internalTasks: true, commitments: true, externalMcp: false },
    maxGateCallsPerDay: 12,
    mcpSources: [],
    ...overrides,
  });
}

type Verdict = { outcome: 'resolved' | 'needs_offer' | 'unverifiable'; summary: string; reason?: string };

function modelStub(verdicts: Verdict[]) {
  const calls: string[] = [];
  const port: ModelInferencePort = {
    completeJson: async input => {
      calls.push(input.usageTag);
      const verdict = verdicts.shift();
      if (!verdict) throw new Error('fixture: 没有更多判定');
      return { rawText: JSON.stringify(verdict) };
    },
  };
  return { calls, port };
}

async function scratch(prefix: string) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  return {
    root,
    open: () => new Store(join(root, 'tasks.sqlite')),
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

function taskSnapshot(over: Partial<IslandTaskSnapshot> & Pick<IslandTaskSnapshot, 'id' | 'title'>): IslandTaskSnapshot {
  return {
    archivedAt: null,
    status: 'succeeded',
    pending: [],
    browserOutcomeUncertain: false,
    latestRun: null,
    browserOutcomeReviewedRunId: null,
    updatedAt: '2026-12-14T09:00:00.000Z',
    action: '',
    error: null,
    ...over,
  };
}

function offerInCategory(over: Partial<OfferRecord> & Pick<OfferRecord, 'id' | 'title'>): OfferRecord {
  const at = '2026-12-14T09:00:00.000Z';
  return {
    sourceKind: 'task_settled',
    dedupKey: `fixture:${over.id}`,
    evidenceFingerprint: `fp:${over.id}`,
    category: 'review',
    taskId: null,
    reason: 'fixture reason',
    actions: [{ id: 'ask', label: '继续核对', kind: 'dispatch_home', prompt: '请继续核对' }],
    preview: 'fixture preview',
    invalidation: { expiresAt: '2026-12-15T09:00:00.000Z' },
    status: 'active',
    expiresAt: '2026-12-15T09:00:00.000Z',
    surfacedAt: at,
    respondedAt: null,
    createdAt: at,
    ...over,
  };
}

function ipcHarness(
  port: ProactivityIpcPort,
  lead: unknown,
  companion: unknown = {},
  extra: Partial<IpcActionDependencies> = {},
) {
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const registerAction = (<T,>(method: string, schema: { parse(value: unknown): T },
    operation: (input: T, meta: { senderIsMain: boolean }) => unknown) => {
    handlers.set(method, async (input: unknown) => operation(schema.parse(input), { senderIsMain: true }));
  }) as unknown as RegisterIpcAction;
  registerIpcActions(registerAction, {
    lead,
    companion: { broadcastSync: () => {}, openMainWindow: () => {}, ...(companion as object) },
    store: {}, agentRuntime: {}, browserBridge: {}, proactivity: port,
    openExternal: async () => {}, revealBrowserExtension: async () => {}, reportRendererEvent: () => {},
    ...extra,
  } as unknown as IpcActionDependencies);
  return handlers;
}

test('C07-a 晨间交接：list_tasks/inspect_task 返回真实分歧、阻塞与产物，零新 Run/Approval', async () => {
  let listResult: unknown = null;
  let inspectResult: unknown = null;
  let targetTaskId = '';
  const runtime = new FakeRuntime(async (turn, open) => {
    if (open.role !== 'home') return { text: '收到' };
    listResult = await turn.onPeerAction({ kind: 'list_tasks', limit: 10 });
    inspectResult = await turn.onPeerAction({ kind: 'inspect_task', taskId: targetTaskId });
    return { text: '昨晚有一条分歧还在等你确认。' };
  });
  const f = await fixture(runtime, 600_000);
  try {
    const divergent = f.store.workspace.createTask({ title: '登录材料核对', model: TASK_MODEL });
    targetTaskId = divergent.task.id;
    const divergentRun = f.store.agents.startTurn(divergent.session.id, '核对登录材料', null, randomUUID());
    f.store.agents.event(divergent.session.id, divergentRun.id, {
      kind: 'status', exitCode: 0, text: '写入对比报告',
      localFileAction: {
        action: 'write', outcome: 'completed', scope: 'artifact',
        path: 'login-diff.md', sizeBytes: 42, summary: '已生成登录材料对比报告',
      },
    });
    f.store.agents.finishTurn(
      divergent.session.id, divergentRun.id, 'succeeded',
      '需求写密码，设计稿写验证码，两份材料的登录方式仍然不一致。', null,
    );

    const blocked = f.store.workspace.createTask({ title: '权限申请草稿', model: TASK_MODEL });
    const blockedRun = f.store.agents.startTurn(blocked.session.id, '准备权限申请', null, randomUUID());
    f.store.agents.event(blocked.session.id, null, {
      kind: 'status', exitCode: null, text: '等待审批',
      approval: {
        approvalId: randomUUID(), phase: 'requested', capability: 'command',
        actionSummary: '运行命令：git push origin main', targetApp: '终端',
        riskReason: '会修改远端仓库历史',
      },
    });

    assert.match(f.lead.readTaskOutcome(blocked.task.id).pendingReason ?? '', /git push origin main/);
    const exact = f.lead.readTaskOutcome(blocked.task.id, { sessionId: blocked.session.id, runId: blockedRun.id });
    assert.equal(exact.pendingReason, null, '无 runId 的待办不能归给指定轮次');
    const divergentRunsBefore = f.store.agents.participantHistory([divergent.session.id]).runs.length;
    const blockedRunsBefore = f.store.agents.participantHistory([blocked.session.id]).runs.length;
    const pendingBefore = f.store.agents.pending([divergent.session.id, blocked.session.id]).length;
    const offersBefore = f.store.proactivity.listActiveOffers(new Date().toISOString()).length;

    f.lead.ensureHome();
    await f.lead.sendHomeMessage({ text: '昨晚怎么样？' });

    const listed = listResult as { kind: string; tasks: Array<{
      taskId: string; title: string; status: string; outcomeSummary: string; artifactCount: number;
    }> };
    assert.equal(listed.kind, 'list_tasks');
    const divergentSummary = listed.tasks.find(item => item.taskId === divergent.task.id);
    assert.ok(divergentSummary, 'list_tasks 必须包含真实任务');
    assert.match(divergentSummary.outcomeSummary, /两份材料的登录方式仍然不一致/);
    assert.equal(divergentSummary.artifactCount, 1, '产物计数来自真实事件');
    const blockedSummary = listed.tasks.find(item => item.taskId === blocked.task.id);
    assert.equal(blockedSummary?.status, 'waiting');
    assert.match(blockedSummary?.outcomeSummary ?? '', /等待处理：运行命令：git push origin main/);

    const inspected = inspectResult as {
      kind: string;
      task: { taskId: string; outcomeSummary: string; artifacts: Array<{ name: string; relativePath: string | null }>; pendingReason: string | null };
      commitments: unknown[];
      offers: unknown[];
    };
    assert.equal(inspected.kind, 'inspect_task');
    assert.equal(inspected.task.taskId, divergent.task.id);
    assert.match(inspected.task.outcomeSummary, /登录方式仍然不一致/);
    assert.deepEqual(inspected.task.artifacts.map(item => item.name), ['login-diff.md']);
    assert.equal(inspected.task.pendingReason, null);
    assert.deepEqual(inspected.offers, []);

    assert.equal(f.store.agents.participantHistory([divergent.session.id]).runs.length, divergentRunsBefore,
      '晨间查询不得为分歧任务新增 Run');
    assert.equal(f.store.agents.participantHistory([blocked.session.id]).runs.length, blockedRunsBefore,
      '晨间查询不得为阻塞任务新增 Run');
    assert.equal(f.store.agents.pending([divergent.session.id, blocked.session.id]).length, pendingBefore,
      '晨间查询不得新增 Approval');
    assert.equal(f.store.proactivity.listActiveOffers(new Date().toISOString()).length, offersBefore,
      '只读查询不得产出主动提醒');
  } finally {
    await f.close();
  }
});

test('C07-b 九点半守约跨重启：可读冲突只调用一次模型并产出 Offer', async () => {
  const scratchDir = await scratch('stage-c-commitment-');
  const clock = fakeClock('2026-12-14T09:30:00.000Z');
  const settings = settingsFor();
  const model = modelStub([{ outcome: 'needs_offer', summary: '两份材料仍然不一致，需要你决定是否继续核对。' }]);
  let store = scratchDir.open();
  try {
    let module = createProactivityModule({ store, clock, power, model: model.port, settings: () => settings });
    const commitment = module.registerCommitment({
      summary: '九点半复查登录材料',
      condition: '两份材料的登录方式不再冲突',
      checkAt: '2026-12-14T09:30:00.000Z',
      expiresAt: '2026-12-14T11:30:00.000Z',
    }).commitment;
    assert.equal(module.listActiveState().activeCommitments.length, 1);
    store.close();

    // Restart: a brand-new Store + module over the same on-disk database.
    store = scratchDir.open();
    module = createProactivityModule({ store, clock, power, model: model.port, settings: () => settings });
    assert.equal(module.listActiveState().activeCommitments[0]?.id, commitment.id);
    const scheduler = new ProactivityScheduler({
      proactivity: module,
      store,
      power,
      clock,
      settings: () => settings,
      readEvidence: async () => ({
        readable: true,
        summary: '需求写密码，设计稿写验证码，两份材料仍不一致。',
        fingerprint: 'fp-login-conflict',
      }),
      readTaskOutcome: () => { throw new Error('fixture: 不应读取任务结论'); },
      intervalMs: 3_600_000,
    });
    try {
      await scheduler.notifyUnlock();
      assert.equal(model.calls.length, 0, 'unlock sweep 必须零模型');
      await scheduler.tick();
      assert.equal(model.calls.length, 1, '到期守约只允许一次模型判定');
      const state = module.listActiveState();
      const offered = state.activeCommitments.find(item => item.id === commitment.id);
      assert.equal(offered?.status, 'offered');
      const offers = state.activeOffers.filter(item => item.invalidation.boundCommitmentId === commitment.id);
      assert.equal(offers.length, 1);
      assert.equal(offers[0]?.sourceKind, 'commitment_due');
      assert.equal(offers[0]?.taskId, null);

      await scheduler.tick();
      assert.equal(model.calls.length, 1, '重复 tick 不得重复判定或重复产出');
      assert.equal(module.listActiveState().activeOffers.length, 1);
    } finally {
      await scheduler.stop();
    }
  } finally {
    store.close();
    await scratchDir.cleanup();
  }
});

test('C07-b 守约四态：resolved 静默归档、不可读 unverifiable 零模型、过期 expired_missed 零晚弹', async () => {
  const scratchDir = await scratch('stage-c-commitment-states-');
  const clock = fakeClock('2026-12-14T09:30:00.000Z');
  const settings = settingsFor();
  const model = modelStub([{ outcome: 'resolved', summary: '两份材料已经一致。' }]);
  const store = scratchDir.open();
  try {
    const module = createProactivityModule({ store, clock, power, model: model.port, settings: () => settings });
    const resolved = module.registerCommitment({
      summary: '复查登录材料', condition: '两份材料一致',
      checkAt: '2026-12-14T09:30:00.000Z', expiresAt: '2026-12-14T11:30:00.000Z',
    }).commitment;
    const unreadable = module.registerCommitment({
      summary: '复查设计稿', condition: '设计稿不再引用验证码',
      checkAt: '2026-12-14T09:30:00.000Z', expiresAt: '2026-12-14T11:30:00.000Z',
    }).commitment;
    const overdue = module.registerCommitment({
      summary: '复查旧清单', condition: '旧清单已更新',
      checkAt: '2026-12-14T08:00:00.000Z', expiresAt: '2026-12-14T09:00:00.000Z',
    }).commitment;

    const scheduler = new ProactivityScheduler({
      proactivity: module,
      store,
      power,
      clock,
      settings: () => settings,
      readEvidence: async (commitment: CommitmentRecord) => commitment.id === unreadable.id
        ? { readable: false, reason: '所需材料当前不可读。' }
        : { readable: true, summary: '两份材料已经一致。', fingerprint: 'fp-resolved' },
      readTaskOutcome: () => { throw new Error('fixture: 不应读取任务结论'); },
      intervalMs: 3_600_000,
    });
    try {
      await scheduler.notifyUnlock();
      await scheduler.tick();
      assert.equal(model.calls.length, 1, '只有可读守约允许一次模型判定');
      const state = module.listActiveState();
      assert.equal(module.listActiveState().activeOffers.length, 0, '静默解决与不可读都不得弹卡片');
      const settled = new Map(state.settledCommitments.map(item => [item.id, item]));
      assert.equal(settled.get(resolved.id)?.status, 'resolved_silently');
      assert.equal(settled.get(resolved.id)?.resultSummary, '两份材料已经一致。');
      assert.equal(settled.get(unreadable.id)?.status, 'unverifiable');
      assert.match(settled.get(unreadable.id)?.resultSummary ?? '', /不可读/);
      assert.equal(settled.get(overdue.id)?.status, 'expired_missed');
      assert.match(settled.get(overdue.id)?.resultSummary ?? '', /静默失效/);
      // 过期窗口不进入到期查询：再 tick 一次也不会补弹或补判。
      await scheduler.tick();
      assert.equal(model.calls.length, 1);
      assert.equal(module.listActiveState().activeOffers.length, 0);
    } finally {
      await scheduler.stop();
    }
  } finally {
    store.close();
    await scratchDir.cleanup();
  }
});

test('C07-c ignore 保留、dismissOnce 仅抑制同一指纹、muteCategory 过滤但不屏蔽 Approval', async () => {
  const scratchDir = await scratch('stage-c-responses-');
  const clock = fakeClock('2026-12-14T09:30:00.000Z');
  const settings = settingsFor();
  const store = scratchDir.open();
  try {
    const module = createProactivityModule({ store, clock, power, model: modelStub([]).port, settings: () => settings });
    const taskRecord = store.workspace.createTask({ title: '登录材料核对', model: TASK_MODEL });
    const run = store.agents.startTurn(taskRecord.session.id, '核对登录材料', null, randomUUID());
    const trigger = (fingerprint: string) => ({
      kind: 'TaskSettled' as const,
      taskId: taskRecord.task.id,
      runId: run.id,
      title: '登录材料核对',
      status: 'succeeded',
      outcomeSummary: '两份材料仍然不一致',
      pendingReason: null,
      category: 'review',
      evidenceFingerprint: fingerprint,
    });

    const created = await module.evaluateTrigger(trigger('fp-1'));
    assert.equal(created.outcome, 'offer_created');
    const offer = created.offers[0]!;

    const ignored = module.respondToOffer(offer.id, { kind: 'ignore' });
    assert.equal(ignored.ok, true);
    assert.equal(module.listActiveState().activeOffers[0]?.status, 'active');
    assert.equal(module.listActiveState().activeMutes.length, 0, 'ignore 绝不创建静音');
    assert.equal((await module.evaluateTrigger(trigger('fp-1'))).outcome, 'deduplicated');

    const dismissed = module.respondToOffer(offer.id, { kind: 'dismissOnce' });
    assert.equal(dismissed.ok, true);
    assert.equal((await module.evaluateTrigger(trigger('fp-1'))).outcome, 'dismissed_recently');
    assert.equal(module.listActiveState().activeOffers.length, 0, '同一指纹不得复活');
    const fresh = await module.evaluateTrigger(trigger('fp-2'));
    assert.equal(fresh.outcome, 'offer_created', '新证据必须能重新提醒');
    const freshOffer = fresh.offers[0]!;

    const muted = module.respondToOffer(freshOffer.id, {
      kind: 'muteCategory', scopeKind: 'category', scopeKey: 'review', label: '审阅提醒', durationHours: 24,
    });
    assert.equal(muted.ok, true);
    assert.equal(module.listActiveState().activeMutes.length, 1);
    assert.equal((await module.evaluateTrigger(trigger('fp-3'))).outcome, 'muted');

    // A mute filters proactive offers only; a real blocking Approval still wins the island.
    const approvalTask = store.workspace.createTask({ title: '权限申请', model: TASK_MODEL });
    store.agents.event(approvalTask.session.id, null, {
      kind: 'status', exitCode: null, text: '等待审批',
      approval: {
        approvalId: randomUUID(), phase: 'requested', capability: 'command',
        actionSummary: '运行命令：git push origin main', targetApp: '终端',
        riskReason: '会修改远端仓库历史',
      },
    });
    const summary = taskSummary(store, approvalTask.task.id, () => false);
    const projection = projectIslandSurface({
      tasks: [summary],
      activeOffers: [offerInCategory({ id: '33333333-3333-4333-8333-333333333333', title: '静音类别里的旧提醒' })],
      island: ISLAND_IDLE,
      now: clock.now().toISOString(),
    });
    assert.equal(projection.surface, 'approval');
    assert.equal(projection.focusCard?.kind, 'approval');
    assert.match(projection.focusCard?.summary ?? '', /git push origin main/);
  } finally {
    store.close();
    await scratchDir.cleanup();
  }
});

test('C07-d accept 经 Workbench 路由，受控命令仍停在普通 Approval', async () => {
  const runtime = new FakeRuntime(async turn => {
    if (turn.text !== '继续处理') return { text: '收到' };
    await turn.onPeerAction({
      kind: 'capability', capability: 'command',
      action: { name: 'run_command', executable: process.execPath, args: ['-e', '1'] },
    });
    return { text: '完成' };
  });
  const f = await fixture(runtime, 600_000, {
    local: true,
    command: true,
    proactivity: ctx => createProactivityModule({
      store: ctx.store,
      clock: { now: () => new Date() },
      power,
      model: modelStub([{ outcome: 'resolved', summary: '无需提醒' }]).port,
      settings: () => settingsFor(),
    }),
  });
  try {
    const module = createProactivityModule({
      store: f.store, clock: { now: () => new Date() }, power,
      model: modelStub([]).port, settings: () => settingsFor(),
    });
    const offer = f.store.proactivity.insertOffer({
      id: randomUUID(), sourceKind: 'task_settled', dedupKey: 'accept-stage-c',
      evidenceFingerprint: 'fp-accept-stage-c', category: 'task_settled', taskId: f.task.id,
      title: '继续处理登录材料', reason: '仍不一致',
      actions: [{ id: 'go', label: '继续', kind: 'dispatch_task', taskId: f.task.id, prompt: '继续处理' }],
      preview: '需求写密码，设计稿写验证码',
      invalidation: { expiresAt: new Date(Date.now() + 3_600_000).toISOString(), boundTaskId: f.task.id },
      status: 'active', expiresAt: new Date(Date.now() + 3_600_000).toISOString(), surfacedAt: null,
      respondedAt: null, createdAt: new Date().toISOString(),
    });
    const port: ProactivityIpcPort = {
      state: () => module.listActiveState(),
      updateSettings: async patch => proactivitySettingsSchema.parse({ version: 1, ...patch }),
      cancelCommitment: () => module.listActiveState(),
      respondOffer: (offerId, action) => module.respondToOffer(offerId, action),
      consumeOffer: () => module.listActiveState(),
      createMute: () => module.listActiveState(),
      revokeMute: () => module.listActiveState(),
    };
    const handlers = ipcHarness(port, f.lead);
    const result = await handlers.get('proactivityRespondOffer')!({
      offerId: offer.id, action: { kind: 'accept', actionId: 'go' },
    }) as { outcome: { kind: string; taskId: string } };
    assert.equal(result.outcome.kind, 'task_run');
    assert.equal(f.store.proactivity.offer(offer.id)?.status, 'accepted');

    for (let attempt = 0; attempt < 400; attempt += 1) {
      if (f.lead.getTask(f.task.id).task.status === 'waiting') break;
      await new Promise(resolve => setTimeout(resolve, 25));
    }
    const detail = f.lead.getTask(f.task.id);
    assert.equal(detail.task.pending.some(entry => entry.approval !== undefined), true,
      '受控命令必须停在既有 Approval 卡片，不能绕过');
    assert.match(detail.task.pending[0]?.approval?.actionSummary ?? '', /运行命令|run_command|命令行|执行/);
  } finally {
    await f.close();
  }
});

test('C07-e 同任务未读交付与 Offer 合并为单卡，确认/动作后无残留', async () => {
  const scratchDir = await scratch('stage-c-composite-');
  const clock = fakeClock('2026-12-14T09:30:00.000Z');
  const settings = settingsFor();
  const store = scratchDir.open();
  try {
    const module = createProactivityModule({ store, clock, power, model: modelStub([]).port, settings: () => settings });
    const taskRecord = store.workspace.createTask({ title: '登录材料核对', model: TASK_MODEL });
    const run = store.agents.startTurn(taskRecord.session.id, '核对登录材料', null, randomUUID());
    const taskId = taskRecord.task.id;
    const task = taskSnapshot({ id: taskId, title: '登录材料核对', status: 'succeeded' });
    const created = await module.evaluateTrigger({
      kind: 'TaskSettled', taskId, runId: run.id,
      title: '登录材料核对', status: 'succeeded',
      outcomeSummary: '需求写密码，设计稿写验证码，两份材料不一致',
      pendingReason: null, evidenceFingerprint: 'fp-composite',
    });
    assert.equal(created.outcome, 'offer_created');
    const offer = module.listActiveState().activeOffers[0]!;

    const merged = projectIslandSurface({
      tasks: [task],
      unreadTaskIds: [taskId],
      activeOffers: [offer],
      island: ISLAND_IDLE,
      now: clock.now().toISOString(),
    });
    assert.equal(merged.surface, 'delivery');
    assert.equal(merged.focusCard?.kind, 'delivery');
    assert.equal(merged.focusCard?.kind === 'delivery' ? merged.focusCard.mergedOffer?.offerId : null, offer.id);
    assert.equal(merged.pendingCount, 1, '同一任务的交付与请缨只计一次');
    assert.equal(merged.overflowCount, 0);
    assert.deepEqual(merged.groupedQueue.offers, []);

    const createOffer = async (fingerprint: string) => {
      const created = await module.evaluateTrigger({
        kind: 'TaskSettled', taskId, runId: run.id,
        title: '登录材料核对', status: 'succeeded',
        outcomeSummary: '需求写密码，设计稿写验证码，两份材料不一致',
        pendingReason: null, evidenceFingerprint: fingerprint,
      });
      assert.equal(created.outcome, 'offer_created');
      return created.offers[0]!;
    };

    // Ack/view convergence: producing view withdraws the bound offer as well as the unread delivery.
    withdrawTaskOffers({ store, taskIds: [taskId], now: clock.now().toISOString() });
    assert.equal(store.proactivity.offer(offer.id)?.status, 'withdrawn');
    const afterAck = projectIslandSurface({
      tasks: [task],
      unreadTaskIds: [],
      activeOffers: module.listActiveState().activeOffers,
      island: ISLAND_IDLE,
      now: clock.now().toISOString(),
    });
    assert.equal(afterAck.surface, 'idle');
    assert.equal(afterAck.pendingCount, 0);
    assert.deepEqual(afterAck.groupedQueue, { approvals: [], deliveries: [], offers: [] });

    // View/focus path: focusing the task consumes its unread delivery and bound offer.
    const viewOffer = await createOffer('fp-composite-view');
    const viewMerged = projectIslandSurface({
      tasks: [task], unreadTaskIds: [taskId], activeOffers: [viewOffer],
      island: ISLAND_IDLE, now: clock.now().toISOString(),
    });
    assert.equal(viewMerged.surface, 'delivery');
    withdrawTaskOffers({ store, taskIds: [taskId], now: clock.now().toISOString() });
    assert.equal(store.proactivity.offer(viewOffer.id)?.status, 'withdrawn');
    const afterView = projectIslandSurface({
      tasks: [task], unreadTaskIds: [taskId], focusedTaskId: taskId, workbenchFocused: true,
      activeOffers: module.listActiveState().activeOffers,
      island: ISLAND_IDLE, now: clock.now().toISOString(),
    });
    assert.equal(afterView.surface, 'idle');
    assert.equal(afterView.pendingCount, 0);
    assert.deepEqual(afterView.groupedQueue, { approvals: [], deliveries: [], offers: [] });

    // Offer action path: dismissOnce on a merged offer clears the offer; host ackDelivery clears unread.
    const actionOffer = await createOffer('fp-composite-dismiss');
    const actionMerged = projectIslandSurface({
      tasks: [task], unreadTaskIds: [taskId], activeOffers: [actionOffer],
      island: ISLAND_IDLE, now: clock.now().toISOString(),
    });
    assert.equal(actionMerged.surface, 'delivery');
    const dismissed = module.respondToOffer(actionOffer.id, { kind: 'dismissOnce' });
    assert.equal(dismissed.ok, true);
    const afterAction = projectIslandSurface({
      tasks: [task],
      unreadTaskIds: [],
      activeOffers: module.listActiveState().activeOffers,
      island: ISLAND_IDLE,
      now: clock.now().toISOString(),
    });
    assert.equal(afterAction.surface, 'idle');
    assert.equal(afterAction.pendingCount, 0);
    assert.deepEqual(afterAction.groupedQueue, { approvals: [], deliveries: [], offers: [] });
    assert.equal(store.proactivity.offer(actionOffer.id)?.status, 'dismissed');

    // Accept action path: accepted offer + acked delivery converge to zero residue too.
    const acceptOffer = await createOffer('fp-composite-accept');
    const acceptAction = acceptOffer.actions.find(item => item.kind === 'open_workbench') ?? acceptOffer.actions[0]!;
    const accepted = module.respondToOffer(acceptOffer.id, { kind: 'accept', actionId: acceptAction.id });
    assert.equal(accepted.ok, true);
    assert.equal(store.proactivity.offer(acceptOffer.id)?.status, 'accepted');
    const afterAccept = projectIslandSurface({
      tasks: [task],
      unreadTaskIds: [],
      activeOffers: module.listActiveState().activeOffers,
      island: ISLAND_IDLE,
      now: clock.now().toISOString(),
    });
    assert.equal(afterAccept.surface, 'idle');
    assert.equal(afterAccept.pendingCount, 0);
    assert.deepEqual(afterAccept.groupedQueue, { approvals: [], deliveries: [], offers: [] });
  } finally {
    store.close();
    await scratchDir.cleanup();
  }
});

test('C07-e IPC 查看/确认/聚焦/表面切换先触发 onTaskViewed，再驱动 companion', async () => {
  const taskId = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  const order: string[] = [];
  const port = {} as ProactivityIpcPort;
  const companion = {
    getState: () => ({ surface: 'idle' }),
    broadcastSync: () => {},
    ackDelivery: (id: string) => { order.push(`ack:${id}`); return { surface: 'idle' }; },
    setFocusedTask: (id: string | null) => { order.push(`focus:${id ?? 'null'}`); },
    handleSurface: (input: { action: string; taskId?: string | null }) => {
      order.push(`surface:${input.action}${input.taskId ? `:${input.taskId}` : ''}`);
      return { surface: 'idle' };
    },
  };
  const handlers = ipcHarness(port, {}, companion, {
    onTaskViewed: id => { order.push(`view:${id}`); },
  });
  await handlers.get('ackCompanionDelivery')!({ taskId });
  await handlers.get('setCompanionFocusTask')!({ taskId });
  await handlers.get('setCompanionFocusTask')!({ taskId: null });
  await handlers.get('setCompanionSurface')!({ action: 'open_preview', taskId });
  await handlers.get('setCompanionSurface')!({
    action: 'open_drawer', tab: 'tasks', taskId, clearUnreadTaskIds: [taskId],
  });
  await handlers.get('setCompanionSurface')!({
    action: 'dismiss_delivery', clearUnreadTaskIds: [taskId],
  });
  await handlers.get('setCompanionSurface')!({ action: 'collapse' });
  assert.deepEqual(order, [
    `view:${taskId}`, `ack:${taskId}`,
    `view:${taskId}`, `focus:${taskId}`,
    'focus:null',
    `view:${taskId}`, `surface:open_preview:${taskId}`,
    `view:${taskId}`, `surface:open_drawer:${taskId}`,
    `view:${taskId}`, 'surface:dismiss_delivery',
    'surface:collapse',
  ]);
});
