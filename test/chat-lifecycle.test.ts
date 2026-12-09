import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';
import { Workbench } from '../src/core/workbench.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';
import type { BrowserPeer } from '../src/browser/browser-peer.ts';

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

test('S05-2：Home 与后台任务分道执行，派发事件持久化且 Home 不进入任务列表', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-lane-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const contexts: Array<string | undefined> = [];
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.role === 'home') {
      contexts.push(turn.runtimeContext);
      await turn.onPeerAction({ kind: 'dispatch_tasks', tasks: [
        { title: '后台甲', prompt: '甲的任务' }, { title: '后台乙', prompt: '乙的任务' },
      ] });
      return { text: '已派发两项任务' };
    }
    return { text: `完成：${turn.text}` };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    const home = lead.ensureHome();
    assert.equal(lead.workspace().home?.id, home.id);
    assert.deepEqual(lead.workspace().tasks, []);
    const result = await lead.sendHomeMessage({ text: '帮我查两件事' });
    assert.equal(result.dispatchedTaskIds.length, 2);
    assert.equal(result.continuedTaskId, null);
    const work = lead.workspace().tasks;
    assert.equal(work.length, 2);
    assert.ok(work.every(task => task.id !== home.id));
    const homeDetail = lead.getHome()!;
    assert.equal(homeDetail.taskRefs.length, 1);
    assert.equal(homeDetail.taskRefs[0]?.kind, 'spawned');
    assert.deepEqual(homeDetail.taskRefs[0]?.tasks.map(task => task.title).sort(), ['后台乙', '后台甲']);
    for (let i = 0; i < 100 && work.some(task => !['succeeded', 'failed', 'cancelled'].includes(task.status)); i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.ok(lead.workspace().tasks.every(task => task.status === 'succeeded'));
    assert.equal(contexts[0], '当前没有后台任务。');
    await lead.sendHomeMessage({ text: '再看一眼' });
    assert.ok(contexts[1]?.includes('后台甲'));
    assert.match(contexts[1] ?? '', new RegExp(work[0]!.id));
    assert.match(contexts[1] ?? '', /\d{4}-\d{2}-\d{2}T/);

    const runtimeContext = lead.getHome()!.events.find(event => event.taskDispatch)?.taskDispatch;
    assert.ok(runtimeContext?.sourceText === '帮我查两件事');
    await assert.rejects(lead.archiveTask({ taskId: home.id, archived: true }), /专属对话不能归档/);
    await assert.rejects(lead.deleteTask(home.id), /专属对话不能删除/);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S05-2：Home 角色不能调用浏览器能力', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-role-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async (turn, agent) => {
    assert.equal(agent.role, 'home');
    await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'list_tabs' } });
    return { text: '不应到达' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    lead.ensureHome();
    await assert.rejects(lead.sendHomeMessage({ text: '列标签' }), /当前角色无权使用该能力/);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S05-2：Home 运行失败时 sendHomeMessage 明确拒绝而不是静默成功', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-failure-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async () => { throw new Error('Home 供应商失败'); });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    lead.ensureHome();
    await assert.rejects(lead.sendHomeMessage({ text: '你好' }), /Home 供应商失败/);
    assert.equal(lead.getHome()!.home.status, 'failed');
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S05-2：后台任务不能调度其他后台任务', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-role-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async turn => {
    await turn.onPeerAction({ kind: 'dispatch_tasks', tasks: [{ title: '越权任务', prompt: '不应创建' }] });
    return { text: '不应成功' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    const task = lead.createTask({ title: '普通任务' });
    lead.sendTaskMessage({ taskId: task.id, text: '尝试调度' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).runs[0]?.status, 'failed');
    assert.equal(lead.workspace().tasks.length, 1);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S05-2：后台任务占用任务道时 Home 仍可独立回复', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-independent-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.role === 'home') return { text: 'Home 正常' };
    await new Promise((_, reject) => {
      if (turn.signal.aborted) reject(new Error('已停止'));
      else turn.signal.addEventListener('abort', () => reject(new Error('已停止')), { once: true });
    });
    return { text: '不应完成' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    lead.ensureHome();
    const task = lead.createTask({ title: '长时间后台任务' });
    lead.sendTaskMessage({ taskId: task.id, text: '保持运行' });
    await new Promise(resolve => setImmediate(resolve));
    const result = await lead.sendHomeMessage({ text: '现在怎么样' });
    assert.equal(result.home.status, 'succeeded');
    await lead.cancelTask(task.id);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S05-2：Home 续接后台任务并可在记录上改派生成独立任务', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-reassign-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  let target: ReturnType<Workbench['createTask']> | undefined;
  const runtime = new FakeRuntime(async (turn, agent) => agent.role === 'home'
    ? (async () => {
      await turn.onPeerAction({ kind: 'continue_task', taskId: target!.id, prompt: '补充要求' });
      return { text: '已续接' };
    })()
    : { text: `完成：${turn.text}` });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  target = lead.createTask({ title: '原任务' });
  try {
    lead.ensureHome();
    await lead.sendHomeMessage({ text: '继续原任务' });
    const continued = lead.getHome()!.taskRefs.find(ref => ref.kind === 'continued');
    assert.equal(continued?.targetTaskId, target.id);
    assert.equal(continued?.canReassign, true);
    const pendingReassign = lead.reassignContinuedTask({ dispatchId: continued!.dispatchId });
    await assert.rejects(
      lead.reassignContinuedTask({ dispatchId: continued!.dispatchId }),
      /正在改派/,
    );
    const reassigned = await pendingReassign;
    assert.notEqual(reassigned.task.id, target.id);
    assert.equal(reassigned.task.title, '原任务（改派）');
    const refs = lead.getHome()!.taskRefs;
    assert.ok(refs.some(ref => ref.kind === 'reassigned' && ref.supersededByTaskId === reassigned.task.id));
    assert.equal(refs.find(ref => ref.dispatchId === continued!.dispatchId)?.canReassign, false);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S05-2：后台任务单槽串行，排队任务在成功或取消后按 FIFO 自动接续', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-fifo-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const order: string[] = [];
  const runtime = new FakeRuntime(async (turn) => {
    order.push(turn.text);
    await new Promise(resolve => setTimeout(resolve, 10));
    return { text: `完成：${turn.text}` };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    const first = lead.createTask({ title: '第一项' });
    const second = lead.createTask({ title: '第二项' });
    lead.sendTaskMessage({ taskId: first.id, text: '第一项工作' });
    lead.sendTaskMessage({ taskId: second.id, text: '第二项工作' });
    assert.equal(lead.getTask(second.id).task.status, 'queued');
    await lead.wait(first.primarySessionId);
    for (let i = 0; i < 100 && lead.getTask(second.id).task.status !== 'succeeded'; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.deepEqual(order, ['第一项工作', '第二项工作']);
    assert.equal(lead.getTask(second.id).task.status, 'succeeded');

    const third = lead.createTask({ title: '第三项' });
    const fourth = lead.createTask({ title: '第四项' });
    lead.sendTaskMessage({ taskId: third.id, text: '第三项工作' });
    lead.sendTaskMessage({ taskId: fourth.id, text: '第四项工作' });
    await lead.cancelTask(fourth.id);
    assert.equal(lead.getTask(fourth.id).task.status, 'cancelled');
    await lead.wait(third.primarySessionId);
    assert.equal(order.at(-1), '第三项工作');
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});


test('S05-2：活跃任务进入人工等待时队首排队任务自动启动', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-waiting-fifo-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async turn => {
    if (turn.text === '等待确认') {
      await turn.onPeerAction({
        kind: 'user_input',
        request: { requestId: crypto.randomUUID(), kind: 'input', prompt: '请确认', options: [] },
      });
      return { text: '确认后完成' };
    }
    return { text: `完成：${turn.text}` };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    const waiting = lead.createTask({ title: '等待任务' });
    const queued = lead.createTask({ title: '排队任务' });
    lead.sendTaskMessage({ taskId: waiting.id, text: '等待确认' });
    lead.sendTaskMessage({ taskId: queued.id, text: '排队执行' });
    assert.equal(lead.getTask(queued.id).task.status, 'queued');
    for (let i = 0; i < 100 && lead.getTask(waiting.id).task.pending.length === 0; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.equal(lead.getTask(waiting.id).task.pending.length, 1);
    for (let i = 0; i < 100 && lead.getTask(queued.id).task.status !== 'succeeded'; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.equal(lead.getTask(queued.id).task.status, 'succeeded');
    assert.equal(lead.getTask(waiting.id).task.status, 'waiting');
    const pending = lead.getTask(waiting.id).task.pending[0]!;
    lead.answerTaskRequest({
      taskId: waiting.id,
      sessionId: waiting.primarySessionId,
      requestId: pending.request!.requestId,
      answer: { text: '确认' },
    });
    await lead.wait(waiting.primarySessionId);
    assert.equal(lead.getTask(waiting.id).task.status, 'succeeded');
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S05-2：任务成功且结果确定时关闭自建临时标签，失败或不确定时保持用户标签', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-tabs-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  let closed = 0;
  let fail = false;
  const browser = () => ({
    async execute() { return { tree: { running: true, port: 1, error: null, browsers: [] } }; },
    async close() {},
    async closeCreatedTabs() { closed += 1; },
  }) as unknown as BrowserPeer;
  const runtime = new FakeRuntime(async turn => {
    await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'list_tabs' } });
    if (fail) throw new Error('执行失败');
    return { text: '完成' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings, browser });
  try {
    const task = lead.createTask({ title: '临时标签任务' });
    lead.sendTaskMessage({ taskId: task.id, text: '列出标签' });
    await lead.wait(task.primarySessionId);
    assert.equal(closed, 1);
    fail = true;
    const failed = lead.createTask({ title: '失败任务' });
    lead.sendTaskMessage({ taskId: failed.id, text: '列出后失败' });
    await lead.wait(failed.primarySessionId);
    assert.equal(lead.getTask(failed.id).task.status, 'failed');
    assert.equal(closed, 1);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('S05-2：未手动选页的后台任务也能在 runtimeContext 中获得当前 Chrome 前台标签页且不提前创建 peer', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-task-runtime-ctx-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const contexts: Array<string | undefined> = [];
  let peerCreated = 0;
  const browser = () => {
    peerCreated += 1;
    return {
      async execute() { return { tree: { running: true, port: 1, error: null, browsers: [] } }; },
      async close() {},
    } as unknown as BrowserPeer;
  };
  const activeForegroundTab = () => ({
    browserId: 'chrome-1',
    browserName: 'Google Chrome',
    tabId: 42,
    title: 'Example Docs',
    url: 'https://docs.example.com/guide',
  });
  const runtime = new FakeRuntime(async turn => {
    contexts.push(turn.runtimeContext);
    return { text: '已读取上下文' };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings, browser, activeForegroundTab });
  try {
    const task = lead.createTask({ title: '普通后台任务' });
    lead.sendTaskMessage({ taskId: task.id, text: '总结我当前看的页面' });
    await lead.wait(task.primarySessionId);
    assert.equal(peerCreated, 0);
    assert.equal(contexts.length, 1);
    assert.match(contexts[0] ?? '', /Example Docs/);
    assert.match(contexts[0] ?? '', /https:\/\/docs\.example\.com\/guide/);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});
