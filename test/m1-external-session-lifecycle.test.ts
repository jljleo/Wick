import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { Store } from '../src/storage/store.ts';
import { createProactivityHostHarness, waitUntil } from './proactivity-host-harness.ts';

const enabled = { codex: { enabled: true, consentAcceptedAt: new Date().toISOString() } };
const request = () => ({ dispatchId: randomUUID(), homeRunId: randomUUID(), userRawText: '不要修改接口' });
const project = { projectPath: "/tmp/Wick's project", title: '修复加载' };

async function fixture() {
  const calls: string[] = [];
  let event!: (message: unknown) => void;
  let turn = 0;
  const state = { desktop: true, desktopFailed: false, denied: false, steer: 'ok', closed: 0,
    cwd: undefined as string | undefined, rejectNext: false, completedHistory: false,
    lostId: '', nativeStatus: 'inProgress' };
  const h = await createProactivityHostHarness(() => ({
    async probeEnvironment() { return { version: '0.179.0', loggedIn: true, desktopInstalled: state.desktop }; },
    connect(listener: typeof event) {
      event = listener;
      return {
        async request(method: string, params: Record<string, unknown>) {
          calls.push(method);
          if (method === 'thread/start' || method === 'thread/resume') return { thread: { id: 'thread-1', cwd: state.cwd } };
          if (method === 'thread/read' && state.completedHistory) return { thread: { id: 'thread-1', turns: [{ id: 'turn-1', status: 'completed' }] } };
          if (method === 'thread/read' && state.lostId) return { thread: { id: 'thread-1',
            turns: [{ id: 'turn-2', status: state.nativeStatus, items: [{ type: 'userMessage', clientId: state.lostId }] }] } };
          if (method === 'turn/start' && params.clientUserMessageId === state.lostId) throw new Error('timeout');
          if (method === 'turn/start' && state.rejectNext) throw Object.assign(new Error(), { code: -32602 });
          if (method === 'turn/start') return { turn: { id: 'turn-'+(++turn), status: 'inProgress' } };
          if (method === 'turn/steer') {
            assert.equal(params.expectedTurnId, 'turn-'+turn);
            if (state.steer === 'unsupported') throw Object.assign(new Error(), { code: -32601 });
            if (state.steer === 'rejected') throw Object.assign(new Error('invalid params'), { code: -32602 });
            if (state.steer === 'timeout') throw new Error('timeout');
            return { turnId: params.expectedTurnId };
          }
          return {};
        },
        startSession(cwd) { return this.request('thread/start', { cwd }); },
        sendTurn(params) { return this.request(params.expectedTurnId ? 'turn/steer' : 'turn/start', params); },
        rejectRequest() {}, respondApproval() {},
        async close() { state.closed++; },
      };
    },
    async openDesktop(url: string) { calls.push(url); if (state.desktopFailed) throw new Error(); },
    async openTerminal(command: string) { calls.push(command); if (state.denied) throw new Error('denied'); },
  }));
  return { ...h, calls, state, emit: (message: unknown) => event(message), sessions: h.hostApp.app.externalSessions,
    finish: () => event({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: 'completed' } } }) };
}

test('队首超时且原会话暂时查不到回执时，重试队尾不得另开轮次', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.state.steer = 'unsupported';
  const head = await h.sessions.supplement({ externalSessionId, ...request() });
  const tail = await h.sessions.supplement({ externalSessionId, ...request() });
  h.state.lostId = head.dispatchId;
  h.state.completedHistory = true;
  h.finish();
  await waitUntil(async () => (await h.sessions.list())[0]?.dispatches[2]?.receiptState === 'failed');
  const [session] = await h.sessions.list();
  assert.equal(session!.dispatches[1]?.receiptState, 'unknown');
  const retry = () => h.sessions.retry({ externalSessionId, dispatchId: tail.dispatchId, receiptState: 'failed' });
  await assert.rejects(retry(), /未确认/);
  assert.equal(h.calls.filter(m => m === 'turn/start').length, 2);
  h.state.completedHistory = false;
  h.state.nativeStatus = 'completed';
  await h.sessions.recover('thread-1', true);
  assert.equal(await retry(), 'running');
});

test('两条补充回执均未确认时，只允许明确重试最早的一条', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.state.steer = 'timeout';
  const head = await h.sessions.supplement({ externalSessionId, ...request() });
  const tail = await h.sessions.supplement({ externalSessionId, ...request(), userRawText: '保留配色' });
  assert.equal(head.receiptState, 'unknown');
  assert.equal(tail.receiptState, 'unknown');
  h.state.completedHistory = true;
  h.finish();
  await waitUntil(async () => !(await h.sessions.list())[0]!.activeTurnId);
  const retry = (dispatchId: string) => h.sessions.retry({ externalSessionId, dispatchId, receiptState: 'unknown' });
  await assert.rejects(retry(tail.dispatchId), /未确认/);
  assert.equal(h.calls.filter(m => m === 'turn/start').length, 1);
  assert.equal(await retry(head.dispatchId), 'running');
  assert.equal(h.calls.filter(m => m === 'turn/start').length, 2);
  const [session] = await h.sessions.list();
  assert.equal(session!.dispatches[1]!.superseded, true);
  assert.equal(session!.dispatches[2]!.receiptState, 'unknown');
});

for (const status of ['inProgress', 'completed']) {
  test('排队头部送达但回执丢失，未发送的尾部不应遮住真实执行轮次 · ' + status, async t => {
    const h = await fixture();
    t.after(h.cleanup);
    await h.value('externalAgentsUpdateSettings', enabled);
    const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
    h.state.steer = 'unsupported';
    const b = await h.sessions.supplement({ externalSessionId, ...request() });
    await h.sessions.supplement({ externalSessionId, ...request() });
    h.state.lostId = b.dispatchId;
    h.state.nativeStatus = status;
    h.finish();
    await waitUntil(async () => !!(await h.sessions.list())[0]?.dispatches[1]?.externalTurnId);
    const session = (await h.sessions.list())[0]!;
    assert.equal(session.dispatches[2]?.receiptState, 'failed');
    if (status === 'inProgress') {
      assert.equal(session.lastKnownStatus, 'running');
      assert.equal(session.activeTurnId, 'turn-2');
      assert.equal(session.dispatches[1]?.receiptState, 'running');
      h.state.nativeStatus = 'completed';
      await h.sessions.recover('thread-1', true);
    }
    const finished = (await h.sessions.list())[0]!;
    assert.equal(finished.lastVerifiedTurnId, 'turn-2');
    assert.equal(finished.canOpenNative, true);
    assert.equal(h.calls.filter(m => m === 'turn/start').length, 2);
  });
}

test('新建及恢复会话不能把原话投递到原生返回的另一个目录', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  h.state.cwd = '/tmp/unrelated';
  await assert.rejects(h.sessions.start({ ...project, ...request() }), /目录/);
  assert.equal(h.calls.includes('turn/start'), false);
  h.state.cwd = project.projectPath;
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.finish();
  await waitUntil(async () => (await h.sessions.list())[0]?.canOpenNative === true);
  h.state.cwd = '/tmp/unrelated';
  await assert.rejects(h.sessions.supplement({ ...request(), externalSessionId }), /目录/);
  assert.equal(h.calls.filter(m => m === 'turn/start').length, 1);
});

test('回执丢失后已读到排队轮运行中，查询即复核终态，并区分未送达的后续要求', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.state.steer = 'unsupported';
  const b = await h.sessions.supplement({ externalSessionId, ...request(), userRawText: '任务 B' });
  await h.sessions.supplement({ externalSessionId, ...request(), userRawText: '任务 C' });
  h.state.lostId = b.dispatchId;
  h.finish();
  await waitUntil(async () => (await h.sessions.list())[0]?.activeTurnId === 'turn-2');
  h.state.nativeStatus = 'completed';
  const lead = h.hostApp.app.lead!;
  lead.ensureHome();
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({ kind: 'external_session', externalAction: 'status' })) }));
  const result = await lead.sendHomeMessage({ text: 'Codex 任务进度如何' });
  const [item] = JSON.parse(result.run.result!).sessions;
  assert.equal(item.lastKnownStatus, 'completed');
  assert.equal(item.latestReceipt.receiptState, 'failed');
  assert.deepEqual(item.previousVerification.requirements, ['任务 B']);
  assert.equal(item.verification, undefined);
  assert.ok((await h.sessions.list())[0]?.canOpenNative);
  assert.equal(h.calls.filter(m => m === 'turn/start').length, 2);
});

test('没有活动轮次且原报文尚未确认时，不把新补充当作另一轮启动', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const initial = request();
  h.state.lostId = initial.dispatchId;
  const first = await h.sessions.start({ ...project, ...initial });
  h.state.lostId = '';
  assert.equal(first.receiptState, 'unknown');
  await assert.rejects(h.sessions.supplement({ externalSessionId: first.externalSessionId, ...request() }), /未确认|未投递/);
  assert.equal(h.calls.filter(m => m === 'turn/start').length, 1);
});

for (const ending of ['interrupted', 'failed', 'recovered', 'stopped', 'rejected']) {
  test('排队补充在原轮失效后不自动开工，不阻塞原会话，仅明确重试可投递 · ' + ending, async t => {
    const h = await fixture();
    t.after(h.cleanup);
    await h.value('externalAgentsUpdateSettings', enabled);
    const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
    h.state.steer = 'unsupported';
    if (ending === 'rejected') await h.sessions.supplement({ ...request(), externalSessionId });
    const queued = await h.sessions.supplement({ ...request(), externalSessionId });
    assert.equal(queued.receiptState, 'queued');
    if (ending === 'recovered') {
      await h.sessions.disconnect();
      h.state.completedHistory = true;
      await h.sessions.recover();
    } else if (ending === 'stopped' || ending === 'rejected') {
      if (ending === 'stopped') await h.sessions.setFollow(externalSessionId, 'stopped');
      else h.state.rejectNext = true;
      h.finish();
    } else {
      h.emit({ method: 'turn/completed', params: { threadId: 'thread-1', turn: { id: 'turn-1', status: ending } } });
    }
    await waitUntil(async () => (await h.sessions.list())[0]?.activeTurnId !== 'turn-1');
    assert.equal(h.calls.filter(m => m === 'turn/start').length, ending === 'rejected' ? 2 : 1);
    if (ending === 'stopped') await h.sessions.setFollow(externalSessionId, 'following');
    const [session] = await h.sessions.list();
    assert.equal(session!.dispatches.at(-1)?.receiptState, 'failed');
    assert.ok(session!.canOpenNative);
    h.state.rejectNext = false;
    assert.equal(await h.sessions.retry({ externalSessionId, dispatchId: queued.dispatchId, receiptState: 'failed' }), 'running');
    assert.equal(h.calls.filter(m => m === 'turn/start').length, ending === 'rejected' ? 3 : 2);
  });
}

test('满 100 项仍能静默交办，按实际回执追加或排队，终态只投递一次', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const store = new Store(join(h.profile, 'data/tasks.sqlite'));
  for (let i = 0; i < 100; i++) store.workspace.createTask({ title: '任务'+i, model: { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' } });
  store.close();
  const focus = h.windows.map(w => t.mock.method(w, 'focus'));
  const first = { ...project, ...request() };
  await assert.rejects(h.sessions.start(first), { status: 403 });
  await h.value('externalAgentsUpdateSettings', enabled);
  const initial = await h.sessions.start(first);
  assert.equal(initial.receiptState, 'running');
  assert.deepEqual(await h.sessions.start(first), initial);
  const externalSessionId = initial.externalSessionId;
  const supplement = () => h.sessions.supplement({ externalSessionId, ...request() });
  assert.partialDeepStrictEqual(await supplement(), { deliveryMode: 'appended_current_turn', externalTurnId: 'turn-1' });
  h.state.steer = 'unsupported';
  assert.partialDeepStrictEqual(await supplement(), { deliveryMode: 'queued_next_turn', receiptState: 'queued', externalTurnId: null });
  h.finish();
  h.finish();
  await waitUntil(() => h.calls.filter(m => m === 'turn/start').length === 2, '下一轮');
  const [session] = await h.sessions.list();
  assert.equal(session?.activeTurnId, 'turn-2');
  assert.deepEqual(session?.dispatches.map(d => d.receiptState), ['completed','completed','running']);
  assert.ok(focus.every(fn => !fn.mock.callCount()));
  assert.equal(h.calls.filter(m => m === 'thread/start').length, 1);
});

test('未知回执不重发，停止跟进等待自然终态再退订，撤销后禁止读取', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.state.steer = 'timeout';
  const input = { ...request(), externalSessionId };
  assert.equal((await h.sessions.supplement(input)).receiptState, 'unknown');
  assert.equal((await h.sessions.supplement(input)).receiptState, 'unknown');
  assert.equal(h.calls.filter(m => m === 'turn/steer').length, 1);
  const stop = { externalSessionId, followState: 'stopped' };
  assert.partialDeepStrictEqual(await h.call('externalSessionsSetFollow', { ...stop, extra: true }), { ok: false });
  assert.partialDeepStrictEqual(await h.call('externalSessionsSetFollow', { ...stop, externalSessionId: randomUUID() }), { error: { code: 'WICK_404' } });
  const n = h.calls.length;
  await h.value('externalSessionsSetFollow', stop);
  assert.deepEqual(h.calls.slice(n), [], '运行中退订会中断真实 Codex 轮次');
  h.finish();
  await waitUntil(() => h.calls.length > n, '终态释放订阅');
  assert.deepEqual(h.calls.slice(n), ['thread/unsubscribe']);
  assert.equal(h.state.closed, 0);
  assert.partialDeepStrictEqual(await h.value('externalSessionsList'), [{ followState: 'stopped', lastKnownStatus: 'running' }]);
  await h.value('externalAgentsUpdateSettings', { codex: { enabled: false } });
  assert.equal(h.state.closed, 1);
  assert.partialDeepStrictEqual(await h.call('externalSessionsList'), { error: { code: 'WICK_403' } });
});

test('打开原会话按桌面、终端、手动命令回退，保留跟进', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  const open = () => h.value('externalSessionsOpenNative', { externalSessionId });
  assert.partialDeepStrictEqual(await h.call('externalSessionsOpenNative', { externalSessionId }), {error:{code:'WICK_409'}});
  assert.deepEqual(h.calls, ['thread/start', 'turn/start']);
  h.finish();
  await waitUntil(() => h.calls.includes('thread/unsubscribe'));
  assert.deepEqual(await open(), { target: 'desktop' });
  assert.equal(h.calls.at(-1), 'codex://threads/thread-1');
  h.state.desktopFailed = true;
  assert.deepEqual(await open(), { target: 'terminal' });
  h.state.desktop = false;
  assert.deepEqual(await open(), { target: 'terminal' });
  const command = h.calls.at(-1);
  assert.equal(command, "cd -- '/tmp/Wick'\\''s project' && codex resume thread-1");
  h.state.denied = true;
  assert.partialDeepStrictEqual(await open(), { target: 'manual_command', command, projectPath: project.projectPath, externalThreadId: 'thread-1' });
  assert.equal((await h.sessions.list())[0]?.followState, 'following');
  await h.hostApp.shutdown();
  assert.equal(h.state.closed, 1);
});

test('中途撤销后，迟到的事件不得让排队补充开工', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.state.steer = 'unsupported';
  await h.sessions.supplement({ externalSessionId, ...request() });
  await h.value('externalAgentsUpdateSettings', { codex: { enabled: false } });
  h.finish();
  await h.value('externalAgentsUpdateSettings', enabled);
  assert.equal(h.calls.filter(m => m === 'turn/start').length, 1);
  assert.equal((await h.sessions.list())[0]?.dispatches.at(-1)?.receiptState, 'queued');
});

test('已确认的投递失败与未确认回执分开记录', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.state.steer = 'rejected';
  const receipt = await h.sessions.supplement({ externalSessionId, ...request() });
  assert.equal(receipt.receiptState, 'failed');
  assert.equal(receipt.externalTurnId, null);
  h.state.steer = 'ok';
  const retry = { externalSessionId, dispatchId: receipt.dispatchId, receiptState: 'failed' };
  assert.equal(await h.value('externalSessionsRetry', retry), 'running');
  assert.partialDeepStrictEqual(await h.call('externalSessionsRetry', retry), { error: { code: 'WICK_409' } });
  assert.equal(h.calls.filter(m => m === 'turn/steer').length, 2);
});

test('空闲释放订阅，再次补充续接原线程，不另建会话', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.finish();
  await waitUntil(() => h.calls.includes('thread/unsubscribe'), '空闲释放');
  const next = await h.sessions.supplement({ externalSessionId, ...request() });
  assert.equal(next.externalTurnId, 'turn-2');
  assert.deepEqual(h.calls, ['thread/start', 'turn/start', 'thread/unsubscribe', 'thread/resume', 'turn/start']);
});

test('损坏快照逐行跳过，保留投递幂等键，非法写入失败', async t => {
  const { DatabaseSync } = await import('node:sqlite');
  const { ExternalSessionRecords, EXTERNAL_SCHEMA } = await import('../src/storage/external-session-store.ts');
  const db = new DatabaseSync(':memory:');
  t.after(() => db.close());
  db.exec(EXTERNAL_SCHEMA);
  const records = new ExternalSessionRecords(db);
  records.register('s','thread','/demo','demo');
  for (const id of ['bad','invalid','old']) records.record({
    dispatchId: id, externalSessionId: 's', homeRunId: id, userRawText: id, createdAt: new Date().toISOString(),
    kind: 'initial', deliveryMode: 'started', receiptState: 'unknown', externalTurnId: null,
  });
  db.exec("UPDATE external_dispatches SET verification_json=CASE id WHEN 'bad' THEN '{' WHEN 'invalid' THEN '{}' END");
  assert.deepEqual(records.list()[0]!.dispatches.map(d => d.dispatchId), ['old']);
  assert.equal(records.dispatch('bad')?.receiptState, 'unknown');
  assert.throws(() => records.updateVerification('old', {} as never));
});

test('未指定目录且原生响应缺少工作目录时，不猜测路径或发送用户内容', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  await assert.rejects(h.sessions.start({ ...request(), title: '分析' }), /未返回有效工作目录/);
  assert.deepEqual(h.calls, ['thread/start']);
  assert.deepEqual(await h.sessions.list(), []);
});

test('阻塞请求不能通过旧交接入口中断任务，正常结束后照常投递排队补充', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.state.steer = 'unsupported';
  await h.sessions.supplement({ externalSessionId, ...request() });
  h.emit({method:'item/fileChange/requestApproval',id:1,params:{threadId:'thread-1',turnId:'turn-1',itemId:'i'}});
  await waitUntil(() => h.sessions.pending().length === 1);
  const interventionKey = h.sessions.pending()[0]!.interventionKey;
  for (const key of [randomUUID(),interventionKey]) {
    assert.partialDeepStrictEqual(await h.call('externalSessionsOpenNative',{externalSessionId,interventionKey:key}),{error:{code:'INVALID_INPUT'}});
  }
  await h.sessions.respondApproval(interventionKey,false);
  assert.deepEqual(h.sessions.pending(),[]);
  assert.equal(h.calls.includes('turn/interrupt'),false);
  assert.equal(h.calls.some(m=>m.startsWith('codex://')),false);
  assert.equal((await h.sessions.list())[0]!.dispatches[1]!.receiptState,'queued');
  h.finish();
  await waitUntil(() => h.calls.filter(m => m==='turn/start').length===2);
  assert.equal((await h.sessions.list())[0]!.activeTurnId,'turn-2');
  await assert.rejects(h.sessions.openNative(externalSessionId));
});

test('等待状态没有请求 ID 时只显示状态，迟到终态不会自动打开', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId } = await h.sessions.start({ ...project, ...request() });
  h.emit({method:'thread/status/changed',params:{threadId:'thread-1',status:{type:'active',activeFlags:['waitingOnApproval']}}});
  await waitUntil(() => h.sessions.pending().length === 1);
  await assert.rejects(h.sessions.respondApproval(h.sessions.pending()[0]!.interventionKey,true));
  await assert.rejects(h.sessions.openNative(externalSessionId));
  h.finish();
  await waitUntil(() => h.calls.includes('thread/unsubscribe'));
  assert.equal(h.calls.some(m=>m.startsWith('codex://')),false);
  assert.equal(h.calls.includes('turn/interrupt'),false);
  assert.equal((await h.sessions.list())[0]!.canOpenNative,true);
});

test('卡片文字沿用当前轮拒收后排队，排队期间禁止重复补充', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.value('externalAgentsUpdateSettings', enabled);
  const { externalSessionId, dispatchId } = await h.sessions.start({ ...project, ...request() });
  const send = (sourceDispatchId: string) => h.call('externalSessionsContinue', { externalSessionId, sourceDispatchId, action: 'message', text: '请检查登录' });
  h.state.steer = 'unsupported';
  assert.deepEqual(await send(dispatchId), { ok: true, value: { deliveryMode: 'queued_next_turn', receiptState: 'queued' } });
  const queued = (await h.sessions.list())[0]!.dispatches.at(-1)!;
  assert.partialDeepStrictEqual(await send(dispatchId), { error: { code: 'WICK_409' } });
  assert.partialDeepStrictEqual(await send(queued.dispatchId), { error: { code: 'WICK_409' } });
  h.finish();
  await waitUntil(async () => (await h.sessions.list())[0]?.activeTurnId === 'turn-2');
  assert.equal(h.calls.filter(m => m === 'turn/start').length, 2);
  assert.equal(h.calls.filter(m => m === 'turn/steer').length, 1);
});
