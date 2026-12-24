import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { IPC_MANIFEST, type IpcMethod } from '../src/electron/ipc-manifest.ts';
import type { MaterialResult } from '../src/electron/material-contract.ts';
import { createProactivityHostHarness, waitUntil, type HostHarness } from './proactivity-host-harness.ts';

async function fixture(t: TestContext) {
  const host = await createProactivityHostHarness();
  t.after(host.cleanup);
  async function task(title: string) {
    host.setRunHandler(async () => ({ text: title + '的内容' }));
    const task = await host.value('createTask', { title }) as { id: string };
    await host.value('sendTaskMessage', { taskId: task.id, text: '整理', requestId: randomUUID() });
    const detail = () => host.hostApp.app.lead!.getTask(task.id);
    await waitUntil(() => detail().task.status === 'succeeded');
    return { kind: 'message', taskId: task.id, messageId: detail().messages.at(-1)!.id } as const;
  }
  const invoke = (window: HostHarness['windows'][number], method: IpcMethod, input?: unknown, spoof = false) => {
    const sender = window.webContents;
    return host.handlers.get(IPC_MANIFEST[method].channel)!({
      sender, senderFrame: spoof ? { url: sender.mainFrame.url } : sender.mainFrame,
    }, input);
  };
  return { host, task, invoke };
}

test('多资料窗按真实窗口和顶层 frame 识别，仅能读写自己的资料，来源匹配失败不创建空窗', async t => {
  const { host, task, invoke } = await fixture(t);
  const a = await task('周报');
  const b = await task('登录');
  const read = { action: 'read' };
  assert.equal((await host.call('materialPanel', read)).error?.code, 'WICK_403');
  assert.equal((await host.call('openMaterial', { ...a, taskId: b.taskId })).ok, false);
  assert.equal(host.windows.length, 2);
  await Promise.all([host.value('openMaterial', a), host.value('openMaterial', a)]);
  await host.value('openMaterial', b);
  assert.equal(host.windows.length, 4);
  const first = host.windows[2]!;
  const second = host.windows[3]!;
  assert.ok(first.webContents.mainFrame.url.endsWith('?window=material'));
  assert.equal(first.isVisible(), true);
  assert.notDeepEqual(first.getBounds(), second.getBounds());
  assert.ok(first.bounds.y >= 25);
  for (const method of ['getWorkspace', 'openMainWindow', 'openMaterial', 'listMaterials', 'respondToTaskApproval'] as const) {
    assert.equal((await invoke(first, method, a)).error?.code, 'WICK_403', method);
  }
  assert.equal((await invoke(first, 'materialPanel', read, true)).error?.code, 'WICK_403');
  assert.equal((await invoke(first, 'materialPanel', { ...read, source: b })).error?.code, 'INVALID_INPUT');
  const get = async (panel: typeof first) => ((await invoke(panel, 'materialPanel', read)).value as MaterialResult).view!;
  assert.equal((await get(first)).text, '周报的内容');
  assert.equal((await get(second)).text, '登录的内容');
  assert.equal((await invoke(first, 'materialPanel', { action: 'save', text: '新稿', revision: 0, notes: [] })).ok, true);
  assert.equal((await get(first)).text, '新稿');
  assert.equal((await get(second)).text, '登录的内容');
  assert.equal((await invoke(first, 'materialPanel', { action: 'quote', revision: 0, start: 0, end: 2 })).ok, false);
  assert.equal((await invoke(first, 'materialPanel', { action: 'quote', revision: 1, start: 0, end: 2 })).ok, true);
  const quotes = host.pushed.filter(item => (item.payload as { kind?: string }).kind === 'material-quote');
  assert.equal(quotes.length, 1);
  assert.equal(quotes[0]!.window, host.windows[0]);
  assert.equal((quotes[0]!.payload as { text: string }).text, '新稿');
  const original = first.getBounds();
  await invoke(first, 'materialPanel', { action: 'pin', pinned: true });
  await invoke(first, 'materialPanel', { action: 'focus', enabled: true });
  assert.equal((await get(second)).focused, true);
  const x = first.getBounds();
  const y = second.getBounds();
  assert.ok(x.x + x.width <= y.x || y.x + y.width <= x.x);
  await invoke(second, 'materialPanel', { action: 'focus', enabled: false });
  assert.deepEqual(first.getBounds(), original);
  assert.equal((await get(first)).pinned, true);
  const archive = host.value('archiveTask', { taskId: a.taskId, archived: true });
  await waitUntil(() => host.pushed.some(item => item.window === first && (item.payload as { kind?: string }).kind === 'material-close'), '请求保存');
  assert.equal(first.destroyed, false);
  assert.equal((await host.call('openMaterial', a)).ok, false, '归档期间不得再次打开来源');
  assert.equal((await invoke(first, 'materialPanel', { action: 'save', text: '最后一笔新稿', revision: 1, notes: [] })).ok, true);
  await invoke(first, 'materialPanel', { action: 'close' });
  await archive;
  await waitUntil(() => first.destroyed, '归档后立即撤窗');
  assert.equal((await invoke(first, 'materialPanel', read)).error?.code, 'WICK_403');
  assert.equal(second.isVisible(), true);
  assert.equal((await host.value('listMaterials', { query: '新稿' }) as unknown[]).length, 0);
  await invoke(second, 'materialPanel', { action: 'close' });
  assert.equal(second.destroyed, true);
});

test('资料窗有未完成批注时可阻止归档和删除，下次处理成功后只关闭归属窗口', async t => {
  const { host, task, invoke } = await fixture(t);
  const source = await task('会议');
  await host.value('openMaterial', source);
  const panel = host.windows[2]!;
  for (const method of ['archiveTask', 'deleteTask'] as const) {
    host.pushed.length = 0;
    const pending = host.call(method, { taskId: source.taskId, ...(method === 'archiveTask' && { archived: true }) });
    await waitUntil(() => host.pushed.some(item => item.window === panel && (item.payload as { kind: string }).kind === 'material-close'), method);
    await invoke(panel, 'materialPanel', { action: 'stay' });
    assert.equal((await pending).error?.code, 'WICK_409');
    assert.ok((await invoke(panel, 'materialPanel', { action: 'read' })).ok);
    assert.equal(panel.destroyed, false);
  }
  await invoke(panel, 'materialPanel', { action: 'close' });
  await host.value('archiveTask', { taskId: source.taskId, archived: true });
});

test('选区发送到来源会话的供应商，配置失效拒绝改写，不回退到全局默认', async t => {
  const { host, task, invoke } = await fixture(t);
  const source = await task('周报');
  const { runtime } = host;
  const snapshot = runtime.snapshot();
  const calls: string[] = [];
  const other = { ...snapshot.catalog[0]!, id: 'unrelated' };
  const catalog = [other, ...snapshot.catalog];
  runtime.snapshot = () => ({ ...snapshot, catalog, settings: {
    ...snapshot.settings, agent: { ...snapshot.settings.agent, provider: 'unrelated' },
  } });
  runtime.completeJson = async input => { calls.push(input.provider + '/' + input.userPrompt); return { rawText: '简报' }; };
  await host.value('openMaterial', source);
  const panel = host.windows[2]!;
  const rewrite = { action: 'rewrite', style: 'alternative', revision: 0, start: 0, end: 2 };
  assert.ok((await invoke(panel, 'materialPanel', rewrite)).ok);
  assert.deepEqual(calls, ['fixture/周报']);
  catalog.pop();
  assert.equal((await invoke(panel, 'materialPanel', rewrite)).error?.code, 'WICK_409');
  assert.deepEqual(calls, ['fixture/周报']);
  await invoke(panel, 'materialPanel', { action: 'close' });
});

test('资料清理失败不覆写已提交的删除结果', async t => {
  const { host, task } = await fixture(t);
  const source = await task('纪要');
  const outside = join(host.root, 'outside');
  await mkdir(outside);
  await symlink(outside, join(host.profile, 'data', 'materials'));
  const result = await host.call('deleteTask', { taskId: source.taskId });
  assert.ok(result.ok, result.error?.message ?? '删除失败');
  assert.equal((await host.call('getTask', { taskId: source.taskId })).ok, false);
});
