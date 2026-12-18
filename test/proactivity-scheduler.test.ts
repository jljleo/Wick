import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';
import type { ClockPort, CognitionUsage, ModelInferencePort, SystemPowerPort } from '../src/core/cognition-contract.ts';
import { createProactivityModule } from '../src/core/proactivity-module.ts';
import { proactivitySettingsSchema } from '../src/core/proactivity-settings.ts';
import type {
  EvaluateTriggerResult, ProactivityActiveState, ProactivityModule,
} from '../src/core/proactivity-contract.ts';
import type { CommitmentEvidence } from '../src/core/proactivity-evidence.ts';
import type { ProactiveSourceAdapter } from '../src/core/proactivity-source.ts';
import type { ProactivitySettings } from '../src/core/proactivity-settings.ts';
import type { TaskOutcomeSnapshot } from '../src/storage/workspace-contract.ts';
import { ProactivityScheduler } from '../src/electron/proactivity-scheduler.ts';
import { CognitionIdleScheduler } from '../src/electron/cognition-scheduler.ts';
import type { DreamRunReport } from '../src/core/cognition-contract.ts';

const nowIso = '2026-12-14T09:30:00.000Z';
const flush = async (rounds = 4) => {
  for (let index = 0; index < rounds; index += 1) await new Promise(resolve => setImmediate(resolve));
};

class FakeClock implements ClockPort {
  #time = new Date(nowIso).getTime();
  now() { return new Date(this.#time); }
}

class FakePower implements SystemPowerPort {
  suspended = false;
  snapshot() {
    return { idleSeconds: 900, idleState: 'idle' as const, onBattery: false, suspended: this.suspended };
  }
  onInterrupt() { return () => {}; }
}

type ModelCall = Parameters<ModelInferencePort['completeJson']>[0];
class FakeModel implements ModelInferencePort {
  calls: ModelCall[] = [];
  handler: (input: ModelCall) => Promise<{ rawText: string; usage?: CognitionUsage }> =
    async () => ({ rawText: JSON.stringify({ outcome: 'needs_offer', summary: '仍然不一致' }) });
  completeJson(input: ModelCall) {
    this.calls.push(input);
    return this.handler(input);
  }
}

const EMPTY_STATE: ProactivityActiveState = {
  generatedAt: nowIso,
  settings: {
    enabled: true,
    sources: { internalTasks: true, commitments: true, externalMcp: false },
    maxGateCallsPerDay: 12, gateCallsToday: 0, mcpSources: [],
  },
  activeOffers: [], activeCommitments: [], activeMutes: [], settledCommitments: [],
};

const result = (outcome: EvaluateTriggerResult['outcome'] = 'swept'): EvaluateTriggerResult => ({
  outcome, offers: [], commitment: null, withdrawnOfferIds: [], modelCalls: 0, reason: null, state: EMPTY_STATE,
});

function outcomeSnapshot(taskId: string): TaskOutcomeSnapshot {
  return {
    taskId, title: '夜间核对', status: 'succeeded', archived: false, updatedAt: nowIso,
    latestRunId: '22222222-2222-4222-8222-222222222222', latestRunStatus: 'succeeded',
    outcomeSummary: '两份材料仍然不一致', pendingReason: null, browserOutcomeUncertain: false,
    artifactCount: 0, artifacts: [], runEvidence: {
      sessionId: randomUUID(), runId: '22222222-2222-4222-8222-222222222222', status: 'succeeded',
      artifactCount: 0, artifacts: [], hasFileWrites: false,
    },
  };
}

function dueCommitment(store: Store, id = randomUUID(), checkAt = '2026-12-14T09:00:00.000Z') {
  return store.proactivity.insertCommitment({
    id, summary: '九点半复查登录材料', condition: '两份材料仍然不一致',
    entityRefs: [], taskId: null, checkAt,
    expiresAt: '2026-12-14T10:00:00.000Z', status: 'pending', resultSummary: null,
    createdAt: nowIso, updatedAt: nowIso,
  });
}

function spyScheduler(store: Store, overrides: {
  onEvaluate?: (trigger: unknown, signal: AbortSignal) => Promise<EvaluateTriggerResult>;
  readEvidence?: (signal: AbortSignal) => Promise<CommitmentEvidence>;
  readTaskOutcome?: (taskId: string, target: { sessionId: string; runId: string }) => TaskOutcomeSnapshot;
  settingsEnabled?: boolean;
  settings?: ProactivitySettings;
  externalSource?: ProactiveSourceAdapter;
  intervalMs?: number;
  onEvaluated?: (value: EvaluateTriggerResult) => void;
} = {}) {
  const triggers: unknown[] = [];
  const signals: AbortSignal[] = [];
  const proactivity: Pick<ProactivityModule, 'evaluateTrigger'> = {
    evaluateTrigger: async (trigger, signal) => {
      triggers.push(trigger);
      signals.push(signal ?? new AbortController().signal);
      return overrides.onEvaluate
        ? overrides.onEvaluate(trigger, signal ?? new AbortController().signal)
        : result();
    },
  };
  const scheduler = new ProactivityScheduler({
    proactivity,
    store,
    power: new FakePower(),
    settings: () => overrides.settings
      ?? proactivitySettingsSchema.parse({ version: 1, enabled: overrides.settingsEnabled ?? true }),
    clock: new FakeClock(),
    externalSource: overrides.externalSource,
    readEvidence: (_commitment, signal) => overrides.readEvidence
      ? overrides.readEvidence(signal)
      : Promise.resolve({ readable: true, summary: '仍不一致', fingerprint: 'evidence-1' }),
    readTaskOutcome: overrides.readTaskOutcome ?? ((taskId, target) => {
      const outcome = outcomeSnapshot(taskId);
      outcome.runEvidence!.sessionId = target.sessionId;
      return outcome;
    }),
    intervalMs: overrides.intervalMs ?? 10,
    onEvaluated: overrides.onEvaluated,
    onError: () => {},
  });
  return { scheduler, triggers, signals };
}

test('30s tick：没有到期守约时零查询结果、零评估、零模型调用', async () => {
  const store = new Store(':memory:');
  try {
    const f = spyScheduler(store);
    await f.scheduler.tick();
    assert.equal(f.triggers.length, 0);
    assert.equal(f.signals.length, 0);
  } finally {
    store.close();
  }
});

test('到期守约逐条取只读证据并串行评估，绝不并发写 SQLite', async () => {
  const store = new Store(':memory:');
  try {
    const first = dueCommitment(store);
    const second = dueCommitment(store, randomUUID(), '2026-12-14T09:05:00.000Z');
    let active = 0;
    let maxActive = 0;
    const evaluated: string[] = [];
    const f = spyScheduler(store, {
      onEvaluate: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise(resolve => setImmediate(resolve));
        active -= 1;
        return result('offer_created');
      },
      onEvaluated: value => { if (value.outcome === 'offer_created') evaluated.push(value.outcome); },
    });
    await f.scheduler.tick();
    assert.equal(f.triggers.length, 2);
    assert.equal(maxActive, 1, '评估必须串行，不得并发');
    assert.deepEqual(f.triggers.map(trigger => (trigger as { commitmentId: string }).commitmentId),
      [first.id, second.id]);
    assert.deepEqual(f.triggers.map(trigger => (trigger as { evidence: CommitmentEvidence }).evidence.readable),
      [true, true]);
    assert.equal(evaluated.length, 2);
  } finally {
    store.close();
  }
});

test('启动与 unlock 触发零模型调用的 SystemUnlocked 复核', async () => {
  const store = new Store(':memory:');
  const model = new FakeModel();
  try {
    const evaluated: EvaluateTriggerResult[] = [];
    const scheduler = new ProactivityScheduler({
      proactivity: createProactivityModule({
        store, clock: new FakeClock(), power: new FakePower(), model,
        settings: () => proactivitySettingsSchema.parse({ version: 1 }),
      }),
      store,
      power: new FakePower(),
      settings: () => proactivitySettingsSchema.parse({ version: 1 }),
      clock: new FakeClock(),
      readEvidence: async () => ({ readable: true, summary: '仍不一致', fingerprint: 'evidence-1' }),
      readTaskOutcome: taskId => outcomeSnapshot(taskId),
      intervalMs: 10,
      onEvaluated: value => evaluated.push(value),
      onError: () => {},
    });
    await scheduler.notifyUnlock();
    assert.equal(evaluated.at(-1)?.outcome, 'swept');
    assert.equal(model.calls.length, 0);

    scheduler.start();
    await flush();
    await scheduler.stop();
    assert.equal(evaluated.length >= 2, true, 'start() 也必须完成一次启动复核');
    assert.equal(model.calls.length, 0);
  } finally {
    store.close();
  }
});

test('suspend 立即中止在途判定，未完成守约保持 pending 以便醒来重评', async () => {
  const store = new Store(':memory:');
  const model = new FakeModel();
  try {
    const commitment = dueCommitment(store);
    let started = false;
    model.handler = input => new Promise((_, reject) => {
      started = true;
      input.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    const scheduler = new ProactivityScheduler({
      proactivity: createProactivityModule({
        store, clock: new FakeClock(), power: new FakePower(), model,
        settings: () => proactivitySettingsSchema.parse({ version: 1 }),
      }),
      store,
      power: new FakePower(),
      settings: () => proactivitySettingsSchema.parse({ version: 1 }),
      clock: new FakeClock(),
      readEvidence: async () => ({ readable: true, summary: '仍不一致', fingerprint: 'evidence-1' }),
      readTaskOutcome: taskId => outcomeSnapshot(taskId),
      onError: () => {},
    });
    const tick = scheduler.tick();
    while (!started) await new Promise(resolve => setTimeout(resolve, 0));
    scheduler.notifySuspend();
    await tick;
    assert.equal(store.proactivity.commitment(commitment.id)?.status, 'pending');
    assert.equal(model.calls[0]?.signal.aborted, true);
    assert.equal(store.proactivity.listSettledCommitments().length, 0);
  } finally {
    store.close();
  }
});

test('stop() 中止在途推理并等待收尾，pending 守约不被改写', async () => {
  const store = new Store(':memory:');
  const model = new FakeModel();
  try {
    const commitment = dueCommitment(store);
    let started = false;
    model.handler = input => new Promise((_, reject) => {
      started = true;
      input.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
    const scheduler = new ProactivityScheduler({
      proactivity: createProactivityModule({
        store, clock: new FakeClock(), power: new FakePower(), model,
        settings: () => proactivitySettingsSchema.parse({ version: 1 }),
      }),
      store,
      power: new FakePower(),
      settings: () => proactivitySettingsSchema.parse({ version: 1 }),
      clock: new FakeClock(),
      readEvidence: async () => ({ readable: true, summary: '仍不一致', fingerprint: 'evidence-1' }),
      readTaskOutcome: taskId => outcomeSnapshot(taskId),
      onError: () => {},
    });
    const tick = scheduler.tick();
    while (!started) await new Promise(resolve => setTimeout(resolve, 0));
    await scheduler.stop();
    await tick;
    assert.equal(store.proactivity.commitment(commitment.id)?.status, 'pending');
    assert.equal(model.calls[0]?.signal.aborted, true);
    await scheduler.stop();
  } finally {
    store.close();
  }
});

test('TaskSettled 复用只读任务结论生成触发，不启动任何 Run', async () => {
  const store = new Store(':memory:');
  try {
    const task = store.workspace.createTask({
      title: '夜间核对', model: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' },
    });
    const before = store.agents.all().length;
    const f = spyScheduler(store);
    f.scheduler.notifyTaskSettled(task.task.id, '11111111-1111-4111-8111-111111111111', task.session.id);
    await flush();
    assert.deepEqual(f.triggers, [], '已过期的完成通知不能搭配更新一轮的结论');
    f.scheduler.notifyTaskSettled(task.task.id, '22222222-2222-4222-8222-222222222222', task.session.id);
    await flush();
    assert.equal(f.triggers.length, 1);
    assert.deepEqual(f.triggers[0], {
      kind: 'TaskSettled', taskId: task.task.id,
      runId: '22222222-2222-4222-8222-222222222222', title: '夜间核对', status: 'succeeded',
      outcomeSummary: '两份材料仍然不一致', pendingReason: null,
      evidenceFingerprint: `task:${task.task.id}:22222222-2222-4222-8222-222222222222:22222222-2222-4222-8222-222222222222`,
    });
    assert.equal(store.agents.all().length, before, 'TaskSettled 不得创建新代理/Run');
  } finally {
    store.close();
  }
});

test('默认不唤起外部轮询，不产生提醒或模型调用', async () => {
  const store = new Store(':memory:');
  const model = new FakeModel();
  try {
    let polls = 0;
    const settings = () => proactivitySettingsSchema.parse({ version: 1 });
    const scheduler = new ProactivityScheduler({
      proactivity: createProactivityModule({ store, clock: new FakeClock(), power: new FakePower(), model, settings }),
      store, settings, clock: new FakeClock(), power: new FakePower(),
      externalSource: { poll: async () => { polls++; return []; } },
      readEvidence: async () => ({ readable: true }),
      readTaskOutcome: taskId => outcomeSnapshot(taskId),
    });
    await scheduler.tick();
    assert.equal(polls, 0);
    assert.deepEqual(store.proactivity.listLiveOffers(), []);
    assert.equal(model.calls.length, 0);
  } finally { store.close(); }
});

test('任务和到期守约只评估一次，关闭后不读证据也不影响解锁清理', async () => {
  const store = new Store(':memory:');
  try {
    dueCommitment(store);
    const f = spyScheduler(store);
    f.scheduler.notifyTaskSettled('33333333-3333-4333-8333-333333333333', '22222222-2222-4222-8222-222222222222', randomUUID());
    await f.scheduler.tick();
    assert.equal(f.triggers.length, 2);
    assert.deepEqual(f.triggers.map(t => (t as { kind: string }).kind), ['TaskSettled', 'CommitmentDue']);
    let reads = 0;
    const off = spyScheduler(store, {
      settings: proactivitySettingsSchema.parse({
        version: 1, sources: { internalTasks: false, commitments: false, externalMcp: false },
      }),
      readTaskOutcome: taskId => { reads++; return outcomeSnapshot(taskId); },
      readEvidence: async () => { reads++; return { readable: true }; },
    });
    await off.scheduler.tick();
    off.scheduler.notifyTaskSettled('55555555-5555-4555-8555-555555555555', '66666666-6666-4666-8666-666666666666', randomUUID());
    await flush();
    assert.equal(reads, 0);
    assert.equal(off.triggers.length, 0);
    await off.scheduler.notifyUnlock();
    assert.deepEqual(off.triggers, [{ kind: 'SystemUnlocked' }]);
    assert.equal(store.proactivity.listDueCommitments(nowIso).length, 1);
    assert.deepEqual(store.proactivity.listLiveOffers(), []);
  } finally { store.close(); }
});

test('C04 外部源轮询与到期守约共用单一串行队列，挂起后零轮询', async () => {
  const store = new Store(':memory:');
  try {
    dueCommitment(store);
    let active = 0;
    let maxActive = 0;
    let polls = 0;
    const track = async <T>(work: () => T | Promise<T>): Promise<T> => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        await new Promise(resolve => setImmediate(resolve));
        return await work();
      } finally {
        active -= 1;
      }
    };
    const external: ProactiveSourceAdapter = {
      poll: ({ signal }) => track(async () => {
        polls += 1;
        signal.throwIfAborted();
        return [{
          kind: 'facts' as const, sourceId: 'source-one', category: 'external_review',
          label: '外部评审队列', summary: '出现新评审', contentHash: 'f'.repeat(64),
        }];
      }),
    };
    const f = spyScheduler(store, {
      externalSource: external,
      settings: proactivitySettingsSchema.parse({
        version: 1, sources: { internalTasks: true, commitments: true, externalMcp: true },
      }),
      onEvaluate: () => track(async () => result('offer_created')),
    });
    await f.scheduler.tick();
    assert.equal(maxActive, 1, '轮询与评估必须串行');
    assert.deepEqual(f.triggers.map(trigger => (trigger as { kind: string }).kind),
      ['CommitmentDue', 'ExternalFacts']);
    assert.deepEqual((f.triggers[1] as { fingerprint: string }).fingerprint, 'f'.repeat(64));
    assert.equal(polls, 1);

    f.scheduler.notifySuspend();
    await f.scheduler.tick();
    assert.equal(polls, 1, 'suspend 后 30s tick 不得再触碰外部源');
    await f.scheduler.stop();
  } finally {
    store.close();
  }
});

test('CognitionIdleScheduler 只返回整理报告，手动整理只触发一次', async () => {
  const calls: Array<{ manual: boolean }> = [];
  const report: DreamRunReport = {
    status: 'committed', ranAt: nowIso, processedTurns: 2, addedInferred: 0,
    narrowedCount: 0, expiredCount: 0, discardedByTombstone: 0,
  };
  const scheduler = new CognitionIdleScheduler({
    cognition: {
      consolidate: async (_signal, options) => {
        calls.push({ manual: options?.manual === true });
        return report;
      },
    },
    settings: () => ({
      version: 1, enabled: true, dreamerEnabled: true, idleThresholdMinutes: 10,
      maxDreamsPerDay: 2, allowOnBattery: false, dreamerModel: null,
    }),
    power: { snapshot: () => ({ idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: false }) },
    hasActiveRun: () => false,
  });
  const settled = await scheduler.triggerManual();
  assert.equal(calls.length, 1);
  assert.equal(calls[0]?.manual, true);
  assert.deepEqual(settled, report);
  assert.equal('proactiveCandidates' in settled, false);
  assert.equal(settled.status, 'committed');
  await scheduler.stop();
});

test('TaskSettled 排队期间开始新轮次，出队时丢弃已过期的通知', async () => {
  const store = new Store(':memory:');
  try {
    const taskId = randomUUID();
    const outcome = outcomeSnapshot(taskId);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const f = spyScheduler(store, {
      readTaskOutcome: () => ({ ...outcome }),
      onEvaluate: async () => { await gate; return result(); },
    });
    const draining = f.scheduler.notifyUnlock();
    f.scheduler.notifyTaskSettled(taskId, outcome.latestRunId!, outcome.runEvidence!.sessionId);
    outcome.latestRunId = randomUUID();
    release();
    await draining;
    assert.deepEqual(f.triggers, [{ kind: 'SystemUnlocked' }]);
  } finally { store.close(); }
});

test('TaskSettled 按完成事件的会话和执行轮次取证，归属不匹配时不生成提醒', async () => {
  const store = new Store(':memory:');
  try {
    const { task, session } = store.workspace.createTask({
      title: '文档', model: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' },
    });
    const run = store.agents.startTurn(session.id, '核对', null);
    store.agents.finishTurn(session.id, run.id, 'succeeded', '完成', null);
    const { readTaskOutcome } = await import('../src/storage/workspace-view.ts');
    const f = spyScheduler(store, {
      readTaskOutcome: (taskId, target) => readTaskOutcome(store, taskId, () => false, { target }),
    });
    f.scheduler.notifyTaskSettled(task.id, run.id, randomUUID());
    await flush();
    assert.deepEqual(f.triggers, []);
    f.scheduler.notifyTaskSettled(task.id, run.id, session.id);
    await flush();
    assert.equal(f.triggers.length, 1);
  } finally { store.close(); }
});
