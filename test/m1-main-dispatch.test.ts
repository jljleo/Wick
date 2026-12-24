import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { homedir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { createProactivityHostHarness, waitUntil } from './proactivity-host-harness.ts';
import { AutoContextCoordinator, createAutoContextSubmitter } from '../src/screen/auto-context.ts';
import type { DesktopOsPort } from '../src/desktop/desktop-os-port.ts';
import { developerRequest } from '../src/core/workbench.ts';
import { HomeCoordinator } from '../src/electron/home-coordinator.ts';
import { createHomeOrchestrationTools } from '../src/core/home-orchestration-tools.ts';

async function fixture(t: TestContext, confirmed: string[], known: string[] = []) {
  const timeouts = new Set<string>();
  const starts: (string | undefined)[] = [];
  const turns: { threadId: string; expectedTurnId?: string; input: unknown[] }[] = [];
  const opened: string[] = [];
  let emit!: (event: unknown) => void;
  const h = await createProactivityHostHarness(() => ({
    async probeEnvironment() { return { version: '0.178.0', loggedIn: true, desktopInstalled: true }; },
    async knownProjects(port?: number) {
      return { paths: known, listeners: port === 3100 ? ['/work/demo/frontend'] : port === 3200 ? ['/work/shop'] : [] };
    },
    async openDesktop(url: string) { opened.push(url); },
    connect: listener => { emit = listener; return ({
      async startSession(path) { return { thread: { id: 'thread-' + starts.push(path), cwd: path ?? '/Users/native' } }; },
      async sendTurn(input) {
        turns.push(input);
        if (timeouts.has(input.threadId)) throw new Error('timeout');
        if (input.expectedTurnId && JSON.stringify(input.input).includes('排队')) {
          throw Object.assign(new Error('unsupported'), { code: -32601 });
        }
        return input.expectedTurnId ? { turnId: input.expectedTurnId } : { turn: { id: 'turn-' + turns.length } };
      },
      async request() {}, rejectRequest() {}, respondApproval() {}, async close() {},
    }); },
  }));
  t.after(h.cleanup);
  const file = join(h.profile, 'data/external-agents.json');
  await writeFile(file, JSON.stringify({ codex: { enabled: true, consentAcceptedAt: new Date().toISOString() },
    developerToolOrder: ['codex','wick'], confirmedProjectPaths: confirmed }));
  const lead = h.hostApp.app.lead!;
  lead.ensureHome();
  h.setRunHandler(async request => {
    if (request.text === '历史秘密') {
      assert.partialDeepStrictEqual(await request.onPeerAction({ kind: 'cognition',
        command: { action: 'remember', scope: 'global', content: '秘密偏好' } }), { ok: true });
      return { text: '已记录' };
    }
    if (request.text === '无关聊天') return { text: '普通回答' };
    const tool = createHomeOrchestrationTools(request.onPeerAction).find(item => item.name === 'dispatch_tasks')!;
    const result = await tool.execute('dispatch', { taskKind: 'development',
      tasks: [{ title: '修复', prompt: '不能外发的模型改写' }] }, request.signal, undefined, undefined as never);
    const content = result.content[0]!;
    assert.equal(content.type, 'text');
    return { text: content.text };
  });
  async function finish(n = 1) {
    const threadId = 'thread-' + n;
    emit({method:'turn/completed',params:{threadId,turn:{id:'turn-' + n,status:'completed'}}});
    await waitUntil(async () => (await h.hostApp.app.externalSessions.list()).some(s =>
      s.externalThreadId === threadId && s.canOpenNative));
  }
  return { h, file, lead, starts, turns, opened, finish, timeouts };
}

test('Codex 使用独立任务标题，隐私要求、目录和模型改写不取代交办原话', async t => {
  const { h, lead, turns } = await fixture(t, ['/work/demo']);
  const text = '不要看屏。让 Codex 修复 /work/demo 页面，运行 npm test。';
  await lead.sendHomeMessage({ text });
  const [session] = await h.hostApp.app.externalSessions.list();
  assert.equal(session?.title, '修复');
  assert.equal(session?.dispatches[0]?.userRawText, text);
  assert.deepEqual(turns[0]?.input, [{ type: 'text', text, text_elements: [] }]);
});

test('唯一已确认项目按顺位交办，运行中继续聊天，重放返回原回执', async t => {
  const { h, lead, starts, turns } = await fixture(t, ['/work/demo']);
  const input = { text: '修复 /work/demo 不要改接口', requestId: randomUUID() };
  const first = await lead.sendHomeMessage(input);
  assert.deepEqual(starts, ['/work/demo']);
  assert.deepEqual(turns[0]?.input, [{ type: 'text', text: input.text, text_elements: [] }]);
  assert.match(first.run.result!, /running/);
  const receipt = { executor: 'Codex', projectPath: '/work/demo', userRawText: input.text, receiptState: 'running' };
  assert.partialDeepStrictEqual(JSON.parse(first.run.result!), receipt);
  assert.partialDeepStrictEqual(await h.value('getCompanionState'), {
    projection: { externalReceipts: [receipt], pendingCount: 0 },
  });
  assert.equal((await lead.sendHomeMessage({ text: '无关聊天' })).run.result, '普通回答');
  const replay = await lead.sendHomeMessage(input);
  assert.deepEqual(replay.externalReceipts, first.externalReceipts);
  assert.equal(first.externalReceipts.length, 1);
  assert.equal(starts.length, 1);
  assert.equal(turns.length, 1);
});

test('在多条完成记录中仅跟进刚交办且无竞争的会话，列表与明确点名仍可用', async t => {
  const { h, lead, finish, opened } = await fixture(t, ['/work/old', '/work/demo']);
  await lead.sendHomeMessage({ text: '修复 /work/old' });
  await finish();
  await lead.sendHomeMessage({ text: '让 Codex 修复 /work/demo' });
  await finish(2);
  const old = (await h.hostApp.app.externalSessions.list()).find(s => s.projectPath === '/work/old')!;
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({
    kind: 'external_session', externalAction: r.text.startsWith('打开') ? 'open' : 'status',
    ...(r.text.includes('猜测') ? { externalSessionId: old.externalSessionId } : {}),
  })) }));
  const send = async (text: string) => JSON.parse((await lead.sendHomeMessage({ text })).run.result!);
  assert.deepEqual((await send('修好了吗？有没有改接口？移动端测试了吗？')).sessions.map((s: {projectPath: string}) => s.projectPath), ['/work/demo']);
  assert.equal((await send('列出所有 Codex 会话')).sessions.length, 2);
  assert.match((await send('打开刚才的会话（猜测）')).notice, /澄清/);
  await send('打开刚才的 Codex 会话');
  await send('打开 /work/old');
  assert.deepEqual(opened, ['codex://threads/thread-2', 'codex://threads/thread-1']);
});

test('并行交办结束后不根据最后一个回执猜测打开目标，歧义列表不附会话核验原文', async t => {
  const { h, lead, finish, opened } = await fixture(t, ['/work/old', '/work/demo']);
  await lead.sendHomeMessage({ text: '修复 /work/old' });
  await lead.sendHomeMessage({ text: '修复 /work/demo' });
  await finish(2);
  await finish();
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({
    kind: 'external_session', externalAction: 'open',
  })) }));
  const result = (await lead.sendHomeMessage({ text: '打开原始会话' })).run.result!;
  assert.match(result, /澄清/);
  assert.doesNotMatch(result, /verifiedItems/);
  assert.deepEqual(opened, []);
});

test('首次目录与多候选必须本人选择，记住后唯一命中直发，候选不合适时允许手动指定', async t => {
  const { lead, starts, file, turns } = await fixture(t, [], ['/a/demo','/b/demo','/c/demo','/d/demo']);
  async function confirm(text: string, expected: string[], manual?: string) {
    const before = starts.length;
    const sent = lead.sendHomeMessage({ text });
    await waitUntil(() => !!lead.getHome()?.home.pending.length, '等待用户确认目录');
    assert.equal(starts.length, before);
    const home = lead.getHome()!.home;
    let request = home.pending[0]!.request!;
    assert.deepEqual(request.options.map(item => item.label).filter(label => label.startsWith('/')), expected);
    if (manual && expected.length) {
      lead.answerTaskRequest({ taskId: home.id, sessionId: home.primarySessionId, requestId: request.requestId,
        answer: { optionId: 'manual' } });
      await waitUntil(() => lead.getHome()?.home.pending[0]?.request?.kind === 'input');
      request = lead.getHome()!.home.pending[0]!.request!;
    }
    lead.answerTaskRequest({ taskId: home.id, sessionId: home.primarySessionId, requestId: request.requestId,
      answer: manual ? { text: manual } : { optionId: request.options[0]!.id } });
    await sent;
    assert.equal(starts.at(-1), manual ?? expected[0]);
    assert.partialDeepStrictEqual(turns.at(-1), { input: [{ text }] });
  }
  await confirm('修复 demo', ['/a/demo','/b/demo','/c/demo']);
  assert.deepEqual(JSON.parse(await readFile(file,'utf8')).confirmedProjectPaths, ['/a/demo']);
  await confirm('修复 /new/app', ['/new/app']);
  await lead.sendHomeMessage({ text: '继续修复 /new/app' });
  await confirm('修复 demo', ['/a/demo','/b/demo','/c/demo'], '/manual/project');
  assert.deepEqual(starts, ['/a/demo','/new/app','/new/app','/manual/project']);
});

test('全局语音只发送当轮原话、窗口、选文、网址、自动看屏与显式文件', async t => {
  const { h, lead, turns } = await fixture(t, ['/work/demo']);
  const runtime = h.hostApp.app.agentRuntime!;
  const snapshot = runtime.snapshot();
  snapshot.catalog[0]!.models[0]!.supportsImage = true;
  runtime.snapshot = () => snapshot;
  await lead.sendHomeMessage({ text: '历史秘密' });
  const data = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z9ZkAAAAASUVORK5CYII=';
  const coordinator = new AutoContextCoordinator({
    selfPid: 123, preferences: { load: async () => ({ autoContextEnabled: true }) },
    desktop: { getPermissions: async () => ({ screenRecording: 'granted' }),
      getFrontmostContext: async () => ({ pid: 234, appName: 'Safari', windowTitle: 'demo', windowId: 7, selectedText: '登录失败' }),
    } as unknown as DesktopOsPort,
    captureFrame: async () => ({ image: { data, mimeType: 'image/png' }, appName: 'Safari', windowTitle: 'demo', windowId: 7 }),
  });
  await coordinator.noteSummonTarget();
  const autoContext = createAutoContextSubmitter({ coordinator,
    stageFrame: image => h.value('stageImageAttachment', { label: '看屏', source: 'paste',
      mimeType: image.mimeType, dataBase64: image.data }) as Promise<{ id: string }>,
  });
  const home = new HomeCoordinator({ lead, autoContext, legacyHomeTaskId: () => null, onMigrated() {} });
  const files = await h.value('stageFileContext', { scope: 'companion', paths: [h.evidencePath] }) as { items: { id: string }[] };
  await home.sendHomeMessage({ surface: 'global_voice', text: '修复 /work/demo，别改接口',
    target: { browserId: 'chrome', tabId: 1, title: 'demo', url: 'http://localhost:3100' },
    stagedFileContextIds: [files.items[0]!.id] });
  const payload = JSON.stringify(turns[0]);
  for (const value of ['修复 /work/demo，别改接口','Safari','登录失败','http://localhost:3100','evidence.md','data:image/png;base64,' + data]) {
    assert.ok(payload.includes(value), value);
  }
  assert.doesNotMatch(payload, /秘密偏好|历史秘密|模型改写/);
  h.setRunHandler(async request => ({ text: JSON.stringify(await request.onPeerAction({
    kind: 'external_session', externalAction: 'supplement',
  })) }));
  await coordinator.noteSummonTarget();
  await home.sendHomeMessage({ surface: 'global_voice', text: '再看看登录',
    target: { browserId: 'chrome', tabId: 1, title: 'demo', url: 'http://localhost:3100' } });
  const supplement = JSON.stringify(turns[1]);
  for (const value of ['再看看登录','Safari','登录失败','http://localhost:3100','data:image/png;base64,' + data])
    assert.ok(supplement.includes(value), value);
  assert.doesNotMatch(supplement, /evidence.md|别改接口/);
  await coordinator.noteSummonTarget();
  await home.sendHomeMessage({ surface: 'global_voice', text: '不要修改后端接口。' });
  assert.deepEqual(turns[2]?.input, [{ type: 'text', text: '不要修改后端接口。', text_elements: [] }]);
  const rejected = await lead.sendHomeMessage({ text: '排队补充',
    target: { browserId: 'chrome', tabId: 1, title: 'demo', url: 'http://localhost:3100' } });
  assert.match(rejected.run.result!, /"receiptState":"failed"/);
  assert.doesNotMatch(rejected.run.result!, /queued_next_turn/);
});

test('切换应用后补充限制不附带新窗口或选文，用户禁用本次看屏时不抓帧', async t => {
  const { lead, h, turns } = await fixture(t, ['/work/demo']);
  await lead.sendHomeMessage({ text: '修复 demo' });
  let calls = 0;
  const home = new HomeCoordinator({ lead, legacyHomeTaskId: () => null, onMigrated() {},
    autoContext: { apply: async () => {
      calls++;
      return { runtimeContextBlock: '窗口：工资单\n选中文本：私人内容' };
    } },
  });
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({
    kind: 'external_session', externalAction: 'supplement',
  })) }));
  const text = '补充一条限制，只能改前端';
  await home.sendHomeMessage({ surface: 'global_voice', text });
  assert.deepEqual(turns[1]?.input, [{ type: 'text', text, text_elements: [] }]);
  assert.equal(calls, 0);
  const before = calls;
  await home.sendHomeMessage({ surface: 'island_text', text: '这次不要看屏，只按刚才的要求处理' });
  assert.equal(calls, before);
  assert.doesNotMatch(JSON.stringify(turns[2]), /工资单|私人内容/);
  for (const text of ['补充一下，再看看单元测试有没有遗漏', '补充一点，这个任务不要改接口']) {
    await home.sendHomeMessage({ surface: 'global_voice', text });
    assert.deepEqual(turns.at(-1)?.input, [{ type: 'text', text, text_elements: [] }]);
    assert.equal(calls, 0);
  }
  await lead.sendHomeMessage({ text: '再看看单元测试', autoRuntimeContext: '窗口：工资单' });
  assert.doesNotMatch(JSON.stringify(turns.at(-1)), /工资单/);
  h.setRunHandler(async () => ({ text: '查询' }));
  for (const text of ['不要修改后端接口。', '修好了吗？有没有改接口？移动端测试了吗？', '打开原始 Codex 会话', '打开刚才的codeex绘画。', '只查一下进度']) {
    await home.sendHomeMessage({ surface: 'global_voice', text });
    assert.equal(calls, 0, text);
  }
  await home.sendHomeMessage({ surface: 'global_voice', text: '补充一点，看看这个页面的报错' });
  assert.equal(calls, 1);
});

test('并发交办在同一轮由宿主绑定本人选定的会话，忽略模型自造的选项与后续错指', async t => {
  const { h, lead, turns, opened } = await fixture(t, ['/work/demo', '/work/other']);
  await lead.sendHomeMessage({ text: '修复 /work/demo' });
  await lead.sendHomeMessage({ text: '修复 /work/other' });
  const sessions = await h.hostApp.app.externalSessions.list();
  const demo = sessions.find(item => item.projectPath === '/work/demo')!;
  const other = sessions.find(item => item.projectPath === '/work/other')!;
  h.setRunHandler(async r => {
    const supplement = { kind: 'external_session', externalAction: 'supplement' } as const;
    const ambiguous = await r.onPeerAction(supplement);
    assert.equal(ambiguous.kind, 'external_status');
    const choice = await r.onPeerAction({ kind: 'user_input', request: {
      requestId: randomUUID(), kind: 'choice', prompt: '选择任务',
      options: [{ id: other.externalSessionId, label: '/work/demo' }, { id: demo.externalSessionId, label: '/work/other' }],
    } });
    assert.equal(choice.kind, 'user_input');
    assert.equal((await r.onPeerAction({ ...supplement, externalSessionId: other.externalSessionId })).kind, 'external_status');
    assert.equal((await r.onPeerAction({ ...supplement, externalAction: 'open' })).kind, 'external_status');
    assert.equal(turns.length, 2);
    return { text: JSON.stringify(await r.onPeerAction(supplement)) };
  });
  const text = '不要修改接口';
  const result = lead.sendHomeMessage({ text });
  await waitUntil(() => !!lead.getHome()?.home.pending.length);
  const home = lead.getHome()!.home;
  const request = home.pending[0]!.request!;
  const opt = request.options.find(item => item.label.includes('/work/demo'))!;
  lead.answerTaskRequest({ taskId: home.id, sessionId: home.primarySessionId, requestId: request.requestId,
    answer: { optionId: opt.id } });
  const delivery = await result;
  assert.match(delivery.run.result!, /appended_current_turn/);
  assert.equal(opt.id, demo.externalSessionId);
  assert.equal(turns.length, 3);
  assert.equal(turns[2]?.threadId, 'thread-1');
  assert.deepEqual(turns[2]?.input, [{ type: 'text', text, text_elements: [] }]);
  assert.deepEqual(opened, []);
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({ kind: 'external_session', externalAction: 'supplement' })) }));
  assert.match((await lead.sendHomeMessage({ text: '再加一个限制' })).run.result!, /澄清/);
  assert.equal(turns.length, 3);
});

test('只读状态、原生跳转和补充沿用原会话，歧义不投递，补充重放不重复', async t => {
  const { h, lead, turns, starts, opened, finish } = await fixture(t, ['/work/demo','/work/other']);
  await lead.sendHomeMessage({ text: '修复 /work/demo' });
  await lead.sendHomeMessage({ text: '修复 /work/other' });
  await h.value('externalAgentsUpdateSettings', { developerToolOrder: ['wick','codex'] });
  const sessions = await h.hostApp.app.externalSessions.list();
  const externalSessionId = sessions[0]!.externalSessionId;
  h.setRunHandler(async request => {
    const tool = createHomeOrchestrationTools(request.onPeerAction).find(item => item.name === 'list_tasks')!;
    const externalAction = request.text === '状态' ? 'status' : request.text.startsWith('打开') ? 'open' : 'supplement';
    const result = await tool.execute('external', { externalAction,
      ...(request.text.includes('demo') ? { externalSessionId } : {}) }, request.signal, undefined, undefined as never);
    return { text: JSON.stringify(result.content) };
  });
  assert.match((await lead.sendHomeMessage({ text: '状态' })).run.result!, /running/);
  assert.match((await lead.sendHomeMessage({ text: '不要修改接口' })).run.result!, /澄清/);
  assert.equal(turns.length, 2);
  const input = { text: 'demo 不要修改接口', requestId: randomUUID() };
  const first = await lead.sendHomeMessage(input);
  assert.match(first.run.result!, /appended_current_turn/);
  assert.deepEqual((await lead.sendHomeMessage(input)).externalReceipts, first.externalReceipts);
  assert.equal(turns.length, 3);
  assert.deepEqual(turns[2], { clientUserMessageId: JSON.parse(JSON.parse(first.run.result!)[0].text).dispatchId, threadId: 'thread-1', expectedTurnId: 'turn-1',
    input: [{ type: 'text', text: input.text, text_elements: [] }] });
  await finish();
  await lead.sendHomeMessage({ text: '打开 demo' });
  assert.deepEqual(opened, ['codex://threads/thread-1']);
  assert.equal(starts.length, 2);
});

test('浏览器本地端口关联已确认项目，点名 Codex 覆盖内置优先', async t => {
  const { h, lead, starts } = await fixture(t, ['/work/demo','/work/other']);
  await h.value('externalAgentsUpdateSettings', { developerToolOrder: ['wick','codex'] });
  h.setRunHandler(async request => ({ text: JSON.stringify(await request.onPeerAction({
    kind: 'dispatch_tasks', taskKind: 'development', tasks: [{ title: '修复', prompt: '修复' }],
  })) }));
  const sent = lead.sendHomeMessage({ text: '请 Codex 修复登录',
    target: { browserId: 'chrome', tabId: 2, title: '登录', url: 'http://localhost:3100/login' } });
  await sent;
  assert.deepEqual(starts, ['/work/demo']);
});

test('模型猜测会话 ID 或伪造确认无效，明确指定原路径的补充如实报告排队', async t => {
  const { h, lead, turns } = await fixture(t, ['/work/api','/work/web']);
  await lead.sendHomeMessage({ text: '修复 /work/api' });
  await lead.sendHomeMessage({ text: '修复 /work/web' });
  const externalSessionId = (await h.hostApp.app.externalSessions.list())[0]!.externalSessionId;
  h.setRunHandler(async request => {
    const action = { kind: 'external_session', externalAction: 'supplement', externalSessionId } as const;
    await assert.rejects(request.onPeerAction({ ...action, confirmed: true } as typeof action));
    return { text: JSON.stringify(await request.onPeerAction(action)) };
  });
  assert.match((await lead.sendHomeMessage({ text: '不要修改 capital' })).run.result!, /澄清/);
  assert.equal(turns.length, 2);
  const sent = await lead.sendHomeMessage({ text: '给 /work/api 排队追加限制' });
  assert.match(sent.run.result!, /queued_next_turn/);
  assert.match(sent.externalReceipts[0]!, /下一轮.*当前轮仍可能涉及/);
});

test('另一项交办首发未确认时，不能把无指向的补充发给唯一有轮次的任务', async t => {
  const { h, lead, turns, timeouts } = await fixture(t, ['/work/demo', '/work/shop']);
  await lead.sendHomeMessage({ text: '修复 /work/demo' });
  timeouts.add('thread-2');
  await lead.sendHomeMessage({ text: '修复 /work/shop' });
  const sessions = await h.hostApp.app.externalSessions.list();
  assert.ok(sessions[0]?.activeTurnId);
  assert.equal(sessions[1]?.dispatches[0]?.receiptState, 'unknown');
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({
    kind: 'external_session', externalAction: 'supplement',
  })) }));
  assert.match((await lead.sendHomeMessage({ text: '不要改接口' })).run.result!, /澄清/);
  assert.equal(turns.length, 2);
  assert.match((await lead.sendHomeMessage({ text: '给 /work/demo 补充，不要改接口' })).run.result!, /appended_current_turn/);
  assert.equal(turns[2]?.threadId, 'thread-1');
});

test('未归档的已完成任务不阻塞唯一运行中的 Codex 补充，仍须核实目标', async t => {
  const { h, lead, turns, finish } = await fixture(t, ['/work/old', '/work/demo']);
  const old = lead.createTask({ title: '上次的登录修复' });
  lead.sendTaskMessage({ taskId: old.id, text: '无关聊天' });
  await waitUntil(() => lead.getTask(old.id).task.status === 'succeeded');
  await lead.sendHomeMessage({ text: '修复 /work/old' });
  await finish();
  await lead.sendHomeMessage({ text: '让codeex 修复 /work/demo' });
  const sessions = await h.hostApp.app.externalSessions.list();
  const current = sessions.find(s => s.projectPath === '/work/demo')!;
  let externalSessionId = sessions.find(s => s.projectPath === '/work/old')!.externalSessionId;
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({
    kind: 'external_session', externalAction: 'supplement', externalSessionId,
  })) }));
  assert.match((await lead.sendHomeMessage({ text: '别改接口' })).run.result!, /澄清/);
  assert.equal(turns.length, 2);
  externalSessionId = current.externalSessionId;
  const reply = await lead.sendHomeMessage({ text: '不要修改接口' });
  assert.match(reply.run.result!, /appended_current_turn/);
  assert.equal(turns.length, 3);
  assert.partialDeepStrictEqual(turns[2], { threadId: 'thread-2', expectedTurnId: 'turn-2',
    input: [{ text: '不要修改接口' }] });
});

test('内置任务同时执行或被明确点名时不能把补充转给 Codex', async t => {
  const { h, lead, turns } = await fixture(t, ['/work/demo']);
  await lead.sendHomeMessage({ text: '修复 /work/demo' });
  const task = lead.createTask({ title: '整理发票' });
  const done = Promise.withResolvers<void>();
  h.setRunHandler(async r => {
    if (r.text === '处理发票') {
      await done.promise;
      return { text: '已整理' };
    }
    return { text: JSON.stringify(await r.onPeerAction({ kind: 'external_session', externalAction: 'supplement' })) };
  });
  lead.sendTaskMessage({ taskId: task.id, text: '处理发票' });
  try {
    assert.match((await lead.sendHomeMessage({ text: '保留原件' })).run.result!, /澄清/);
  } finally { done.resolve(); }
  await waitUntil(() => lead.getTask(task.id).task.status === 'succeeded');
  assert.match((await lead.sendHomeMessage({ text: '整理发票再加一条' })).run.result!, /澄清/);
  assert.equal(turns.length, 1);
});

test('带空格的引号目录不能被截断到另一个已确认项目', async t => {
  const { lead, starts } = await fixture(t, ['/work/demo', '/work/demo site']);
  await lead.sendHomeMessage({ text: '修复 "/work/demo site" 的登录问题' });
  assert.deepEqual(starts, ['/work/demo site']);
});

test('普通 API 与窗口或监听端口冲突需消歧', async () => {
  const { resolveProject } = await import('../src/codex/project-resolver.ts');
  for (const clue of ['shop','']) {
    const result = resolveProject('别改 API', ['/api','/shop'], [], clue, [], clue ? [] : ['/shop/server']);
    assert.equal(result.selected, undefined);
    assert.deepEqual(result.candidates, ['/api','/shop']);
  }
});

test('没有目录线索时直接交办，使用原生返回目录且不登记为确认项目', { timeout: 5000 }, async t => {
  const { h, lead, starts, file, turns, opened, finish } = await fixture(t, ['/work/shop']);
  const text = '让 Codex 分析这段代码';
  const reply = await lead.sendHomeMessage({ text });
  assert.deepEqual(starts, [undefined]);
  assert.equal(lead.getHome()!.home.pending.length, 0);
  assert.partialDeepStrictEqual(JSON.parse(reply.run.result!), { projectPath: '/Users/native', receiptState: 'running' });
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')).confirmedProjectPaths, ['/work/shop']);
  const sessions = h.hostApp.app.externalSessions;
  const [session] = await sessions.list();
  assert.equal(session!.projectPath, '/Users/native');
  await sessions.supplement({ externalSessionId: session!.externalSessionId, dispatchId: randomUUID(), homeRunId: randomUUID(), userRawText: '再解释一下' });
  assert.partialDeepStrictEqual(turns[1], { threadId: 'thread-1', expectedTurnId: 'turn-1' });
  await assert.rejects(sessions.openNative(session!.externalSessionId), /释放会话/);
  await finish();
  await sessions.openNative(session!.externalSessionId);
  assert.deepEqual(opened, ['codex://threads/thread-1']);
});

test('本地网页指向另一项目时，不能把现场追加给唯一的旧会话', async t => {
  const { h, lead, turns } = await fixture(t, []);
  await lead.sendHomeMessage({ text: '先执行' });
  h.setRunHandler(async request => ({ text: JSON.stringify(await request.onPeerAction({
    kind: 'external_session', externalAction: 'supplement',
  })) }));
  const result = await lead.sendHomeMessage({ text: '帮我修复这个登录问题',
    target: { browserId: 'chrome', tabId: 2, title: '登录', url: 'http://localhost:3100/login' } });
  assert.equal(turns.length, 1);
  assert.match(result.run.result!, /尚未投递/);
});

test('首次访问的监听目录只作为待确认候选', async () => {
  const { resolveProject } = await import('../src/codex/project-resolver.ts');
  assert.deepEqual(resolveProject('修登录', [], [], '', [], ['/work/demo']),
    { selected: undefined, hasCandidates: true, candidates: ['/work/demo'] });
});

test('不能把用户主目录当作所有本地网页所属项目，端口失联时保留消歧', async () => {
  const { resolveProject } = await import('../src/codex/project-resolver.ts');
  const cwd = join(homedir(), 'projects', 'demo');
  const url = 'http://127.0.0.1:3100';
  assert.deepEqual(resolveProject('修复登录', [homedir()], [], url, [], [cwd]),
    { hasCandidates: true, candidates: [cwd], selected: undefined });
  assert.deepEqual(resolveProject('修复登录', [], [], url, [], []),
    { hasCandidates: true, candidates: [], selected: undefined });
});

test('明确指向界面却没有窗口或目录线索时，先向本人询问，避免误投原生默认目录', async t => {
  const { lead, starts } = await fixture(t, []);
  const pending = lead.sendHomeMessage({ text: '这个登录按钮点击没有反应，让 Codex 帮我修复一下。' });
  await waitUntil(() => !!lead.getHome()?.home.pending.length || !!starts.length, '等待目录');
  assert.deepEqual(starts, []);
  const home = lead.getHome()!.home;
  const request = home.pending[0]!.request!;
  assert.equal(request.kind, 'input');
  lead.answerTaskRequest({ taskId: home.id, sessionId: home.primarySessionId, requestId: request.requestId,
    answer: { text: '/work/demo' } });
  await pending;
  assert.deepEqual(starts, ['/work/demo']);
});

test('开发顺位由宿主按用户原话决定，模型改写不能点名或越过顺位', async t => {
  const { h, lead, starts } = await fixture(t, ['/work/demo']);
  h.setRunHandler(async r => {
    if (!r.text.startsWith('交办：')) return { text: '完成' };
    return { text: JSON.stringify(await r.onPeerAction({
      kind: 'dispatch_tasks', taskKind: r.text.includes('整理笔记') ? 'general' : 'development',
      tasks: [{ title: '修复', prompt: '让 Codex 执行' }],
    })) };
  });
  await lead.sendHomeMessage({ text: '交办：修复登录' });
  assert.equal(starts.length, 1);
  for (const text of ['交办：请 Wick 修复登录', '交办：不要用 Codex，修复登录', '交办：不要把项目交给 Codex',
    '交办：不要转给 Codex，修复 demo', '交办：请勿转给 Codex，修复登录', '交办：别交由 Codex 处理', '交办：整理笔记']) {
    assert.match((await lead.sendHomeMessage({ text })).run.result!, /dispatch_tasks/);
  }
  await h.value('externalAgentsUpdateSettings', { developerToolOrder: ['wick','codex'] });
  for (const text of ['交办：修复登录', '交办：修复 Codex 的设置页面']) {
    assert.match((await lead.sendHomeMessage({ text })).run.result!, /dispatch_tasks/);
  }
  assert.match((await lead.sendHomeMessage({ text: '交办：新建一个 Codex 任务，整理笔记' })).run.result!, /dispatch_tasks/);
  assert.equal(starts.length, 1);
  await lead.sendHomeMessage({ text: '交办：让 Codex 修复登录' });
  assert.equal(starts.length, 2);
});

test('内置优先时，新建 Codex 交办把只读代码检查原话发给已确认项目', async t => {
  const { h, lead, starts, turns } = await fixture(t, ['/work/demo']);
  await h.value('externalAgentsUpdateSettings', { developerToolOrder: ['wick', 'codex'] });
  const text = '请新建一次 Codex 交办，只读检查登录项目目录 “/work/demo” 里的 login.css，判断哪个 CSS 属性导致登录按钮点击无效。';
  await lead.sendHomeMessage({ text });
  assert.deepEqual(starts, ['/work/demo']);
  assert.deepEqual(turns.map(turn => turn.input), [[{ type: 'text', text, text_elements: [] }]]);
});

test('新建交办识别执行者，描述项目、引用示例、否定和冲突不能越过顺位', () => {
  assert.equal(developerRequest('帮我新建一个 Codex 任务，检查登录代码'), 'codex');
  assert.equal(developerRequest('创建一条 Wick 交办，检查登录代码'), 'wick');
  assert.equal(developerRequest('新建 Codex 项目，修复登录'), 'auto');
  assert.equal(developerRequest('新建 Codex 任务列表组件'), 'auto');
  assert.equal(developerRequest('解释“请新建一次 Codex 交办”'), 'auto');
  assert.equal(developerRequest('不要新建一次 Codex 交办'), 'wick');
  assert.throws(() => developerRequest('请新建一次 Codex 交办，让 Wick 修复'), /指定了多个执行者/);
});

test('语音误识别的 Codex 别名仍选择 Codex', () => {
 assert.equal(developerRequest('发给 code 修复登录'), 'codex');
 assert.equal(developerRequest('让 Kodak 看一下页面'), 'codex');
 assert.equal(developerRequest('让codeex 修复这个问题。'), 'codex');
 assert.equal(developerRequest('让 code x 修复'), 'codex');
 assert.equal(developerRequest('让 code-x 修复'), 'codex');
 assert.equal(developerRequest('codexx 帮我修复'), 'codex');
 assert.equal(developerRequest('不要让codeex改'), 'wick');
});

test('中文别名与多处点名在规范化后不误判冲突', () => {
  assert.equal(developerRequest('让科德士修复登录'), 'codex');
  assert.equal(developerRequest('交给科德士'), 'codex');
  assert.equal(developerRequest('科德士帮我修复登录'), 'codex');
  assert.equal(developerRequest('用 Codex，发给 code 修复'), 'codex');
  assert.equal(developerRequest('用 codex，交给科德士修复'), 'codex');
  assert.throws(() => developerRequest('用 Codex，让 Wick 修复'), /指定了多个执行者/);
});

test('只否定内容提及 Codex 时不算拒绝 Codex 执行', () => {
  assert.equal(developerRequest('不要改 Codex 的设置页面，让 Codex 修登录'), 'codex');
  assert.equal(developerRequest('不要改 Codex 的设置页面'), 'auto');
  assert.equal(developerRequest('不要用 Codex'), 'wick');
  assert.equal(developerRequest('不要把项目交给 Codex'), 'wick');
  assert.equal(developerRequest('不要转给 Codex，修复 demo'), 'wick');
  assert.equal(developerRequest('不转交给 Codex，修复 demo'), 'wick');
  assert.equal(developerRequest('请勿转给 Codex，修复登录'), 'wick');
  assert.equal(developerRequest('请勿新建 Codex 任务'), 'wick');
  assert.equal(developerRequest('别交由 Codex 处理'), 'wick');
  assert.equal(developerRequest('转给 Codex 修复页面'), 'codex');
});

test('明确交由某个执行者时区分限制动作、拒绝外发和引用的示例', () => {
  assert.equal(developerRequest('让 Codex 修登录，别让 Codex 改接口'), 'codex');
  assert.equal(developerRequest('这件事交由 Codex 处理'), 'codex');
  assert.equal(developerRequest('代码检查交给 Wick'), 'wick');
  assert.equal(developerRequest('请不要交给 Codex 做'), 'wick');
  assert.equal(developerRequest('请解释“交给 Codex，修复按钮”这句话'), 'auto');
  assert.equal(developerRequest('让 Code 打开这个项目'), 'auto');
  assert.throws(() => developerRequest('让 Codex 处理，不要交给 Codex'), /执行者/);
});

test('否定外发不因部分匹配推翻内置优先，禁止截图的首发与追加均不抓帧', async t => {
  const { h, lead, starts, turns } = await fixture(t, ['/work/demo']);
  await h.value('externalAgentsUpdateSettings', { developerToolOrder: ['wick','codex'] });
  for (const text of ['这次不能交给 Codex 修复', '不允许交给 Codex 执行', '不发给 Codex', '不可以交由 Codex 来处理']) {
    assert.equal(developerRequest(text), 'wick', text);
    await lead.sendHomeMessage({ text });
  }
  assert.deepEqual(starts, []);
  let captures = 0;
  const home = new HomeCoordinator({ lead, legacyHomeTaskId: () => null, onMigrated() {},
    autoContext: { apply: async () => { captures++; return { runtimeContextBlock: '窗口：私人内容' }; } },
  });
  await home.sendHomeMessage({ text: '让 Codex 修复 demo，不要发送截图' });
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({
    kind: 'external_session', externalAction: 'supplement',
  })) }));
  await home.sendHomeMessage({ text: '给 Codex 补充一下，不要把截图发出去' });
  assert.equal(captures, 0);
  assert.equal(turns.length, 2);
  assert.doesNotMatch(JSON.stringify(turns), /私人内容/);
});

test('原话中对 Codex 的行为限制不得把整次开发交办转给内置执行者', async t => {
  const { h, lead, starts, turns } = await fixture(t, ['/work/demo']);
  await h.value('externalAgentsUpdateSettings', { developerToolOrder: ['wick', 'codex'] });
  const text = '让 Codex 修复 demo，别让 Codex 修改后端接口';
  await lead.sendHomeMessage({ text });
  assert.deepEqual(starts, ['/work/demo']);
  assert.partialDeepStrictEqual(turns[0], { input: [{ text }] });
});

test('委派否定的常用口语变体不外发，窗口指令前后都可以禁止上传', async t => {
  for (const text of ['这次不需要交给 Codex', '无需交给 Codex', '不必让 Codex 处理', '这次不打算发给 Codex']) {
    assert.equal(developerRequest(text), 'wick', text);
  }
  const { lead, turns } = await fixture(t, ['/work/demo']);
  let captured = 0;
  const home = new HomeCoordinator({ lead, legacyHomeTaskId: () => null, onMigrated() {},
    autoContext: { apply: async () => { captured++; return { runtimeContextBlock: '窗口：私人内容' }; } },
  });
  for (const text of ['截图不要上传', '不需要发送截图', '不必抓取画面', '截图无需分享', '选中文本不允许外发']) {
    await home.sendHomeMessage({ text: '让 Codex 修复 demo，' + text });
  }
  assert.equal(captured, 0);
  assert.doesNotMatch(JSON.stringify(turns), /私人内容/);
});

test('页面标题中的其他端口不能覆盖明确选中标签的真实地址', async t => {
  const { lead, starts } = await fixture(t, ['/work/demo','/work/shop']);
  await lead.sendHomeMessage({ text: '这个登录按钮没有反应，让 Codex 修复',
    target: { browserId: 'chrome', tabId: 21, title: 'http://localhost:3100', url: 'http://localhost:3200/login' } });
  assert.deepEqual(starts, ['/work/shop']);
});

test('补充有被排除的目录及单个冲突候选，也不能发送给唯一在跟进的会话', async t => {
  const { h, lead, turns } = await fixture(t, ['/work/shop','/work/demo']);
  await lead.sendHomeMessage({ text: '请 Codex 修复 shop' });
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({
    kind: 'external_session', externalAction: 'supplement',
  })) }));
  const reply = await lead.sendHomeMessage({ text: '别改 demo 的接口，修复 demo，再看看这个页面', autoRuntimeContext: '窗口：shop' });
  assert.match(reply.run.result!, /尚未投递/);
  for (const text of ['不转交给 Codex，先说说怎么做', '请勿转给 Codex', '不要转给 Code X']) {
    const denied = await lead.sendHomeMessage({ text });
    assert.partialDeepStrictEqual(JSON.parse(denied.run.result!), {
      kind: 'external_status', notice: '尚未操作，请向用户澄清目标会话。',
    }, text);
  }
  assert.equal(turns.length, 1);
});

test('排除、网页路由和中文子串不能单独成为已确认的交办目录', async () => {
  const { resolveProject } = await import('../src/codex/project-resolver.ts');
  const paths = ['/work/demo', '/work/shop', '/work/商城'];
  const resolve = (text: string, clue = '') => resolveProject(text, paths, [], clue, [], []);
  for (const text of ['不要动 demo，处理刚才那个项目', '别发给 “/work/demo”', '在另一个项目里修复登录']) {
    const result = resolve(text, 'demo');
    assert.equal(result.selected, undefined, text);
    assert.equal(result.hasCandidates, true, text);
  }
  assert.deepEqual(resolve('不要动 demo，改 shop').candidates, ['/work/shop']);
  for (const text of ['别改 demo 的接口，修复 demo', '不要让 demo 变慢', '别动 demo，修复登录']) {
    assert.equal(resolve(text, 'shop').selected, undefined, text);
    assert.equal(resolve(text, 'shop').hasCandidates, true);
  }
  assert.equal(resolve('修复新商城').selected, undefined);
  assert.equal(resolve('修复商城的下单流程').selected, '/work/商城');
  assert.equal(resolve('修复新商城').hasCandidates, true);
  assert.deepEqual(resolve('看看 /api/login 为什么失败').candidates, []);
  assert.deepEqual(resolve('https://example.org/demo/login 接口返回 500').candidates, []);
  assert.equal(resolve('目录 “/api/login”').candidates[0], '/api/login');
});

test('排除的项目不会因窗口同名而直接投递，也不会退回默认目录', async t => {
  const { lead, starts } = await fixture(t, ['/work/demo']);
  const pending = lead.sendHomeMessage({ text: '别动 demo，帮我修另一个项目', autoRuntimeContext: '窗口：demo' });
  await waitUntil(() => starts.length > 0 || !!lead.getHome()?.home.pending.length);
  assert.deepEqual(starts, []);
  const home = lead.getHome()!.home;
  const request = home.pending[0]!.request!;
  assert.equal(request.kind, 'input');
  lead.answerTaskRequest({ taskId: home.id, sessionId: home.primarySessionId, requestId: request.requestId,
    answer: { text: '/work/shop' } });
  await pending;
  assert.deepEqual(starts, ['/work/shop']);
});

test('不能把排除的会话作为补充或跳转目标，唯一活跃会话也不例外', async t => {
  const { h, lead, turns, opened, finish } = await fixture(t, ['/work/demo', '/work/shop']);
  await lead.sendHomeMessage({ text: '修复 demo' });
  await lead.sendHomeMessage({ text: '修复 shop' });
  const demo = (await h.hostApp.app.externalSessions.list()).find(s => s.projectPath === '/work/demo')!;
  h.setRunHandler(async r => ({ text: JSON.stringify(await r.onPeerAction({ kind: 'external_session',
    externalAction: r.text.includes('打开') ? 'open' : 'supplement',
    ...(r.text.includes('指定') ? { externalSessionId: demo.externalSessionId } : {}),
  })) }));
  for (const text of ['别发给 demo，给另一个补一句', '不要发给指定的 ' + demo.externalSessionId]) {
    const reply = await lead.sendHomeMessage({ text });
    assert.match(reply.run.result!, /澄清/);
  }
  await finish();
  assert.match((await lead.sendHomeMessage({ text: '别打开 demo，打开另一个' })).run.result!, /澄清/);
  assert.match((await lead.sendHomeMessage({ text: '不要发给 shop' })).run.result!, /澄清/);
  assert.equal(turns.length, 2);
  assert.deepEqual(opened, []);
});
