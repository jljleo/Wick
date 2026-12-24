import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { z } from 'zod';
import { Store, TASK_DATABASE } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import { PathBoundaryGuard } from '../src/local/path-boundary.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import { LocalFileCapability } from '../src/local/local-file-capability.ts';
import type { ClockPort, ModelInferencePort, SystemPowerPort } from '../src/core/cognition-contract.ts';
import { createProactivityModule } from '../src/core/proactivity-module.ts';
import { ProactivityPreferences, proactivitySettingsSchema } from '../src/core/proactivity-settings.ts';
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
import { createProactivityHostHarness, waitUntil, type ProactivityHostHarness } from './proactivity-host-harness.ts';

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
    enabled: true,
    sources: { internalTasks: true, commitments: true, externalMcp: false },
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

function ipcHarness(
  port: ProactivityIpcPort,
  lead: unknown = {},
  companion: unknown = {},
  extra: Partial<IpcActionDependencies> = {},
) {
  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const registerAction = (<T,>(method: string, schema: { parse(value: unknown): T },
    operation: (input: T, meta: { senderIsMain: boolean }) => unknown) => {
    handlers.set(method, async (input: unknown) => operation(schema.parse(input), { senderIsMain: true }));
  }) as unknown as RegisterIpcAction;
  registerIpcActions(registerAction, {
    lead, companion: { broadcastSync: () => {}, ...(companion as object) },
    store: {}, agentRuntime: {}, browserBridge: {}, proactivity: port,
    openExternal: async () => {}, revealBrowserExtension: async () => {}, reportRendererEvent: () => {},
    ...extra,
  } as unknown as IpcActionDependencies);
  return handlers;
}

async function hostCreateDueCommitment(h: ProactivityHostHarness) {
  const lead = h.hostApp.app.lead!;
  lead.ensureHome();
  h.setRunHandler(async request => {
    if (request.text.includes('创建守约')) {
      const result = await request.onPeerAction({
        kind: 'manage_commitment', action: 'create', summary: '九点半复查登录材料',
        condition: '两份材料仍然不一致', entityRefs: [h.evidencePath],
        checkAt: new Date(Date.now() - 1_000).toISOString(),
        expiresAt: new Date(Date.now() + 2 * 60 * 60_000).toISOString(),
      });
      assert.equal(result.kind, 'manage_commitment');
    }
    return { text: '好的' };
  });
  await lead.sendHomeMessage({ text: '创建守约' });
  await waitUntil(async () => {
    const state = await h.value('proactivityState') as ProactivityActiveState;
    return state.activeCommitments.length === 1;
  }, 'commitment created');
  return (await h.value('proactivityState') as ProactivityActiveState).activeCommitments[0]!;
}

function hostOfferStatus(h: ProactivityHostHarness, offerId: string): string | null {
  const store = new Store(join(h.profile, 'data', TASK_DATABASE));
  try { return store.proactivity.offer(offerId)?.status ?? null; } finally { store.close(); }
}

async function hostSettledTaskWithOffer(h: ProactivityHostHarness, title: string) {
  const task = await h.value('createTask', { title }) as { id: string };
  await h.value('sendTaskMessage', { taskId: task.id, text: `核对 ${title}`, requestId: randomUUID() });
  await waitUntil(() => h.hostApp.app.lead!.getTask(task.id).task.status === 'succeeded', `task ${title} succeeded`);
  await waitUntil(async () => {
    const state = await h.value('proactivityState') as ProactivityActiveState;
    return state.activeOffers.some(offer => offer.taskId === task.id);
  }, `offer for ${title}`);
  await waitUntil(async () => {
    const state = await h.value('getCompanionState') as { unreadTaskIds?: string[] };
    return (state.unreadTaskIds ?? []).includes(task.id);
  }, `unread delivery for ${title}`);
  const state = await h.value('proactivityState') as ProactivityActiveState;
  return { taskId: task.id, offer: state.activeOffers.find(offer => offer.taskId === task.id)! };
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
    consumeOffer: () => EMPTY_STATE,
    createMute: () => EMPTY_STATE,
    revokeMute: () => EMPTY_STATE,
  };
  const handlers = ipcHarness(port);
  assert.deepEqual(await handlers.get('proactivityState')?.(undefined), EMPTY_STATE);
  await handlers.get('proactivityUpdateSettings')!({ maxGateCallsPerDay: 4 });
  assert.deepEqual(settingsPatch, { maxGateCallsPerDay: 4 });

  for (const [method, input] of [
    ['proactivityUpdateSettings', { tier: 'B' }],
    ['proactivityUpdateSettings', { sources: { dreamerCandidates: true } }],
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
    consumeOffer: () => EMPTY_STATE,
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
    consumeOffer: () => EMPTY_STATE,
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

test('C03-2 到期守约只读取材：仅 Folder Grant / 任务产物可读，撤销/越界/凭据一律不可读', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-evidence-'));
  const data = join(root, 'data');
  const shared = join(root, 'shared');
  await mkdir(data, { recursive: true });
  await mkdir(shared, { recursive: true });
  const store = new Store(join(data, 'tasks.sqlite'));
  const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: root });
  const capability = new LocalFileCapability({
    dataDirectory: data,
    guard,
    preferences: new LocalCapabilitiesPreferences(data),
    trashItem: async () => {},
  });
  const boundary = ({ taskId, path }: { taskId: string | null; path: string }) =>
    capability.assertRevealable({ ...(taskId ? { taskId } : {}), path });
  try {
    const readme = join(shared, 'notes.md');
    await writeFile(readme, '需求仍写密码，设计稿仍写验证码\n', 'utf8');
    const env = join(shared, '.env');
    await writeFile(env, 'SECRET=1\n', 'utf8');
    const credentials = join(shared, 'credentials.json');
    await writeFile(credentials, '{"token":"x"}', 'utf8');
    const escape = join(shared, 'escape.txt');
    await symlink('/etc/hosts', escape);
    const outside = join(root, 'outside.md');
    await writeFile(outside, '授权之外\n', 'utf8');
    const signal = new AbortController().signal;

    // Without a Folder Grant, even a readable temp file is outside the Commitment boundary.
    const ungranted = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [readme], condition: '两份材料不一致' }, signal,
      { store, guard, assertReadablePath: boundary },
    );
    assert.equal(ungranted.readable, false);
    assert.match(ungranted.reason ?? '', /可读边界/);

    const grant = await capability.addFolderGrant(shared);
    const readable = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [readme], condition: '两份材料不一致' }, signal,
      { store, guard, assertReadablePath: boundary },
    );
    assert.equal(readable.readable, true);
    assert.match(readable.summary ?? '', /需求仍写密码/);
    assert.ok(readable.fingerprint?.startsWith('evidence:'));

    for (const [path, pattern] of [
      [join(shared, 'missing.md'), /不存在/],
      [env, /安全边界|凭据|\.env/],
      [credentials, /凭据/],
      [escape, /安全边界|符号链接/],
    ] as const) {
      const denied = await collectCommitmentEvidence(
        { taskId: null, entityRefs: [path], condition: '条件' }, signal,
        { store, guard, assertReadablePath: boundary },
      );
      assert.equal(denied.readable, false, path);
      assert.match(denied.reason ?? '', pattern);
    }

    // Revoking the grant must turn the same bound file into unverifiable evidence, not read it.
    await capability.revokeFolderGrant(grant.folderGrants[0]!.id);
    const revoked = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [readme], condition: '两份材料不一致' }, signal,
      { store, guard, assertReadablePath: boundary },
    );
    assert.equal(revoked.readable, false);
    assert.match(revoked.reason ?? '', /可读边界/);
    const outsideEvidence = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [outside], condition: '条件' }, signal,
      { store, guard, assertReadablePath: boundary },
    );
    assert.equal(outsideEvidence.readable, false);

    const empty = await collectCommitmentEvidence(
      { taskId: null, entityRefs: [], condition: '条件' }, signal,
      { store, guard, assertReadablePath: boundary },
    );
    assert.equal(empty.readable, false);

    // A linked Task's Stage B outcome and its managed artifact are valid evidence.
    const created = store.workspace.createTask({
      title: '夜间核对', model: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' },
    });
    const artifactDir = join(data, 'artifacts', created.task.id);
    await mkdir(artifactDir, { recursive: true });
    await writeFile(join(artifactDir, 'report.md'), '两份材料仍然不一致\n', 'utf8');
    const run = store.agents.startTurn(created.session.id, '核对', null);
    store.agents.finishTurn(created.session.id, run.id, 'succeeded', '两份材料仍然不一致', null);
    store.agents.event(created.session.id, run.id, {
      kind: 'change', text: '旧产物', exitCode: null,
      localFileAction: { action: 'write', outcome: 'completed', path: 'old.md', summary: '上轮' },
    });
    const next = store.agents.startTurn(created.session.id, '重新核对', null);
    store.agents.event(created.session.id, next.id, { kind: 'change', text: '截图', exitCode: null,
      screenAttachments: [{ id: randomUUID(), source: 'screen', label: '本轮截图', mimeType: 'image/png',
        path: 'screens/check.png', ephemeral: false }] });
    store.agents.finishTurn(created.session.id, next.id, 'succeeded', '仅文字', null);
    const taskEvidence = await collectCommitmentEvidence(
      { taskId: created.task.id, entityRefs: ['report.md'], condition: '不一致' }, signal,
      { store, guard, assertReadablePath: boundary },
    );
    assert.equal(taskEvidence.readable, true);
    assert.match(taskEvidence.summary ?? '', /最新轮.*仅文字/);
    assert.match(taskEvidence.summary ?? '', /本轮截图/);
    assert.match(taskEvidence.summary ?? '', /未找到本轮写入记录/);
    assert.doesNotMatch(taskEvidence.summary ?? '', /old\.md/);
    assert.match(taskEvidence.summary ?? '', /两份材料仍然不一致/);
    assert.match(taskEvidence.summary ?? '', /report\.md/);

    const failed = store.agents.startTurn(created.session.id, '提交', null);
    store.agents.event(created.session.id, failed.id, { kind: 'change', text: '提交', exitCode: null,
      browserAction: { name: 'click', browserId: 'b1', tabId: 1, outcome: 'completed', summary: '已点击' } });
    store.agents.finishTurn(created.session.id, failed.id, 'failed', null, '失败原因'.repeat(110));
    const uncertain = await collectCommitmentEvidence(
      { taskId: created.task.id, entityRefs: [], condition: '核对结果' }, signal,
      { store, guard, assertReadablePath: boundary },
    );
    assert.match(uncertain.summary ?? '', /浏览器结果未经确认/);
    const { readTaskListOutcomes } = await import('../src/storage/workspace-view.ts');
    const { browserOutcomeUncertain } = await import('../src/browser/browser-capability.ts');
    const summary = readTaskListOutcomes(store, [created.task], browserOutcomeUncertain)[0]!.outcomeSummary;
    assert.ok(summary.length <= 400);
    assert.match(summary, /浏览器结果未经确认/);
  } finally {
    capability.shutdown();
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
      consumeOffer: () => module.listActiveState(),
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

test('C03-1 settings 文件独立、原子写入且与 cognition-settings.json 解耦', async t => {
  const source = await readFile(new URL('../src/core/proactivity-settings.ts', import.meta.url), 'utf8');
  assert.match(source, /proactivity-settings\.json/);
  assert.doesNotMatch(source, /cognition-settings\.json/);

  const directory = await mkdtemp(join(tmpdir(), 'wick-preferences-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const preferences = new ProactivityPreferences(directory);
  const file = join(directory, 'proactivity-settings.json');
  await preferences.set({ enabled: false });
  const before = await stat(file);
  await preferences.set({ enabled: true });
  const after = await stat(file);
  assert.equal(before.mode & 0o777, 0o600);
  assert.equal(after.mode & 0o777, 0o600);
  assert.notEqual(after.ino, before.ino);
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

test('C07 host 设置更新广播 proactivity:changed；全局关闭中止在途门禁并保持 pending，重新开启恢复', async () => {
  const h = await createProactivityHostHarness();
  try {
    let callIndex = 0;
    let abortCount = 0;
    let started!: () => void;
    const gateStarted = new Promise<void>(resolve => { started = resolve; });
    h.setModelHandler(input => {
      callIndex += 1;
      if (callIndex === 1) {
        started();
        return new Promise((_resolve, reject) => {
          const onAbort = () => { abortCount += 1; reject(new Error('aborted')); };
          if (input.signal.aborted) onAbort();
          else input.signal.addEventListener('abort', onAbort, { once: true });
        });
      }
      return Promise.resolve({ rawText: JSON.stringify({ outcome: 'resolved', summary: '两份材料已经一致' }) });
    });
    const commitment = await hostCreateDueCommitment(h);
    await gateStarted;

    const broadcastsBefore = h.pushed.filter(item => item.channel === IPC_EVENTS.proactivityChanged).length;
    const disabled = await h.value('proactivityUpdateSettings', { enabled: false }) as { enabled: boolean };
    assert.equal(disabled.enabled, false);
    await waitUntil(() => abortCount === 1, 'in-flight gate aborted on disable');
    await waitUntil(async () => {
      const state = await h.value('proactivityState') as ProactivityActiveState;
      return state.settings.enabled === false;
    }, 'settings disabled');
    const broadcasts = h.pushed.filter(item => item.channel === IPC_EVENTS.proactivityChanged);
    assert.ok(broadcasts.length > broadcastsBefore, '设置更新后必须广播 proactivity:changed');
    for (const window of h.windows.slice(0, 2)) {
      assert.ok(broadcasts.some(item => item.window === window
        && (item.payload as ProactivityActiveState).settings.enabled === false),
      '双窗都必须收到 proactivity:changed 快照');
    }
    await new Promise(resolve => setTimeout(resolve, 80));
    assert.equal(callIndex, 1, '关闭期间不得再发起新的门禁调用');
    const disabledState = await h.value('proactivityState') as ProactivityActiveState;
    assert.equal(disabledState.activeCommitments.find(item => item.id === commitment.id)?.status, 'pending');
    assert.equal(disabledState.activeOffers.length, 0);

    const enabled = await h.value('proactivityUpdateSettings', { enabled: true }) as { enabled: boolean };
    assert.equal(enabled.enabled, true);
    await waitUntil(() => callIndex >= 2, 'gate work resumes after re-enable');
    await waitUntil(async () => {
      const state = await h.value('proactivityState') as ProactivityActiveState;
      return state.activeCommitments.length === 0
        && state.settledCommitments.some(item => item.id === commitment.id && item.status === 'resolved_silently');
    }, 'commitment settled after re-enable');

    const beforeBudget = h.pushed.filter(item => item.channel === IPC_EVENTS.proactivityChanged).length;
    await h.value('proactivityUpdateSettings', { maxGateCallsPerDay: 4 });
    assert.ok(h.pushed.filter(item => item.channel === IPC_EVENTS.proactivityChanged).length > beforeBudget,
      '任意设置更新都要广播 proactivity:changed');
  } finally {
    await h.cleanup();
  }
});

test('C07 host shutdown 先中止主动调度：在途门禁 aborted、守约保持 pending、取消的 Run 不产生 Offer', async () => {
  const h = await createProactivityHostHarness();
  try {
    let started!: () => void;
    const gateStarted = new Promise<void>(resolve => { started = resolve; });
    let aborted = false;
    h.setModelHandler(input => {
      started();
      return new Promise((_resolve, reject) => {
        const onAbort = () => { aborted = true; reject(new Error('aborted')); };
        if (input.signal.aborted) onAbort();
        else input.signal.addEventListener('abort', onAbort, { once: true });
      });
    });
    const commitment = await hostCreateDueCommitment(h);
    await gateStarted;

    const lead = h.hostApp.app.lead!;
    const task = lead.createTask({ title: '退出时被取消的任务' });
    h.setRunHandler(request => new Promise((_resolve, reject) => {
      const onAbort = () => reject(new Error('cancelled'));
      if (request.signal.aborted) onAbort();
      else request.signal.addEventListener('abort', onAbort, { once: true });
    }));
    lead.sendTaskMessage({ taskId: task.id, text: '长任务', requestId: randomUUID() });
    await waitUntil(() => lead.getTask(task.id).task.status === 'running', 'task running');

    await h.hostApp.shutdown();
    assert.equal(aborted, true, 'shutdown 必须先中止在途门禁推理');
    const store = new Store(join(h.profile, 'data', TASK_DATABASE));
    try {
      assert.equal(store.proactivity.commitment(commitment.id)?.status, 'pending');
      assert.deepEqual(store.proactivity.listActiveOffers(new Date().toISOString()), [],
        '退出期间取消的 Run 不得以 TaskSettled 产出 Offer');
    } finally {
      store.close();
    }
  } finally {
    await h.cleanup();
  }
});

test('C07 host 取消守约：offered 可取消并撤回绑定 Offer，缺失 404、终态 409；Workbench 同语义', async () => {
  const h = await createProactivityHostHarness();
  try {
    h.setModelHandler(async () => ({
      rawText: JSON.stringify({ outcome: 'needs_offer', summary: '两份材料仍然冲突' }),
    }));
    const commitment = await hostCreateDueCommitment(h);
    await waitUntil(async () => {
      const state = await h.value('proactivityState') as ProactivityActiveState;
      return state.activeOffers.length === 1
        && state.activeCommitments.some(item => item.id === commitment.id && item.status === 'offered');
    }, 'offered commitment');
    const offerId = ((await h.value('proactivityState')) as ProactivityActiveState).activeOffers[0]!.id;

    const cancelled = await h.value('proactivityCancelCommitment', { commitmentId: commitment.id }) as ProactivityActiveState;
    assert.deepEqual(cancelled.activeOffers, []);
    assert.deepEqual(cancelled.activeCommitments, []);
    assert.equal(cancelled.settledCommitments.find(item => item.id === commitment.id)?.status, 'cancelled');
    assert.equal(hostOfferStatus(h, offerId), 'withdrawn');

    const missing = await h.call('proactivityCancelCommitment', { commitmentId: randomUUID() });
    assert.equal(missing.ok, false);
    assert.equal(missing.error?.code, 'WICK_404');
    const terminal = await h.call('proactivityCancelCommitment', { commitmentId: commitment.id });
    assert.equal(terminal.ok, false);
    assert.equal(terminal.error?.code, 'WICK_409');
  } finally {
    await h.cleanup();
  }

  const errors: Array<{ status: number | null; message: string }> = [];
  const results: Array<{ commitment?: { id: string; status: string } }> = [];
  const runtime = new FakeRuntime(async turn => {
    if (turn.text.includes('创建')) {
      results.push(await turn.onPeerAction({
        kind: 'manage_commitment', action: 'create', summary: 'Workbench 守约',
        condition: '仍不一致', checkAt: futureIso,
        expiresAt: new Date(Date.now() + 3 * 60 * 60_000).toISOString(),
      }) as { commitment?: { id: string; status: string } });
    } else if (turn.text.includes('取消')) {
      try {
        results.push(await turn.onPeerAction({
          kind: 'manage_commitment', action: 'cancel',
          commitmentId: (results.at(-1)?.commitment as { id: string }).id,
        }) as { commitment?: { id: string; status: string } });
      } catch (error) {
        errors.push({
          status: error instanceof UserError ? error.status : null,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    } else if (turn.text.includes('缺失')) {
      try {
        await turn.onPeerAction({
          kind: 'manage_commitment', action: 'cancel', commitmentId: randomUUID(),
        });
      } catch (error) {
        errors.push({
          status: error instanceof UserError ? error.status : null,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return { text: '好的' };
  });
  let module: ProactivityModule | null = null;
  const f = await fixture(runtime, 600_000, {
    proactivity: ctx => (module = proactivityFor(ctx.store)),
  });
  try {
    f.lead.ensureHome();
    await f.lead.sendHomeMessage({ text: '创建守约' });
    const first = results[0]!.commitment!;
    // Offered commitment with a bound offer: cancel succeeds and the sweep withdraws it.
    const offerId = randomUUID();
    f.store.proactivity.updateCommitmentStatus(first.id, 'offered', '仍冲突', nowIso);
    f.store.proactivity.insertOffer({
      id: offerId, sourceKind: 'commitment_due', dedupKey: `commitment_due:${first.id}`,
      evidenceFingerprint: 'fp-bound', category: 'commitment_due', taskId: null,
      title: '守约仍冲突', reason: '仍冲突',
      actions: [{ id: 'ask', label: '继续核对', kind: 'dispatch_home', prompt: '继续核对' }],
      preview: '条件', invalidation: { expiresAt: futureIso, boundCommitmentId: first.id },
      status: 'active', expiresAt: futureIso, surfacedAt: nowIso, respondedAt: null, createdAt: nowIso,
    });
    await f.lead.sendHomeMessage({ text: '取消守约' });
    assert.equal(results[1]?.commitment?.status, 'cancelled');
    assert.equal(f.store.proactivity.offer(offerId)?.status, 'withdrawn');
    assert.equal(module!.listActiveState().activeOffers.length, 0);

    // Terminal cancel → 409, missing id → 404.
    await f.lead.sendHomeMessage({ text: '再次取消' });
    assert.equal(errors.at(-1)?.status, 409);
    await f.lead.sendHomeMessage({ text: '缺失编号' });
    assert.equal(errors.at(-1)?.status, 404);
  } finally {
    await f.close();
  }
});

test('C07 host ignore 保留活跃 Offer 并轻收 Tier-1 弹层，不写静音/冷却', async () => {
  const h = await createProactivityHostHarness();
  try {
    h.setModelHandler(async () => ({
      rawText: JSON.stringify({ outcome: 'needs_offer', summary: '两份材料仍然冲突' }),
    }));
    await hostCreateDueCommitment(h);
    await waitUntil(async () => {
      const state = await h.value('proactivityState') as ProactivityActiveState;
      const companion = await h.value('getCompanionState') as { surface: string };
      return state.activeOffers.length === 1 && companion.surface === 'offer';
    }, 'offer surface');
    const offerId = ((await h.value('proactivityState')) as ProactivityActiveState).activeOffers[0]!.id;

    const result = await h.value('proactivityRespondOffer', {
      offerId, action: { kind: 'ignore' },
    }) as { snapshot: ProactivityActiveState; outcome: { kind: string } };
    assert.equal(result.outcome.kind, 'none');
    const stored = result.snapshot.activeOffers.find(item => item.id === offerId);
    assert.equal(stored?.status, 'active');
    assert.equal(stored?.respondedAt, null);
    assert.equal(result.snapshot.activeMutes.length, 0);

    const companion = await h.value('getCompanionState') as {
      surface: string;
      projection: { focusCard: unknown; pendingCount: number; groupedQueue: { offers: Array<{ offerId: string; collapsed: boolean }> } };
    };
    assert.notEqual(companion.surface, 'offer', 'ignore 必须收起 Tier-1 自动弹层');
    assert.equal(companion.projection.focusCard, null);
    assert.equal(companion.projection.pendingCount, 1, 'offer 仍留在队列与徽标中');
    assert.equal(companion.projection.groupedQueue.offers[0]?.offerId, offerId);
    assert.equal(companion.projection.groupedQueue.offers[0]?.collapsed, true);
  } finally {
    await h.cleanup();
  }
});

test('C07 host 复合收敛：ack/聚焦/预览撤回绑定 Offer，Offer 动作同时清除未读交付', async () => {
  const h = await createProactivityHostHarness();
  try {
    // 1) Ack delivery converges unread + bound offer in the returned state.
    const ackCase = await hostSettledTaskWithOffer(h, '确认收敛任务');
    const acked = await h.value('ackCompanionDelivery', { taskId: ackCase.taskId }) as {
      unreadTaskIds?: string[];
      projection: { pendingCount: number; surface: string; groupedQueue: { offers: unknown[]; deliveries: unknown[] } };
    };
    assert.equal(acked.unreadTaskIds?.includes(ackCase.taskId) ?? false, false);
    assert.equal(acked.projection.pendingCount, 0);
    assert.equal(acked.projection.surface, 'idle');
    assert.equal(acked.projection.groupedQueue.offers.length, 0);
    assert.equal(hostOfferStatus(h, ackCase.offer.id), 'withdrawn');

    // 2) Focus/view path converges unread + bound offer.
    const focusCase = await hostSettledTaskWithOffer(h, '视图收敛任务');
    await h.value('setCompanionFocusTask', { taskId: focusCase.taskId });
    const focusedState = await h.value('getCompanionState') as {
      unreadTaskIds?: string[];
      focusedTaskId?: string;
      projection: { pendingCount: number; surface: string };
    };
    assert.equal(focusedState.unreadTaskIds?.includes(focusCase.taskId) ?? false, false);
    assert.equal(focusedState.projection.pendingCount, 0);
    assert.equal(hostOfferStatus(h, focusCase.offer.id), 'withdrawn');
    await h.value('setCompanionFocusTask', { taskId: null });

    // 3) Surface preview path converges as well.
    const previewCase = await hostSettledTaskWithOffer(h, '预览收敛任务');
    const previewed = await h.value('setCompanionSurface', {
      action: 'open_preview', taskId: previewCase.taskId,
    }) as { unreadTaskIds?: string[]; projection: { pendingCount: number; groupedQueue: { offers: unknown[] } } };
    assert.equal(previewed.unreadTaskIds?.includes(previewCase.taskId) ?? false, false);
    assert.equal(previewed.projection.pendingCount, 0);
    assert.equal(previewed.projection.groupedQueue.offers.length, 0);
    assert.equal(hostOfferStatus(h, previewCase.offer.id), 'withdrawn');
    await h.value('setCompanionSurface', { action: 'collapse' });

    // 4) Acting on a merged offer clears both the offer and its unread delivery.
    const actionCase = await hostSettledTaskWithOffer(h, '动作收敛任务');
    const responded = await h.value('proactivityRespondOffer', {
      offerId: actionCase.offer.id, action: { kind: 'dismissOnce' },
    }) as { snapshot: ProactivityActiveState; outcome: { kind: string } };
    assert.equal(responded.snapshot.activeOffers.some(item => item.id === actionCase.offer.id), false);
    assert.equal(hostOfferStatus(h, actionCase.offer.id), 'dismissed');
    const afterAction = await h.value('getCompanionState') as {
      unreadTaskIds?: string[];
      projection: { pendingCount: number; surface: string };
    };
    assert.equal(afterAction.unreadTaskIds?.includes(actionCase.taskId) ?? false, false);
    assert.equal(afterAction.projection.pendingCount, 0);

    // 5) A refined send consumes the Offer server-side without dispatching again.
    const consumeCase = await hostSettledTaskWithOffer(h, '微调收敛任务');
    const consumed = await h.value('proactivityConsumeOffer', {
      offerId: consumeCase.offer.id,
    }) as ProactivityActiveState;
    assert.equal(consumed.activeOffers.some(item => item.id === consumeCase.offer.id), false);
    assert.equal(hostOfferStatus(h, consumeCase.offer.id), 'accepted');
  } finally {
    await h.cleanup();
  }
});
