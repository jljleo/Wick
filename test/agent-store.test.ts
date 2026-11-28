import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { newAgent } from '../src/core/agent-contract.ts';
import { Store } from '../src/storage/store.ts';

const model = { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' as const };

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'codelead-agent-store-'));
  const path = join(root, 'tasks.sqlite');
  let store = new Store(path);
  return {
    path,
    get store() { return store; },
    reopen() { store.close(); store = new Store(path); },
    async close() { store.close(); await rm(root, { recursive: true, force: true }); },
  };
}

test('会话独立保存消息、执行与事件，重开后身份和历史保留', async () => {
  const f = await fixture();
  const a = newAgent({ title: '价格任务', model });
  const b = newAgent({ title: '另一任务', model });
  try {
    f.store.agents.create(a);
    f.store.agents.create(b);
    const run = f.store.agents.startTurn(a.id, '查询公开价格', null);
    assert.throws(() => f.store.agents.startTurn(a.id, '重复执行', null), /正在处理/);
    assert.throws(() => f.store.agents.event(a.id, randomUUID(), {
      kind: 'status', text: '错误归属', exitCode: null,
    }), /执行归属/);
    f.store.agents.event(a.id, run.id, { kind: 'message', text: '正在读取', exitCode: null });
    f.store.agents.finishTurn(a.id, run.id, 'succeeded', '整理完成', null);

    assert.deepEqual(f.store.agents.messages(a.id).map(message => message.role), ['user', 'assistant']);
    assert.equal(f.store.agents.messages(b.id).length, 0);
    assert.equal(f.store.agents.latestRun(a.id)?.result, '整理完成');
    assert.equal(f.store.agents.latestRun(b.id), null);
    assert.equal(f.store.agents.runs(a.id)[0]?.status, 'succeeded');

    f.reopen();
    assert.equal(f.store.agents.get(a.id).id, a.id);
    assert.equal(f.store.agents.messages(a.id).at(-1)?.text, '整理完成');
    assert.equal(f.store.agents.latestRun(a.id)?.result, '整理完成');
    assert.equal(f.store.agents.events([a.id])[0]?.text, '正在读取');
  } finally {
    await f.close();
  }
});

test('运行中的会话不能删除，结束后删除会级联清理消息、执行和事件', async () => {
  const f = await fixture();
  const agent = newAgent({ title: '待删除任务', model });
  try {
    f.store.agents.create(agent);
    const run = f.store.agents.startTurn(agent.id, '开始', null);
    f.store.agents.event(agent.id, run.id, { kind: 'status', text: '已开始', exitCode: null });
    assert.throws(() => f.store.agents.delete(agent.id), /未结束/);
    f.store.agents.finishTurn(agent.id, run.id, 'cancelled', null, '用户停止');
    f.store.agents.delete(agent.id);
    assert.throws(() => f.store.agents.get(agent.id), /找不到/);
    assert.throws(() => f.store.agents.messages(agent.id), /找不到/);
    assert.throws(() => f.store.agents.storedEvent(agent.id, 1), /找不到/);
  } finally {
    await f.close();
  }
});

test('浏览器事件拒绝其他会话的 Worker 身份', async () => {
  const f = await fixture();
  const a = newAgent({ title: '价格任务', model });
  const b = newAgent({ title: '另一任务', model });
  try {
    f.store.agents.create(a);
    f.store.agents.create(b);
    assert.throws(() => f.store.agents.event(b.id, null, {
      kind: 'change',
      text: '错误的浏览器证据',
      exitCode: 0,
      browser: {
        executionId: randomUUID(),
        workerId: a.id,
        session: 'research',
        phase: 'finished',
        outcome: 'completed',
        screenshots: [],
        truncated: false,
      },
    }), /Worker 身份不符/);
    assert.deepEqual(f.store.agents.events([b.id]), []);
  } finally {
    await f.close();
  }
});
