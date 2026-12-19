import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { createProactivityHostHarness, waitUntil } from './proactivity-host-harness.ts';
import { AutoContextCoordinator, createAutoContextSubmitter } from '../src/screen/auto-context.ts';
import type { DesktopOsPort } from '../src/desktop/desktop-os-port.ts';
import { developerRequest } from '../src/core/workbench.ts';
import { HomeCoordinator } from '../src/electron/home-coordinator.ts';
import { createHomeOrchestrationTools } from '../src/core/home-orchestration-tools.ts';

async function fixture(t: TestContext, confirmed: string[], known: string[] = []) {
  const starts: (string | undefined)[] = [];
  const turns: { threadId: string; expectedTurnId?: string; input: unknown[] }[] = [];
  const opened: string[] = [];
  let emit!: (event: unknown) => void;
  const h = await createProactivityHostHarness(() => ({
    async probeEnvironment() { return { version: '0.178.0', loggedIn: true, desktopInstalled: true }; },
    async knownProjects(port?: number) {
      return { paths: known, listeners: port === 3100 ? ['/work/demo/frontend'] : [] };
    },
    async openDesktop(url: string) { opened.push(url); },
    connect: listener => { emit = listener; return ({
      async startSession(path) { return { thread: { id: 'thread-' + starts.push(path), cwd: path ?? '/Users/native' } }; },
      async sendTurn(input) {
        turns.push(input);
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
  async function finish() {
    emit({method:'turn/completed',params:{threadId:'thread-1',turn:{id:'turn-1',status:'completed'}}});
    await waitUntil(async () => (await h.hostApp.app.externalSessions.list())[0]?.canOpenNative === true);
  }
  return { h, file, lead, starts, turns, opened, finish };
}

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
      getFrontmostContext: async () => ({ pid: 234, appName: 'Safari', windowTitle: 'demo', selectedText: '登录失败' }),
    } as unknown as DesktopOsPort,
    captureFrame: async () => ({ image: { data, mimeType: 'image/png' }, appName: 'Safari', windowTitle: 'demo' }),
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
  const rejected = await lead.sendHomeMessage({ text: '排队补充',
    target: { browserId: 'chrome', tabId: 1, title: 'demo', url: 'http://localhost:3100' } });
  assert.match(rejected.run.result!, /"receiptState":"failed"/);
  assert.doesNotMatch(rejected.run.result!, /queued_next_turn/);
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
  for (const text of ['交办：请 Wick 修复登录', '交办：不要用 Codex，修复登录', '交办：不要把项目交给 Codex', '交办：整理笔记']) {
    assert.match((await lead.sendHomeMessage({ text })).run.result!, /dispatch_tasks/);
  }
  await h.value('externalAgentsUpdateSettings', { developerToolOrder: ['wick','codex'] });
  for (const text of ['交办：修复登录', '交办：修复 Codex 的设置页面']) {
    assert.match((await lead.sendHomeMessage({ text })).run.result!, /dispatch_tasks/);
  }
  assert.equal(starts.length, 1);
  await lead.sendHomeMessage({ text: '交办：让 Codex 修复登录' });
  assert.equal(starts.length, 2);
});

test('语音误识别的 Codex 别名仍选择 Codex', () => {
 assert.equal(developerRequest('发给 code 修复登录'), 'codex');
 assert.equal(developerRequest('让 Kodak 看一下页面'), 'codex');
});
