import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import {
  DEFAULT_PROACTIVITY_SETTINGS, ProactivityPreferences,
  type McpProactiveSourceConfig,
} from '../src/core/proactivity-settings.ts';

async function scratch(prefix: string) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  return {
    root,
    data: join(root, 'data'),
    async close() { await rm(root, { recursive: true, force: true }); },
  };
}

function errorStatus(error: unknown) {
  return error instanceof UserError ? error.status : null;
}

function mcpSource(index: number, overrides: Partial<McpProactiveSourceConfig> = {}): McpProactiveSourceConfig {
  return {
    id: `source-${index}`, serverId: 'calendar', toolName: 'list_events',
    arguments: { days: 1 }, category: 'calendar', label: `日历 ${index}`,
    enabled: true, pollIntervalMinutes: 30, ...overrides,
  };
}

test('旧版配置保留 MCP 实际开关与绑定，读取不改写，空闲整理不再是信号源', async () => {
  const f = await scratch('wick-legacy-alerts-');
  try {
    const preferences = new ProactivityPreferences(f.data);
    await preferences.set({ mcpSources: [mcpSource(1)] });
    const file = join(f.data, 'proactivity-settings.json');
    for (const tier of ['A', 'B']) {
      const raw = JSON.stringify({
        version: 1, tier, mcpSources: [mcpSource(1)],
        sources: { internalTasks: false, commitments: true, dreamerCandidates: true, externalMcp: true },
      });
      await writeFile(file, raw);
      const settings = await preferences.load();
      assert.deepEqual(settings.sources, { internalTasks: false, commitments: true, externalMcp: tier === 'B' });
      assert.equal(await readFile(file, 'utf8'), raw);
      await preferences.set({ maxGateCallsPerDay: 6 });
      assert.deepEqual(await preferences.load(), { ...settings, maxGateCallsPerDay: 6 });
      assert.deepEqual((await preferences.load()).mcpSources, [mcpSource(1)]);
    }
    await assert.rejects(preferences.set({ tier: 'B' } as never), error => errorStatus(error) === 400);
    await assert.rejects(preferences.set({ sources: { dreamerCandidates: true } } as never),
      error => errorStatus(error) === 400);
  } finally { await f.close(); }
});

test('主动提醒偏好：默认关闭外部源、原子 0o600 写入、并发补丁合并且不留临时文件', async () => {
  const f = await scratch('codelead-proactivity-settings-');
  try {
    const preferences = new ProactivityPreferences(f.data);
    assert.deepEqual(await preferences.load(), DEFAULT_PROACTIVITY_SETTINGS);
    assert.deepEqual(DEFAULT_PROACTIVITY_SETTINGS, {
      version: 1,
      enabled: true,
      sources: { internalTasks: true, commitments: true, externalMcp: false },
      maxGateCallsPerDay: 12,
      mcpSources: [],
    });
    await assert.rejects(readFile(join(f.data, 'proactivity-settings.json'), 'utf8'), /ENOENT/);

    await Promise.all([
      preferences.set({ sources: { externalMcp: true } }),
      preferences.set({ maxGateCallsPerDay: 3 }),
      preferences.set({ sources: { internalTasks: false } }),
    ]);
    assert.deepEqual(await readdir(f.data), ['proactivity-settings.json']);
    const file = join(f.data, 'proactivity-settings.json');
    const saved = JSON.parse(await readFile(file, 'utf8'));
    assert.equal(saved.tier, 'B');
    assert.equal(saved.maxGateCallsPerDay, 3);
    assert.deepEqual(saved.sources, {
      internalTasks: false, commitments: true, dreamerCandidates: false, externalMcp: true,
    });
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual(await preferences.load(), {
      ...DEFAULT_PROACTIVITY_SETTINGS, maxGateCallsPerDay: 3,
      sources: { internalTasks: false, commitments: true, externalMcp: true },
    });
  } finally {
    await f.close();
  }
});

test('主动提醒偏好：默认只让内部任务与守约生效，超限与过小轮询被 400 拒绝', async () => {
  const f = await scratch('codelead-proactivity-bounds-');
  try {
    const preferences = new ProactivityPreferences(f.data);
    assert.deepEqual((await preferences.load()).sources, {
      internalTasks: true, commitments: true, externalMcp: false,
    });
    const extended = await preferences.set({
      sources: { externalMcp: true },
    });
    assert.deepEqual(extended.sources, {
      internalTasks: true, commitments: true, externalMcp: true,
    });

    await assert.rejects(preferences.set({ mcpSources: Array.from({ length: 11 }, (_, i) => mcpSource(i)) }),
      error => errorStatus(error) === 400);
    await assert.rejects(
      preferences.set({ mcpSources: [mcpSource(1, { pollIntervalMinutes: 14 })] }),
      error => errorStatus(error) === 400,
    );
    await assert.rejects(
      preferences.set({ mcpSources: [{ ...mcpSource(1), unexpected: true } as McpProactiveSourceConfig] }),
      error => errorStatus(error) === 400,
    );
    await assert.rejects(preferences.set({ unknownKey: true } as never), error => errorStatus(error) === 400);

    const withSources = await preferences.set({ mcpSources: [mcpSource(1)] });
    assert.equal(withSources.mcpSources.length, 1);
    assert.equal(withSources.mcpSources[0]?.pollIntervalMinutes, 30);
  } finally {
    await f.close();
  }
});

test('主动提醒偏好：损坏 JSON 原文件逐字节保留并抛结构化 500', async () => {
  const f = await scratch('codelead-proactivity-corrupt-');
  try {
    const preferences = new ProactivityPreferences(f.data);
    const file = join(f.data, 'proactivity-settings.json');
    await preferences.set({ maxGateCallsPerDay: 4 });
    await writeFile(file, '{"version": 1, "enabled": ');
    const before = await readFile(file);
    await assert.rejects(preferences.load(), error => errorStatus(error) === 500);
    await assert.rejects(preferences.set({ enabled: false }), error => errorStatus(error) === 500);
    assert.deepEqual(await readFile(file), before);
  } finally {
    await f.close();
  }
});

test('主动门禁用量以 proactivity:gate 合成归属记账且 byTask.available 为 false', async () => {
  const store = new Store(':memory:');
  try {
    const task = store.workspace.createTask({
      title: '真实任务', model: { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' },
    });
    const run = store.agents.startTurn(task.session.id, '真实运行', null);
    store.workspace.recordUsage(task.session.id, run.id, {
      entryId: 'task-usage', timestamp: '2026-12-14T08:00:00.000Z', provider: 'fixture', model: 'browser',
      input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
    });
    store.workspace.recordProactiveUsage({
      entryId: 'gate-usage', timestamp: '2026-12-14T09:00:00.000Z', provider: 'fixture', model: 'browser',
      input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15,
    });
    const usage = store.workspace.usage();
    assert.equal(usage.totals.totalTokens, 17);
    assert.equal(usage.entries, 2);
    const gate = usage.byTask.find(item => item.taskId === 'proactivity:gate');
    assert.equal(gate?.available, false);
    assert.equal(gate?.title, 'Wick 主动提醒');
    assert.equal(gate?.totals.totalTokens, 15);
    assert.equal(usage.byTask.find(item => item.taskId === task.task.id)?.available, true);
    assert.equal(usage.byAgent.find(item => item.sessionId === 'proactivity:gate')?.name, 'Proactivity');
    assert.equal(store.workspace.taskUsage('proactivity:gate')?.totalTokens, 15);
  } finally {
    store.close();
  }
});

test('ProactivityRecords.cancelCommitment 只转换进行中的守约，缺失或终态返回 null', () => {
  const store = new Store(':memory:');
  try {
    const base = {
      summary: '复查材料', condition: '仍不一致', entityRefs: [], taskId: null,
      checkAt: '2026-12-14T09:30:00.000Z', expiresAt: '2026-12-14T10:30:00.000Z',
      resultSummary: null, createdAt: '2026-12-14T08:00:00.000Z', updatedAt: '2026-12-14T08:00:00.000Z',
    };
    store.proactivity.insertCommitment({ ...base, id: 'pending-one', status: 'pending' });
    store.proactivity.insertCommitment({ ...base, id: 'offered-one', status: 'offered' });
    store.proactivity.insertCommitment({ ...base, id: 'resolved-one', status: 'resolved_silently' });
    store.proactivity.insertCommitment({ ...base, id: 'cancelled-one', status: 'cancelled' });

    const pendingCancelled = store.proactivity.cancelCommitment(
      'pending-one', '用户取消了这次守约。', '2026-12-14T09:00:00.000Z',
    );
    assert.equal(pendingCancelled?.status, 'cancelled');
    assert.equal(pendingCancelled?.resultSummary, '用户取消了这次守约。');
    assert.equal(pendingCancelled?.updatedAt, '2026-12-14T09:00:00.000Z');
    const offeredCancelled = store.proactivity.cancelCommitment(
      'offered-one', '用户取消了这次守约。', '2026-12-14T09:01:00.000Z',
    );
    assert.equal(offeredCancelled?.status, 'cancelled');

    for (const terminal of ['resolved-one', 'cancelled-one']) {
      assert.equal(store.proactivity.cancelCommitment(terminal, '不应覆盖', '2026-12-14T09:02:00.000Z'), null);
    }
    assert.equal(store.proactivity.commitment('resolved-one')?.status, 'resolved_silently');
    assert.equal(store.proactivity.commitment('cancelled-one')?.resultSummary, null);
    assert.equal(store.proactivity.cancelCommitment('missing', '不应创建', '2026-12-14T09:03:00.000Z'), null);
    assert.equal(store.proactivity.commitment('missing'), null);
  } finally { store.close(); }
});

test('ProactivityRecords.createMute 统一计算限时与永久静音的到期时间', () => {
  const store = new Store(':memory:');
  try {
    const now = new Date('2026-12-14T08:00:00.000Z');
    const timed = store.proactivity.createMute({
      scopeKind: 'category', scopeKey: 'review', label: '今天别提醒', durationHours: 24,
    }, now);
    assert.equal(timed.expiresAt, '2026-12-15T08:00:00.000Z');
    assert.equal(timed.createdAt, '2026-12-14T08:00:00.000Z');
    assert.equal(timed.revokedAt, null);
    assert.equal(store.proactivity.findActiveMute('category', 'review', '2026-12-14T09:00:00.000Z')?.id, timed.id);

    const permanent = store.proactivity.createMute({
      scopeKind: 'entity', scopeKey: 'task-42', label: '以后别提醒', durationHours: null,
    }, now);
    assert.equal(permanent.expiresAt, null);
    assert.notEqual(permanent.id, timed.id);
    assert.equal(store.proactivity.findActiveMute('entity', 'task-42', '2030-01-01T00:00:00.000Z')?.id, permanent.id);
  } finally { store.close(); }
});

test('proactive_offers 的坏 actions_json 单行被跳过，合法行与新 Offer 仍可读', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-proactivity-corrupt-offers-'));
  const path = join(root, 'tasks.sqlite');
  const expiresAt = '2999-01-01T00:00:00.000Z';
  const offer = (id: string, dedupKey: string) => ({
    id, sourceKind: 'task_settled' as const, dedupKey, evidenceFingerprint: `fp-${id}`,
    category: 'task_settled', taskId: null, title: '坏行隔离', reason: '测试',
    actions: [{ id: 'open', label: '查看', kind: 'open_workbench' as const, taskId: null }],
    preview: '', invalidation: { expiresAt }, status: 'active' as const,
    expiresAt, surfacedAt: null, respondedAt: null, createdAt: '2026-12-14T08:00:00.000Z',
  });
  try {
    let store = new Store(path);
    store.proactivity.insertOffer(offer('corrupt-offer', 'dedup-corrupt'));
    store.proactivity.insertOffer(offer('valid-offer', 'dedup-valid'));
    store.close();

    const db = new DatabaseSync(path);
    try {
      db.prepare("UPDATE proactive_offers SET actions_json='{not json' WHERE id='corrupt-offer'").run();
    } finally { db.close(); }

    store = new Store(path);
    try {
      const listed = store.proactivity.listActiveOffers('2026-12-14T09:00:00.000Z');
      assert.deepEqual(listed.map(item => item.id), ['valid-offer']);
      assert.equal(store.proactivity.offer('corrupt-offer'), null);
      assert.equal(store.proactivity.offer('valid-offer')?.id, 'valid-offer');
      assert.equal(store.proactivity.latestOffer('dedup-corrupt'), null);
      assert.equal(store.proactivity.latestOffer('dedup-valid')?.id, 'valid-offer');
    } finally {
      store.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('守约与静音跨重启持久化，静音到期/撤销后不再生效', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-proactivity-records-'));
  const path = join(root, 'tasks.sqlite');
  try {
    const store = new Store(path);
    try {
      store.proactivity.insertCommitment({
        id: 'commitment-persist', summary: '九点半复查材料', condition: '两份材料仍然不一致',
        entityRefs: ['file:需求.docx'], taskId: null,
        checkAt: '2026-12-14T09:30:00.000Z', expiresAt: '2026-12-14T10:00:00.000Z',
        resultSummary: null, createdAt: '2026-12-14T08:00:00.000Z', updatedAt: '2026-12-14T08:00:00.000Z',
      });
    } finally { store.close(); }
    const reopened = new Store(path);
    try {
      assert.equal(reopened.proactivity.listOpenCommitments()[0]?.summary, '九点半复查材料');
      assert.deepEqual(reopened.proactivity.listDueCommitments('2026-12-14T09:00:00.000Z'), []);
      assert.equal(reopened.proactivity.listDueCommitments('2026-12-14T09:31:00.000Z').length, 1);
      assert.deepEqual(reopened.proactivity.listDueCommitments('2026-12-14T10:01:00.000Z'), []);

      const settled = reopened.proactivity.updateCommitmentStatus(
        'commitment-persist', 'expired_missed', '设备休眠错过窗口', '2026-12-14T10:05:00.000Z',
      );
      assert.equal(settled?.status, 'expired_missed');
      assert.equal(reopened.proactivity.listOpenCommitments().length, 0);
      assert.equal(reopened.proactivity.listSettledCommitments()[0]?.resultSummary, '设备休眠错过窗口');

      reopened.proactivity.insertMute({
        id: 'mute-24h', scopeKind: 'category', scopeKey: 'review', label: '今天别提醒评审',
        expiresAt: '2026-12-15T09:00:00.000Z', createdAt: '2026-12-14T09:00:00.000Z',
      });
      reopened.proactivity.insertMute({
        id: 'mute-forever', scopeKind: 'entity', scopeKey: 'task-42', label: '以后别提醒此类',
        expiresAt: null, createdAt: '2026-12-14T09:00:00.000Z',
      });
      assert.equal(reopened.proactivity.findActiveMute('category', 'review', '2026-12-14T12:00:00.000Z')?.id,
        'mute-24h');
      assert.equal(reopened.proactivity.findActiveMute('category', 'review', '2026-12-15T09:01:00.000Z'), null);
      assert.equal(reopened.proactivity.listActiveMutes('2026-12-15T09:01:00.000Z').length, 1);
      assert.equal(reopened.proactivity.revokeMute('mute-forever', '2026-12-14T13:00:00.000Z')?.revokedAt,
        '2026-12-14T13:00:00.000Z');
      assert.deepEqual(reopened.proactivity.listActiveMutes('2026-12-14T13:01:00.000Z').map(mute => mute.id),
        ['mute-24h']);
      assert.deepEqual(reopened.proactivity.listActiveMutes('2026-12-15T09:01:00.000Z'), []);
    } finally { reopened.close(); }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
