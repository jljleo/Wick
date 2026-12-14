import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import { Store } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import { PathBoundaryGuard } from '../src/local/path-boundary.ts';
import {
  proactivitySettingsSchema, type McpProactiveSourceConfig, type ProactivitySettings,
} from '../src/core/proactivity-settings.ts';
import { collectCommitmentEvidence } from '../src/core/proactivity-evidence.ts';
import { createProactivityModule } from '../src/core/proactivity-module.ts';
import { mcpSourceRef } from '../src/core/proactivity-source.ts';
import type {
  EvaluateTriggerResult, ProactivityActiveState, ProactivityTrigger,
} from '../src/core/proactivity-contract.ts';
import { ProactivityScheduler } from '../src/electron/proactivity-scheduler.ts';
import type { McpRuntimeServer, McpToolDefinition } from '../src/mcp/mcp-contract.ts';
import { canonicalJson } from '../src/mcp/mcp-fingerprint.ts';
import { McpDriftError } from '../src/mcp/mcp-pool.ts';
import type { McpCallInput, McpToolCallResult } from '../src/mcp/mcp-pool.ts';
import {
  McpProactiveSourceAdapter, isReadOnlyMcpTool, validateProactiveSourceBinding,
  validateProactiveSourceBindings,
} from '../src/mcp/mcp-proactive-source.ts';
import type { McpProactiveSourceMetaPort } from '../src/mcp/mcp-proactive-source.ts';

const SERVER_ID = '11111111-1111-4111-8111-111111111111';
const FINGERPRINT = 'a'.repeat(64);
const nowIso = '2026-12-14T09:00:00.000Z';

const readTool: McpToolDefinition = {
  name: 'read_issue',
  description: '读取外部议题',
  inputSchema: { type: 'object' },
  annotations: { readOnlyHint: true, destructiveHint: false },
};

const writeTool: McpToolDefinition = {
  name: 'write_issue',
  description: '写入外部议题',
  inputSchema: { type: 'object' },
  annotations: { readOnlyHint: false, destructiveHint: true },
};

function binding(overrides: Partial<McpProactiveSourceConfig> = {}): McpProactiveSourceConfig {
  return {
    id: 'source-one', serverId: SERVER_ID, toolName: 'read_issue', arguments: { queue: 'review' },
    category: 'external_review', label: '外部评审队列', enabled: true, pollIntervalMinutes: 30,
    ...overrides,
  };
}

function server(overrides: Partial<McpRuntimeServer> = {}): McpRuntimeServer {
  return {
    id: SERVER_ID, name: 'Issue Tracker', slug: 'issue_tracker', enabled: true, status: 'trusted',
    transport: { transport: 'http', url: 'https://mcp.example.invalid/mcp', headers: {} },
    trustedTools: [readTool], disabledTools: [], fingerprint: FINGERPRINT, ...overrides,
  };
}

function settingsWith(
  bindings: McpProactiveSourceConfig[],
  toggles: Partial<ProactivitySettings['sources']> = {},
  tier: ProactivitySettings['tier'] = 'B',
): ProactivitySettings {
  return proactivitySettingsSchema.parse({
    version: 1, tier,
    sources: { internalTasks: true, commitments: true, dreamerCandidates: false, externalMcp: true, ...toggles },
    mcpSources: bindings,
  });
}

class FakeSourceStore {
  servers: McpRuntimeServer[] = [server()];
  retrusted: string[] = [];
  runtimeServers() { return this.servers; }
  /** Mirrors `McpConfigStore.markRetrust`: trust dies first, the binding pause lands separately. */
  async markRetrust(serverId: string) {
    this.retrusted.push(serverId);
    const target = this.servers.find(item => item.id === serverId);
    if (!target) return;
    target.status = 'retrust_required';
    target.fingerprint = null;
    target.trustedTools = [];
  }
}

class FakePool {
  calls: McpCallInput[] = [];
  handler: (input: McpCallInput) => Promise<McpToolCallResult> =
    async () => ({ content: [{ type: 'text', text: '队列中有 2 条待评审' }], isError: false });
  async call(input: McpCallInput): Promise<McpToolCallResult> {
    this.calls.push(input);
    return this.handler(input);
  }
}

class FakeMeta implements McpProactiveSourceMetaPort {
  data = new Map<string, unknown>();
  getMeta<T>(key: string, schema: z.ZodType<T>): T | null {
    const value = this.data.get(key);
    return value === undefined ? null : schema.parse(JSON.parse(JSON.stringify(value)));
  }
  setMeta(key: string, value: unknown): void {
    this.data.set(key, JSON.parse(JSON.stringify(value)));
  }
}

function harness(initial: ProactivitySettings = settingsWith([binding()]), meta = new FakeMeta()) {
  let settings = initial;
  const store = new FakeSourceStore();
  const pool = new FakePool();
  const paused: string[] = [];
  const source = new McpProactiveSourceAdapter({
    store, pool, meta,
    settings: () => settings,
    pauseSource: async sourceId => {
      paused.push(sourceId);
      settings = proactivitySettingsSchema.parse({
        ...settings,
        mcpSources: settings.mcpSources.map(item => item.id === sourceId ? { ...item, enabled: false } : item),
      });
    },
    logger: { warn: () => {} },
  });
  return { source, store, pool, meta, paused, settings: () => settings, setSettings: (next: ProactivitySettings) => { settings = next; } };
}

const signal = new AbortController().signal;
/** These MCP-source cases never read local files; any local ref would be a test bug. */
const denyLocalReads = async (): Promise<string> => {
  throw new UserError('测试未配置本地读取边界。', 403);
};

test('C04-1 档位 A 或外部源关闭时：0 次连接、0 次工具调用、0 条信号', async () => {
  const tierA = harness(settingsWith([binding()], {}, 'A'));
  assert.deepEqual(await tierA.source.poll({ now: new Date(nowIso), signal }), []);
  assert.equal(tierA.pool.calls.length, 0);

  const toggledOff = harness(settingsWith([binding()], { externalMcp: false }, 'B'));
  assert.deepEqual(await toggledOff.source.poll({ now: new Date(nowIso), signal }), []);
  assert.equal(toggledOff.pool.calls.length, 0);
});

test('C04-2 按 pollIntervalMinutes 节流：未到期 tick 零连接，到期才拉取', async () => {
  const f = harness();
  const first = await f.source.poll({ now: new Date(nowIso), signal });
  assert.deepEqual(first.map(item => item.kind), ['facts']);
  assert.equal(f.pool.calls.length, 1);
  assert.deepEqual(f.pool.calls[0]?.arguments, { queue: 'review' });
  assert.equal(f.pool.calls[0]?.expectedFingerprint, FINGERPRINT);

  const early = await f.source.poll({ now: new Date('2026-12-14T09:05:00.000Z'), signal });
  assert.deepEqual(early, []);
  assert.equal(f.pool.calls.length, 1);

  const due = await f.source.poll({ now: new Date('2026-12-14T09:31:00.000Z'), signal });
  assert.deepEqual(due.map(item => item.kind), ['unchanged']);
  assert.equal(f.pool.calls.length, 2);
});

test('C04-3 内容哈希不变返回 unchanged；重启后凭持久哈希仍不重复上报', async () => {
  const meta = new FakeMeta();
  const first = harness(settingsWith([binding()]), meta);
  const emitted = await first.source.poll({ now: new Date(nowIso), signal });
  assert.equal(emitted[0]?.kind, 'facts');
  const contentHash = (emitted[0] as { contentHash: string }).contentHash;
  assert.equal(contentHash,
    createHash('sha256').update(canonicalJson([{ type: 'text', text: '队列中有 2 条待评审' }])).digest('hex'));

  // A fresh adapter over the same persisted watermark simulates a restart.
  const restarted = harness(settingsWith([binding()]), meta);
  const afterRestart = await restarted.source.poll({ now: new Date('2026-12-14T09:31:00.000Z'), signal });
  assert.deepEqual(afterRestart, [{ kind: 'unchanged', sourceId: 'source-one', contentHash }]);
  assert.equal(restarted.pool.calls.length, 1);
});

test('C04-3 哈希变化只产生一次 ExternalFacts 评估并走同一串行队列', async () => {
  const store = new Store(':memory:');
  const f = harness();
  const triggers: ProactivityTrigger[] = [];
  let clockIso = nowIso;
  const scheduler = new ProactivityScheduler({
    proactivity: { evaluateTrigger: async trigger => { triggers.push(trigger); return result(); } },
    store,
    power: { snapshot: () => ({ idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: false }) },
    settings: () => f.settings(),
    clock: { now: () => new Date(clockIso) },
    sources: [f.source],
    readEvidence: async () => ({ readable: true }),
    readTaskOutcome: () => { throw new Error('not used'); },
    onError: error => { throw error; },
  });
  try {
    await scheduler.tick();
    assert.equal(triggers.length, 1);
    const state = f.meta.getMeta('proactivity:mcp-source:source-one', z.object({
      contentHash: z.string(), polledAt: z.string(),
    }).strict());
    assert.deepEqual(triggers[0], {
      kind: 'ExternalFacts', sourceId: 'source-one', category: 'external_review', label: '外部评审队列',
      summary: canonicalJson([{ type: 'text', text: '队列中有 2 条待评审' }]),
      fingerprint: state?.contentHash,
    });

    clockIso = '2026-12-14T09:31:00.000Z';
    await scheduler.tick();
    assert.equal(triggers.length, 1, '哈希未变不得产生第二次评估');

    f.pool.handler = async () => ({ content: [{ type: 'text', text: '队列中有 3 条待评审' }], isError: false });
    clockIso = '2026-12-14T10:02:00.000Z';
    await scheduler.tick();
    assert.equal(triggers.length, 2, '哈希变化只新增一次 ExternalFacts');
    assert.equal(triggers[1]?.kind, 'ExternalFacts');
  } finally {
    store.close();
  }
});

test('C04-4 Rug Pull：McpDriftError 立即停源 + markRetrust，之后零重试', async () => {
  const f = harness();
  f.pool.handler = async () => { throw new McpDriftError('b'.repeat(64)); };
  const results = await f.source.poll({ now: new Date(nowIso), signal });
  assert.equal(results[0]?.kind, 'paused_drift');
  assert.deepEqual(f.store.retrusted, [SERVER_ID]);
  assert.deepEqual(f.paused, ['source-one']);
  assert.equal(f.settings().mcpSources[0]?.enabled, false, '必须持久停用该源');

  const later = await f.source.poll({ now: new Date('2026-12-14T12:00:00.000Z'), signal });
  assert.deepEqual(later, []);
  assert.equal(f.pool.calls.length, 1, '漂移后绝不静默重试');

  // A restart over the persisted settings stays paused as well.
  const restarted = harness(f.settings());
  assert.deepEqual(await restarted.source.poll({ now: new Date('2026-12-14T12:00:00.000Z'), signal }), []);
  assert.equal(restarted.pool.calls.length, 0);
});

test('C04-4b Rug Pull 后重新信任并重启用会恢复轮询', async () => {
  const f = harness();
  f.pool.handler = async () => { throw new McpDriftError('b'.repeat(64)); };
  const drifted = await f.source.poll({ now: new Date(nowIso), signal });
  assert.equal(drifted[0]?.kind, 'paused_drift');
  assert.equal(f.settings().mcpSources[0]?.enabled, false);

  // The user re-trusts the server in MCP settings and re-enables the binding; the tool now works.
  f.store.servers = [server()];
  f.pool.handler = async () => ({ content: [{ type: 'text', text: '队列中有 2 条待评审' }], isError: false });
  f.setSettings(settingsWith([binding({ enabled: true })]));

  const resumed = await f.source.poll({ now: new Date('2026-12-14T10:00:00.000Z'), signal });
  assert.deepEqual(resumed.map(item => item.kind), ['facts']);
  assert.equal(f.pool.calls.length, 2, 're-enabled source must poll again without a restart');
});

test('C04-4 Rug Pull 后 listActiveState 展示暂停绑定，服务器保留待重信任态', async () => {
  const f = harness();
  const store = new Store(':memory:');
  const module = createProactivityModule({
    store,
    clock: { now: () => new Date(nowIso) },
    power: {
      snapshot: () => ({ idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: false }),
      onInterrupt: () => () => {},
    },
    model: { completeJson: async () => { throw new Error('not used'); } },
    settings: () => f.settings(),
  });
  try {
    assert.equal(module.listActiveState().settings.mcpSources[0]?.enabled, true, '保存后默认启用');

    f.pool.handler = async () => { throw new McpDriftError('b'.repeat(64)); };
    const results = await f.source.poll({ now: new Date(nowIso), signal });
    assert.equal(results[0]?.kind, 'paused_drift');

    // Same settings source the host passes the module, so the workbench snapshot sees the pause.
    const state = module.listActiveState();
    assert.deepEqual(state.settings.mcpSources.map(item => item.enabled), [false]);
    assert.equal(state.settings.mcpSources[0]?.label, '外部评审队列');
    assert.deepEqual(state.settings.mcpSources[0]?.arguments, { queue: 'review' });
    assert.equal(f.store.servers[0]?.status, 'retrust_required');
    assert.equal(f.store.servers[0]?.fingerprint, null);
    assert.deepEqual(f.store.servers[0]?.trustedTools, []);
  } finally {
    store.close();
  }
});

test('C04-4 轮询期重新校验：工具变为写能力或从信任清单消失即停源且不建连接', async () => {
  const f = harness();
  f.store.servers = [server({ trustedTools: [{ ...readTool, annotations: { readOnlyHint: false } }] })];
  const results = await f.source.poll({ now: new Date(nowIso), signal });
  assert.equal(results[0]?.kind, 'paused_drift');
  assert.deepEqual(f.paused, ['source-one']);
  assert.equal(f.pool.calls.length, 0);

  const gone = harness();
  gone.store.servers = [server({ trustedTools: [] })];
  const missing = await gone.source.poll({ now: new Date(nowIso), signal });
  assert.equal(missing[0]?.kind, 'paused_drift');
  assert.deepEqual(gone.paused, ['source-one']);
});

test('C04-4 绑定保存校验：未信任/写能力/未标注/不存在分别 400/403，合法绑定通过', () => {
  const valid = validateProactiveSourceBinding({ store: new FakeSourceStore(), binding: binding() });
  assert.equal(valid.server.id, SERVER_ID);
  assert.equal(valid.tool.name, 'read_issue');

  const cases: Array<[Partial<McpRuntimeServer>, number]> = [
    [{ status: 'retrust_required', fingerprint: null, trustedTools: [] }, 403],
    [{ enabled: false }, 403],
    [{ trustedTools: [{ ...readTool, annotations: undefined }] }, 403],
    [{ trustedTools: [writeTool] }, 403],
    [{ trustedTools: [readTool], disabledTools: ['read_issue'] }, 403],
  ];
  for (const [override, status] of cases) {
    const store = new FakeSourceStore();
    store.servers = [server(override)];
    assert.throws(
      () => validateProactiveSourceBinding({ store, binding: binding() }),
      (error: unknown) => error instanceof UserError && error.status === status,
      JSON.stringify(override),
    );
  }

  const missing = new FakeSourceStore();
  missing.servers = [];
  assert.throws(
    () => validateProactiveSourceBinding({ store: missing, binding: binding() }),
    (error: unknown) => error instanceof UserError && error.status === 400,
  );

  assert.equal(isReadOnlyMcpTool(readTool), true);
  assert.equal(isReadOnlyMcpTool(writeTool), false);
  assert.equal(isReadOnlyMcpTool({ annotations: {} }), false);
});

test('C04-4 设置更新只重校验新增/变更的绑定；重复 id 与超限/过密节流由契约拒绝', () => {
  const store = new FakeSourceStore();
  const secondServer = server({ id: '22222222-2222-4222-8222-222222222222', enabled: false, status: 'trusted' });
  store.servers = [server(), secondServer];

  // Unchanged, already-saved binding stays valid even if its server later lost trust.
  const current = [binding()];
  store.servers = [
    server({ status: 'retrust_required', fingerprint: null, trustedTools: [] }),
    secondServer,
  ];
  assert.doesNotThrow(() => validateProactiveSourceBindings({ store, current, next: current }));

  // Re-enabling a paused source re-passes the trust gate even when its target is unchanged.
  const pausedCurrent = [binding({ enabled: false })];
  assert.throws(
    () => validateProactiveSourceBindings({ store, current: pausedCurrent, next: [binding()] }),
    (error: unknown) => error instanceof UserError && error.status === 403,
  );

  assert.throws(
    () => validateProactiveSourceBindings({
      store, current,
      next: [binding({ id: 'source-two', serverId: '22222222-2222-4222-8222-222222222222' })],
    }),
    (error: unknown) => error instanceof UserError && error.status === 403,
  );

  assert.throws(
    () => validateProactiveSourceBindings({
      store, current, next: [binding(), binding({ toolName: 'read_issue' })],
    }),
    (error: unknown) => error instanceof UserError && error.status === 400,
  );

  const many = Array.from({ length: 11 }, (_, index) => binding({ id: `source-${index}` }));
  assert.throws(() => proactivitySettingsSchema.parse({
    version: 1, tier: 'B', mcpSources: many,
  }));
  assert.throws(() => proactivitySettingsSchema.parse({
    version: 1, tier: 'B', mcpSources: [binding({ pollIntervalMinutes: 14 })],
  }));
});

test('C04-5 守约绑定 mcp:<sourceId>：只读快照可读，缺失/暂停/漂移/网络失败一律 unreadable', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-mcp-source-evidence-'));
  const data = join(root, 'data');
  await mkdir(data, { recursive: true });
  const store = new Store(join(data, 'tasks.sqlite'));
  const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: root });
  try {
    const readable = harness();
    const evidence = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [mcpSourceRef('source-one')], condition: '外部队列仍有待评审' },
      signal, { store, guard, assertReadablePath: denyLocalReads, readMcpSource: (sourceId, sig) => readable.source.readSnapshot(sourceId, sig) },
    );
    assert.equal(evidence.readable, true);
    assert.match(evidence.summary ?? '', /队列中有 2 条待评审/);
    assert.match(evidence.fingerprint ?? '', /^evidence:[a-f0-9]{48}$/);

    const paused = harness(settingsWith([binding({ enabled: false })]));
    const pausedEvidence = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [mcpSourceRef('source-one')], condition: '条件' }, signal,
      { store, guard, assertReadablePath: denyLocalReads, readMcpSource: (sourceId, sig) => paused.source.readSnapshot(sourceId, sig) },
    );
    assert.equal(pausedEvidence.readable, false);
    assert.match(pausedEvidence.reason ?? '', /暂停/);

    const unknown = harness();
    const unknownEvidence = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [mcpSourceRef('not-configured')], condition: '条件' }, signal,
      { store, guard, assertReadablePath: denyLocalReads, readMcpSource: (sourceId, sig) => unknown.source.readSnapshot(sourceId, sig) },
    );
    assert.equal(unknownEvidence.readable, false);
    assert.match(unknownEvidence.reason ?? '', /不存在/);

    const drift = harness();
    drift.pool.handler = async () => { throw new McpDriftError('c'.repeat(64)); };
    const driftEvidence = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [mcpSourceRef('source-one')], condition: '条件' }, signal,
      { store, guard, assertReadablePath: denyLocalReads, readMcpSource: (sourceId, sig) => drift.source.readSnapshot(sourceId, sig) },
    );
    assert.equal(driftEvidence.readable, false);
    assert.deepEqual(drift.store.retrusted, [SERVER_ID]);
    assert.deepEqual(drift.paused, ['source-one']);

    const offline = harness();
    offline.pool.handler = async () => { throw new UserError('MCP Server「Issue Tracker」连接失败：离线', 502); };
    const offlineEvidence = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [mcpSourceRef('source-one')], condition: '条件' }, signal,
      { store, guard, assertReadablePath: denyLocalReads, readMcpSource: (sourceId, sig) => offline.source.readSnapshot(sourceId, sig) },
    );
    assert.equal(offlineEvidence.readable, false);
    assert.match(offlineEvidence.reason ?? '', /读取失败|连接失败/);

    const noReader = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [mcpSourceRef('source-one')], condition: '条件' }, signal,
      { store, guard, assertReadablePath: denyLocalReads },
    );
    assert.equal(noReader.readable, false);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

const EMPTY_STATE: ProactivityActiveState = {
  generatedAt: nowIso,
  settings: {
    enabled: true, tier: 'A',
    sources: { internalTasks: true, commitments: true, dreamerCandidates: false, externalMcp: false },
    maxGateCallsPerDay: 12, gateCallsToday: 0, mcpSources: [],
  },
  activeOffers: [], activeCommitments: [], activeMutes: [], settledCommitments: [],
};

function result(): EvaluateTriggerResult {
  return {
    outcome: 'swept', offers: [], commitment: null, withdrawnOfferIds: [], modelCalls: 0, reason: null,
    state: EMPTY_STATE,
  };
}
