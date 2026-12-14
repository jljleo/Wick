import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import { Store } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import { PathBoundaryGuard } from '../src/local/path-boundary.ts';
import type { ClockPort, ModelInferencePort, SystemPowerPort } from '../src/core/cognition-contract.ts';
import { createProactivityModule } from '../src/core/proactivity-module.ts';
import { proactivitySettingsSchema } from '../src/core/proactivity-settings.ts';
import { collectCommitmentEvidence } from '../src/core/proactivity-evidence.ts';
import { offerRecordSchema } from '../src/core/proactivity-contract.ts';
import type {
  OfferHostOutcome, OfferRecord, ProactivityActiveState, ProactivityModule, RespondToOfferResult,
} from '../src/core/proactivity-contract.ts';
import { IPC_EVENTS, IPC_MANIFEST } from '../src/electron/ipc-manifest.ts';
import { islandActiveOffers } from '../src/electron/host-app.ts';
import { projectIslandSurface } from '../src/electron/island-projector.ts';
import type { IslandSurfaceInputs } from '../src/electron/island-projector.ts';
import { registerIpcActions } from '../src/electron/ipc-actions.ts';
import type { IpcActionDependencies, ProactivityIpcPort, RegisterIpcAction } from '../src/electron/ipc-actions.ts';
import { FakeRuntime, fixture } from './agent-fixture.ts';

const nowIso = new Date().toISOString();
const futureIso = new Date(Date.now() + 2 * 60 * 60_000).toISOString();

const clock: ClockPort = { now: () => new Date() };
const power: SystemPowerPort = {
  snapshot: () => ({ idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: false }),
  onInterrupt: () => () => {},
};

const EMPTY_STATE: ProactivityActiveState = {
  generatedAt: nowIso,
  settings: {
    enabled: true, tier: 'A',
    sources: { internalTasks: true, commitments: true, dreamerCandidates: false, externalMcp: false },
    maxGateCallsPerDay: 12, gateCallsToday: 0, mcpSources: [],
  },
  activeOffers: [], activeCommitments: [], activeMutes: [], settledCommitments: [],
};

const sampleOffer = offerRecordSchema.parse({
  id: randomUUID(), sourceKind: 'task_settled', dedupKey: 'task_settled:one',
  evidenceFingerprint: 'fp-1', category: 'task_settled', taskId: null,
  title: '登录材料仍不一致', reason: '两份材料描述不同', actions: [
    { id: 'ask', label: '继续核对', kind: 'dispatch_home', prompt: '请继续核对登录材料' },
  ],
  preview: '需求写密码，设计稿写验证码', invalidation: { expiresAt: futureIso },
  status: 'active', expiresAt: futureIso, surfacedAt: nowIso, respondedAt: null, createdAt: nowIso,
});

function proactivityFor(
  store: Store,
  overrides: Record<string, unknown> = {},
  modelOverride?: ModelInferencePort,
): ProactivityModule {
  const model: ModelInferencePort = modelOverride ?? {
    completeJson: async () => ({ rawText: JSON.stringify({ outcome: 'resolved', summary: '已解决' }) }),
  };
  return createProactivityModule({
    store, clock, power, model,
    settings: () => proactivitySettingsSchema.parse({ version: 1, ...overrides }),
  });
}

async function until(predicate: () => boolean, label = 'condition') {
  for (let index = 0; index < 400; index += 1) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`等待超时：${label}`);
}

test('C03-1 proactivity:* 走单一 manifest 真源，成功变更后广播 proactivity:changed', () => {
  assert.deepEqual(IPC_MANIFEST.proactivityState, { channel: 'proactivity:state', packArgs: 'none' });
  assert.deepEqual(IPC_MANIFEST.proactivityUpdateSettings,
    { channel: 'proactivity:settings:update', packArgs: 'single' });
  assert.deepEqual(IPC_MANIFEST.proactivityCancelCommitment,
    { channel: 'proactivity:commitment:cancel', packArgs: 'single', syncScope: 'workspace' });
  assert.deepEqual(IPC_MANIFEST.proactivityRespondOffer,
    { channel: 'proactivity:offer:respond', packArgs: 'single', syncScope: 'workspace' });
  assert.deepEqual(IPC_MANIFEST.proactivityCreateMute,
    { channel: 'proactivity:mute:create', packArgs: 'single', syncScope: 'workspace' });
  assert.deepEqual(IPC_MANIFEST.proactivityRevokeMute,
    { channel: 'proactivity:mute:revoke', packArgs: 'single', syncScope: 'workspace' });
  assert.equal(IPC_EVENTS.proactivityChanged, 'proactivity:changed');
});

function ipcHarness(port: ProactivityIpcPort, lead: unknown = {}, companion: unknown = {}) {
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const registerAction = (<T,>(method: string, schema: { parse(value: unknown): T },
    operation: (input: T, meta: { senderIsMain: boolean }) => unknown) => {
    handlers.set(method, async (input: unknown) => operation(schema.parse(input), { senderIsMain: true }));
  }) as unknown as RegisterIpcAction;
  registerIpcActions(registerAction, {
    lead, companion: { broadcastSync: () => {}, ...(companion as object) },
    store: {}, agentRuntime: {}, browserBridge: {}, proactivity: port,
    openExternal: async () => {}, revealBrowserExtension: async () => {}, reportRendererEvent: () => {},
  } as unknown as IpcActionDependencies);
  return handlers;
}

test('C03-1 proactivity:* IPC 全部 .strict()，未声明字段拒绝且 409 原样上抛', async () => {
  let settingsPatch: unknown = null;
  const port: ProactivityIpcPort = {
    state: () => EMPTY_STATE,
    updateSettings: async patch => {
      settingsPatch = patch;
      return proactivitySettingsSchema.parse({ version: 1, ...patch });
    },
    cancelCommitment: () => EMPTY_STATE,
    respondOffer: () => ({
      ok: false, code: 'not_active', message: '这条主动提醒已经结束。', state: EMPTY_STATE,
    }),
    createMute: () => EMPTY_STATE,
    revokeMute: () => EMPTY_STATE,
  };
  const handlers = ipcHarness(port);
  assert.deepEqual(await handlers.get('proactivityState')?.(undefined), EMPTY_STATE);
  await handlers.get('proactivityUpdateSettings')!({ tier: 'B' });
  assert.deepEqual(settingsPatch, { tier: 'B' });

  for (const [method, input] of [
    ['proactivityCancelCommitment', { commitmentId: randomUUID(), extra: true }],
    ['proactivityRespondOffer', { offerId: randomUUID(), action: { kind: 'ignore' }, extra: true }],
    ['proactivityCreateMute', { scopeKind: 'category', scopeKey: 'review', label: '审阅', extra: true }],
    ['proactivityRevokeMute', { muteId: randomUUID(), extra: true }],
  ] as const) {
    await assert.rejects(handlers.get(method)!(input), error => error instanceof z.ZodError, method);
  }
  await assert.rejects(
    handlers.get('proactivityRespondOffer')!({ offerId: randomUUID(), action: { kind: 'ignore' } }),
    error => error instanceof UserError && error.status === 409,
  );
});

test('C03-1 Offer.accept 只读动作返回工作台导航，执行动作经 Workbench 路由', async () => {
  const navigations: unknown[] = [];
  const homeSends: unknown[] = [];
  const taskSends: unknown[] = [];
  const lead = {
    sendHomeMessage: async (input: unknown) => {
      homeSends.push(input);
      return {
        home: { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
        run: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
        dispatchedTaskIds: [], continuedTaskId: null,
      };
    },
    sendTaskMessage: (input: unknown) => {
      taskSends.push(input);
      return { runId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc' };
    },
  };
  let next: RespondToOfferResult = {
    ok: true, action: 'accept', offer: sampleOffer, state: EMPTY_STATE,
    intent: { kind: 'open_workbench', taskId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      offerId: sampleOffer.id, actionLabel: '查看任务' },
  };
  const port: ProactivityIpcPort = {
    state: () => EMPTY_STATE,
    updateSettings: async patch => proactivitySettingsSchema.parse({ version: 1, ...patch }),
    cancelCommitment: () => EMPTY_STATE,
    respondOffer: () => next,
    createMute: () => EMPTY_STATE,
    revokeMute: () => EMPTY_STATE,
  };
  const handlers = ipcHarness(port, lead, {
    openMainWindow: (input: unknown) => { navigations.push(input); },
  });
  const accept = () => handlers.get('proactivityRespondOffer')!({
    offerId: sampleOffer.id, action: { kind: 'accept', actionId: 'go' },
  });

  const navigation = await accept() as { outcome: OfferHostOutcome };
  assert.deepEqual(navigation.outcome, {
    kind: 'navigation', taskId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    offerId: sampleOffer.id, actionLabel: '查看任务',
  });
  assert.deepEqual(navigations[0], { view: 'workbench', taskId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' });

  next = {
    ok: true, action: 'accept', offer: sampleOffer, state: EMPTY_STATE,
    intent: { kind: 'dispatch_home', prompt: '请继续核对登录材料', sourceOfferId: sampleOffer.id, actionLabel: '继续核对' },
  };
  const home = await accept() as { outcome: OfferHostOutcome };
  assert.deepEqual(home.outcome, {
    kind: 'home_run', taskId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    runId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
    offerId: sampleOffer.id, actionLabel: '继续核对',
  });
  assert.deepEqual(homeSends[0], { text: '请继续核对登录材料' });

  next = {
    ok: true, action: 'accept', offer: sampleOffer, state: EMPTY_STATE,
    intent: { kind: 'dispatch_task', taskId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
      prompt: '继续处理', sourceOfferId: sampleOffer.id, actionLabel: '继续' },
  };
  const task = await accept() as { outcome: OfferHostOutcome };
  assert.deepEqual(task.outcome, {
    kind: 'task_run', taskId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
    runId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    offerId: sampleOffer.id, actionLabel: '继续',
  });
  assert.deepEqual(taskSends[0], { taskId: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', text: '继续处理' });
});

test('C03-1 Offer.refine 返回可直接预填输入抽屉的载荷', async () => {
  const port: ProactivityIpcPort = {
    state: () => EMPTY_STATE,
    updateSettings: async patch => proactivitySettingsSchema.parse({ version: 1, ...patch }),
    cancelCommitment: () => EMPTY_STATE,
    respondOffer: () => ({ ok: true, action: 'refine', offer: sampleOffer, state: EMPTY_STATE }),
    createMute: () => EMPTY_STATE,
    revokeMute: () => EMPTY_STATE,
  };
  const handlers = ipcHarness(port);
  const result = await handlers.get('proactivityRespondOffer')!({
    offerId: sampleOffer.id, action: { kind: 'refine', actionId: 'ask' },
  }) as { snapshot: ProactivityActiveState; outcome: OfferHostOutcome };
  assert.deepEqual(result.outcome, {
    kind: 'refine', offerId: sampleOffer.id, taskId: null, actionId: 'ask',
    actionLabel: '继续核对', text: '请继续核对登录材料',
  });
});

test('C03-2 Home 独占 manage_commitment：创建持久化、Task 不可见、周期请求 400', async () => {
  const results: unknown[] = [];
  const createStatuses: Array<{ status: number | null; message: string }> = [];
  const runtime = new FakeRuntime(async turn => {
    if (turn.text.includes('创建')) {
      results.push(await turn.onPeerAction({
        kind: 'manage_commitment', action: 'create', summary: '九点半复查登录材料',
        condition: '两份材料仍然不一致', checkAt: futureIso,
        expiresAt: new Date(Date.now() + 3 * 60 * 60_000).toISOString(),
      }));
    } else if (turn.text.includes('周期')) {
      try {
        await turn.onPeerAction({
          kind: 'manage_commitment', action: 'create', summary: '每早复查', condition: '不一致',
          checkAt: futureIso, expiresAt: new Date(Date.now() + 3 * 60 * 60_000).toISOString(),
          recurrence: 'daily',
        } as never);
      } catch (error) {
        createStatuses.push({
          status: error instanceof UserError ? error.status : null,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    } else if (turn.text.includes('取消')) {
      results.push(await turn.onPeerAction({
        kind: 'manage_commitment', action: 'cancel',
        commitmentId: (results[0] as { commitment: { id: string } }).commitment.id,
      }));
    } else if (turn.text.includes('任务侧')) {
      try {
        await turn.onPeerAction({
          kind: 'manage_commitment', action: 'create', summary: '越权守约', condition: '不应创建',
          checkAt: futureIso, expiresAt: new Date(Date.now() + 3 * 60 * 60_000).toISOString(),
        });
      } catch (error) {
        createStatuses.push({
          status: error instanceof UserError ? error.status : null,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return { text: '好的' };
  });
  const f = await fixture(runtime, 600_000, {
    proactivity: ctx => proactivityFor(ctx.store),
  });
  try {
    f.lead.ensureHome();
    await f.lead.sendHomeMessage({ text: '创建守约' });
    const created = results[0] as { kind: string; action: string; commitment: { id: string; status: string } };
    assert.equal(created.kind, 'manage_commitment');
    assert.equal(created.action, 'create');
    assert.equal(created.commitment.status, 'pending');
    assert.deepEqual(f.store.proactivity.listOpenCommitments().map(item => item.id), [created.commitment.id]);
    // A fresh module over the same Store sees it: persistence, not in-memory state.
    assert.equal(proactivityFor(f.store).listActiveState().activeCommitments.length, 1);

    await f.lead.sendHomeMessage({ text: '取消守约' });
    const cancelled = results[1] as { commitment: { status: string } };
    assert.equal(cancelled.commitment.status, 'cancelled');
    assert.equal(f.store.proactivity.listOpenCommitments().length, 0);

    await f.lead.sendHomeMessage({ text: '周期守约' });
    assert.equal(createStatuses.at(-1)?.status, 400);
    assert.match(createStatuses.at(-1)?.message ?? '', /一次性守约/);

    await f.lead.sendTaskMessage({ taskId: f.task.id, text: '任务侧守约' });
    await until(() => createStatuses.length === 2, 'Task 侧 403');
    assert.equal(createStatuses.at(-1)?.status, 403);
  } finally {
    await f.close();
  }
});

test('C03-2 inspect_task 用 ticket 01 的只读槽位填出关联守约与生效提醒', async () => {
  const task = { id: '' };
  const runtime = new FakeRuntime(async turn => {
    if (!turn.text.includes('查看')) return { text: '收到' };
    const result = await turn.onPeerAction({ kind: 'inspect_task', taskId: task.id });
    assert.equal(result.kind, 'inspect_task');
    const inspection = result as Extract<typeof result, { kind: 'inspect_task' }>;
    assert.equal(inspection.commitments.length, 1);
    assert.equal(inspection.commitments[0]?.summary, '九点半复查登录材料');
    assert.equal(inspection.offers.length, 1);
    assert.equal(inspection.offers[0]?.title, '登录材料仍不一致');
    return { text: '已查看' };
  });
  const f = await fixture(runtime, 600_000, { proactivity: ctx => proactivityFor(ctx.store) });
  try {
    task.id = f.task.id;
    f.store.proactivity.insertCommitment({
      id: randomUUID(), summary: '九点半复查登录材料', condition: '两份材料仍不一致',
      entityRefs: [], taskId: f.task.id, checkAt: futureIso,
      expiresAt: new Date(Date.now() + 4 * 60 * 60_000).toISOString(),
      status: 'pending', resultSummary: null, createdAt: nowIso, updatedAt: nowIso,
    });
    f.store.proactivity.insertOffer({
      id: randomUUID(), sourceKind: 'task_settled', dedupKey: 'inspect:one', evidenceFingerprint: 'fp-inspect',
      category: 'task_settled', taskId: f.task.id, title: '登录材料仍不一致', reason: '两份材料描述不同',
      actions: [{ id: 'open', label: '查看任务', kind: 'open_workbench', taskId: f.task.id }],
      preview: '对比结果', invalidation: { expiresAt: futureIso, boundTaskId: f.task.id },
      status: 'active', expiresAt: futureIso, surfacedAt: nowIso, respondedAt: null, createdAt: nowIso,
    });
    f.lead.ensureHome();
    await f.lead.sendHomeMessage({ text: '查看任务详情' });
  } finally {
    await f.close();
  }
});

test('C03-2 到期守约只读取材：合规文件可读，缺失/.env/凭据/符号链接逃逸一律不可读', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-evidence-'));
  const data = join(root, 'data');
  await mkdir(data, { recursive: true });
  const store = new Store(join(data, 'tasks.sqlite'));
  try {
    const readme = join(root, 'notes.md');
    await writeFile(readme, '需求仍写密码，设计稿仍写验证码\n', 'utf8');
    const env = join(root, '.env');
    await writeFile(env, 'SECRET=1\n', 'utf8');
    const credentials = join(root, 'credentials.json');
    await writeFile(credentials, '{"token":"x"}', 'utf8');
    const escape = join(root, 'escape.txt');
    await symlink('/etc/hosts', escape);
    const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: root });
    const signal = new AbortController().signal;

    const readable = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [readme], condition: '两份材料不一致' }, signal,
      { store, guard },
    );
    assert.equal(readable.readable, true);
    assert.match(readable.summary ?? '', /需求仍写密码/);
    assert.ok(readable.fingerprint?.startsWith('evidence:'));

    for (const [path, pattern] of [
      [join(root, 'missing.md'), /不存在/],
      [env, /安全边界|凭据|\.env/],
      [credentials, /凭据/],
      [escape, /安全边界|符号链接/],
    ] as const) {
      const denied = await collectCommitmentEvidence(
        { taskId: null, entityRefs: [path], condition: '条件' }, signal, { store, guard },
      );
      assert.equal(denied.readable, false, path);
      assert.match(denied.reason ?? '', pattern);
    }

    const empty = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [], condition: '条件' }, signal, { store, guard },
    );
    assert.equal(empty.readable, false);

    // A linked Task's Stage B outcome is valid evidence without any file.
    const created = store.workspace.createTask({
      title: '夜间核对', model: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' },
    });
    const run = store.agents.startTurn(created.session.id, '核对', null);
    store.agents.finishTurn(created.session.id, run.id, 'succeeded', '两份材料仍然不一致', null);
    const taskEvidence = await collectCommitmentEvidence(
      { taskId: created.task.id, entityRefs: [], condition: '不一致' }, signal, { store, guard },
    );
    assert.equal(taskEvidence.readable, true);
    assert.match(taskEvidence.summary ?? '', /两份材料仍然不一致/);
  } finally {
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('C03-3 Offer.accept 经 Workbench 发起正常 Run，受控命令仍停在 Approval 红线', async () => {
  const runtime = new FakeRuntime(async turn => {
    if (turn.text !== '继续处理') return { text: '收到' };
    // The accepted executable action must land in the normal capability/approval pipeline.
    await turn.onPeerAction({
      kind: 'capability', capability: 'command',
      action: { name: 'run_command', executable: process.execPath, args: ['-e', '1'] },
    });
    return { text: '完成' };
  });
  const f = await fixture(runtime, 600_000, {
    local: true, command: true,
    proactivity: ctx => proactivityFor(ctx.store),
  });
  try {
    const offer = f.store.proactivity.insertOffer({
      id: randomUUID(), sourceKind: 'task_settled', dedupKey: 'accept:one', evidenceFingerprint: 'fp-accept',
      category: 'task_settled', taskId: f.task.id, title: '继续处理登录材料', reason: '仍不一致',
      actions: [{
        id: 'go', label: '继续', kind: 'dispatch_task', taskId: f.task.id, prompt: '继续处理',
      }],
      preview: '需求写密码，设计稿写验证码', invalidation: { expiresAt: futureIso, boundTaskId: f.task.id },
      status: 'active', expiresAt: futureIso, surfacedAt: nowIso, respondedAt: null, createdAt: nowIso,
    });
    const module = proactivityFor(f.store);
    const port: ProactivityIpcPort = {
      state: () => module.listActiveState(),
      updateSettings: async patch => proactivitySettingsSchema.parse({ version: 1, ...patch }),
      cancelCommitment: () => module.listActiveState(),
      respondOffer: (offerId, action) => module.respondToOffer(offerId, action),
      createMute: () => module.listActiveState(),
      revokeMute: () => module.listActiveState(),
    };
    const handlers = ipcHarness(port, f.lead, { openMainWindow: () => {} });
    const result = await handlers.get('proactivityRespondOffer')!({
      offerId: offer.id, action: { kind: 'accept', actionId: 'go' },
    }) as { outcome: OfferHostOutcome };
    assert.equal(result.outcome.kind, 'task_run');
    assert.equal(f.store.proactivity.offer(offer.id)?.status, 'accepted');
    await until(() => f.lead.getTask(f.task.id).task.status === 'waiting', 'Approval pending');
    const detail = f.lead.getTask(f.task.id);
    assert.equal(detail.task.pending.some(entry => entry.approval !== undefined), true,
      '受控命令必须停在既有 Approval 卡片，不能绕过');
  } finally {
    await f.close();
  }
});

test('C03-1 settings 文件独立、原子写入且与 cognition-settings.json 解耦', async () => {
  // Guard the architectural contract at the source level: the two preference files never converge.
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('../src/core/proactivity-settings.ts', import.meta.url), 'utf8');
  assert.match(source, /proactivity-settings\.json/);
  assert.doesNotMatch(source, /cognition-settings\.json/);
  assert.match(source, /mode: 0o600/);
});

test('C03-3 宿主 island 供给走 live module sweep：绑定任务新 Run 立即撤回 offer 并移出投影', async () => {
  let module: ProactivityModule | null = null;
  const f = await fixture(undefined, 600_000, {
    proactivity: ctx => (module = proactivityFor(ctx.store, {}, {
      completeJson: async () => ({ rawText: JSON.stringify({ outcome: 'needs_offer', summary: '两份材料仍然不一致' }) }),
    })),
  });
  try {
    const firstRun = f.store.agents.startTurn(f.sessionId, '核对两份材料', null);
    f.store.agents.finishTurn(f.sessionId, firstRun.id, 'succeeded', '需求写密码，设计稿写验证码', null);
    const commitment = module!.registerCommitment({
      summary: '复查登录材料',
      condition: '两份材料的登录方式仍然不一致',
      taskId: f.task.id,
      checkAt: nowIso,
      expiresAt: futureIso,
    }).commitment;
    const evaluated = await module!.evaluateTrigger({
      kind: 'CommitmentDue',
      commitmentId: commitment.id,
      evidence: { readable: true, summary: '仍然不一致', fingerprint: 'fp-host-new-run' },
    });
    assert.equal(evaluated.outcome, 'offer_created');
    const offerId = evaluated.offers[0]?.id ?? '';
    assert.ok(offerId, '守约必须产出一条 offer');
    assert.equal(evaluated.offers[0]?.invalidation.boundRunId, firstRun.id,
      'offer 必须绑定产出它时的最新 Run 基线');

    const island: IslandSurfaceInputs = {
      stealth: false, desktopControlActive: false, voiceListeningActive: false,
      dragInWakeZone: false, drawerOpen: false, hovering: false,
    };
    const task = f.lead.workspace().tasks.find(item => item.id === f.task.id);
    assert.ok(task, '投影需要 TaskSummary 快照');
    const projectionFor = (activeOffers: readonly OfferRecord[]) =>
      projectIslandSurface({
        tasks: [task],
        activeOffers,
        island,
        now: new Date().toISOString(),
      });

    // 模块已构造：宿主必须读 live module，而不是绕过 sweep 直接读 store。
    const liveBefore = islandActiveOffers({ proactivity: module, store: f.store, now: new Date().toISOString() });
    assert.deepEqual(liveBefore.map(item => item.id), [offerId]);
    // 模块构造前的 store 回退仍然可用。
    const fallbackBefore = islandActiveOffers({ proactivity: null, store: f.store, now: new Date().toISOString() });
    assert.deepEqual(fallbackBefore.map(item => item.id), [offerId]);
    const before = projectionFor(liveBefore);
    assert.equal(before.surface, 'offer');
    assert.deepEqual(before.groupedQueue.offers.map(card => card.offerId), [offerId]);

    // 绑定任务启动新 Run：下一次宿主刷新（同一调用点）必须立刻撤回 offer。
    const nextRun = f.store.agents.startTurn(f.sessionId, '守约后的新执行', null);
    assert.notEqual(nextRun.id, firstRun.id);
    const liveAfter = islandActiveOffers({ proactivity: module, store: f.store, now: new Date().toISOString() });
    assert.deepEqual(liveAfter, [], 'live module 必须在新 Run 后立即撤回过期 offer');
    assert.deepEqual(
      islandActiveOffers({ proactivity: null, store: f.store, now: new Date().toISOString() }),
      [], 'sweep 必须落库，store 回退也不得再返回旧 offer',
    );
    const after = projectionFor(liveAfter);
    assert.notEqual(after.surface, 'offer');
    assert.deepEqual(after.groupedQueue.offers, []);
    assert.equal(f.store.proactivity.offer(offerId)?.status, 'withdrawn');
  } finally {
    await f.close();
  }
});
