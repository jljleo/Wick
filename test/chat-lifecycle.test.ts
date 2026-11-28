import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';
import { Workbench } from '../src/core/workbench.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';

test('Browser Agent 支持流式事件、停止后继续与失败反馈', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-chat-lifecycle-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  let calls = 0;
  const runtime = new FakeRuntime(async turn => {
    calls++;
    if (calls === 1) {
      turn.onEvent({ kind: 'message', text: '第一轮流式片段', exitCode: null });
      await new Promise((_, reject) => {
        if (turn.signal.aborted) reject(new Error('已停止'));
        else turn.signal.addEventListener('abort', () => reject(new Error('已停止')), { once: true });
      });
    }
    if (calls === 2) {
      turn.onEvent({ kind: 'message', text: '第二轮流式片段', exitCode: null });
      return { text: '停止后再次发送成功' };
    }
    throw new Error('模拟供应商失败');
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  const task = lead.createTask({ title: '浏览器任务' });
  try {
    const first = lead.sendTaskMessage({ taskId: task.id, text: '第一条，请停止' });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(lead.events(task.id, 0).some(event =>
      event.runId === first.runId && event.kind === 'message' && event.text === '第一轮流式片段'));
    await lead.cancelTask(task.id);
    assert.equal(lead.getTask(task.id).task.status, 'cancelled');

    const second = lead.sendTaskMessage({ taskId: task.id, text: '停止后再次发送' });
    await lead.wait(task.primarySessionId);
    assert.ok(lead.events(task.id, 0).some(event =>
      event.runId === second.runId && event.kind === 'message' && event.text === '第二轮流式片段'));
    assert.equal(lead.getTask(task.id).messages.at(-1)?.text, '停止后再次发送成功');

    lead.sendTaskMessage({ taskId: task.id, text: '触发失败反馈' });
    await lead.wait(task.primarySessionId);
    const failure = lead.getTask(task.id).messages.at(-1);
    assert.equal(failure?.role, 'system');
    assert.match(failure?.text ?? '', /模拟供应商失败/);
    assert.equal(calls, 3);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
