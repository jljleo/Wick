import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';
import { Workbench } from '../src/core/workbench.ts';
import { ExecutionScheduler } from '../src/core/execution-scheduler.ts';
import { ScreenCapability } from '../src/screen/screen-capability.ts';
import { ScreenPreferences } from '../src/screen/screen-preferences.ts';
import { taskStatusSchema } from '../src/storage/workspace-contract.ts';
import { UserError } from '../src/storage/domain.ts';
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
      await turn.onPeerAction({ kind: 'dispatch_tasks', taskKind: 'general', tasks: [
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

test('S05-2：后台 Task 不能调用浏览器或桌面能力，Home 可直接执行前台浏览器动作', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-home-role-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.role === 'task') {
      await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'list_tabs' } });
      return { text: '不应到达' };
    }
    const res = await turn.onPeerAction({ kind: 'capability', capability: 'browser', action: { name: 'list_tabs' } });
    assert.equal(res.kind === 'capability' && res.ok, true);
    return { text: 'Home 浏览器完成' };
  });
  const browser = () => ({
    async execute() { return { tree: { running: true, port: 1, error: null, browsers: [] } }; },
    async close() {},
  }) as unknown as BrowserPeer;
  const lead = new Workbench({ store, agent: runtime, directory: root, settings, browser });
  try {
    const task = lead.createTask({ title: '禁止浏览器任务' });
    lead.sendTaskMessage({ taskId: task.id, text: '列标签' });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).task.status, 'failed');
    assert.match(lead.getTask(task.id).task.error ?? '', /当前角色无权使用该能力/);

    lead.ensureHome();
    await lead.sendHomeMessage({ text: '当面列标签' });
    assert.equal(lead.getHome()!.home.status, 'succeeded');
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
    await turn.onPeerAction({ kind: 'dispatch_tasks', taskKind: 'general', tasks: [{ title: '越权任务', prompt: '不应创建' }] });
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
      if (turn.text === '另一个问题') return { text: '直答' };
      await turn.onPeerAction({ kind: 'continue_task', taskId: target!.id, prompt: '补充要求' });
      return { text: '已续接' };
    })()
    : { text: `完成：${turn.text}` });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  target = lead.createTask({ title: '原任务' });
  try {
    lead.ensureHome();
    const input = { text: '继续原任务', requestId: crypto.randomUUID() };
    const original = await lead.sendHomeMessage(input);
    await lead.sendHomeMessage({ text: '另一个问题' });
    const continued = lead.getHome()!.taskRefs.find(ref => ref.kind === 'continued');
    assert.equal(continued?.targetTaskId, target.id);
    assert.equal(continued?.canReassign, true);
    const pendingReassign = lead.reassignContinuedTask({ dispatchId: continued!.dispatchId });
    await assert.rejects(
      lead.reassignContinuedTask({ dispatchId: continued!.dispatchId }),
      /正在改派/,
    );
    const reassigned = await pendingReassign;
    const event = lead.getHome()!.events.find(event => event.taskDispatch?.kind === 'reassigned')!;
    assert.equal(event.runId, original.run.id);
    assert.deepEqual((await lead.sendHomeMessage(input)).receipts, original.receipts);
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

test('3 个不同后台 Task 真并行执行互不排队，同时 Home 仍可并行收发且移除 queued/busy', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-concurrent-tasks-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  assert.equal(taskStatusSchema.safeParse('queued').success, false, 'taskStatusSchema 必须移除 queued');

  const entered: string[] = [];
  let releaseAll!: () => void;
  const barrier = new Promise<void>(resolve => { releaseAll = resolve; });
  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.role === 'home') return { text: `Home 即时答复：${turn.text}` };
    entered.push(turn.text);
    if (entered.length === 3) releaseAll();
    await barrier;
    return { text: `完成：${turn.text}` };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    lead.ensureHome();
    const t1 = lead.createTask({ title: '并行一' });
    const t2 = lead.createTask({ title: '并行二' });
    const t3 = lead.createTask({ title: '并行三' });

    lead.sendTaskMessage({ taskId: t1.id, text: '任务一' });
    lead.sendTaskMessage({ taskId: t2.id, text: '任务二' });
    lead.sendTaskMessage({ taskId: t3.id, text: '任务三' });

    // 三个任务必须全部进入执行态（barrier 只有在三者同时进入 FakeRuntime 时才会放行）
    await barrier;
    assert.deepEqual(new Set(entered), new Set(['任务一', '任务二', '任务三']));
    assert.equal('busy' in lead.workspace(), false, 'WorkspaceSnapshot 必须移除 busy 字段');

    // Home 通道在 3 个后台任务运行期间仍可独立收发
    const homeReply = await lead.sendHomeMessage({ text: '前台问候' });
    assert.equal(homeReply.home.status, 'succeeded');

    await Promise.all([
      lead.wait(t1.primarySessionId),
      lead.wait(t2.primarySessionId),
      lead.wait(t3.primarySessionId),
    ]);
    assert.equal(lead.getTask(t1.id).task.status, 'succeeded');
    assert.equal(lead.getTask(t2.id).task.status, 'succeeded');
    assert.equal(lead.getTask(t3.id).task.status, 'succeeded');
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('向活跃或等待 Intervention 的同容器再发消息返 409，不留幽灵 Run 也不丢失暂存图', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-same-container-409-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const onePixelPng = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Zl1sAAAAASUVORK5CYII=',
    'base64',
  );
  const screen = new ScreenCapability({ preferences: new ScreenPreferences(root) });
  let releaseTask!: () => void;
  let taskStarted!: () => void;
  const taskRunning = new Promise<void>(resolve => { taskStarted = resolve; });
  const taskGate = new Promise<void>(resolve => { releaseTask = resolve; });
  let releaseHome!: () => void;
  let homeStarted!: () => void;
  const homeRunning = new Promise<void>(resolve => { homeStarted = resolve; });
  const homeGate = new Promise<void>(resolve => { releaseHome = resolve; });

  const runtime = new FakeRuntime(async (turn, agent) => {
    if (agent.role === 'home') {
      if (turn.text === 'Home 等待人工') {
        await turn.onPeerAction({
          kind: 'user_input',
          request: { requestId: crypto.randomUUID(), kind: 'input', prompt: 'Home 请确认', options: [] },
        });
        return { text: 'Home 确认完成' };
      }
      homeStarted();
      await homeGate;
      return { text: 'Home 完成' };
    }
    if (turn.text === 'Task 等待人工') {
      await turn.onPeerAction({
        kind: 'user_input',
        request: { requestId: crypto.randomUUID(), kind: 'input', prompt: 'Task 请确认', options: [] },
      });
      return { text: 'Task 确认完成' };
    }
    taskStarted();
    await taskGate;
    return { text: 'Task 完成' };
  });

  const lead = new Workbench({
    store,
    agent: runtime,
    directory: root,
    settings,
    screen,
    supportsImage: () => true,
  });
  try {
    // 1. 活跃 Task 并发再发返 409，无幽灵 running 轮次，暂存图保持可消费
    const runningTask = lead.createTask({ title: '运行中任务' });
    lead.sendTaskMessage({ taskId: runningTask.id, text: '先执行' });
    await taskRunning;
    const stagedTaskImg = await screen.stageRawImage({ source: 'paste', label: 'clip.png', bytes: onePixelPng, mimeType: 'image/png' });
    assert.throws(
      () => lead.sendTaskMessage({
        taskId: runningTask.id,
        text: '并发重发',
        stagedImageIds: [stagedTaskImg.id],
      }),
      (error: unknown) => error instanceof UserError && error.status === 409,
    );
    assert.equal(lead.getTask(runningTask.id).runs.length, 1, '被拒发送不得留下幽灵 Run');
    releaseTask();
    await lead.wait(runningTask.primarySessionId);
    // 被拒请求的暂存图未被误消费，任务结束后仍可正常发送
    lead.sendTaskMessage({ taskId: runningTask.id, text: '补发带图', stagedImageIds: [stagedTaskImg.id] });
    await lead.wait(runningTask.primarySessionId);
    assert.equal(lead.getTask(runningTask.id).task.status, 'succeeded');

    // 2. 等待 Intervention 的 Task 并发再发返 409
    const waitingTask = lead.createTask({ title: '等待中任务' });
    lead.sendTaskMessage({ taskId: waitingTask.id, text: 'Task 等待人工' });
    for (let i = 0; i < 100 && lead.getTask(waitingTask.id).task.pending.length === 0; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.throws(
      () => lead.sendTaskMessage({ taskId: waitingTask.id, text: '等待期再发' }),
      (error: unknown) => error instanceof UserError && error.status === 409,
    );
    assert.equal(lead.getTask(waitingTask.id).runs.length, 1);
    const pendingTaskReq = lead.getTask(waitingTask.id).task.pending[0]!.request!;
    lead.answerTaskRequest({
      taskId: waitingTask.id,
      sessionId: waitingTask.primarySessionId,
      requestId: pendingTaskReq.requestId,
      answer: { text: '好的' },
    });
    await lead.wait(waitingTask.primarySessionId);
    assert.equal(lead.getTask(waitingTask.id).task.status, 'succeeded');

    // 3. 活跃 Home 并发再发返 409，无幽灵 Run
    const home = lead.ensureHome();
    const firstHome = lead.sendHomeMessage({ text: 'Home 运行中' });
    await homeRunning;
    const stagedHomeImg = await screen.stageRawImage({ source: 'paste', label: 'home.png', bytes: onePixelPng, mimeType: 'image/png' });
    await assert.rejects(
      () => lead.sendHomeMessage({ text: 'Home 并发重发', stagedImageIds: [stagedHomeImg.id] }),
      (error: unknown) => error instanceof UserError && error.status === 409,
    );
    assert.equal(lead.getHome()!.runs.length, 1);
    releaseHome();
    await firstHome;
    // Home 被拒的暂存图仍保留可用
    await lead.sendHomeMessage({ text: 'Home 补发带图', stagedImageIds: [stagedHomeImg.id] });

    // 4. 等待 Intervention 的 Home 并发再发返 409
    const waitingHome = lead.sendHomeMessage({ text: 'Home 等待人工' });
    for (let i = 0; i < 100 && lead.getHome()!.home.pending.length === 0; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    await assert.rejects(
      () => lead.sendHomeMessage({ text: 'Home 等待期再发' }),
      (error: unknown) => error instanceof UserError && error.status === 409,
    );
    const pendingHomeReq = lead.getHome()!.home.pending[0]!.request!;
    lead.answerTaskRequest({
      taskId: home.id,
      sessionId: home.primarySessionId,
      requestId: pendingHomeReq.requestId,
      answer: { text: '批准' },
    });
    await waitingHome;
    assert.equal(lead.getHome()!.home.status, 'succeeded');
  } finally {
    releaseTask();
    releaseHome();
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('ExecutionScheduler 剩余超时预算：pause 扣减已消耗时间，启动准备前不计时，abort 后 resume 为 no-op', async () => {
  let nowMs = 10_000;
  type Entry = { id: number; fireAt: number; delay: number; fn: () => void; cleared: boolean; unref(): Entry };
  const timers = new Map<number, Entry>();
  let nextId = 1;
  const advance = (ms: number) => {
    nowMs += ms;
    const due = [...timers.values()].filter(t => !t.cleared && t.fireAt <= nowMs).sort((a, b) => a.fireAt - b.fireAt);
    for (const timer of due) {
      if (timer.cleared) continue;
      timers.delete(timer.id);
      timer.fn();
    }
  };
  let waiting = false;
  let markReady!: () => void;
  const ready = new Promise<void>(resolve => { markReady = resolve; });
  const scheduler = new ExecutionScheduler({
    settings: () => ({ timeoutMinutes: 1, maxTurns: 10 } as typeof settings extends () => infer R ? R : never),
    isSessionWaiting: () => waiting,
    resident: () => ({
      ready,
      run: async ({ signal }) => new Promise<{ text: string }>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
      }),
    }),
    releaseResident: async () => {},
    recycleResident: async () => {},
    residentIds: () => [],
    clock: {
      now: () => nowMs,
      setTimeout: (fn, ms) => {
        const entry: Entry = { id: nextId++, fireAt: nowMs + ms, delay: ms, fn, cleared: false, unref() { return this; } };
        timers.set(entry.id, entry);
        return entry as unknown as ReturnType<typeof setTimeout>;
      },
      clearTimeout: raw => {
        const entry = raw as unknown as Entry;
        if (!entry) return;
        entry.cleared = true;
        timers.delete(entry.id);
      },
    },
  });

  const run = scheduler.start({
    sessionId: 's1',
    lane: 'task',
    runId: 'r1',
    text: 'hi',
    handlers: () => ({
      onEvent: () => {},
      onPeerAction: async () => ({ kind: 'plan', planId: 'p', revision: 1, accepted: true }),
    }),
  });
  run.result.catch(() => {});

  // 1. ready 前不安装定时器，即使推进远超 timeoutMinutes 也不超时
  assert.equal(timers.size, 0, '启动准备完成前不得安装定时器');
  advance(120_000);
  assert.equal(run.timedOut(), false);

  // 2. ready 完成后开始计时，消耗 t1 = 40_000ms，然后进入 Intervention 暂停
  markReady();
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(timers.size, 1);
  advance(40_000);
  waiting = true;
  run.pause();
  assert.equal(timers.size, 0);

  // 3. 人工等待 300_000ms（5 倍总预算）绝不触发超时
  advance(300_000);
  assert.equal(run.timedOut(), false);

  // 4. 恢复后仅剩 20_000ms 预算：推进 19_999ms 不超时，再推进 1ms 立即超时
  waiting = false;
  run.resume();
  assert.equal(timers.size, 1);
  assert.equal([...timers.values()][0]!.delay, 20_000);
  advance(19_999);
  assert.equal(run.timedOut(), false);
  advance(1);
  assert.equal(run.timedOut(), true);
  assert.equal(run.signal.aborted, true);

  // 5. 已中止信号上调用 resume() 必须为 no-op，绝不重装定时器
  run.resume();
  assert.equal(timers.size, 0);
  run.settle();
});

test('≥5 个并发活跃或等待 Intervention 的 Task 永不被驱逐，进入空闲后按 LRU 软上限自动休眠回收', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-idle-lru-pool-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const gates = new Map<string, () => void>();
  let runningEntered = 0;
  let allRunningEntered!: () => void;
  const fourRunningReady = new Promise<void>(resolve => { allRunningEntered = resolve; });

  const runtime = new FakeRuntime(async turn => {
    if (turn.text.startsWith('wait:')) {
      await turn.onPeerAction({
        kind: 'user_input',
        request: { requestId: crypto.randomUUID(), kind: 'input', prompt: `请确认 ${turn.text}`, options: [] },
      });
      return { text: `等待完成:${turn.text}` };
    }
    runningEntered += 1;
    if (runningEntered === 4) allRunningEntered();
    await new Promise<void>(resolve => { gates.set(turn.text, resolve); });
    return { text: `执行完成:${turn.text}` };
  });

  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    const waitingTasks = [
      lead.createTask({ title: '等待1' }),
      lead.createTask({ title: '等待2' }),
    ];
    const activeTasks = [
      lead.createTask({ title: '活跃1' }),
      lead.createTask({ title: '活跃2' }),
      lead.createTask({ title: '活跃3' }),
      lead.createTask({ title: '活跃4' }),
    ];

    // 2 个等待 Intervention + 4 个活跃执行 = 6 个并发 resident（超过软上限 4）
    lead.sendTaskMessage({ taskId: waitingTasks[0]!.id, text: 'wait:1' });
    lead.sendTaskMessage({ taskId: waitingTasks[1]!.id, text: 'wait:2' });
    for (const task of waitingTasks) {
      for (let i = 0; i < 100 && lead.getTask(task.id).task.pending.length === 0; i += 1) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      assert.equal(lead.getTask(task.id).task.status, 'waiting');
    }

    for (let i = 0; i < activeTasks.length; i += 1) {
      lead.sendTaskMessage({ taskId: activeTasks[i]!.id, text: `run:${i + 1}` });
    }
    await fourRunningReady;
    assert.equal(runtime.opens.length, 6, '6 个活跃/等待任务必须全部拉起，绝不 409');
    assert.equal(runtime.closes.length, 0, '活跃与等待 Intervention 的会话永不计入驱逐候选');

    // 依次结束 4 个活跃任务并留出微小间隔，再结束 2 个等待任务
    for (let i = 0; i < activeTasks.length; i += 1) {
      gates.get(`run:${i + 1}`)?.();
      await lead.wait(activeTasks[i]!.primarySessionId);
      await new Promise(resolve => setTimeout(resolve, 2));
    }
    for (const task of waitingTasks) {
      const pending = lead.getTask(task.id).task.pending[0]!;
      lead.answerTaskRequest({
        taskId: task.id,
        sessionId: task.primarySessionId,
        requestId: pending.request!.requestId,
        answer: { text: '同意' },
      });
      await lead.wait(task.primarySessionId);
      await new Promise(resolve => setTimeout(resolve, 2));
    }

    // 所有 6 个任务完成后进入空闲，软上限 4 触发 LRU 休眠驱逐最早空闲的 2 个 resident（活跃1、活跃2）
    for (let i = 0; i < 100 && runtime.closes.length < 2; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    assert.equal(runtime.closes.length, 2, `应仅驱逐超出软上限 4 的 2 个最早空闲会话，实际 ${runtime.closes.length}`);
    assert.equal(runtime.closes.includes(activeTasks[0]!.primarySessionId), true);
    assert.equal(runtime.closes.includes(activeTasks[1]!.primarySessionId), true);
    for (const task of [...waitingTasks, ...activeTasks]) {
      assert.equal(lead.getTask(task.id).task.status, 'succeeded');
    }
  } finally {
    for (const release of gates.values()) release();
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('Issue 05：Task A、Task B 与 Home 依次触发 Intervention 获严格递增 arrivalSeq，工作台乱序处理 B 不影响 A', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-fifo-intervention-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  const runtime = new FakeRuntime(async (turn, agent) => {
    const label = agent.role === 'home' ? 'Home确认' : turn.text;
    const answer = await turn.onPeerAction({
      kind: 'user_input',
      request: { requestId: crypto.randomUUID(), kind: 'input', prompt: `需要确认:${label}`, options: [] },
    });
    assert.equal(answer.kind, 'user_input');
    return { text: `完成:${label}` };
  });
  const lead = new Workbench({ store, agent: runtime, directory: root, settings });
  try {
    const home = lead.ensureHome();
    const taskA = lead.createTask({ title: '任务A' });
    const taskB = lead.createTask({ title: '任务B' });

    lead.sendTaskMessage({ taskId: taskA.id, text: 'A' });
    for (let i = 0; i < 100 && lead.liveInterventions().length < 1; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    lead.sendTaskMessage({ taskId: taskB.id, text: 'B' });
    for (let i = 0; i < 100 && lead.liveInterventions().length < 2; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }
    const homeRun = lead.sendHomeMessage({ text: 'H' });
    for (let i = 0; i < 100 && lead.liveInterventions().length < 3; i += 1) {
      await new Promise(resolve => setTimeout(resolve, 5));
    }

    const live = lead.liveInterventions();
    for (const item of live) {
      const pending = lead.getTask(item.taskId).task.pending[0]!;
      assert.equal(pending.interventionKey, item.interventionKey);
      assert.ok(item.interventionKey.startsWith(item.sessionId + ':'));
    }
    assert.deepEqual(live.map(item => item.taskId), [taskA.id, taskB.id, home.id]);
    assert.ok(live[0]!.arrivalSeq < live[1]!.arrivalSeq && live[1]!.arrivalSeq < live[2]!.arrivalSeq);

    // 工作台乱序先回答非队首 Task B：B 立即移出，A 保持队首与原 arrivalSeq
    const reqB = lead.getTask(taskB.id).task.pending[0]!.request!;
    lead.answerTaskRequest({
      taskId: taskB.id,
      sessionId: taskB.primarySessionId,
      requestId: reqB.requestId,
      answer: { text: '批准B' },
    });
    await lead.wait(taskB.primarySessionId);
    const afterB = lead.liveInterventions();
    assert.deepEqual(afterB.map(item => item.taskId), [taskA.id, home.id]);
    assert.equal(afterB[0]!.arrivalSeq, live[0]!.arrivalSeq);

    // 接着回答 A 与 Home 收尾
    const reqA = lead.getTask(taskA.id).task.pending[0]!.request!;
    lead.answerTaskRequest({
      taskId: taskA.id,
      sessionId: taskA.primarySessionId,
      requestId: reqA.requestId,
      answer: { text: '批准A' },
    });
    const reqH = lead.getHome()!.home.pending[0]!.request!;
    lead.answerTaskRequest({
      taskId: home.id,
      sessionId: home.primarySessionId,
      requestId: reqH.requestId,
      answer: { text: '批准H' },
    });
    await Promise.all([lead.wait(taskA.primarySessionId), homeRun]);
    assert.deepEqual(lead.liveInterventions(), []);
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
    lead.ensureHome();
    await lead.sendHomeMessage({ text: '列出标签' });
    assert.equal(closed, 1);
    fail = true;
    await assert.rejects(lead.sendHomeMessage({ text: '列出后失败' }), /执行失败/);
    assert.equal(lead.getHome()!.home.status, 'failed');
    assert.equal(closed, 1);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('仅 Home 注入当前 Chrome 前台标签页，后台 Task 不读取也不创建 peer', async () => {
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
    lead.ensureHome();
    await lead.sendHomeMessage({ text: '总结我当前看的页面' });
    const task = lead.createTask({ title: '普通后台任务' });
    lead.sendTaskMessage({ taskId: task.id, text: '整理授权目录中的资料' });
    await lead.wait(task.primarySessionId);
    assert.equal(peerCreated, 0);
    assert.equal(contexts.length, 2);
    assert.match(contexts[0] ?? '', /Example Docs/);
    assert.match(contexts[0] ?? '', /https:\/\/docs\.example\.com\/guide/);
    assert.doesNotMatch(contexts[1] ?? '', /Example Docs|docs\.example\.com|当前 Chrome 前台标签页/);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('同一 Home 请求跨重启和历史窗口重放当轮各批回执，不受执行失败影响', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wick-receipt-'));
  const path = join(directory, 'tasks.sqlite');
  let store = new Store(path);
  let calls = 0;
  const agent = new FakeRuntime(async (turn, actor) => {
    calls++;
    if (actor.role !== 'home') throw Error('执行中失败');
    for (const title of ['甲', '乙']) await turn.onPeerAction({ kind: 'dispatch_tasks', taskKind: 'general', tasks: [{ title, prompt: title }] });
    return { text: '原回复' };
  });
  let lead = new Workbench({ directory, store, agent, settings });
  const input = { text: '请处理', requestId: crypto.randomUUID() };
  try {
    const first = await lead.sendHomeMessage(input);
    for (const task of lead.workspace().tasks) await lead.wait(task.primarySessionId);
    await lead.shutdown();
    store.close();
    store = new Store(path);
    lead = new Workbench({ directory, store, agent, settings });
    const replay = await lead.sendHomeMessage(input);
    assert.deepEqual(replay.dispatchedTaskIds, first.dispatchedTaskIds);
    assert.equal(replay.run.id, first.run.id);
    assert.deepEqual(replay.receipts, first.receipts);
    assert.deepEqual(replay.receipts.map(item => item.outcome), ['accepted', 'accepted']);
    assert.equal(lead.getHome()!.taskRefs[0]!.tasks[0]!.status, 'failed');
    const id = first.home.primarySessionId;
    store.workspace.transaction(() => {
      for (let i = 0; i < 100; i++) {
        const turn = store.agents.startTurn(id, '后来', null);
        for (let j = 0; j < 10; j++) store.agents.event(id, turn.id, {
          kind: 'change', text: '旧记录', exitCode: null,
          taskDispatch: { kind: 'spawned', dispatchId: crypto.randomUUID(), taskIds: [crypto.randomUUID()] },
        });
        store.agents.finishTurn(id, turn.id, 'succeeded', '新回复', null);
      }
    });
    const old = await lead.sendHomeMessage(input);
    assert.deepEqual(old.receipts, first.receipts);
    assert.equal(old.run.result, '原回复');
    assert.equal(lead.getHome()!.taskRefs[0]!.tasks[0]!.outcome, 'unknown');
    assert.equal(lead.workspace().tasks.length, 2);
    assert.equal(calls, 3);
    await assert.rejects(lead.sendHomeMessage({ ...input, text: '不同' }), { status: 409 });
  } finally {
    await lead.shutdown();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('交办回执写入失败只标未确认，Worker 不能代写交办和回执', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wick-receipt-'));
  const store = new Store(join(directory, 'tasks.sqlite'));
  const agent = new FakeRuntime(async (turn, actor) => {
    if (actor.role === 'home') {
      for (const field of ['taskDispatch', 'dispatchReceipt']) {
        assert.throws(() => turn.onEvent({ kind: 'change', text: '伪造', exitCode: null, [field]: {} }), /宿主/);
      }
      await turn.onPeerAction({ kind: 'dispatch_tasks', taskKind: 'general', tasks: [{ title: '报告', prompt: '请生成' }] });
    }
    return { text: 'OK' };
  });
  const lead = new Workbench({ directory, store, agent, settings });
  const write = store.agents.event.bind(store.agents);
  store.agents.event = (...args) => {
    if (args[2].dispatchReceipt) throw Error('写入失败');
    return write(...args);
  };
  try {
    const input = { text: '开始', requestId: crypto.randomUUID() };
    const result = await lead.sendHomeMessage(input);
    const task = lead.workspace().tasks[0]!;
    await lead.wait(task.primarySessionId);
    assert.equal(result.receipts[0]?.outcome, 'unknown');
    assert.deepEqual((await lead.sendHomeMessage(input)).receipts, result.receipts);
    assert.equal(lead.workspace().tasks.length, 1);
    assert.equal(lead.getTask(task.id).runs.length, 1);
    assert.equal(lead.getTask(task.id).task.status, 'succeeded');
  } finally {
    await lead.shutdown();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('Home 语音只统计已接收的项，部分失败和全部失败分别播报', async () => {
  const { HomeCoordinator } = await import('../src/electron/home-coordinator.ts');
  const { VoiceCoordinator } = await import('../src/electron/voice-coordinator.ts');
  const directory = await mkdtemp(join(tmpdir(), 'wick-voice-'));
  const store = new Store(join(directory, 'tasks.sqlite'));
  let sends = 0;
  const agent = new FakeRuntime(async (turn, actor) => {
    if (actor.role === 'home') await turn.onPeerAction({ kind: 'dispatch_tasks', taskKind: 'general',
      tasks: ['甲', '乙'].map(title => ({ title, prompt: title })) });
    return { text: '已全部完成' };
  });
  const lead = new Workbench({ directory, store, agent, settings, onUserSend() {
    if ([3, 5, 6].includes(++sends)) throw Error('secret');
  } });
  const spoken: string[] = [];
  const home = new HomeCoordinator({ lead, legacyHomeTaskId: () => null, onMigrated() {} });
  const voice = new VoiceCoordinator({ lead, home, voice: () => ({
    getState: () => ({ phase: 'replying' }),
    speakReply: async (text: string) => { spoken.push(text); },
  }) as never, wake() {}, draft() {}, submitted() {} });
  try {
    for (const text of ['部分', '全部']) await voice.handleTranscript({ autoSend: true, text, target: { kind: 'home' } } as never);
    assert.deepEqual(spoken, ['1 项已交办，1 项未能启动', '2 项未能启动']);
    assert.deepEqual(lead.getHome()!.taskRefs.flatMap(ref => ref.tasks.map(task => task.outcome)), ['accepted', 'failed', 'failed', 'failed']);
    assert.equal(lead.workspace().tasks.filter(task => lead.getTask(task.id).runs.length).length, 1);
    assert.ok(!JSON.stringify(lead.getHome()!.events).includes('secret'));
  } finally {
    voice.dispose();
    await lead.shutdown();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('无目标轮次的旧续接仍可显式改派一次，不能误停后来的执行', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wick-legacy-'));
  const store = new Store(join(directory, 'tasks.sqlite'));
  const lead = new Workbench({ store, directory, settings, agent: new FakeRuntime(async () => ({ text: '完成' })) });
  try {
    const home = lead.ensureHome();
    const task = lead.createTask({ title: '旧任务' });
    const dispatchId = crypto.randomUUID();
    store.agents.event(home.primarySessionId, null, {
      kind: 'change', text: '旧续接', exitCode: null,
      taskDispatch: { dispatchId, kind: 'continued', taskIds: [task.id], targetTaskId: task.id, sourceText: '继续' },
    });
    lead.sendTaskMessage({ taskId: task.id, text: '新执行' });
    const reassigned = await lead.reassignContinuedTask({ dispatchId });
    await lead.wait(task.primarySessionId);
    assert.equal(lead.getTask(task.id).task.status, 'succeeded');
    assert.equal(reassigned.home.taskRefs[0]?.tasks[0]?.outcome, 'unknown');
    assert.equal(reassigned.home.taskRefs[1]?.tasks[0]?.outcome, 'accepted');
    await assert.rejects(lead.reassignContinuedTask({ dispatchId }), { status: 409 });
  } finally {
    await lead.shutdown();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('续接调度被拒保留失败 Run 和回执，重放不重复调度', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'wick-schedule-'));
  const store = new Store(join(directory, 'tasks.sqlite'));
  const target = store.workspace.createTask({ title: '续接', model: { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' } });
  const agent = new FakeRuntime(async turn => {
    await turn.onPeerAction({ kind: 'continue_task', taskId: target.task.id, prompt: '补充' });
    return { text: '已处理' };
  });
  const lead = new Workbench({ store, directory, agent, settings: () => {
    if (store.agents.latestRun(target.session.id)?.status === 'running') throw Error('调度被拒');
    return settings();
  } });
  try {
    const input = { text: '继续', requestId: crypto.randomUUID() };
    const result = await lead.sendHomeMessage(input);
    const run = store.agents.latestRun(target.session.id);
    assert.equal(run?.status, 'failed');
    assert.equal(result.receipts[0]?.runId, run?.id);
    assert.equal(result.receipts[0]?.outcome, 'failed');
    assert.deepEqual((await lead.sendHomeMessage(input)).receipts, result.receipts);
    assert.equal(lead.getTask(target.task.id).runs.length, 1);
    assert.equal(store.agents.runningRuns().length, 0);
  } finally {
    await lead.shutdown();
    store.close();
    await rm(directory, { recursive: true, force: true });
  }
});

test('改派只取消原续接轮次，保留同任务其他参与会话的待办', async () => {
  const { fixture } = await import('./agent-fixture.ts');
  const { DatabaseSync } = await import('node:sqlite');
  const runtime = new FakeRuntime();
  const f = await fixture(runtime);
  try {
    const other = f.lead.createTask({ title: '历史参与者' });
    const db = new DatabaseSync(f.db);
    try {
      db.prepare("UPDATE task_participants SET task_id=?, data=json_set(data,'$.taskId',?) WHERE session_id=?")
        .run(f.task.id, f.task.id, other.primarySessionId);
      db.prepare('DELETE FROM workspace_tasks WHERE id=?').run(other.id);
    } finally { db.close(); }
    runtime.onRun = async (turn, agent) => {
      if (agent.role === 'home') await turn.onPeerAction({ kind: 'continue_task', taskId: f.task.id, prompt: '继续' });
      if (agent.agentId === f.sessionId) await new Promise((_, reject) => {
        turn.signal.throwIfAborted();
        turn.signal.addEventListener('abort', () => reject(Error('取消')), { once: true });
      });
      return { text: '完成' };
    };
    const result = await f.lead.sendHomeMessage({ text: '续接' });
    f.store.agents.event(other.primarySessionId, null, { kind: 'status', text: '待处理', exitCode: null,
      approval: { approvalId: 'other', phase: 'requested', capability: 'desktop_click',
        actionSummary: '等待确认', targetApp: 'Finder', riskReason: '写入' } });
    const next = await f.lead.reassignContinuedTask({ dispatchId: result.receipts[0]!.dispatchId });
    await f.lead.wait(next.task.primarySessionId);
    const detail = f.lead.getTask(f.task.id);
    assert.equal(detail.runs.find(run => run.id === result.receipts[0]!.runId)?.status, 'cancelled');
    assert.deepEqual(detail.task.pending.map(item => item.sessionId), [other.primarySessionId]);
  } finally { await f.close(); }
});

test('同轮新建成功后续接暂停会话被拒，重放仍保留两项结果', async () => {
  const { fixture } = await import('./agent-fixture.ts');
  const runtime = new FakeRuntime();
  const f = await fixture(runtime);
  try {
    f.store.workspace.setPaused(f.task.id, true);
    runtime.onRun = async (turn, actor) => {
      if (actor.role === 'home') {
        await turn.onPeerAction({ kind: 'dispatch_tasks', taskKind: 'general', tasks: [{ title: '甲', prompt: '整理' }] });
        await assert.rejects(async () => turn.onPeerAction({
          kind: 'continue_task', taskId: f.task.id, prompt: '继续',
        }), /暂停/);
      }
      return { text: '已处理' };
    };
    const input = { text: '同时处理', requestId: crypto.randomUUID() };
    const result = await f.lead.sendHomeMessage(input);
    assert.deepEqual(result.receipts.map(item => item.outcome), ['accepted', 'failed']);
    assert.equal(result.receipts[1]?.runId, null);
    assert.equal(result.receipts[1]?.taskId, f.task.id);
    assert.deepEqual((await f.lead.sendHomeMessage(input)).receipts, result.receipts);
    assert.equal(f.lead.getHome()!.taskRefs.at(-1)?.tasks[0]?.outcome, 'failed');
    assert.equal(f.lead.getTask(f.task.id).runs.length, 0);
  } finally { await f.close(); }
});
