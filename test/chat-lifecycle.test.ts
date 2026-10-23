import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import type { Agent } from '../src/domain.ts';

test('聊天主链路：发送与流式事件、停止、再次发送、失败反馈均保持可用', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-chat-lifecycle-'));
  const repo = join(root, 'repo'); await mkdir(repo);
  const store = new Store(join(root, 'state.sqlite'));
  let calls = 0;
  const agent: Agent = { async run(request) {
    calls++;
    if (calls === 1) {
      request.onEvent({ kind: 'message', text: '第一轮流式片段', exitCode: null });
      if (request.signal.aborted) throw new Error('已停止');
      await new Promise((_, reject) => request.signal.addEventListener('abort', () => reject(new Error('已停止')), { once: true }));
      return null;
    }
    if (calls === 2) {
      request.onEvent({ kind: 'message', text: '第二轮流式片段', exitCode: null });
      return { text: '停止后再次发送成功' };
    }
    throw new Error('模拟供应商失败');
  } };
  const lead = new Workbench({ store, agent, directory: root });
  const project = await lead.addProject({ path: repo });
  try {
    const first = lead.sendMessage({ id: project.id, text: '第一条，请停止' });
    await new Promise(resolve => setImmediate(resolve));
    assert.ok(lead.events(project.id, 0).some(event => event.runId === first.id && event.kind === 'message' && event.text === '第一轮流式片段'));
    lead.cancel(project.id);
    await lead.wait(project.id);
    assert.equal(lead.inspect(project.id).busy, false);
    assert.match(lead.inspect(project.id).messages.at(-1)?.text ?? '', /已停止/);

    const second = lead.sendMessage({ id: project.id, text: '停止后再次发送' });
    await lead.wait(project.id);
    assert.ok(lead.events(project.id, 0).some(event => event.runId === second.id && event.kind === 'message' && event.text === '第二轮流式片段'));
    assert.equal(lead.inspect(project.id).messages.at(-1)?.text, '停止后再次发送成功');

    lead.sendMessage({ id: project.id, text: '触发失败反馈' });
    await lead.wait(project.id);
    const failure = lead.inspect(project.id).messages.at(-1);
    assert.equal(failure?.role, 'system');
    assert.match(failure?.text ?? '', /模拟供应商失败/);
    assert.equal(calls, 3);
  } finally {
    await lead.shutdown(); store.close(); await rm(root, { recursive: true, force: true });
  }
});
