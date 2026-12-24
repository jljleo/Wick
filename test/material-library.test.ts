import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, stat, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { test, type TestContext } from 'node:test';
import { Store } from '../src/storage/store.ts';
import type { ExternalSession } from '../src/storage/external-session-contract.ts';
import { MaterialLibrary } from '../src/electron/material-library.ts';

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'wick-materials-'));
  const store = new Store(join(dir, 'tasks.sqlite'));
  t.after(async () => { store.close(); await rm(dir, { recursive: true, force: true }); });
  const { task, session } = store.workspace.createTask({
    title: '周报', model: { provider: 'test', model: 'test', thinkingLevel: 'off' },
  });
  const run = store.agents.startTurn(session.id, '请整理上周进展', null);
  store.agents.finishTurn(session.id, run.id, 'succeeded', '前言。已经完成一个重要功能。参考 [1]。', null);
  const [user, reply] = store.agents.messages(session.id);
  const source = { kind: 'message' as const, taskId: task.id, messageId: reply!.id };
  const root = join(dir, 'materials');
  const calls: string[] = [];
  const sessions: ExternalSession[] = [];
  const deps = {
    root, store,
    codex: async () => sessions,
    screenshot: async () => 'data:image/png;base64,iVBORw0KGgo=',
    rewrite: async (text: string) => { calls.push(text); return '完成一项功能'; },
  };
  return { store, deps, source, root, sessions, user: { ...source, messageId: user!.id }, session, calls,
    original: reply!.text, library: new MaterialLibrary(deps) };
}

test('仅编辑 Wick 文字稿，自动保留同一份结果，历史和引用独立于会话原文', async t => {
  const { source, library, original, user, root, deps, store, session } = await fixture(t);
  const before = await library.read(source);
  assert.equal(before.text, original);
  assert.equal(before.revision, 0);
  assert.equal(before.editable, true);
  assert.equal((await library.read(user)).editable, false);
  assert.deepEqual(await library.list(''), []);
  await assert.rejects(library.read({ ...source, taskId: randomUUID() }));
  await assert.rejects(library.change(user, { action: 'save', revision: 0, text: '改原文', notes: [] }), /只读/);
  const notes = [{ quote: '前言', body: '保留此段' }];
  const draft = await library.change(source, { action: 'save', revision: 0, text: '手写 ' + original, notes });
  assert.equal(draft.text, '手写 ' + original);
  assert.equal(draft.history[0]!.text, original);
  assert.equal(draft.kept, true);
  const [file] = await readdir(root);
  assert.equal((await stat(join(root, file!))).mode & 0o777, 0o600);
  assert.equal((await stat(root)).mode & 0o777, 0o700);
  const reopened = new MaterialLibrary(deps);
  assert.deepEqual(await reopened.read(source), draft);
  assert.deepEqual((await reopened.list('手写')).map(item => item.source), [source]);
  const restored = await reopened.change(source, { action: 'restore', revision: draft.revision, version: 0 });
  assert.equal(restored.text, original);
  assert.equal(restored.history[0]!.text, draft.text);
  assert.deepEqual(restored.notes, notes);
  assert.equal(store.agents.messages(session.id)[1]!.text, original);
  await reopened.change(source, { action: 'keep', revision: restored.revision, kept: false });
  assert.deepEqual(await reopened.list(''), []);
  assert.equal((await reopened.read(source)).text, original);
});

test('并发存稿只接纳一份，归档撤销访问，删除清理私有版本', async t => {
  const { source, store, library, root } = await fixture(t);
  const saves = await Promise.allSettled(['甲', '乙'].map(text =>
    library.change(source, { action: 'save', revision: 0, text, notes: [] })));
  assert.equal(saves.filter(item => item.status === 'fulfilled').length, 1);
  assert.equal((await library.read(source)).revision, 1);
  store.workspace.updateTask(source.taskId, { archivedAt: new Date().toISOString() });
  await assert.rejects(library.read(source), /归档/);
  assert.deepEqual(await library.list(''), []);
  await library.prune();
  assert.equal((await readdir(root)).length, 1);
  store.workspace.updateTask(source.taskId, { archivedAt: null });
  assert.equal((await library.read(source)).revision, 1);
  store.workspace.deleteTask(source.taskId);
  await assert.rejects(library.read(source));
  await library.prune();
  assert.deepEqual(await readdir(root), []);
});

test('选区改写只带当前段，候选不改正文，改短能撤销，延迟结果不得覆盖新稿', async t => {
  const { source, user, library, calls, deps } = await fixture(t);
  const text = '改过的开头 这里需要精简的段落 [1]';
  await library.change(source, { action: 'save', revision: 0, text, notes: [] });
  const request = { action: 'rewrite' as const, revision: 1, start: text.indexOf('这里'), end: text.indexOf(' [1]'), style: 'alternative' as const };
  const signal = new AbortController().signal;
  const proposed = await library.rewrite(source, request, signal);
  assert.equal(proposed.candidate, '完成一项功能');
  assert.equal((await library.read(source)).text, text);
  assert.deepEqual(calls, ['这里需要精简的段落']);
  await assert.rejects(library.rewrite(user, { ...request, revision: 0 }, signal));
  await assert.rejects(library.rewrite(source, { ...request, end: 500 }, signal));
  assert.equal(calls.length, 1);
  const result = await library.rewrite(source, { ...request, style: 'shorten' }, signal);
  assert.equal(result.document?.text, '改过的开头 完成一项功能 [1]');
  assert.equal(result.document?.history[0]?.text, text);
  const sent = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<string>();
  deps.rewrite = async () => { sent.resolve(); return answer.promise; };
  const pending = library.rewrite(source, { ...request, style: 'shorten', revision: 2, start: 0, end: 5 }, signal);
  await sent.promise;
  await library.change(source, { action: 'save', revision: 2, text: '用户新稿', notes: [] });
  answer.resolve('短');
  await assert.rejects(pending, /已更新/);
  assert.equal((await library.read(source)).text, '用户新稿');
});

test('图像每次重验原任务和证据，批注不落原图，权限失效后固定与搜索也不可见', async t => {
  const { source, session, root, library, deps } = await fixture(t);
  const image = { kind: 'image' as const, taskId: source.taskId, sessionId: session.id, eventId: 8, path: 'capture.png' };
  const notes = [{ body: '检查对齐', region: { x: 0.2, y: 0.1, width: 0.3, height: 0.2 } }];
  await assert.rejects(library.change(source, { action: 'save', revision: 0, notes }));
  await library.change(image, { action: 'save', revision: 0, notes });
  assert.deepEqual((await library.read(image)).notes, notes);
  assert.ok(!(await readFile(join(root, (await readdir(root))[0]!), 'utf8')).includes('base64'));
  deps.screenshot = async () => { throw new Error('访问失效'); };
  await assert.rejects(library.read(image), /访问失效/);
  assert.deepEqual(await library.list(''), []);
});

test('Codex 必须仍在跟进，简报区分自报、证据、缺口和待决定，不允许编辑伪造结果', async t => {
  const { library, sessions } = await fixture(t);
  const source = { kind: 'codex' as const, externalSessionId: randomUUID(), dispatchId: randomUUID() };
  sessions.push({
    externalSessionId: source.externalSessionId, externalThreadId: 'thread', title: '登录', projectPath: '/tmp/demo',
    provider: 'codex', followState: 'following', activeTurnId: null, lastKnownStatus: 'completed',
    lastVerifiedTurnId: 'turn', lastNotifiedTurnId: null,
    dispatches: [{ dispatchId: source.dispatchId, externalSessionId: source.externalSessionId, externalTurnId: 'turn',
      homeRunId: randomUUID(), kind: 'initial', userRawText: '不要暴露额外上下文', receiptState: 'completed',
      deliveryMode: 'started', createdAt: new Date().toISOString(), verification: {
        requirements: ['修复'], reportedItems: ['修好了'], verifiedItems: ['单测通过'], unverifiedGaps: ['键盘操作'],
        needsUserDecision: ['是否发布'], pendingNextTurnSupplements: [], wickTokens: 0, externalTokens: null, read: true, followupId: null,
      } }],
  });
  const doc = await library.read(source);
  assert.equal(doc.editable, false);
  assert.match(doc.text, /未核实[\s\S]*键盘操作[\s\S]*决定[\s\S]*是否发布[\s\S]*自报[\s\S]*修好了[\s\S]*证据[\s\S]*单测通过/);
  assert.ok(!doc.text.includes('额外上下文'));
  await assert.rejects(library.read({ ...source, externalSessionId: randomUUID() }));
  sessions[0]!.followState = 'stopped';
  await assert.rejects(library.read(source));
});

test('按标题找资料只取唯一匹配的活跃任务最近一条回答，用户追问未答和同名资料均拒绝猜测', async t => {
  const { library, store, session, source } = await fixture(t);
  assert.deepEqual(library.answer('周报'), source);
  assert.equal(library.answer(), undefined);
  const turn = store.agents.startTurn(session.id, '还要补充', null);
  assert.equal(library.answer('周报'), undefined);
  store.agents.finishTurn(session.id, turn.id, 'succeeded', '补充后的版本', null);
  assert.notEqual(library.answer('周报')?.messageId, source.messageId);
  store.workspace.createTask({ title: '周报', model: { provider: 'test', model: 'test', thinkingLevel: 'off' } });
  assert.equal(library.answer('周报'), undefined);
});

test('资料根目录被替换为符号链接时不能读写、检索或清理链接外的文件', async t => {
  const { source, library, root } = await fixture(t);
  const outside = await mkdtemp(join(tmpdir(), 'wick-other-'));
  t.after(() => rm(outside, { recursive: true, force: true }));
  await symlink(outside, root);
  await assert.rejects(library.change(source, { action: 'save', revision: 0, text: '新版', notes: [] }));
  await assert.rejects(library.list(''));
  await assert.rejects(library.prune());
  assert.deepEqual(await readdir(outside), []);
});

test('取消保留后继续编辑尊重偏好，超过二十次修改仍能恢复原始回答', async t => {
  const { source, original, library } = await fixture(t);
  await library.change(source, { action: 'keep', revision: 0, kept: false });
  for (let i = 1; i <= 24; i++) {
    await library.change(source, { action: 'save', revision: i, text: '第' + i + '稿', notes: [] });
  }
  const last = await library.read(source);
  assert.equal(last.kept, false);
  assert.equal(last.history.length, 20);
  assert.equal(last.history.at(-1)?.text, original);
  assert.equal((await library.change(source, { action: 'restore', revision: last.revision, version: last.history.at(-1)!.version })).text, original);
});

test('已打开的图片检查和搜索仅重验文件访问，展示前仍读取并验证原图', async t => {
  const { deps, source, session } = await fixture(t);
  const image = { kind: 'image' as const, taskId: source.taskId, sessionId: session.id, eventId: 18, path: 'capture.png' };
  let reads = 0;
  let allowed = true;
  const library = new MaterialLibrary({
    ...deps,
    checkScreenshot: async () => { if (!allowed) throw Error('失效'); },
    screenshot: async () => { reads++; return 'data:image/png;base64,iVBORw0KGgo='; },
  });
  await library.checkAccess(image);
  assert.equal((await library.list('', [image])).length, 1);
  assert.equal(reads, 0);
  await library.read(image);
  assert.equal(reads, 1);
  allowed = false;
  await assert.rejects(library.checkAccess(image), /失效/);
  assert.deepEqual(await library.list('', [image]), []);
});
