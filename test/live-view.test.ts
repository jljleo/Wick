import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { BrowserPeer, BrowserPeerFrame } from '../src/browser-peer.ts';
import { LiveViewHub, MAX_LIVE_FRAME_BYTES, type LiveViewEvent, type LiveViewSink } from '../src/live-view.ts';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';

const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]).toString('base64');

function makeFrame(overrides: Partial<BrowserPeerFrame> = {}): BrowserPeerFrame {
  return {
    browserId: 'chrome-1',
    tabId: 1,
    data: VALID_JPEG,
    sessionId: 1,
    width: 1280,
    height: 720,
    viewport: { width: 1920, height: 1080, offsetTop: 0, scale: 1 },
    at: 1000,
    ...overrides,
  };
}

function createFakePeer(initialTarget?: { browserId: string; tabId: number }) {
  let target = initialTarget;
  const listeners = new Set<(frame: BrowserPeerFrame) => void>();
  let subscriptions = 0;
  let unsubscriptions = 0;
  const peer: BrowserPeer = {
    async execute() { return {}; },
    async close() { listeners.clear(); },
    currentTarget: () => target,
    onFrame(listener) {
      subscriptions += 1;
      listeners.add(listener);
      return () => {
        if (listeners.delete(listener)) unsubscriptions += 1;
      };
    },
  };
  return {
    peer,
    setTarget(next: { browserId: string; tabId: number } | undefined) { target = next; },
    emit(frame: BrowserPeerFrame) {
      for (const listener of listeners) listener(frame);
    },
    listenerCount: () => listeners.size,
    stats: () => ({ subscriptions, unsubscriptions }),
  };
}

function createFakeSource() {
  const active = new Map<string, BrowserPeer>();
  const listeners = new Set<(event: { taskId: string; peer: BrowserPeer | null; deleted?: boolean }) => void>();
  return {
    activeBrowserPeer: (taskId: string) => active.get(taskId),
    onBrowserPeerChange(listener: (event: { taskId: string; peer: BrowserPeer | null; deleted?: boolean }) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setPeer(taskId: string, peer: BrowserPeer | null, deleted = false) {
      if (peer) active.set(taskId, peer);
      else active.delete(taskId);
      for (const listener of listeners) listener({ taskId, peer, deleted });
    },
  };
}

function createFakeSink(id: number) {
  let destroyed = false;
  const events: LiveViewEvent[] = [];
  const destroyListeners = new Set<() => void>();
  const sink: LiveViewSink = {
    id,
    isDestroyed: () => destroyed,
    send: event => { events.push(event); },
    onceDestroyed: listener => { destroyListeners.add(listener); },
  };
  return {
    sink,
    events,
    destroy() {
      destroyed = true;
      for (const listener of destroyListeners) listener();
      destroyListeners.clear();
    },
  };
}

test('LiveViewHub 支持先订后连自动挂载、多订阅退订停流与 Run 结束末帧定格', () => {
  let now = 1000;
  const source = createFakeSource();
  const hub = new LiveViewHub(source, { minIntervalMs: 125, now: () => now });
  const sink1 = createFakeSink(1);
  const sink2 = createFakeSink(2);

  assert.deepEqual(hub.subscribe('task-a', sink1.sink), { status: 'idle' });
  const fakePeer = createFakePeer();
  source.setPeer('task-a', fakePeer.peer);
  assert.equal(fakePeer.listenerCount(), 1, '已订阅任务创建 peer 后应自动挂载帧监听');

  fakePeer.setTarget({ browserId: 'chrome-1', tabId: 7 });
  fakePeer.emit(makeFrame({ tabId: 7, at: now }));
  assert.deepEqual(sink1.events.map(event => event.kind), ['state', 'frame']);
  assert.deepEqual(sink1.events[0], {
    kind: 'state', taskId: 'task-a', status: 'live', browserId: 'chrome-1', tabId: 7,
  });

  const sub2 = hub.subscribe('task-a', sink2.sink);
  assert.equal(sub2.status, 'live');
  assert.equal(sub2.tabId, 7);
  assert.equal(sub2.lastFrame?.data, VALID_JPEG);

  // 第一个订阅退订后帧流继续
  hub.unsubscribe('task-a', 1);
  assert.equal(fakePeer.listenerCount(), 1);
  now += 150;
  fakePeer.emit(makeFrame({ tabId: 7, at: now }));
  assert.equal(sink1.events.filter(event => event.kind === 'frame').length, 1);
  assert.equal(sink2.events.filter(event => event.kind === 'frame').length, 1);

  // 最后一个订阅退订后停流
  hub.unsubscribe('task-a', 2);
  assert.equal(fakePeer.listenerCount(), 0);
  assert.equal(fakePeer.stats().unsubscriptions, 1);

  // 再次订阅恢复并随后停流定格
  const sink3 = createFakeSink(3);
  assert.equal(hub.subscribe('task-a', sink3.sink).status, 'live');
  assert.equal(fakePeer.listenerCount(), 1);
  source.setPeer('task-a', null);
  assert.equal(fakePeer.listenerCount(), 0);
  assert.deepEqual(sink3.events.at(-1), {
    kind: 'state', taskId: 'task-a', status: 'frozen', browserId: 'chrome-1', tabId: 7,
  });

  const sink4 = createFakeSink(4);
  const frozenSub = hub.subscribe('task-a', sink4.sink);
  assert.equal(frozenSub.status, 'frozen');
  assert.equal(frozenSub.browserId, 'chrome-1');
  assert.equal(frozenSub.tabId, 7);
  assert.equal(frozenSub.lastFrame?.at, now);
  hub.close();
});

test('LiveViewHub 强制节流、任务隔离、超限与非法帧丢弃及窗口销毁清理', () => {
  let now = 2000;
  const source = createFakeSource();
  const hub = new LiveViewHub(source, { minIntervalMs: 125, maxFrameBytes: 64, now: () => now });
  const sinkA = createFakeSink(10);
  const sinkB = createFakeSink(20);
  const peerA = createFakePeer({ browserId: 'chrome-1', tabId: 1 });
  const peerB = createFakePeer({ browserId: 'chrome-2', tabId: 2 });

  source.setPeer('task-a', peerA.peer);
  source.setPeer('task-b', peerB.peer);
  assert.equal(hub.subscribe('task-a', sinkA.sink).status, 'live');
  assert.equal(hub.subscribe('task-b', sinkB.sink).status, 'live');

  // 节流：125ms 内仅首帧送达，125ms 后放行下一帧
  peerA.emit(makeFrame({ tabId: 1, at: 2000 }));
  now += 50;
  peerA.emit(makeFrame({ tabId: 1, at: 2050 }));
  now += 75;
  peerA.emit(makeFrame({ tabId: 1, at: 2125 }));
  assert.equal(sinkA.events.filter(event => event.kind === 'frame').length, 2);
  assert.equal(sinkB.events.length, 0, '跨任务不得串帧');

  // 超过大小上限与非 JPEG 魔数帧均应静默丢弃且不影响后续帧
  now += 200;
  const oversized = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(70)]).toString('base64');
  peerA.emit(makeFrame({ tabId: 1, data: oversized, at: now }));
  const notJpeg = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');
  peerA.emit(makeFrame({ tabId: 1, data: notJpeg, at: now + 1 }));
  assert.equal(sinkA.events.filter(event => event.kind === 'frame').length, 2);
  peerA.emit(makeFrame({ tabId: 1, at: now + 2 }));
  assert.equal(sinkA.events.filter(event => event.kind === 'frame').length, 3);

  // 校验默认 2 MiB 常量
  assert.equal(MAX_LIVE_FRAME_BYTES, 2 * 1024 * 1024);

  // 窗口销毁自动退订并释放 peer 监听
  sinkA.destroy();
  assert.equal(peerA.listenerCount(), 0);
  hub.close();
});

test('LiveViewHub 集成真实 Workbench：Run 期间自动挂流、结束后定格、删任务清缓存', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-live-view-workbench-'));
  const store = new Store(join(root, 'tasks.sqlite'));
  let releaseTurn!: () => void;
  let emitFrameFromPeer!: () => void;
  const turnBlocked = new Promise<void>(resolve => { releaseTurn = resolve; });
  const peerReady = new Promise<void>(resolve => { emitFrameFromPeer = resolve; });
  let currentFakePeer: ReturnType<typeof createFakePeer> | undefined;

  const runtime = new FakeRuntime(async turn => {
    const res = await turn.onPeerAction({ kind: 'browser', action: { name: 'list_tabs' } });
    assert.ok(res.kind === 'browser' && res.ok);
    emitFrameFromPeer();
    await turnBlocked;
    return { text: '完成' };
  });

  const lead = new Workbench({
    store,
    agent: runtime,
    directory: root,
    settings,
    browser: () => {
      currentFakePeer = createFakePeer({ browserId: 'chrome-1', tabId: 9 });
      return currentFakePeer.peer;
    },
  });
  const hub = new LiveViewHub(lead, { minIntervalMs: 0 });
  const sink = createFakeSink(100);

  try {
    const task = lead.createTask({ title: '实时预览集成' });
    assert.deepEqual(hub.subscribe(task.id, sink.sink), { status: 'idle' });
    lead.sendTaskMessage({ taskId: task.id, text: '开始执行' });
    await peerReady;
    assert.ok(currentFakePeer);
    assert.equal(currentFakePeer.listenerCount(), 1);
    currentFakePeer.emit(makeFrame({ browserId: 'chrome-1', tabId: 9, at: 5000 }));
    assert.ok(sink.events.some(event => event.kind === 'frame' && event.taskId === task.id && event.tabId === 9));

    releaseTurn();
    await lead.wait(task.primarySessionId);
    assert.equal(currentFakePeer.listenerCount(), 0);
    assert.deepEqual(sink.events.at(-1), {
      kind: 'state', taskId: task.id, status: 'frozen', browserId: 'chrome-1', tabId: 9,
    });
    assert.equal(hub.subscribe(task.id, sink.sink).status, 'frozen');

    await lead.deleteTask(task.id);
    assert.deepEqual(sink.events.at(-1), { kind: 'state', taskId: task.id, status: 'idle' });
    assert.deepEqual(hub.subscribe(task.id, sink.sink), { status: 'idle' });
  } finally {
    releaseTurn();
    hub.close();
    await lead.shutdown();
    store.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('LiveViewHub 节流窗口内单次/连续更新在尾沿收敛，Run 结束前刷出挂起帧', async () => {
  const source = createFakeSource();
  const hub = new LiveViewHub(source, { minIntervalMs: 40 });
  const sink1 = createFakeSink(30);
  const sink2 = createFakeSink(31);
  const sink3 = createFakeSink(32);
  const peer = createFakePeer({ browserId: 'chrome-1', tabId: 1 });

  try {
    source.setPeer('task-trailing', peer.peer);
    assert.equal(hub.subscribe('task-trailing', sink1.sink).status, 'live');

    peer.emit(makeFrame({ tabId: 1, at: 1000 }));
    await new Promise(resolve => setTimeout(resolve, 10));
    peer.emit(makeFrame({ tabId: 1, at: 2000 }));
    assert.equal(sink1.events.filter(event => event.kind === 'frame').length, 1, '窗口内先保留节流，不立即多发');

    await new Promise(resolve => setTimeout(resolve, 80));
    const afterSingle = sink1.events.filter(event => event.kind === 'frame');
    assert.equal(afterSingle.length, 2, '尾沿定时器应送出窗口内的单次更新帧');
    assert.equal(afterSingle.at(-1)?.kind === 'frame' ? afterSingle.at(-1)!.at : undefined, 2000);
    assert.equal(hub.subscribe('task-trailing', sink2.sink).lastFrame?.at, 2000);

    // 窗口内连续多帧仅保留并推送最新一帧
    peer.emit(makeFrame({ tabId: 1, at: 3000 }));
    await new Promise(resolve => setTimeout(resolve, 5));
    peer.emit(makeFrame({ tabId: 1, at: 4000 }));
    peer.emit(makeFrame({ tabId: 1, at: 5000 }));
    await new Promise(resolve => setTimeout(resolve, 80));
    const afterBurst = sink1.events.filter(event => event.kind === 'frame');
    assert.equal(afterBurst.length, 4);
    assert.equal(afterBurst.at(-1)?.kind === 'frame' ? afterBurst.at(-1)!.at : undefined, 5000);

    // 节流窗口内有挂起帧时 Run 立刻结束，应先刷出挂起帧再进入 frozen
    peer.emit(makeFrame({ tabId: 1, at: 6000 }));
    await new Promise(resolve => setTimeout(resolve, 5));
    peer.emit(makeFrame({ tabId: 1, at: 7000 }));
    source.setPeer('task-trailing', null);
    const tail = sink1.events.slice(-2);
    assert.equal(tail[0]?.kind, 'frame');
    assert.equal(tail[0]?.kind === 'frame' ? tail[0].at : undefined, 7000);
    assert.deepEqual(tail[1], {
      kind: 'state', taskId: 'task-trailing', status: 'frozen', browserId: 'chrome-1', tabId: 1,
    });
    const subFrozen = hub.subscribe('task-trailing', sink3.sink);
    assert.equal(subFrozen.status, 'frozen');
    assert.equal(subFrozen.lastFrame?.at, 7000);
    await new Promise(resolve => setTimeout(resolve, 60));
    assert.equal(sink1.events.filter(event => event.kind === 'frame').length, 6);
  } finally {
    hub.close();
  }
});

test('LiveViewHub 切换标签时在新标签首帧到达前保持画面归属一致', () => {
  let now = 1000;
  const source = createFakeSource();
  const hub = new LiveViewHub(source, { minIntervalMs: 125, now: () => now });
  const sink1 = createFakeSink(40);
  const sink2 = createFakeSink(41);
  const sink3 = createFakeSink(42);
  const sink4 = createFakeSink(43);
  const sinkWait = createFakeSink(44);

  try {
    const peer1 = createFakePeer({ browserId: 'chrome-1', tabId: 1 });
    source.setPeer('task-tab', peer1.peer);
    assert.deepEqual(hub.subscribe('task-tab', sink1.sink), { status: 'live', browserId: 'chrome-1', tabId: 1 });
    peer1.emit(makeFrame({ tabId: 1, at: 1000 }));

    // 同一 peer 切到标签 2 但首帧尚未到达
    peer1.setTarget({ browserId: 'chrome-1', tabId: 2 });
    const sub2 = hub.subscribe('task-tab', sink2.sink);
    assert.equal(sub2.status, 'frozen', '新标签首帧到达前不应将旧画面标为 live');
    assert.equal(sub2.browserId, 'chrome-1');
    assert.equal(sub2.tabId, 1);
    assert.equal(sub2.lastFrame?.tabId, 1);
    assert.deepEqual(sink1.events.at(-1), {
      kind: 'state', taskId: 'task-tab', status: 'frozen', browserId: 'chrome-1', tabId: 1,
    });

    // 即使处于 125ms 节流窗口内，新标签首帧也应绕过节流并切换归属
    now += 10;
    peer1.emit(makeFrame({ tabId: 2, at: 1010 }));
    const { sessionId: _ignored2, ...expectedTab2Frame } = makeFrame({ tabId: 2, at: 1010 });
    assert.deepEqual(sink1.events.slice(-2), [
      { kind: 'state', taskId: 'task-tab', status: 'live', browserId: 'chrome-1', tabId: 2 },
      { kind: 'frame', taskId: 'task-tab', ...expectedTab2Frame },
    ]);
    assert.deepEqual(sink2.events, sink1.events.slice(-2));
    const sub3 = hub.subscribe('task-tab', sink3.sink);
    assert.equal(sub3.status, 'live');
    assert.equal(sub3.tabId, 2);
    assert.equal(sub3.lastFrame?.tabId, 2);

    // Run 结束后切到指向标签 3 的新 peer，首帧未到前仍保留标签 2 定格归属
    source.setPeer('task-tab', null);
    const eventsBeforeRun2 = sink1.events.length;
    const peer2 = createFakePeer({ browserId: 'chrome-1', tabId: 3 });
    source.setPeer('task-tab', peer2.peer);
    assert.equal(sink1.events.length, eventsBeforeRun2, '新 Run 首帧到达前不得提前广播新标签 live');
    const sub4 = hub.subscribe('task-tab', sink4.sink);
    assert.equal(sub4.status, 'frozen');
    assert.equal(sub4.tabId, 2);
    assert.equal(sub4.lastFrame?.tabId, 2);

    // 未出首帧即结束 Run，状态始终一致停留在标签 2 frozen
    source.setPeer('task-tab', null);
    assert.equal(sink1.events.length, eventsBeforeRun2);

    // 新 Run 收到标签 3 首帧后，归属切换为标签 3 live
    const peer3 = createFakePeer({ browserId: 'chrome-1', tabId: 3 });
    source.setPeer('task-tab', peer3.peer);
    peer3.emit(makeFrame({ tabId: 3, at: 2000 }));
    const { sessionId: _ignored3, ...expectedTab3Frame } = makeFrame({ tabId: 3, at: 2000 });
    assert.deepEqual(sink1.events.slice(-2), [
      { kind: 'state', taskId: 'task-tab', status: 'live', browserId: 'chrome-1', tabId: 3 },
      { kind: 'frame', taskId: 'task-tab', ...expectedTab3Frame },
    ]);

    // 尚无历史帧的新任务指向新标签时，返回等待状态（live 且无 lastFrame）
    const peerWait = createFakePeer({ browserId: 'chrome-1', tabId: 5 });
    source.setPeer('task-wait', peerWait.peer);
    assert.deepEqual(hub.subscribe('task-wait', sinkWait.sink), {
      status: 'live', browserId: 'chrome-1', tabId: 5,
    });
  } finally {
    hub.close();
  }
});
