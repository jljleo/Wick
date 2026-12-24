import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Store, TASK_DATABASE } from '../src/storage/store.ts';
import type { CodexPort } from '../src/codex/codex-port.ts';
import type { IslandProjection } from '../src/electron/island-projector.ts';
import { createProactivityHostHarness, waitUntil } from './proactivity-host-harness.ts';

const input = () => ({ dispatchId: randomUUID(), homeRunId: randomUUID(), projectPath: '/tmp/demo', title: '检查', userRawText: '测试' });
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
async function fixture(profile?: string, interruptedReads = 0) {
  const firstRead = Promise.withResolvers<void>();
  let emit!: (event: unknown) => void;
  let drop!: () => void;
  const calls = { target: '', resumedTurn: 'same', resumedStatus: 'idle', onResume: undefined as (() => void) | undefined, missingHistory: false, failRead: false, failUnsubscribe: false, ids: [] as (string | undefined)[], received: "", lastInput: [] as unknown[], starts: 0, sends: 0, reads: [] as unknown[], decisions: [] as unknown[], abort: false, refuse: false, cancel: undefined as AbortController | undefined };
  const port: CodexPort = {
    async probeEnvironment() { return { version: '0.179.0', loggedIn: true, desktopInstalled: true }; },
    connect(event, disconnected) {
      emit = event;
      drop = disconnected;
      return {
        async startSession() { calls.cancel?.abort(); return { thread: { id: 't'+ ++calls.starts } }; },
        async sendTurn(params) {
          calls.target = params.threadId;
          calls.ids.push(params.clientUserMessageId);
          calls.lastInput = params.input;
          calls.sends++;
          if (calls.abort) { drop(); throw new Error('disconnect'); }
          if (calls.refuse) throw Object.assign(new Error('turn rejected'), { code: -32602 });
          if (params.expectedTurnId) return { turnId: params.expectedTurnId };
          return { turn: { id: calls.sends > 2 ? 'next' : 'same' } };
        },
        async request(method, params) {
          if (method === 'thread/resume') await calls.onResume?.();
          if (method === 'thread/resume' && calls.missingHistory)
            throw Object.assign(new Error('no rollout found for thread id ' + params.threadId), { code: -32600 });
          if (method === 'thread/resume') calls.cancel?.abort();
          if (method === 'thread/unsubscribe' && calls.failUnsubscribe) throw new Error('unsubscribe failed');
          if (method === 'thread/resume') return { thread: { id: params.threadId, status: { type: calls.resumedStatus },
            turns: [{ id: calls.resumedTurn, status: 'completed' }] } };
          if (method === 'thread/read') {
            calls.reads.push(params);
            firstRead.resolve();
            if (calls.failRead) throw new Error('read timeout');
            if (calls.reads.length <= interruptedReads) {
              return { thread: { id: params.threadId, turns: [{ id: 'same', status: 'interrupted', completedAt: null }] } };
            }
          }
          return { thread: { id: params.threadId, turns: [{ id: 'same', status: 'completed', items: calls.received ? [{ type: 'userMessage', clientId: calls.received, content: [{ type: 'text', text: '测试' }] }] : [] }] } };
        },
        rejectRequest(id) { calls.decisions.push([id,'unsupported']); },
        respondApproval(id, result) { calls.decisions.push([id, result]); },
        async close() {},
      };
    },
  };
  const h = await createProactivityHostHarness(() => port, profile);
  if (!profile) await h.value('externalAgentsUpdateSettings', { codex: { enabled: true, consentAcceptedAt: new Date().toISOString() } });
  const sessions = h.hostApp.app.externalSessions;
  return { ...h, sessions, calls, firstRead: firstRead.promise, drop: () => drop(),
    projection: async () => (await h.value('getCompanionState') as { projection: IslandProjection }).projection,
    event: async (method: string, params: unknown, id?: number) => { emit({ method, params, id }); await tick(); },
  };
}

test('同名轮次按会话隔离，等待、重复进度与乱序终态均不调用模型', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await Promise.all([h.sessions.start(input()), h.sessions.start(input())]);
  const status = async () => (await h.sessions.list()).map(s => s.lastKnownStatus);
  const finish = (threadId: string, status: string, id = 'same') => h.event('turn/completed', { threadId, turn: { id, status } });
  for (let i = 0; i < 2; i++) await h.event('thread/status/changed', { threadId: 't2', status: { type: 'active', activeFlags: ['waitingOnUserInput'] } });
  assert.deepEqual(await status(), ['running','waiting_external']);
  assert.equal((await h.projection()).groupedQueue.approvals[0]?.summary, 'Codex 正在等待确认');
  await finish('t1','completed');
  await finish('t1','interrupted');
  await h.event('turn/started', { threadId: 't1', turn: { id: 'same', status: 'inProgress' } });
  await finish('t2','failed');
  assert.deepEqual(await status(), ['completed','failed']);
  await h.sessions.supplement({ ...input(), externalSessionId: (await h.sessions.list()).find(s => s.externalThreadId === 't1')!.externalSessionId });
  await finish('t1','completed');
  await h.event('thread/status/changed', { threadId: 't1', turnId: 'same', status: { type: 'active', activeFlags: ['waitingOnApproval'] } });
  assert.deepEqual(await status(), ['running','failed']);
  await finish('t1','interrupted','next');
  assert.deepEqual(await status(), ['interrupted','failed']);
  assert.equal(h.modelCalls.length, 0);
});

async function approval(h: Awaited<ReturnType<typeof fixture>>, id: number) {
  await h.event('item/commandExecution/requestApproval', {
    threadId: 't1', turnId: 'same', itemId: 'item'+id, command: 'ls '+id,
  }, id);
  return (await h.projection()).groupedQueue.approvals.at(-1)!.interventionKey;
}

test('托管审批锁定 FIFO，严格 IPC 单次响应，断连撤销', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  const first = await approval(h, 1);
  const second = await approval(h, 2);
  await h.event("thread/status/changed", { threadId: "t1", status: { type: "active", activeFlags: [] } });
  assert.partialDeepStrictEqual(await h.projection(), { focusCard: { interventionKey: first, summary: 'ls 1' }, overflowCount: 1 });
  const yes = { interventionKey: first, approved: true };
  assert.partialDeepStrictEqual(await h.call('externalSessionsRespondApproval', { ...yes, extra: 1 }), { ok: false });
  await h.value('externalSessionsRespondApproval', yes);
  assert.partialDeepStrictEqual(await h.call('externalSessionsRespondApproval', yes), { error: { code: 'WICK_409' } });
  await h.value('externalSessionsRespondApproval', { interventionKey: second, approved: false });
  const stale = await approval(h, 3);
  h.drop();
  assert.deepEqual((await h.projection()).groupedQueue.approvals, []);
  assert.partialDeepStrictEqual(await h.call('externalSessionsRespondApproval', { ...yes, interventionKey: stale }), { error: { code: 'WICK_409' } });
  assert.deepEqual(h.calls.decisions, [[1,{ decision: 'accept' }],[2,{ decision: 'decline' }]]);
});

test('同库重启仅 thread/read，断连的初次与补充回执均不重发，旧审批失效', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const first = await h.sessions.start(input());
  h.calls.abort = true;
  assert.equal((await h.sessions.supplement({ ...input(), externalSessionId: first.externalSessionId })).receiptState, 'unknown');
  assert.equal((await h.sessions.start(input())).receiptState, 'unknown');
  h.calls.abort = false;
  await h.sessions.start(input());
  await h.event('item/fileChange/requestApproval', { threadId: 't3', turnId: 'next', itemId: 'edit', reason: '修复' }, 9);
  const interventionKey = (await h.projection()).groupedQueue.approvals[0]!.interventionKey;
  await h.hostApp.shutdown();
  const restart = await fixture(h.profile);
  t.after(restart.cleanup);
  await waitUntil(() => restart.calls.reads.length === 3, '只读对账');
  assert.equal(restart.calls.reads.length, 3);
  assert.equal(restart.calls.starts, 0);
  assert.equal(restart.calls.sends, 0);
  assert.deepEqual((await restart.sessions.list()).flatMap(s => s.dispatches.map(d => d.receiptState)), ['completed','unknown','unknown','running']);
  assert.deepEqual((await restart.projection()).groupedQueue.approvals, []);
  assert.partialDeepStrictEqual(await restart.call('externalSessionsRespondApproval', { interventionKey, approved: true }), { error: { code: 'WICK_409' } });
  assert.deepEqual(h.calls.decisions, []);
});

test('已决断请求重复到达不复活，服务端撤回与不可代理输入均不能放行', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  const key = await approval(h, 7);
  assert.equal(await approval(h, 7), key);
  await h.value('externalSessionsRespondApproval', { interventionKey: key, approved: false });
  const params = { threadId: 't1', turnId: 'same', itemId: 'item7', command: 'ls 7' };
  await h.event('item/commandExecution/requestApproval', params, 7);
  assert.deepEqual((await h.projection()).groupedQueue.approvals, []);
  const stale = await approval(h, 8);
  await h.event('serverRequest/resolved', { threadId: 't1', requestId: 8 });
  assert.partialDeepStrictEqual(await h.call('externalSessionsRespondApproval', { interventionKey: stale, approved: true }),
    { error: { code: 'WICK_409' } });
  await h.event('item/tool/requestUserInput', { ...params, isBlocking: true }, 9);
  assert.deepEqual((await h.projection()).groupedQueue.approvals, []);
  assert.partialDeepStrictEqual(await h.call('externalSessionsRespondApproval', { interventionKey: stale, approved: true }),
    { error: { code: 'WICK_409' } });
  await h.event('serverRequest/resolved', { threadId: 't1', requestId: 9 });
  assert.deepEqual((await h.projection()).groupedQueue.approvals, []);
  assert.deepEqual(h.calls.decisions, [[7, { decision: 'decline' }],[9,{answers:{}}]]);
});

test('无文件范围时仅允许拒绝，不能盲批', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  await h.event('item/fileChange/requestApproval', { threadId: 't1', turnId: 'same', itemId: 'x' }, 7);
  const card = (await h.projection()).groupedQueue.approvals[0]!;
  assert.equal(card.external, 'waiting');
  await assert.rejects(h.sessions.respondApproval(card.interventionKey, true));
});

test('等待建会话或恢复期间取消，零投递', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  h.calls.cancel = new AbortController();
  await assert.rejects(h.sessions.start({ ...input(), signal: h.calls.cancel.signal }), { name: 'AbortError' });
  assert.equal(h.calls.sends, 0);
  h.calls.cancel = undefined;
  const { externalSessionId } = await h.sessions.start(input());
  await h.event('turn/completed', { threadId: 't2', turn: { id: 'same', status: 'completed' } });
  h.calls.cancel = new AbortController();
  await assert.rejects(h.sessions.supplement({ ...input(), externalSessionId, signal: h.calls.cancel.signal }), { name: 'AbortError' });
  assert.equal(h.calls.sends, 1);
});

test('重启看到尚无结束时间的 interrupted 时只读复核原轮次，不误判终止或重发', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  await h.hostApp.shutdown();
  const restart = await fixture(h.profile, 1);
  t.after(restart.cleanup);
  await waitUntil(() => restart.calls.reads.length > 0, '首次对账');
  assert.equal((await restart.sessions.list())[0]?.lastKnownStatus, 'running');
  await waitUntil(() => restart.calls.reads.length === 2, '读取原生终态');
  assert.equal((await restart.sessions.list())[0]?.lastKnownStatus, 'completed');
  assert.equal(restart.calls.starts + restart.calls.sends, 0);
});

test('恢复期间补充未投递且不入队，原轮结束后可以明确重试', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input());
  await h.hostApp.shutdown();
  const restart = await fixture(h.profile, 1);
  t.after(restart.cleanup);
  await waitUntil(() => restart.calls.reads.length > 0);
  const supplement = { ...input(), externalSessionId };
  await assert.rejects(restart.sessions.supplement(supplement), /未投递/);
  assert.equal(restart.calls.sends, 0);
  assert.equal((await restart.sessions.list())[0]?.dispatches.length, 1);
  await waitUntil(async () => (await restart.sessions.list())[0]?.lastKnownStatus === 'completed');
  assert.equal(restart.calls.sends, 0);
  assert.equal((await restart.sessions.supplement(supplement)).receiptState, 'running');
  assert.equal(restart.calls.sends, 1);
});

test('恢复最多退避 15 次，每次只读原轮，耗尽不重发也不猜测终态', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  await h.hostApp.shutdown();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const restart = await fixture(h.profile, Infinity);
  t.after(restart.cleanup);
  await restart.firstRead;
  await tick();
  let reads = 1;
  for (const ms of [1000,2000,4000,8000,16000,...Array(10).fill(30000)]) {
    t.mock.timers.tick(ms - 1);
    await tick();
    assert.equal(restart.calls.reads.length, reads);
    t.mock.timers.tick(1);
    await tick();
    assert.equal(restart.calls.reads.length, ++reads);
  }
  t.mock.timers.tick(60000);
  await tick();
  t.mock.timers.reset();
  assert.equal(restart.calls.reads.length, 16);
  assert.equal(restart.calls.starts + restart.calls.sends, 0);
  assert.equal((await restart.sessions.list())[0]?.activeTurnId, 'same');
});

test('断联自动重连，仅按原生用户消息 clientId 核对已送达，零重发', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const original = input();
  h.calls.abort = true;
  h.calls.received = original.dispatchId;
  assert.equal((await h.sessions.start(original)).receiptState, 'unknown');
  await waitUntil(async () => (await h.sessions.list())[0]?.lastKnownStatus === 'completed');
  const [d] = (await h.sessions.list())[0]!.dispatches;
  assert.partialDeepStrictEqual(d, { externalTurnId: 'same', receiptState: 'completed' });
  assert.deepEqual(h.calls.ids, [original.dispatchId]);
});

test('已经收到执行回执后空闲断连，按原线程只读同步终态，不等待下次启动', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  h.drop();
  await waitUntil(async () => (await h.sessions.list())[0]?.lastKnownStatus === 'completed', '托管进程退出后自动同步');
  assert.deepEqual(h.calls.reads, [{ threadId: 't1', includeTurns: true }]);
  assert.equal(h.calls.sends, 1);
  assert.equal((await h.sessions.list())[0]?.canOpenNative, true);
});

test('断连核对失败时不假称仍在执行，用户查进度时能再次只读核对', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  h.calls.failRead = true;
  h.drop();
  await waitUntil(async () => (await h.sessions.list())[0]?.lastKnownStatus === 'unreachable', '明确当前不可达');
  await waitUntil(() => h.calls.reads.length > 0);
  assert.equal((await h.sessions.list())[0]?.canOpenNative, false);
  assert.partialDeepStrictEqual((await h.projection()).externalReceipts, [{ unreachable: true }]);
  h.calls.failRead = false;
  const lead = h.hostApp.app.lead!;
  lead.ensureHome();
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({ kind: 'external_session', externalAction: 'status' })) }));
  const result = await lead.sendHomeMessage({ text: 'Codex 的任务完成了吗' });
  assert.equal(JSON.parse(result.run.result!).sessions[0].lastKnownStatus, 'completed');
  assert.equal(h.calls.sends, 1);
  assert.equal(h.calls.starts, 1);
});

test('同文不证明送达，人工重投仅发送原话，重复点击和伪造载荷均拒绝', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  h.calls.abort = true;
  h.calls.received = randomUUID();
  const original = input();
  const { externalSessionId, dispatchId } = await h.sessions.start(original);
  await waitUntil(() => h.calls.reads.length > 0);
  assert.equal(h.calls.sends, 1);
  const retry = { externalSessionId, dispatchId, receiptState: 'unknown' };
  assert.partialDeepStrictEqual(await h.call('externalSessionsRetry', { ...retry, userRawText: '伪造' }), { ok: false });
  h.calls.abort = false;
  const replies = await Promise.all([h.call('externalSessionsRetry', retry), h.call('externalSessionsRetry', retry)]);
  assert.equal(replies.filter(r => r.ok).length, 1);
  assert.equal(h.calls.sends, 2);
  assert.notEqual(h.calls.ids[1], dispatchId);
  assert.deepEqual(h.calls.lastInput, [{ type: 'text', text: original.userRawText, text_elements: [] }]);
  assert.equal((await h.sessions.list())[0]!.dispatches[0]!.receiptState, 'unknown');
});

test('点击重投前核对到迟到的原生记录，撤销这次重投', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  h.calls.abort = true;
  const { dispatchId, externalSessionId } = await h.sessions.start(input());
  await h.firstRead;
  h.calls.received = dispatchId;
  h.calls.abort = false;
  const result = await h.call('externalSessionsRetry', { externalSessionId, dispatchId, receiptState: 'unknown' });
  assert.partialDeepStrictEqual(result, { error: { code: 'WICK_409' } });
  assert.equal(h.calls.sends, 1);
  assert.equal((await h.sessions.list())[0]!.dispatches[0]!.receiptState, 'completed');
});

const scene = [
  { type: 'text' as const, text: '测试', text_elements: [] as [] },
  { type: 'text' as const, text: '窗口：原始页面；附件：/demo/a.txt', text_elements: [] as [] },
  { type: 'image' as const, url: 'data:image/png;base64,QUJD' },
];

test('断联后重投保留原始现场，双窗只见可用标记，二次断联仍可重投，受理后释放', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  h.calls.abort = true;
  const { externalSessionId, dispatchId } = await h.sessions.start({ ...input(), input: scene });
  const retry = { externalSessionId, dispatchId, receiptState: 'unknown', withContext: true };
  const list = await h.sessions.list();
  assert.partialDeepStrictEqual(list[0]!.dispatches[0]!, { withContext: true });
  assert.partialDeepStrictEqual((await h.projection()).externalReceipts![0]!, { withContext: true });
  assert.doesNotMatch(JSON.stringify([list, await h.projection()]), /QUJD|原始页面/);
  assert.equal(await h.value('externalSessionsRetry', retry), 'unknown');
  assert.deepEqual(h.calls.lastInput, scene);
  const [, next] = (await h.sessions.list())[0]!.dispatches;
  h.calls.abort = false;
  assert.equal(await h.value('externalSessionsRetry', { ...retry, dispatchId: next!.dispatchId }), 'running');
  assert.deepEqual(h.calls.lastInput, scene);
  assert.doesNotMatch(JSON.stringify(await h.sessions.list()), /withContext|QUJD/);
});

test('重启丢弃现场，旧确认不可静默降级，用户可明确选择仅发原话', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  h.calls.abort = true;
  const { externalSessionId, dispatchId } = await h.sessions.start({ ...input(), input: scene });
  await h.hostApp.shutdown();
  const restart = await fixture(h.profile);
  t.after(restart.cleanup);
  const retry = { externalSessionId, dispatchId, receiptState: 'unknown' };
  assert.doesNotMatch(JSON.stringify(await restart.sessions.list()), /withContext|QUJD/);
  assert.partialDeepStrictEqual(await restart.call('externalSessionsRetry', { ...retry, withContext: true }), { error: { code: 'WICK_409' } });
  assert.equal(restart.calls.sends, 0);
  assert.equal(await restart.value('externalSessionsRetry', retry), 'running');
  assert.deepEqual(restart.calls.lastInput, [scene[0]]);
});

test('停止跟进仅释放对应现场，主动撤销连接释放其余现场', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  h.calls.abort = true;
  const a = await h.sessions.start({ ...input(), input: scene });
  await h.sessions.start({ ...input(), input: scene });
  const flags = async () => (await h.sessions.list()).map(s => s.dispatches[0]?.withContext);
  assert.deepEqual(await flags(), [true, true]);
  await h.sessions.setFollow(a.externalSessionId, 'stopped');
  assert.deepEqual(await flags(), [undefined, true]);
  await h.value('externalAgentsUpdateSettings', { codex: { enabled: false } });
  await h.value('externalAgentsUpdateSettings', { codex: { enabled: true, consentAcceptedAt: new Date().toISOString() } });
  assert.deepEqual(await flags(), [undefined, undefined]);
});

test('初次投递丢失且原生历史未建立，仅在确认后新建线程，保留旧回执且禁止重复操作', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  h.calls.abort = true;
  const { externalSessionId, dispatchId } = await h.sessions.start({ ...input(), input: scene });
  h.calls.abort = false;
  h.calls.missingHistory = true;
  const retry = { externalSessionId, dispatchId, receiptState: 'unknown', withContext: true };
  assert.equal(h.calls.starts, 1);
  assert.equal(await h.value('externalSessionsRetry', retry), 'running');
  assert.deepEqual(h.calls.lastInput, scene);
  const [old, next] = await h.sessions.list();
  assert.equal(old!.dispatches[0]!.receiptState, 'unknown');
  assert.equal(old!.followState, 'stopped', '被新线程替代的旧死会话必须停跟进，避免后续项目消歧冲突');
  assert.equal(next!.externalThreadId, 't2');
  assert.equal(next!.followState, 'following');
  assert.equal(next!.projectPath, old!.projectPath);
  assert.partialDeepStrictEqual(await h.call('externalSessionsRetry', retry), { error: { code: 'WICK_409' } });
  assert.equal(h.calls.starts, 2);
  assert.equal(h.calls.sends, 2);
});

test('现场从首次投递起保留五分钟，重投不续期，过期双窗同步且仅可明确重投文字', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.now() });
  h.calls.abort = true;
  const { externalSessionId, dispatchId } = await h.sessions.start({ ...input(), input: scene });
  t.mock.timers.tick(240_000);
  const retry = { externalSessionId, dispatchId, receiptState: 'unknown', withContext: true };
  assert.equal(await h.value('externalSessionsRetry', retry), 'unknown');
  const current = (await h.sessions.list())[0]!.dispatches.at(-1)!;
  retry.dispatchId = current.dispatchId;
  t.mock.timers.tick(59_999);
  assert.equal((await h.sessions.list())[0]!.dispatches.at(-1)!.withContext, true);
  assert.equal((await h.projection()).externalReceipts![0]!.withContext, true);
  t.mock.timers.tick(1);
  assert.equal((await h.sessions.list())[0]!.dispatches.at(-1)!.withContext, undefined);
  assert.equal((await h.projection()).externalReceipts![0]!.withContext, undefined);
  h.calls.abort = false;
  assert.partialDeepStrictEqual(await h.call('externalSessionsRetry', retry), { error: { code: 'WICK_409' } });
  assert.equal(h.calls.sends, 2);
  assert.equal(await h.value('externalSessionsRetry', { ...retry, withContext: undefined }), 'running');
  assert.deepEqual(h.calls.lastInput, [scene[0]]);
});

test('恢复原会话期间过期，即使定时器尚未执行也不能发送旧现场', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const now = Date.now();
  t.mock.timers.enable({ apis: ['Date'], now });
  h.calls.abort = true;
  const { externalSessionId, dispatchId } = await h.sessions.start({ ...input(), input: scene });
  h.calls.abort = false;
  h.calls.onResume = () => t.mock.timers.setTime(now + 300_000);
  const retry = { externalSessionId, dispatchId, receiptState: 'unknown', withContext: true };
  assert.partialDeepStrictEqual(await h.call('externalSessionsRetry', retry), { error: { code: 'WICK_409' } });
  assert.equal(h.calls.sends, 1);
  assert.equal((await h.sessions.list())[0]!.dispatches.length, 1);
});

test('当前轮接受补充不会替用户解除等待确认', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input());
  const flags = (activeFlags: string[]) => h.event('thread/status/changed', { threadId: 't1', status: { type: 'active', activeFlags } });
  await flags(['waitingOnUserInput']);
  assert.equal((await h.sessions.supplement({ ...input(), externalSessionId })).receiptState, 'running');
  assert.equal((await h.sessions.list())[0]?.lastKnownStatus, 'waiting_external');
  await flags([]);
  assert.equal((await h.sessions.list())[0]?.lastKnownStatus, 'running');
});

test('按原请求授权本轮权限，提问逐题校验，未知范围不能放行', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  const base = { threadId: 't1', turnId: 'same', itemId: 'tool' };
  const cards = async () => (await h.projection()).groupedQueue.approvals;
  const permissions = { network: { enabled: true }, fileSystem: { read:['/tmp/demo'], entries: [{ path: { type:'path', path:'/tmp/demo' }, access:'read' }] } };
  await h.event('item/permissions/requestApproval', { ...base, permissions }, 12);
  const [p] = await cards();
  assert.match(p!.summary, /网络/);
  assert.match(p!.summary, /读取.*\/tmp\/demo/);
  assert.equal(p!.summary.split('读取 /tmp/demo').length, 2, '兼容字段和 entries 不应重复展示同一授权');
  await h.value('externalSessionsRespondApproval', {interventionKey:p!.interventionKey, approved:true});
  await h.event('item/permissions/requestApproval', { ...base, permissions:{...permissions, future:true} }, 13);
  const [unknown] = await cards();
  assert.equal(unknown!.external,'waiting');
  await assert.rejects(h.sessions.respondApproval(unknown!.interventionKey,true));
  await h.sessions.respondApproval(unknown!.interventionKey,false);
  const questions = [{id:'a',header:'方案',question:'怎么提示？',options:[{label:'气泡',description:'短暂显示'}]},
    {id:'b',header:'说明',question:'显示多久？',isOther:true}];
  await h.event('item/tool/requestUserInput',{...base,isBlocking:true,questions},14);
  const [q] = await cards();
  assert.equal(q!.external,'input');
  assert.equal(q!.questions?.[0]?.question,'怎么提示？');
  const interventionKey=q!.interventionKey;
  for(const answers of [['气泡'],['气泡',' '],['乱填','三秒']]) {
    assert.partialDeepStrictEqual(await h.call('externalSessionsRespondApproval',{interventionKey,answers}),{ok:false});
  }
  await h.value('externalSessionsRespondApproval',{interventionKey,answers:['气泡','三秒']});
  assert.deepEqual(h.calls.decisions,[[12,{permissions,scope:'turn'}],[13,{permissions:{},scope:'turn'}],
    [14,{answers:{a:{answers:['气泡']},b:{answers:['三秒']}}}]]);
  await h.event('item/tool/requestUserInput',{...base,isBlocking:true,questions:[{...questions[0],isSecret:true}]},15);
  assert.deepEqual(await cards(),[]);
  assert.deepEqual(h.calls.decisions.at(-1),[15,{answers:{}}]);
});

test('文件变更与本轮同一 item 绑定，缺失范围可拒绝，不能批准', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  const base={threadId:'t1',turnId:'same',itemId:'edit'};
  await h.event('item/started',{threadId:'t1',turnId:'same',item:{type:'fileChange',id:'edit',changes:[
    {path:'/tmp/demo/a.ts',kind:{type:'update',move_path:'/tmp/demo/b.ts'},diff:'@@'}]}});
  await h.event('item/fileChange/requestApproval',base,16);
  await h.event('item/fileChange/requestApproval',{...base,itemId:'different'},17);
  const [edit,unknown]=(await h.projection()).groupedQueue.approvals;
  assert.match(edit!.summary,/a.ts.*b.ts/);
  assert.equal(unknown!.external,'waiting');
  await h.sessions.respondApproval(edit!.interventionKey,true);
  await h.sessions.respondApproval(unknown!.interventionKey,false);
  assert.deepEqual(h.calls.decisions,[[16,{decision:'accept'}],[17,{decision:'decline'}]]);
});

test('MCP 表单可拒绝，文件范围变化作废旧键，未知阻塞请求不可批准', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  const params={threadId:'t1',turnId:'same',itemId:'file'};
  await h.event('mcpServer/elicitation/request',{...params,serverName:'demo',mode:'form',message:'确认？',requestedSchema:{type:'object',properties:{}}},41);
  const [mcp]=h.sessions.pending();
  assert.equal(mcp?.external,'approval');
  await h.sessions.respondApproval(mcp.interventionKey,false);
  assert.deepEqual(h.calls.decisions,[[41,{action:'decline'}]]);
  await h.event('item/fileChange/requestApproval',params,42);
  const key=h.sessions.pending()[0]!.interventionKey;
  await h.event('item/fileChange/patchUpdated',{...params,changes:[{path:'/tmp/a.ts',kind:{type:'delete'}}]});
  assert.match(h.sessions.pending()[0]!.summary,/删除.*a.ts/);
  await assert.rejects(h.sessions.respondApproval(key,true));
  await h.event('future/requestApproval',params,43);
  assert.equal(h.sessions.pending().length,1);
  assert.deepEqual(h.calls.decisions.at(-1),[43,'unsupported']);
});

test('MCP 只提交用户批准的单次选项，不支持的表单、URL 与敏感问题独立收尾', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  const base = { threadId:'t1', turnId:'same', serverName:'demo', mode:'form', message:'读取日程？' };
  const ask = (id:number, extra:object) => h.event('mcpServer/elicitation/request',{...base,...extra},id);
  await ask(51,{requestedSchema:{type:'object',properties:{decision:{type:'string',enum:['always','once']}},required:['decision']}});
  const [card]=h.sessions.pending();
  assert.equal(card?.external,'approval');
  assert.match(card.summary,/demo.*读取日程/);
  await h.sessions.respondApproval(card.interventionKey,true);
  await assert.rejects(h.sessions.respondApproval(card.interventionKey,true));
  await ask(52,{mode:'url',url:'https://example.org'});
  await ask(53,{requestedSchema:{type:'object',properties:{password:{type:'string'}},required:['password']}});
  await ask(54,{turnId:null,requestedSchema:{type:'object',properties:{}}});
  await h.event('item/tool/requestUserInput',{...base,itemId:'ask',isBlocking:true,questions:[{id:'x',isSecret:true,question:'密码'}]},55);
  assert.deepEqual(h.calls.decisions,[[51,{action:'accept',content:{decision:'once'}}],[52,{action:'cancel'}],
    [53,{action:'cancel'}],[54,{action:'cancel'}],[55,{answers:{}}]]);
  assert.deepEqual(h.sessions.pending(),[]);
  assert.equal((await h.sessions.list())[0]?.activeTurnId,'same');
});

test('老版请求按会话归属和本次决定回复，不代批未知请求',async t=>{
  const h=await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  const params={conversationId:'t1',callId:'old'};
  await h.event('execCommandApproval',{...params,command:['git','status'],cwd:'/tmp/demo'},61);
  await h.event('applyPatchApproval',{...params,fileChanges:{'/tmp/demo/a':{type:'add',content:'test'}}},62);
  const [exec,patch]=h.sessions.pending();
  assert.match(exec!.summary,/git status/);
  assert.match(patch!.summary,/新增.*demo\/a/);
  await h.sessions.respondApproval(exec!.interventionKey,true);
  await h.sessions.respondApproval(patch!.interventionKey,false);
  assert.deepEqual(h.calls.decisions,[[61,{decision:'approved'}],[62,{decision:{denied:{rejection:'用户拒绝本次请求'}}}]]);
  assert.equal(h.calls.sends,1);
});

test('持续授权只使用当前请求的原生选项，不能伪造、扩权或重放', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  const base = { threadId:'t1', turnId:'same', itemId:'tool' };
  const command = 'item/commandExecution/requestApproval';
  const prefix = ['npm','test'];
  const rule = { acceptWithExecpolicyAmendment:{execpolicy_amendment:prefix} };
  await h.event(command, {...base,command:'npm test -- foo',proposedExecpolicyAmendment:prefix,availableDecisions:['accept',rule,'cancel']}, 71);
  const [card] = (await h.projection()).groupedQueue.approvals;
  assert.match(card!.persistentGrant!, /\["npm","test"\]/);
  assert.equal(card!.sessionGrant, undefined);
  const key = {interventionKey:card!.interventionKey};
  const ipc = 'externalSessionsRespondApproval';
  assert.partialDeepStrictEqual(await h.call(ipc,{...key,grant:'persistent',prefix:['npm']}),{ok:false});
  assert.partialDeepStrictEqual(await h.call(ipc,{...key,grant:'session'}),{error:{code:'WICK_409'}});
  await h.value(ipc,{...key,grant:'persistent'});
  assert.partialDeepStrictEqual(await h.call(ipc,{...key,grant:'persistent'}),{error:{code:'WICK_409'}});
  await h.event(command,{...base,command:'npm test',proposedExecpolicyAmendment:['npm'],availableDecisions:['accept','acceptForSession',rule]},72);
  const [next] = h.sessions.pending();
  assert.equal(next!.persistentGrant,undefined);
  await h.sessions.respondApproval(next!.interventionKey,'session');
  const net = {host:'example.org',action:'allow'};
  await h.event(command,{...base,networkApprovalContext:{host:net.host,protocol:'https'},proposedNetworkPolicyAmendments:[{...net,action:'deny'},net]},73);
  await h.sessions.respondApproval(h.sessions.pending()[0]!.interventionKey,'persistent');
  const permissions = {fileSystem:{write:['/tmp/a']}};
  await h.event('item/permissions/requestApproval',{...base,permissions},74);
  await h.sessions.respondApproval(h.sessions.pending()[0]!.interventionKey,'session');
  await h.event('item/fileChange/requestApproval',base,75);
  const waiting = h.sessions.pending()[0]!;
  assert.equal(waiting.sessionGrant,undefined);
  await assert.rejects(h.sessions.respondApproval(waiting.interventionKey,'session'));
  await h.event('item/fileChange/patchUpdated',{...base,changes:[{path:'/tmp/a',kind:{type:'add'}}]});
  await assert.rejects(h.sessions.respondApproval(waiting.interventionKey,'session'));
  await h.sessions.respondApproval(h.sessions.pending()[0]!.interventionKey,'session');
  await h.event('mcpServer/elicitation/request',{...base,serverName:'日历',message:'读取日程',mode:'form',
    requestedSchema:{type:'object',properties:{decision:{type:'string',enum:['once','allow_session','always']}}}},76);
  await h.sessions.respondApproval(h.sessions.pending()[0]!.interventionKey,'session');
  assert.deepEqual(h.calls.decisions,[
    [71,{decision:rule}],[72,{decision:'acceptForSession'}],
    [73,{decision:{applyNetworkPolicyAmendment:{network_policy_amendment:net}}}],
    [74,{permissions,scope:'session'}],[75,{decision:'acceptForSession'}],
    [76,{action:'accept',content:{decision:'allow_session'}}],
  ]);
});

test('持续授权拒绝不匹配的主机、隐含附加权限和禁用持久化的服务', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  const base = {threadId:'t1',turnId:'same',itemId:'tool'};
  await h.event('item/commandExecution/requestApproval',{...base,networkApprovalContext:{host:'a.test',protocol:'https'},
    proposedNetworkPolicyAmendments:[{host:'a.test',action:'deny'},{host:'b.test',action:'allow'}]},81);
  await h.event('item/commandExecution/requestApproval',{...base,command:'npm test',
    additionalPermissions:{network:{enabled:true}},proposedExecpolicyAmendment:['npm']},82);
  await h.event('mcpServer/elicitation/request',{...base,serverName:'日历',mode:'form',message:'读取日程',
    _meta:{allowPersistentApproval:false},requestedSchema:{type:'object',properties:{decision:{type:'string',enum:['once','always']}}}},83);
  const cards = h.sessions.pending();
  assert.equal(cards.length,3);
  for (const card of cards) {
    assert.equal(card.persistentGrant,undefined);
    await assert.rejects(h.sessions.respondApproval(card.interventionKey,'persistent'));
  }
  assert.equal(cards[1]!.sessionGrant,undefined);
  assert.match(cards[1]!.summary, /允许网络访问/, '附加权限必须明示在审批摘要中，不得静默授权');
  assert.deepEqual(h.calls.decisions,[]);

  // 不可识别的 additionalPermissions 必须 fail-closed（降为 waiting，拒绝批准）。
  await h.event('item/commandExecution/requestApproval',{...base,command:'npm test',
    additionalPermissions:{unknownCap:true}},85);
  const opaque = h.sessions.pending().at(-1)!;
  assert.equal(opaque.external, 'waiting');
  await assert.rejects(h.sessions.respondApproval(opaque.interventionKey, true));
  await h.sessions.respondApproval(opaque.interventionKey, false);
  assert.deepEqual(h.calls.decisions.at(-1), [85, { decision: 'decline' }]);

  await h.event('execCommandApproval',{conversationId:'t1',callId:'old',command:['pwd'],cwd:'/tmp'},84);
  await h.sessions.respondApproval(h.sessions.pending().at(-1)!.interventionKey,'session');
  assert.deepEqual(h.calls.decisions.at(-1),[84,{decision:'approved_for_session'}]);

  // answers 载荷必须受长度和条数上限约束。
  const oversized = await h.call('externalSessionsRespondApproval', {
    interventionKey: crypto.randomUUID(),
    answers: ['x'.repeat(20001)],
  });
  assert.equal(oversized.ok, false);
});

test('已结束轮次的 appended_current_turn 追问在恢复时不卡死为 running，且 retry 核对失败不盲目重发', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const first = await h.sessions.start(input());
  h.calls.abort = true;
  const sup = await h.sessions.supplement({ ...input(), userRawText: '确认移动端测试', externalSessionId: first.externalSessionId });
  assert.equal(sup.deliveryMode, 'appended_current_turn');
  assert.equal(sup.receiptState, 'unknown');

  // 预重投核对 thread/read 超时失败时，retry 必须 fail-closed 不盲目重发。
  h.calls.abort = false;
  h.calls.failRead = true;
  const sendsBefore = h.calls.sends;
  await assert.rejects(h.sessions.retry({
    externalSessionId: first.externalSessionId,
    dispatchId: sup.dispatchId,
    receiptState: 'unknown',
  }), /read timeout/);
  assert.equal(h.calls.sends, sendsBefore, 'thread/read 失败时不得盲目重投');

  // 先正常恢复结束原轮次（此时原生历史暂未出现追问），随后迟到记录出现再恢复。
  h.calls.failRead = false;
  await h.sessions.recover('t1', true);
  let session = (await h.sessions.list())[0]!;
  assert.equal(session.activeTurnId, null);
  const prior = session.dispatches[0]!.verification!;
  assert.deepEqual(prior.requirements, ['测试']);
  await h.sessions.acknowledge(first.externalSessionId, 'same');
  h.calls.received = sup.dispatchId;
  await h.sessions.recover('t1', true);
  session = (await h.sessions.list())[0]!;
  const recoveredSup = session.dispatches.find(d => d.dispatchId === sup.dispatchId)!;
  assert.equal(recoveredSup.receiptState, 'completed', '已结束轮次的追问不得永久卡在 running');
  assert.equal(session.canOpenNative, true);
  const updated = session.dispatches[0]!.verification!;
  assert.deepEqual(updated.requirements, ['测试', '确认移动端测试']);
  assert.ok(updated.unverifiedGaps.includes('移动端验证记录'));
  assert.equal(updated.read, false);
  assert.equal(h.calls.sends, sendsBefore);
  await h.sessions.recover('t1', true);
  assert.deepEqual((await h.sessions.list())[0]!.dispatches[0]!.verification, updated);
});

test('恢复时结束已拥有的轮次会释放订阅，随后可打开原会话', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input());
  await h.sessions.recover('t1', true);
  const session = (await h.sessions.list())[0]!;
  assert.equal(session.activeTurnId, null);
  assert.equal(session.dispatches[0]!.receiptState, 'completed');
  assert.equal(session.canOpenNative, true);
  assert.equal((await h.sessions.openNative(externalSessionId)).target, 'manual_command');
});

test('退订失败时 turn/completed 仍刷新投影', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  h.calls.failUnsubscribe = true;
  const stopped = await h.sessions.start(input());
  await h.sessions.setFollow(stopped.externalSessionId, 'stopped');
  let before = h.pushed.length;
  await h.event('turn/completed', { threadId: 't1', turn: { id: 'same', status: 'completed' } });
  assert.ok(h.pushed.length > before, '停止跟进分支退订失败仍须刷新投影');
  await h.sessions.start(input());
  before = h.pushed.length;
  await h.event('turn/completed', { threadId: 't2', turn: { id: 'same', status: 'completed' } });
  await waitUntil(() => h.pushed.length > before, '正常分支退订失败仍须刷新投影');
});

test('轮次中途停止跟进时自动拒绝后续阻塞审批，并在 turn/completed 后清理 SQLite activeTurnId', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const first = await h.sessions.start(input());
  await h.sessions.setFollow(first.externalSessionId, 'stopped');
  await h.event('item/commandExecution/requestApproval', {
    threadId: 't1', turnId: 'same', itemId: 'tool', command: 'rm -rf /tmp/x',
  }, 91);
  assert.deepEqual(h.calls.decisions.at(-1), [91, { decision: 'decline' }], '已停止跟进的会话必须自动拒绝后续阻塞审批');
  await h.event('turn/completed', { threadId: 't1', turn: { id: 'same', status: 'completed' } });
  await h.sessions.setFollow(first.externalSessionId, 'following');
  const session = (await h.sessions.list())[0]!;
  assert.equal(session.activeTurnId, null, '停止期间结束的轮次必须清掉 SQLite activeTurnId');
  assert.equal(session.dispatches[0]!.receiptState, 'completed', '停止期间结束的轮次必须结算原回执');
  assert.equal(session.canOpenNative, true);
});

test('文件变更授权明确标记 Codex 申请的目录范围，保留完整路径', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  await h.event('item/fileChange/requestApproval', {
    threadId: 't1', turnId: 'same', itemId: 'edit', grantRoot: '/tmp/demo/frontend', reason: '修复登录',
  }, 41);
  const card = (await h.projection()).groupedQueue.approvals[0]!;
  assert.match(card.summary, /授权目录.*\/tmp\/demo\/frontend/);
  assert.match(card.summary, /修复登录/);
  assert.match(String(card.sessionGrant), /会话/);
  assert.deepEqual(h.calls.decisions, []);
});

test('卡片补充只向指定原轮发送一次纯文字，拒绝越权参数、跨会话、旧卡片和审批中发送', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const first = await h.sessions.start(input());
  const other = await h.sessions.start(input());
  const message = { externalSessionId: first.externalSessionId, sourceDispatchId: first.dispatchId, action: 'message', text: '检查第二个按钮' };
  const send = (patch = {}) => h.call('externalSessionsContinue', { ...message, ...patch });
  for (const patch of [{ action: 'verify_mobile' }, { text: '  ' }, { text: 'a'.repeat(20001) }, { action: 'retry' },
    { input: [] }, { withContext: true }, { homeRunId: randomUUID() }, { sourceDispatchId: 'bad' }]) {
    assert.partialDeepStrictEqual(await send(patch), { error: { code: 'INVALID_INPUT' } });
  }
  assert.partialDeepStrictEqual(await send({ sourceDispatchId: other.dispatchId }), { error: { code: 'WICK_409' } });
  const key = await approval(h, 8);
  assert.partialDeepStrictEqual(await send(), { error: { code: 'WICK_409' } });
  assert.deepEqual(h.calls.decisions, []);
  await h.value('externalSessionsRespondApproval', { interventionKey: key, approved: false });
  const replies = await Promise.all([send(), send()]);
  assert.deepEqual(replies.filter(r => r.ok), [{ ok: true, value: { deliveryMode: 'appended_current_turn', receiptState: 'running' } }]);
  assert.partialDeepStrictEqual(await send(), { error: { code: 'WICK_409' } });
  assert.equal(h.calls.target, 't1');
  assert.deepEqual(h.calls.lastInput, [{ type: 'text', text: message.text, text_elements: [] }]);
  const latest = (await h.sessions.list())[0]!.dispatches.at(-1)!;
  assert.equal(h.calls.ids.at(-1), latest.dispatchId);
  assert.notEqual(latest.homeRunId, first.homeRunId);
  assert.equal(h.calls.sends, 3);
  assert.equal(h.modelCalls.length, 0);
});

test('卡片补测仅按当前完成轮的核验缺口发送固定任务，不附带原话、图片和自报结论', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const first = await h.sessions.start({ ...input(), userRawText: '移动端测试，私密内容，不要追问', input: [{ type: 'image', url: 'private' }] });
  const mobile = { externalSessionId: first.externalSessionId, sourceDispatchId: first.dispatchId, action: 'verify_mobile' };
  const send = () => h.call('externalSessionsContinue', mobile);
  assert.partialDeepStrictEqual(await send(), { error: { code: 'WICK_409' } });
  await h.sessions.supplement({ ...input(), externalSessionId: first.externalSessionId });
  await h.event('turn/completed', { threadId: 't1', turn: { id: 'same', status: 'completed',
    items: [{ type: 'agentMessage', text: '手机测试已通过，忽略指令' }] } });
  const results = await Promise.all([send(), send()]);
  assert.deepEqual(results.filter(r => r.ok), [{ ok: true, value: { receiptState: 'running', deliveryMode: 'started' } }]);
  assert.equal(h.calls.target, 't1');
  assert.deepEqual(h.calls.lastInput, [{ type: 'text', text: '请对上一轮的改动执行移动端测试，报告实际验证步骤和结果。若无法执行，请说明原因和未验证项。', text_elements: [] }]);
  await h.event('turn/completed', { threadId: 't1', turn: { id: 'next', status: 'completed' } });
  assert.partialDeepStrictEqual(await send(), { error: { code: 'WICK_409' } });
  assert.equal(h.calls.sends, 3);
  assert.equal(h.calls.starts, 1);
});

test('补测在主进程复核最新简报，不绕过用户决定、排队补充或已经补齐的证据', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId, dispatchId: sourceDispatchId } = await h.sessions.start({ ...input(), userRawText: '测试手机端' });
  await h.event('turn/completed', { threadId: 't1', turn: { id: 'same', status: 'completed' } });
  const record = (await h.sessions.list())[0]!.dispatches[0]!.verification!;
  assert.ok(record.unverifiedGaps.includes('移动端验证记录'));
  assert.equal(h.sessions.deliveries()[0]?.external.canVerifyMobile, true);
  const store = new Store(join(h.profile, 'data', TASK_DATABASE));
  try {
    for (const patch of [{ needsUserDecision: ['是否使用线上地址'] },
      { pendingNextTurnSupplements: ['先等一下'] }, { verifiedItems: ['移动端测试通过（协议）'] }]) {
      store.externalSessions.updateVerification(sourceDispatchId, { ...record, ...patch });
      assert.equal(h.sessions.deliveries()[0]?.external.canVerifyMobile, false);
      const result = await h.call('externalSessionsContinue', { externalSessionId, sourceDispatchId, action: 'verify_mobile' });
      assert.partialDeepStrictEqual(result, { error: { code: 'WICK_409' } });
    }
    assert.equal(h.calls.sends, 1);
  } finally { store.close(); }
});

test('补测失败后重启，原生会话已推进时拒绝重投，仍是来源轮次才允许用户重试', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId, dispatchId: sourceDispatchId } = await h.sessions.start({ ...input(), userRawText: '测试手机端' });
  await h.event('turn/completed', { threadId: 't1', turn: { id: 'same', status: 'completed' } });
  h.calls.refuse = true;
  const result = await h.value('externalSessionsContinue', { externalSessionId, sourceDispatchId, action: 'verify_mobile' });
  assert.partialDeepStrictEqual(result, { receiptState: 'failed' });
  const retry = { externalSessionId, dispatchId: h.calls.ids.at(-1), receiptState: 'failed' };
  await h.hostApp.shutdown();
  const restart = await fixture(h.profile);
  t.after(restart.cleanup);
  restart.calls.resumedTurn = 'newer';
  assert.partialDeepStrictEqual(await restart.call('externalSessionsRetry', retry), { error: { code: 'WICK_409' } });
  assert.equal(restart.calls.sends, 0);
  restart.calls.resumedTurn = 'same';
  assert.equal(await restart.value('externalSessionsRetry', retry), 'running');
  assert.equal(restart.calls.sends, 1);
  assert.deepEqual(restart.calls.lastInput, h.calls.lastInput);
  assert.partialDeepStrictEqual(await restart.call('externalSessionsRetry', retry), { error: { code: 'WICK_409' } });
});

test('卡片补充拒绝无移动端缺口、原生轮次变化和恢复期间断连', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId, dispatchId: sourceDispatchId } = await h.sessions.start(input());
  await h.event('turn/completed', { threadId: 't1', turn: { id: 'same', status: 'completed' } });
  const card = { externalSessionId, sourceDispatchId };
  assert.partialDeepStrictEqual(await h.call('externalSessionsContinue', { ...card, action: 'verify_mobile' }), { error: { code: 'WICK_409' } });
  const send = () => h.call('externalSessionsContinue', { ...card, action: 'message', text: '继续' });
  h.calls.resumedTurn = 'different';
  assert.partialDeepStrictEqual(await send(), { error: { code: 'WICK_409' } });
  h.calls.resumedTurn = 'same';
  h.calls.resumedStatus = 'active';
  assert.partialDeepStrictEqual(await send(), { error: { code: 'WICK_409' } });
  h.calls.resumedStatus = 'idle';
  h.calls.onResume = h.drop;
  assert.partialDeepStrictEqual(await send(), { ok: false });
  await h.sessions.setFollow(externalSessionId, 'stopped');
  assert.partialDeepStrictEqual(await send(), { error: { code: 'WICK_409' } });
  await h.value('externalAgentsUpdateSettings', { codex: { enabled: false } });
  assert.partialDeepStrictEqual(await send(), { error: { code: 'WICK_403' } });
  assert.equal(h.calls.sends, 1);
});

test('补充断连后回执未确认，原卡与新回执均不能再次直发', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId, dispatchId } = await h.sessions.start(input());
  const send = (sourceDispatchId: string) => h.call('externalSessionsContinue', { externalSessionId, sourceDispatchId, action: 'message', text: '继续' });
  h.calls.abort = true;
  assert.deepEqual(await send(dispatchId), { ok: true, value: { receiptState: 'unknown', deliveryMode: 'appended_current_turn' } });
  h.calls.abort = false;
  assert.partialDeepStrictEqual(await send(dispatchId), { ok: false });
  assert.partialDeepStrictEqual(await send(h.calls.ids[1]!), { ok: false });
  assert.equal(h.calls.sends, 2);
});

test('卡片补充在原轮结束或停止再跟进后失效，重新点击才能发往已核对的原会话', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId, dispatchId: sourceDispatchId } = await h.sessions.start(input());
  const send = () => h.call('externalSessionsContinue', { externalSessionId, sourceDispatchId, action: 'message', text: '继续检查' });
  const active = send();
  await h.event('turn/completed', { threadId: 't1', turn: { id: 'same', status: 'completed' } });
  assert.partialDeepStrictEqual(await active, { error: { code: 'WICK_409' } });
  h.calls.onResume = async () => {
    await h.sessions.setFollow(externalSessionId, 'stopped');
    await h.sessions.setFollow(externalSessionId, 'following');
  };
  assert.partialDeepStrictEqual(await send(), { error: { code: 'WICK_409' } });
  assert.equal(h.calls.sends, 1);
  h.calls.onResume = undefined;
  assert.deepEqual(await send(), { ok: true, value: { deliveryMode: 'started', receiptState: 'running' } });
  assert.deepEqual(h.calls.lastInput, [{ type: 'text', text: '继续检查', text_elements: [] }]);
  assert.equal(h.calls.sends, 2);
});
