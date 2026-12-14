import assert from 'node:assert/strict';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import type { ClockPort, CognitionUsage, ModelInferencePort, SystemPowerPort } from '../src/core/cognition-contract.ts';
import { createProactivityModule, type ProactivityModuleDeps } from '../src/core/proactivity-module.ts';
import {
  proactivitySettingsSchema, type ProactivitySettings,
} from '../src/core/proactivity-settings.ts';
import type {
  CommitmentDueTrigger, ProactivityTrigger, TaskSettledTrigger,
} from '../src/core/proactivity-contract.ts';

const model = { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' as const };

class FakeClock implements ClockPort {
  #time: number;
  constructor(iso: string) { this.#time = new Date(iso).getTime(); }
  now() { return new Date(this.#time); }
  advance(ms: number) { this.#time += ms; }
  set(iso: string) { this.#time = new Date(iso).getTime(); }
}

class FakePower implements SystemPowerPort {
  snapshotValue = { idleSeconds: 900, idleState: 'idle' as const, onBattery: false, suspended: false };
  snapshot() { return this.snapshotValue; }
  onInterrupt() { return () => {}; }
}

type ModelCall = Parameters<ModelInferencePort['completeJson']>[0];
class FakeModel implements ModelInferencePort {
  calls: ModelCall[] = [];
  handler: (input: ModelCall) => Promise<{ rawText: string; usage?: CognitionUsage }> =
    async () => ({ rawText: JSON.stringify({ outcome: 'resolved', summary: '问题已经解决' }) });
  completeJson(input: ModelCall) {
    this.calls.push(input);
    return this.handler(input);
  }
}

function setup(overrides: Partial<ProactivitySettings> = {}) {
  const store = new Store(':memory:');
  const clock = new FakeClock('2026-12-14T08:00:00.000Z');
  const power = new FakePower();
  const modelInference = new FakeModel();
  let settings = proactivitySettingsSchema.parse({ version: 1, ...overrides });
  const deps: ProactivityModuleDeps = {
    store, clock, power, model: modelInference, settings: () => settings,
  };
  return {
    store, clock, power, model: modelInference, deps,
    module: createProactivityModule(deps),
    restart: () => createProactivityModule(deps),
    update(patch: Partial<ProactivitySettings>) {
      settings = proactivitySettingsSchema.parse({ ...settings, ...patch });
    },
    close() { store.close(); },
  };
}

function taskFixture(store: Store, title = '登录页核对') {
  const created = store.workspace.createTask({ title, model });
  const run = store.agents.startTurn(created.session.id, '核对两份材料', null);
  store.agents.finishTurn(created.session.id, run.id, 'succeeded', '需求写密码，设计稿写验证码', null);
  return { task: created.task, session: created.session, run };
}

function settled(
  f: ReturnType<typeof taskFixture>,
  overrides: Partial<TaskSettledTrigger> = {},
): ProactivityTrigger {
  return {
    kind: 'TaskSettled', taskId: f.task.id, runId: f.run.id, title: f.task.title,
    status: 'succeeded', outcomeSummary: '需求写密码，设计稿写验证码', pendingReason: null,
    evidenceFingerprint: 'fp-login-1', ...overrides,
  };
}

function dueTrigger(commitmentId: string, overrides: Partial<CommitmentDueTrigger> = {}): ProactivityTrigger {
  return {
    kind: 'CommitmentDue', commitmentId,
    evidence: { readable: true, summary: '需求仍写密码，设计稿仍写验证码', fingerprint: 'evidence-1' },
    ...overrides,
  };
}

function registerDue(
  module: ReturnType<typeof setup>['module'], clock: FakeClock, f: ReturnType<typeof taskFixture>,
) {
  return module.registerCommitment({
    summary: '九点半复查登录材料', condition: '两份材料的登录方式仍然不一致',
    taskId: f.task.id, checkAt: clock.now().toISOString(),
    expiresAt: new Date(clock.now().getTime() + 2 * 60 * 60_000).toISOString(),
  }).commitment;
}

function errorStatus(error: unknown) {
  return error instanceof UserError ? error.status : null;
}

test('registerCommitment 拒绝周期/无效窗口返回 400，合法守约跨重启持久化', () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const base = {
      summary: '九点半复查', condition: '两份材料仍然不一致', taskId: f.task.id,
      checkAt: '2026-12-14T09:30:00.000Z', expiresAt: '2026-12-14T10:00:00.000Z',
    };
    assert.throws(() => s.module.registerCommitment({ ...base, checkAt: 'tomorrow' as never }),
      error => errorStatus(error) === 400);
    assert.throws(() => s.module.registerCommitment({ ...base, expiresAt: base.checkAt }),
      error => errorStatus(error) === 400);
    assert.throws(() => s.module.registerCommitment({ ...base, expiresAt: '2026-12-14T09:00:00.000Z' }),
      error => errorStatus(error) === 400);
    assert.throws(() => s.module.registerCommitment({ ...base, cron: '0 9 * * *' } as never),
      error => errorStatus(error) === 400);
    assert.throws(() => s.module.registerCommitment({ ...base, summary: '  ' }),
      error => errorStatus(error) === 400);

    const created = s.module.registerCommitment(base).commitment;
    assert.equal(created.status, 'pending');
    assert.equal(created.taskId, f.task.id);
    assert.deepEqual(s.module.listActiveState().activeCommitments.map(item => item.id), [created.id]);

    const restarted = s.restart();
    assert.deepEqual(restarted.listActiveState().activeCommitments.map(item => item.id), [created.id]);
  } finally { s.close(); }
});

test('门禁 1：Tier A 丢弃 DreamerCandidates/ExternalFacts，Tier B 才生成 Offer 且 0 模型调用', async () => {
  const s = setup();
  try {
    const dreamer: ProactivityTrigger = {
      kind: 'DreamerCandidates',
      candidates: [{ category: 'review', title: '评审前再看一眼', reason: '两份材料冲突', fingerprint: 'dream-1' }],
    };
    const external: ProactivityTrigger = {
      kind: 'ExternalFacts', sourceId: 'calendar:today', category: 'calendar',
      label: '日历有新变化', summary: '十点评审提前到九点半', fingerprint: 'calendar-1',
    };
    for (const trigger of [dreamer, external]) {
      const result = await s.module.evaluateTrigger(trigger);
      assert.equal(result.outcome, 'source_disabled');
      assert.deepEqual(result.offers, []);
    }
    assert.equal(s.model.calls.length, 0);

    s.update({
      tier: 'B',
      sources: {
        internalTasks: true, commitments: true, dreamerCandidates: true, externalMcp: true,
      },
    });
    const dreamerResult = await s.module.evaluateTrigger(dreamer);
    assert.equal(dreamerResult.outcome, 'offer_created');
    assert.equal(dreamerResult.offers.length, 1);
    const dreamerActions = dreamerResult.offers[0]!.actions;
    assert.equal(dreamerActions.length >= 1 && dreamerActions.length <= 2, true);
    assert.equal(dreamerResult.offers[0]?.invalidation.boundTaskId ?? null, null);
    const externalResult = await s.module.evaluateTrigger(external);
    assert.equal(externalResult.outcome, 'offer_created');
    assert.equal(externalResult.offers[0]?.sourceKind, 'external_facts');
    assert.equal(s.model.calls.length, 0);
  } finally { s.close(); }
});

test('门禁 1：未过期类别/实体静音在模型调用前丢弃触发，到期或撤销后恢复', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const first = await s.module.evaluateTrigger(settled(f, { category: 'review' }));
    assert.equal(first.outcome, 'offer_created');
    const muted = s.module.respondToOffer(first.offers[0]!.id, {
      kind: 'muteCategory', scopeKind: 'category', scopeKey: 'review',
      label: '今天别提醒评审', durationHours: 24,
    });
    assert.equal(muted.ok, true);

    const blocked = await s.module.evaluateTrigger(settled(f, { category: 'review', evidenceFingerprint: 'fp-2' }));
    assert.equal(blocked.outcome, 'muted');
    assert.deepEqual(blocked.offers, []);
    assert.equal(s.model.calls.length, 0);

    // Entity mute on the task id cannot leak into blocking interventions; it only drops triggers.
    s.store.proactivity.insertMute({
      id: 'entity-mute', scopeKind: 'entity', scopeKey: f.task.id, label: '以后别提醒此任务',
      expiresAt: null, createdAt: s.clock.now().toISOString(),
    });
    const entityBlocked = await s.module.evaluateTrigger(settled(f, { category: 'other', evidenceFingerprint: 'fp-3' }));
    assert.equal(entityBlocked.outcome, 'muted');

    s.clock.set('2026-12-15T09:00:01.000Z');
    const resumed = await s.module.evaluateTrigger(settled(f, { category: 'review', evidenceFingerprint: 'fp-4' }));
    assert.equal(resumed.outcome, 'muted', 'entity mute is persistent and still matches');
    s.store.proactivity.revokeMute('entity-mute', s.clock.now().toISOString());
    const uncorked = await s.module.evaluateTrigger(settled(f, { category: 'review', evidenceFingerprint: 'fp-5' }));
    assert.equal(uncorked.outcome, 'offer_created');
  } finally { s.close(); }
});

test('门禁 2：dismissOnce 只抑制同一指纹，新指纹重新判定且 0 模型调用', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const first = await s.module.evaluateTrigger(settled(f));
    assert.equal(first.outcome, 'offer_created');
    const offer = first.offers[0]!;
    const dismissed = s.module.respondToOffer(offer.id, { kind: 'dismissOnce' });
    assert.equal(dismissed.ok && dismissed.action, 'dismissOnce');
    assert.deepEqual(s.store.proactivity.listActiveMutes(s.clock.now().toISOString()), []);
    assert.equal(s.module.listActiveState().activeOffers.length, 0);

    const repeated = await s.module.evaluateTrigger(settled(f));
    assert.equal(repeated.outcome, 'dismissed_recently');
    assert.deepEqual(repeated.offers, []);
    assert.equal(s.model.calls.length, 0);

    const fresh = await s.module.evaluateTrigger(settled(f, { evidenceFingerprint: 'fp-new' }));
    assert.equal(fresh.outcome, 'offer_created');
    assert.equal(fresh.offers.length, 1);
    assert.notEqual(fresh.offers[0]!.id, offer.id);
  } finally { s.close(); }
});

test('门禁 2：同键未变化证据去重，新证据撤回旧 Offer 后重新产出', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const first = await s.module.evaluateTrigger(settled(f));
    const repeated = await s.module.evaluateTrigger(settled(f));
    assert.equal(first.outcome, 'offer_created');
    assert.equal(repeated.outcome, 'deduplicated');
    assert.deepEqual(repeated.offers, []);
    const fresh = await s.module.evaluateTrigger(settled(f, { evidenceFingerprint: 'fp-2' }));
    assert.equal(fresh.outcome, 'offer_created');
    assert.deepEqual(fresh.withdrawnOfferIds, [first.offers[0]!.id]);
    assert.equal(s.module.listActiveState().activeOffers.length, 1);
  } finally { s.close(); }
});

test('门禁 3：休眠跨过 expiresAt 的守约确定性转 expired_missed，0 模型调用 0 新 Offer', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const commitment = registerDue(s.module, s.clock, f);
    s.clock.set('2026-12-14T10:30:00.000Z');
    const unlocked = await s.module.evaluateTrigger({ kind: 'SystemUnlocked' });
    assert.equal(unlocked.outcome, 'swept');
    assert.deepEqual(unlocked.offers, []);
    assert.equal(s.model.calls.length, 0);
    const state = s.module.listActiveState();
    assert.deepEqual(state.activeCommitments, []);
    assert.equal(state.settledCommitments[0]?.status, 'expired_missed');

    const late = await s.module.evaluateTrigger(dueTrigger(commitment.id));
    assert.equal(late.outcome, 'expired_missed');
    assert.deepEqual(late.offers, []);
    assert.equal(s.model.calls.length, 0);
  } finally { s.close(); }
});

test('门禁 5：SystemUnlocked 固定 0 模型调用且撤回失效 Offer', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    await s.module.evaluateTrigger(settled(f));
    s.store.workspace.updateTask(f.task.id, { archivedAt: '2026-12-14T09:00:00.000Z' });
    const swept = await s.module.evaluateTrigger({ kind: 'SystemUnlocked' });
    assert.equal(swept.outcome, 'swept');
    assert.equal(swept.withdrawnOfferIds.length, 1);
    assert.deepEqual(s.module.listActiveState().activeOffers, []);
    assert.equal(s.model.calls.length, 0);
  } finally { s.close(); }
});

test('门禁 6：enabled=false 全局关闭时 0 模型调用 0 新 Offer', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    s.update({ enabled: false });
    for (const trigger of [settled(f), { kind: 'SystemUnlocked' } as ProactivityTrigger]) {
      const result = await s.module.evaluateTrigger(trigger);
      assert.equal(result.outcome, 'disabled');
      assert.deepEqual(result.offers, []);
    }
    assert.equal(s.model.calls.length, 0);
    assert.deepEqual(s.module.listActiveState().activeOffers, []);
  } finally { s.close(); }
});

test('门禁 7：每日上限耗尽后确定性触发与守约都 0 调用 0 新 Offer，次日回滚', async () => {
  const s = setup({ maxGateCallsPerDay: 1 });
  try {
    const f = taskFixture(s.store);
    const first = registerDue(s.module, s.clock, f);
    const secondCommitment = s.module.registerCommitment({
      summary: '再复查一次', condition: '材料仍冲突', taskId: f.task.id,
      checkAt: '2026-12-14T08:00:00.000Z', expiresAt: '2026-12-15T10:00:00.000Z',
    }).commitment;
    s.model.handler = async () => ({ rawText: JSON.stringify({ outcome: 'resolved', summary: '已经一致' }) });

    const used = await s.module.evaluateTrigger(dueTrigger(first.id));
    assert.equal(used.outcome, 'resolved_silently');
    assert.equal(s.model.calls.length, 1);
    assert.equal(s.module.listActiveState().settings.gateCallsToday, 1);

    const capped = await s.module.evaluateTrigger(dueTrigger(secondCommitment.id));
    assert.equal(capped.outcome, 'daily_cap');
    assert.deepEqual(capped.offers, []);
    const cappedTask = await s.module.evaluateTrigger(settled(f));
    assert.equal(cappedTask.outcome, 'daily_cap');
    assert.deepEqual(cappedTask.offers, []);
    assert.equal(s.model.calls.length, 1);

    s.clock.set('2026-12-15T08:00:00.000Z');
    s.store.proactivity.updateCommitmentStatus(secondCommitment.id, 'pending', null,
      s.clock.now().toISOString());
    const nextDay = await s.module.evaluateTrigger(dueTrigger(secondCommitment.id, {
      evidence: { readable: true, summary: '次日可读', fingerprint: 'evidence-2' },
    }));
    assert.equal(nextDay.outcome, 'resolved_silently');
    assert.equal(s.model.calls.length, 2);
  } finally { s.close(); }
});

test('CommitmentDue：不可读证据 0 模型调用直接 unverifiable，绝不标记已解决', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const commitment = registerDue(s.module, s.clock, f);
    const result = await s.module.evaluateTrigger(dueTrigger(commitment.id, {
      evidence: { readable: false, reason: '文件已被移出可读范围' },
    }));
    assert.equal(result.outcome, 'unverifiable');
    assert.equal(result.commitment?.status, 'unverifiable');
    assert.equal(result.commitment?.resultSummary, '文件已被移出可读范围');
    assert.deepEqual(result.offers, []);
    assert.equal(s.model.calls.length, 0);
  } finally { s.close(); }
});

test('CommitmentDue：可读时只调用 1 次 proactivity:gate，按三态收敛', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const resolved = registerDue(s.module, s.clock, f);
    const resolvedResult = await s.module.evaluateTrigger(dueTrigger(resolved.id));
    assert.equal(resolvedResult.outcome, 'resolved_silently');
    assert.equal(resolvedResult.commitment?.status, 'resolved_silently');
    assert.deepEqual(resolvedResult.offers, []);
    assert.equal(s.model.calls.length, 1);
    assert.equal(s.model.calls[0]?.usageTag, 'proactivity:gate');

    const offered = s.module.registerCommitment({
      summary: '再查一次', condition: '仍然冲突', taskId: f.task.id,
      checkAt: '2026-12-14T08:00:00.000Z', expiresAt: '2026-12-14T10:00:00.000Z',
    }).commitment;
    s.model.handler = async () => ({
      rawText: JSON.stringify({ outcome: 'needs_offer', summary: '两份材料仍然冲突' }),
    });
    const offeredResult = await s.module.evaluateTrigger(dueTrigger(offered.id));
    assert.equal(offeredResult.outcome, 'offer_created');
    assert.equal(offeredResult.commitment?.status, 'offered');
    assert.equal(offeredResult.offers.length, 1);
    const offer = offeredResult.offers[0]!;
    assert.equal(offer.actions.length >= 1 && offer.actions.length <= 2, true);
    assert.equal(offer.invalidation.boundCommitmentId, offered.id);
    assert.equal(offer.invalidation.boundTaskId, f.task.id);
    assert.equal(offer.sourceKind, 'commitment_due');
    assert.equal(s.model.calls.length, 2);

    const unverifiable = s.module.registerCommitment({
      summary: '第三次核查', condition: '无法读取', taskId: f.task.id,
      checkAt: '2026-12-14T08:00:00.000Z', expiresAt: '2026-12-14T10:00:00.000Z',
    }).commitment;
    s.model.handler = async () => ({
      rawText: JSON.stringify({ outcome: 'unverifiable', summary: '材料无法读取', reason: '权限被撤销' }),
    });
    const unverifiableResult = await s.module.evaluateTrigger(dueTrigger(unverifiable.id));
    assert.equal(unverifiableResult.outcome, 'unverifiable');
    assert.equal(unverifiableResult.commitment?.status, 'unverifiable');
    assert.deepEqual(unverifiableResult.offers, []);
    assert.equal(s.model.calls.length, 3);
  } finally { s.close(); }
});

test('CommitmentDue：模型失败与非法输出都计入尝试预算，守约不被误改', async () => {
  const s = setup({ maxGateCallsPerDay: 1 });
  try {
    const f = taskFixture(s.store);
    const commitment = s.module.registerCommitment({
      summary: '失败后仍可重试', condition: '材料仍冲突', taskId: f.task.id,
      checkAt: '2026-12-14T08:00:00.000Z', expiresAt: '2026-12-15T10:00:00.000Z',
    }).commitment;
    s.model.handler = async () => { throw new Error('provider down'); };
    const failed = await s.module.evaluateTrigger(dueTrigger(commitment.id));
    assert.equal(failed.outcome, 'failed');
    assert.equal(failed.modelCalls, 1);
    assert.equal(failed.commitment?.status, 'pending');
    assert.equal(s.module.listActiveState().settings.gateCallsToday, 1);
    const retried = await s.module.evaluateTrigger(dueTrigger(commitment.id));
    assert.equal(retried.outcome, 'daily_cap');
    assert.equal(s.model.calls.length, 1);

    s.clock.set('2026-12-15T08:00:00.000Z');
    s.model.handler = async () => ({ rawText: '{"outcome":"needs_offer","unknown":true}' });
    const invalid = await s.module.evaluateTrigger(dueTrigger(commitment.id, {
      evidence: { readable: true, summary: '次日证据', fingerprint: 'evidence-2' },
    }));
    assert.equal(invalid.outcome, 'unverifiable');
    assert.equal(invalid.commitment?.status, 'unverifiable');
    assert.equal(s.model.calls.length, 2);
  } finally { s.close(); }
});

test('CommitmentDue：未到 checkAt 不调用模型，请求中止不修改守约', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const commitment = s.module.registerCommitment({
      summary: '稍后复查', condition: '仍冲突', taskId: f.task.id,
      checkAt: '2026-12-14T09:30:00.000Z', expiresAt: '2026-12-14T10:30:00.000Z',
    }).commitment;
    const early = await s.module.evaluateTrigger(dueTrigger(commitment.id));
    assert.equal(early.outcome, 'not_due');
    assert.equal(s.model.calls.length, 0);

    s.clock.set('2026-12-14T09:31:00.000Z');
    const controller = new AbortController();
    controller.abort();
    const aborted = await s.module.evaluateTrigger(dueTrigger(commitment.id), controller.signal);
    assert.equal(aborted.outcome, 'aborted');
    assert.equal(s.model.calls.length, 0);
    assert.equal(s.module.listActiveState().activeCommitments[0]?.status, 'pending');
  } finally { s.close(); }
});

test('respondToOffer：accept 只返回 dispatchIntent，不执行任何任务/运行', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const result = await s.module.evaluateTrigger(settled(f));
    const offer = result.offers[0]!;
    const tasksBefore = s.store.workspace.tasks().length;
    const runsBefore = s.store.agents.runs(f.session.id).length;
    const accepted = s.module.respondToOffer(offer.id, { kind: 'accept', actionId: offer.actions[0]!.id });
    assert.equal(accepted.ok, true);
    if (!accepted.ok) throw new Error('accept failed');
    assert.equal(accepted.action, 'accept');
    assert.equal(accepted.intent.kind, 'open_workbench');
    if (accepted.intent.kind === 'open_workbench') assert.equal(accepted.intent.taskId, f.task.id);
    assert.equal(s.store.workspace.tasks().length, tasksBefore);
    assert.equal(s.store.agents.runs(f.session.id).length, runsBefore);
    assert.equal(s.model.calls.length, 0);
    assert.deepEqual(s.store.proactivity.listActiveMutes(s.clock.now().toISOString()), []);
    assert.equal(s.module.respondToOffer(offer.id, { kind: 'ignore' }).ok, false);
  } finally { s.close(); }
});

test('respondToOffer：ignore 不写静音且保留活跃；refine 保留待编辑', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const result = await s.module.evaluateTrigger(settled(f));
    const offer = result.offers[0]!;
    const ignored = s.module.respondToOffer(offer.id, { kind: 'ignore' });
    assert.equal(ignored.ok && ignored.action, 'ignore');
    if (!ignored.ok) throw new Error('ignore failed');
    assert.equal(ignored.offer.status, 'active');
    assert.equal(ignored.offer.respondedAt, null);
    assert.equal(s.store.proactivity.offer(offer.id)?.respondedAt, null);
    assert.deepEqual(s.store.proactivity.listActiveMutes(s.clock.now().toISOString()), []);
    assert.deepEqual(s.module.listActiveState().activeOffers.map(item => item.id), [offer.id]);

    const refined = s.module.respondToOffer(offer.id, { kind: 'refine', actionId: offer.actions[0]!.id });
    assert.equal(refined.ok && refined.action, 'refine');
    if (!refined.ok) throw new Error('refine failed');
    assert.equal(refined.offer.respondedAt, null);
    assert.equal(s.store.proactivity.offer(offer.id)?.respondedAt, null);
    assert.deepEqual(s.module.listActiveState().activeOffers.map(item => item.id), [offer.id]);
  } finally { s.close(); }
});

test('respondToOffer：ignore 不记录冷却，后续证据不被冷却抑制', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const first = await s.module.evaluateTrigger(settled(f));
    const offer = first.offers[0]!;
    assert.equal(s.module.respondToOffer(offer.id, { kind: 'ignore' }).ok, true);
    const fresh = await s.module.evaluateTrigger(settled(f, { evidenceFingerprint: 'fp-after-ignore' }));
    assert.equal(fresh.outcome, 'offer_created', 'ignore 不是决定，不能触发 30 分钟冷却');
    assert.equal(fresh.offers.length, 1);
  } finally { s.close(); }
});

test('respondToOffer：muteCategory 24h 到期或持久，且永不触碰阻塞干预', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const result = await s.module.evaluateTrigger(settled(f, { category: 'review' }));
    const offer = result.offers[0]!;
    const muted = s.module.respondToOffer(offer.id, {
      kind: 'muteCategory', scopeKind: 'category', scopeKey: 'review', label: '今天别提醒此类',
      durationHours: 24,
    });
    assert.equal(muted.ok, true);
    if (!muted.ok || muted.action !== 'muteCategory') throw new Error('mute failed');
    assert.equal(muted.mute.expiresAt, '2026-12-15T08:00:00.000Z');
    assert.equal(muted.state.activeOffers.length, 0);
    assert.deepEqual(muted.state.activeMutes.map(mute => mute.id), [muted.mute.id]);

    const other = await s.module.evaluateTrigger(settled(f, { category: 'other', evidenceFingerprint: 'fp-2' }));
    const persistent = s.module.respondToOffer(other.offers[0]!.id, {
      kind: 'muteCategory', scopeKind: 'entity', scopeKey: f.task.id, label: '以后别提醒',
      durationHours: null,
    });
    assert.equal(persistent.ok && persistent.action, 'muteCategory');
    if (!persistent.ok || persistent.action !== 'muteCategory') throw new Error('mute failed');
    assert.equal(persistent.mute.expiresAt, null);
    assert.equal(s.module.listActiveState().activeMutes.length, 2);
    assert.equal(s.model.calls.length, 0);
  } finally { s.close(); }
});

test('muteCategory：静音期间拦截，24h 到期或撤销后同一指纹可重新产出 Offer', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const first = await s.module.evaluateTrigger(settled(f, { category: 'review' }));
    const offer = first.offers[0]!;
    const muted = s.module.respondToOffer(offer.id, {
      kind: 'muteCategory', scopeKind: 'category', scopeKey: 'review', label: '今天别提醒此类',
      durationHours: 24,
    });
    assert.equal(muted.ok && muted.action, 'muteCategory');
    if (!muted.ok || muted.action !== 'muteCategory') throw new Error('mute failed');
    assert.equal(muted.offer.status, 'withdrawn', '静音撤回 offer 而非写成 dismissOnce 抑制');
    assert.equal(muted.offer.respondedAt, null, '静音不得记录冷却判定时间');
    assert.equal((await s.module.evaluateTrigger(settled(f, { category: 'review' }))).outcome, 'muted');

    s.clock.advance(24 * 60 * 60_000 + 1);
    const afterExpiry = await s.module.evaluateTrigger(settled(f, { category: 'review' }));
    assert.equal(afterExpiry.outcome, 'offer_created');
    assert.notEqual(afterExpiry.offers[0]!.id, offer.id);
    const freshOffer = afterExpiry.offers[0]!;

    const mutedAgain = s.module.respondToOffer(freshOffer.id, {
      kind: 'muteCategory', scopeKind: 'category', scopeKey: 'review', label: '今天别提醒此类',
      durationHours: 24,
    });
    assert.equal(mutedAgain.ok && mutedAgain.action, 'muteCategory');
    if (!mutedAgain.ok || mutedAgain.action !== 'muteCategory') throw new Error('mute failed');
    s.store.proactivity.revokeMute(mutedAgain.mute.id, s.clock.now().toISOString());
    const afterRevoke = await s.module.evaluateTrigger(settled(f, { category: 'review' }));
    assert.equal(afterRevoke.outcome, 'offer_created', '撤销静音后同一指纹必须可以重新提醒');
  } finally { s.close(); }
});

test('CommitmentDue：模型调用期间守约被取消则中止，不写状态也不落 Offer', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const commitment = registerDue(s.module, s.clock, f);
    let release!: (value: { rawText: string }) => void;
    let signalStarted!: () => void;
    const started = new Promise<void>(resolve => { signalStarted = resolve; });
    s.model.handler = () => {
      signalStarted();
      return new Promise(resolve => { release = resolve; });
    };
    const evaluation = s.module.evaluateTrigger(dueTrigger(commitment.id));
    await started;
    const cancelled = s.store.proactivity.updateCommitmentStatus(
      commitment.id, 'cancelled', '用户取消了这次守约。', s.clock.now().toISOString(),
    );
    assert.ok(cancelled);
    release({ rawText: JSON.stringify({ outcome: 'needs_offer', summary: '两份材料仍然冲突' }) });
    const result = await evaluation;
    assert.equal(result.outcome, 'aborted');
    assert.equal(result.modelCalls, 1);
    assert.deepEqual(result.offers, []);
    const stored = s.store.proactivity.commitment(commitment.id);
    assert.equal(stored?.status, 'cancelled');
    assert.equal(stored?.updatedAt, cancelled.updatedAt, '取消后的状态不得被在途判定覆盖');
    assert.deepEqual(s.module.listActiveState().activeOffers, []);
  } finally { s.close(); }
});

test('结构化 invalidation：任务归档/新 Run/删除、关注解决、守约取消都在下一次读取撤回', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const attention = s.store.cognition.upsertAttention({
      id: 'attention-1', summary: '评审登录方式', linkedTaskIds: [f.task.id],
      nowIso: s.clock.now().toISOString(),
    });
    assert.equal(attention.ok, true);
    const first = await s.module.evaluateTrigger(settled(f));
    assert.equal(first.offers[0]?.invalidation.boundAttentionId, 'attention-1');
    s.store.cognition.resolveAttention({
      id: 'attention-1', expectedVersion: 1, status: 'resolved', nowIso: s.clock.now().toISOString(),
    });
    const afterAttention = s.module.listActiveState();
    assert.deepEqual(afterAttention.activeOffers, []);

    const second = await s.module.evaluateTrigger(settled(f, { evidenceFingerprint: 'fp-2' }));
    assert.equal(second.outcome, 'offer_created');
    s.store.agents.startTurn(f.session.id, '新的执行', null);
    const afterRun = s.module.listActiveState();
    assert.deepEqual(afterRun.activeOffers, []);

    const third = await s.module.evaluateTrigger(settled(f, { evidenceFingerprint: 'fp-3' }));
    assert.equal(third.outcome, 'offer_created');
    s.store.workspace.updateTask(f.task.id, { archivedAt: s.clock.now().toISOString() });
    assert.deepEqual(s.module.listActiveState().activeOffers, []);

    // Separate task for deletion: deleting removes the agent/session, so bind the offer first.
    const doomed = taskFixture(s.store, '会被删除的任务');
    const fourth = await s.module.evaluateTrigger(settled(doomed, {
      taskId: doomed.task.id, runId: doomed.run.id, evidenceFingerprint: 'fp-doom',
    }));
    assert.equal(fourth.outcome, 'offer_created');
    s.store.workspace.deleteTask(doomed.task.id);
    assert.deepEqual(s.module.listActiveState().activeOffers.map(item => item.taskId), []);

    const commitmentFixture = taskFixture(s.store, '守约关联任务');
    const commitment = registerDue(s.module, s.clock, commitmentFixture);
    s.model.handler = async () => ({
      rawText: JSON.stringify({ outcome: 'needs_offer', summary: '仍冲突' }),
    });
    const fifth = await s.module.evaluateTrigger(dueTrigger(commitment.id));
    assert.equal(fifth.outcome, 'offer_created');
    assert.equal(fifth.offers[0]?.invalidation.boundRunId, commitmentFixture.run.id);
    s.store.agents.startTurn(commitmentFixture.session.id, '守约后新执行', null);
    assert.deepEqual(s.module.listActiveState().activeOffers.map(item => item.id), []);
    s.store.proactivity.updateCommitmentStatus(commitment.id, 'cancelled', '用户取消',
      s.clock.now().toISOString());
    assert.deepEqual(s.module.listActiveState().activeOffers.map(item => item.id), []);
  } finally { s.close(); }
});

test('设置快照携带已保存的 mcpSources 绑定且为深拷贝，暂停态可被面板读到', () => {
  const s = setup({
    tier: 'B',
    sources: { internalTasks: true, commitments: true, dreamerCandidates: false, externalMcp: true },
    mcpSources: [{
      id: 'source-one', serverId: 'server-one', toolName: 'read_issue',
      arguments: { queue: 'review', window: { days: 7 } }, category: 'external_review',
      label: '外部评审队列', enabled: false, pollIntervalMinutes: 30,
    }],
  });
  try {
    const state = s.module.listActiveState();
    assert.deepEqual(state.settings.mcpSources.map(item => item.id), ['source-one']);
    assert.equal(state.settings.mcpSources[0]?.enabled, false);
    assert.deepEqual(state.settings.mcpSources[0]?.arguments, { queue: 'review', window: { days: 7 } });

    // The panel projects this snapshot; editing it must never reach live settings.
    state.settings.mcpSources[0]!.enabled = true;
    (state.settings.mcpSources[0]!.arguments.window as { days: number }).days = 1;
    const again = s.module.listActiveState();
    assert.equal(again.settings.mcpSources[0]?.enabled, false);
    assert.deepEqual(again.settings.mcpSources[0]?.arguments, { queue: 'review', window: { days: 7 } });

    s.update({ mcpSources: [{ ...again.settings.mcpSources[0]!, enabled: true }] });
    assert.equal(s.module.listActiveState().settings.mcpSources[0]?.enabled, true);
    assert.deepEqual(JSON.parse(JSON.stringify(again)), again);
  } finally { s.close(); }
});

test('Offer TTL 到期后下一次 listActiveState 撤回，且状态可序列化稳定', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    await s.module.evaluateTrigger(settled(f));
    const ready = s.module.listActiveState();
    assert.deepEqual(JSON.parse(JSON.stringify(ready)), ready);
    assert.deepEqual(ready.settings.sources, {
      internalTasks: true, commitments: true, dreamerCandidates: false, externalMcp: false,
    });
    assert.equal(ready.settings.maxGateCallsPerDay, 12);
    s.clock.advance(25 * 60 * 60_000);
    const expired = s.module.listActiveState();
    assert.deepEqual(expired.activeOffers, []);
    assert.deepEqual(JSON.parse(JSON.stringify(expired)), expired);
  } finally { s.close(); }
});

test('门禁 4：已接受同源在冷却窗口内不再产出，窗口过后恢复', async () => {
  const s = setup();
  try {
    const f = taskFixture(s.store);
    const first = await s.module.evaluateTrigger(settled(f));
    const offer = first.offers[0]!;
    const dispatchAction = offer.actions.find(action => action.kind !== 'open_workbench') ?? offer.actions[0]!;
    assert.equal(s.module.respondToOffer(offer.id, { kind: 'accept', actionId: dispatchAction.id }).ok, true);

    const cooled = await s.module.evaluateTrigger(settled(f, { evidenceFingerprint: 'fp-2' }));
    assert.equal(cooled.outcome, 'cooldown');
    assert.deepEqual(cooled.offers, []);
    assert.equal(s.model.calls.length, 0);

    s.clock.advance(31 * 60_000);
    const resumed = await s.module.evaluateTrigger(settled(f, { evidenceFingerprint: 'fp-3' }));
    assert.equal(resumed.outcome, 'offer_created');
  } finally { s.close(); }
});

test('accept dispatch_home 返回可路由意图与来源 Offer，不写静音不跑工具', async () => {
  const s = setup({ tier: 'B', sources: {
    internalTasks: true, commitments: true, dreamerCandidates: false, externalMcp: true,
  } });
  try {
    const result = await s.module.evaluateTrigger({
      kind: 'ExternalFacts', sourceId: 'calendar:today', category: 'calendar',
      label: '日历有新变化', summary: '评审提前到九点半', fingerprint: 'calendar-2',
    });
    const offer = result.offers[0]!;
    const action = offer.actions.find(item => item.kind === 'dispatch_home') ?? offer.actions[0]!;
    const accepted = s.module.respondToOffer(offer.id, { kind: 'accept', actionId: action.id });
    assert.equal(accepted.ok, true);
    if (!accepted.ok || accepted.action !== 'accept') throw new Error('accept failed');
    assert.equal(accepted.intent.kind, 'dispatch_home');
    assert.equal(accepted.intent.sourceOfferId, offer.id);
    assert.equal(accepted.intent.actionLabel, action.label);
    assert.equal(accepted.intent.prompt.length > 0, true);
    assert.deepEqual(s.store.proactivity.listActiveMutes(s.clock.now().toISOString()), []);
  } finally { s.close(); }
});
