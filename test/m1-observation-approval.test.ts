import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { CodexPort } from '../src/codex/codex-port.ts';
import type { IslandProjection } from '../src/electron/island-projector.ts';
import { createProactivityHostHarness, waitUntil } from './proactivity-host-harness.ts';

const input = () => ({ dispatchId: randomUUID(), homeRunId: randomUUID(), projectPath: '/tmp/demo', title: '检查', userRawText: '测试' });
const tick = () => new Promise<void>(resolve => setImmediate(resolve));
async function fixture(profile?: string, interruptedReads = 0) {
  const firstRead = Promise.withResolvers<void>();
  let emit!: (event: unknown) => void;
  let drop!: () => void;
  const calls = { starts: 0, sends: 0, reads: [] as unknown[], decisions: [] as unknown[], abort: false, cancel: undefined as AbortController | undefined };
  const port: CodexPort = {
    async probeEnvironment() { return { version: '0.179.0', loggedIn: true, desktopInstalled: true }; },
    connect(event, disconnected) {
      emit = event;
      drop = disconnected;
      return {
        async startSession() { calls.cancel?.abort(); return { thread: { id: 't'+ ++calls.starts } }; },
        async sendTurn() {
          calls.sends++;
          if (calls.abort) { drop(); throw new Error('disconnect'); }
          return { turn: { id: calls.sends > 2 ? 'next' : 'same' } };
        },
        async request(method, params) {
          if (method === 'thread/resume') calls.cancel?.abort();
          if (method === 'thread/read') {
            calls.reads.push(params);
            firstRead.resolve();
            if (calls.reads.length <= interruptedReads) {
              return { thread: { id: params.threadId, turns: [{ id: 'same', status: 'interrupted', completedAt: null }] } };
            }
          }
          return { thread: { id: params.threadId, turns: [{ id: 'same', status: 'completed' }] } };
        },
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
  const [card] = (await h.projection()).groupedQueue.approvals;
  assert.equal(card?.external, 'open');
  assert.partialDeepStrictEqual(await h.call('externalSessionsRespondApproval', { interventionKey: card.interventionKey, approved: true }),
    { error: { code: 'WICK_409' } });
  await h.event('serverRequest/resolved', { threadId: 't1', requestId: 9 });
  assert.deepEqual((await h.projection()).groupedQueue.approvals, []);
  assert.deepEqual(h.calls.decisions, [[7, { decision: 'decline' }]]);
});

test('无文件范围时回原会话，不能盲批', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input());
  await h.event('item/fileChange/requestApproval', { threadId: 't1', turnId: 'same', itemId: 'x' }, 7);
  const card = (await h.projection()).groupedQueue.approvals[0]!;
  assert.equal(card.external, 'open');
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
