import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { newAgent } from '../src/core/agent-contract.ts';
import { SCHEMA_VERSION, Store } from '../src/storage/store.ts';
import { UserError, eventSchema, messageSchema } from '../src/storage/domain.ts';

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

test('新写入事件含已退役 browser 键时被严格契约拒绝', async () => {
  const f = await fixture();
  const a = newAgent({ title: '价格任务', model });
  try {
    f.store.agents.create(a);
    assert.throws(() => f.store.agents.event(a.id, null, {
      kind: 'status',
      text: '历史浏览器证据',
      exitCode: null,
      browser: { executionId: randomUUID(), phase: 'finished', outcome: 'completed' },
    } as never));
    assert.deepEqual(f.store.agents.events([a.id]), []);
  } finally {
    await f.close();
  }
});

test('读取历史遗留 browser 键的 agent_events 行时兼容剥离且可正常列出', async () => {
  const f = await fixture();
  const a = newAgent({ title: '历史任务', model });
  try {
    f.store.agents.create(a);
    const run = f.store.agents.startTurn(a.id, '历史执行', null);
    f.store.agents.event(a.id, run.id, {
      kind: 'change', text: '浏览器动作完成', exitCode: 0,
      browserAction: {
        name: 'click', browserId: 'fixture-browser', tabId: 1,
        outcome: 'completed', summary: '点击完成',
      },
    });
    const eventId = f.store.agents.events([a.id])[0]!.id;
    f.store.close();
    // Simulate a row persisted before the legacy `browser` field was retired.
    const db = new DatabaseSync(f.path);
    try {
      db.prepare("UPDATE agent_events SET data=json_set(data,'$.browser',json(?)) WHERE id=?")
        .run(JSON.stringify({
          executionId: randomUUID(), workerId: a.id, session: 'legacy',
          phase: 'finished', outcome: 'completed', screenshots: ['legacy.png'], truncated: false,
        }), eventId);
    } finally { db.close(); }
    const reopened = new Store(f.path);
    try {
      const events = reopened.agents.events([a.id]);
      assert.equal(events.length, 1);
      assert.equal(events[0]?.browserAction?.name, 'click');
      assert.equal('browser' in events[0]!, false);
      assert.equal(reopened.agents.storedEvent(a.id, eventId).text, '浏览器动作完成');
      assert.deepEqual(reopened.agents.eventsForRun(a.id, run.id).length, 1);
    } finally { reopened.close(); }
  } finally {
    await rm(join(f.path, '..'), { recursive: true, force: true });
  }
});

test('看屏附件事件向后兼容持久化，并严格拒绝非法路径与未知字段', async () => {
  const f = await fixture();
  const agent = newAgent({ title: '看屏任务', model });
  try {
    f.store.agents.create(agent);
    const run = f.store.agents.startTurn(agent.id, '看看当前屏幕', null);
    const attachment = {
      id: randomUUID(),
      source: 'screen' as const,
      label: '当前屏幕',
      mimeType: 'image/png' as const,
      path: `screen-${randomUUID()}.png`,
      ephemeral: false,
    };
    f.store.agents.event(agent.id, run.id, {
      kind: 'status',
      text: '已附带 1 张图片。',
      exitCode: null,
      screenAttachments: [attachment],
    });
    assert.throws(() => f.store.agents.event(agent.id, run.id, {
      kind: 'status',
      text: '路径越界',
      exitCode: null,
      screenAttachments: [{ ...attachment, path: '../outside.png' }],
    }));
    assert.throws(() => f.store.agents.event(agent.id, run.id, {
      kind: 'status',
      text: '未知字段',
      exitCode: null,
      screenAttachments: [{ ...attachment, extra: true }],
    } as never));

    f.store.agents.finishTurn(agent.id, run.id, 'succeeded', '已查看', null);
    f.reopen();
    const [event] = f.store.agents.events([agent.id]);
    assert.deepEqual(event?.screenAttachments, [attachment]);
  } finally {
    await f.close();
  }
});

test('审批事件严格校验，仅 requested 相位进入待办且 SCHEMA_VERSION 为 10', async () => {
  const f = await fixture();
  const agent = newAgent({ title: '审批待办', model });
  try {
    assert.equal(SCHEMA_VERSION, 10);
    f.store.agents.create(agent);
    const run = f.store.agents.startTurn(agent.id, '等待批准', null);
    const approval = { approvalId: randomUUID(), phase: 'requested' as const, capability: 'desktop_click',
      actionSummary: '点击「发送」', targetApp: 'Safari', riskReason: '会提交表单' };
    f.store.agents.event(agent.id, run.id, { kind: 'status', text: '待批准', exitCode: null, approval });
    assert.deepEqual(f.store.agents.pending([agent.id]).map(event => event.approval?.phase), ['requested']);
    f.store.agents.event(agent.id, run.id, { kind: 'status', text: '已批准', exitCode: null,
      approval: { ...approval, phase: 'approved' } });
    assert.deepEqual(f.store.agents.pending([agent.id]), [], '终态解除待处理');
    assert.throws(() => f.store.agents.event(agent.id, run.id, { kind: 'status', text: '非法状态', exitCode: null,
      approval: { ...approval, phase: 'ready' } } as never));
    assert.throws(() => eventSchema.parse({ kind: 'status', text: '未知字段', exitCode: null,
      approval: { ...approval, extra: true } }));
    assert.equal(eventSchema.parse({ kind: 'status', text: '历史事件无审批', exitCode: null }).approval, undefined);
  } finally {
    await f.close();
  }
});

test('S03-8 & S03-9 & S01-4(3)：finishTurn 缺失轮次抛 404、截断保留部分助手正文与系统错误、Schema 严格校验', async () => {
  const f = await fixture();
  const agent = newAgent({ title: '截断与边界', model });
  try {
    f.store.agents.create(agent);
    assert.throws(
      () => f.store.agents.finishTurn(agent.id, randomUUID(), 'failed', null, '缺失'),
      (error: unknown) => error instanceof UserError && error.status === 404,
    );
    const run = f.store.agents.startTurn(agent.id, '生成长文', null);
    f.store.agents.finishTurn(agent.id, run.id, 'failed', '未完待续正文', '回复超出单次长度上限已被截断，可让 WALLA 继续。');
    const msgs = f.store.agents.messages(agent.id);
    assert.deepEqual(
      msgs.map(m => ({ role: m.role, text: m.text })),
      [
        { role: 'user', text: '生成长文' },
        { role: 'assistant', text: '未完待续正文' },
        { role: 'system', text: '回复超出单次长度上限已被截断，可让 WALLA 继续。' },
      ],
    );
    assert.throws(() => messageSchema.parse({
      id: randomUUID(), role: 'user', text: 'ok', at: new Date().toISOString(), extra: true,
    }));
    assert.throws(() => eventSchema.parse({
      kind: 'status', text: 'a'.repeat(16001), exitCode: null,
    }));
  } finally {
    await f.close();
  }
});
