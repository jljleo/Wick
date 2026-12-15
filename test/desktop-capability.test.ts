import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import { DesktopCapability } from '../src/desktop/desktop-capability.ts';
import type { DesktopApprovalRequest } from '../src/desktop/desktop-capability.ts';
import { UserError } from '../src/storage/domain.ts';
import { InMemoryForegroundDesktopMutex } from '../src/desktop/desktop-mutex.ts';
import type { DesktopMutexHolder } from '../src/desktop/desktop-mutex.ts';
import type { DesktopClickRequest, DesktopPermissions } from '../src/desktop/desktop-contract.ts';
import type { DesktopOsPort } from '../src/desktop/desktop-os-port.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';
import type { ScreenSettings } from '../src/screen/screen-contract.ts';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z9ZkAAAAASUVORK5CYII=', 'base64');

type Recorder = { clicks: DesktopClickRequest[]; sentinel: boolean[]; aborted: number; types: string[] };

function port(recorder: Recorder, overrides: Partial<DesktopOsPort> = {}): DesktopOsPort {
  return {
    async getPermissions(): Promise<DesktopPermissions> { return { screenRecording: 'granted', accessibility: 'granted' }; },
    async openAccessibilitySettings() {},
    async getFrontmostContext() { return null; },
    async captureScreen() {
      return {
        mimeType: 'image/png' as const, dataBase64: png.toString('base64'),
        imageWidth: 1600, imageHeight: 1000,
        logicalBounds: { x: 0, y: 0, width: 800, height: 500 }, scaleFactor: 2,
        appName: 'Keynote', bundleId: 'com.apple.iWork.Keynote', windowTitle: 'Deck', windowId: null,
      };
    },
    async observeAx() {
      return {
        appName: 'Keynote', bundleId: 'com.apple.iWork.Keynote', pid: 42, windowTitle: 'Deck',
        logicalBounds: { x: 0, y: 0, width: 800, height: 500 },
        elements: [{
          ref: 'ax-1', parentRef: null, depth: 0, role: 'button', title: '导出', value: null,
          enabled: true, actions: ['press' as const], bounds: null,
        }],
      };
    },
    async openTarget(input) { return { opened: true, ...(input.appName ? { appName: input.appName } : {}) }; },
    async performAxAction() {},
    async click(input) { recorder.clicks.push(input); },
    async type(input) { recorder.types.push(input.text ?? input.key ?? ''); return { method: 'cgevent' as const }; },
    async scroll() {},
    async setTakeoverSentinel(active) { recorder.sentinel.push(active); },
    async abortControl() { recorder.aborted += 1; },
    onUserTakeover() { return () => {}; },
    ...overrides,
  };
}

function run(sessionId = randomUUID(), taskId?: string, role: CapabilityRun['role'] = 'home'): CapabilityRun {
  return {
    session: { sessionId, directory: '/tmp' },
    runId: randomUUID(),
    ...(taskId ? { taskId } : {}),
    ...(role ? { role } : {}),
    signal: new AbortController().signal,
    active: () => true,
  };
}

function capability(options: {
  recorder: Recorder;
  settings?: Partial<ScreenSettings>;
  portOverrides?: Partial<DesktopOsPort>;
  mutex?: InMemoryForegroundDesktopMutex;
  decisions?: boolean[];
  approvals?: DesktopApprovalRequest[];
  holders?: Array<DesktopMutexHolder | null>;
}) {
  const settings: ScreenSettings = { version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: false, ...options.settings };
  return new DesktopCapability({
    port: port(options.recorder, options.portOverrides),
    preferences: { load: async () => settings },
    mutex: options.mutex ?? new InMemoryForegroundDesktopMutex(),
    awaitApproval: async (_run, request) => {
      options.approvals?.push(request);
      return { approved: options.decisions?.shift() ?? true };
    },
    ...(options.holders ? { onChange: (holder: DesktopMutexHolder | null) => { options.holders!.push(holder); } } : {}),
  });
}

test('桌面操控被关闭时不接触端口，直接返回可解释失败', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const desktop = capability({ recorder, settings: { desktopControlEnabled: false } });
  const outcome = await desktop.execute(run(), { tool: 'desktop_click', x: 10, y: 10 });
  assert.equal(outcome.event?.desktopAction?.code, 'desktop_control_disabled');
  assert.equal(recorder.clicks.length, 0);
  assert.deepEqual(recorder.sentinel, []);
});

test('ADR-0006 角色门禁：DesktopCapability 仅放行 Home，Task 或缺省角色直接 403 且零副作用', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const approvals: DesktopApprovalRequest[] = [];
  let portTouched = false;
  const desktop = capability({
    recorder,
    approvals,
    portOverrides: {
      async getPermissions() { portTouched = true; return { screenRecording: 'granted', accessibility: 'granted' }; },
      async observeAx() { portTouched = true; throw new Error('must not touch port'); },
    },
  });
  await assert.rejects(
    () => desktop.execute(run(randomUUID(), undefined, 'task'), { tool: 'desktop_observe' }),
    (error: unknown) => error instanceof UserError && error.status === 403,
  );
  await assert.rejects(
    () => desktop.execute({ ...run(randomUUID()), role: undefined }, { tool: 'desktop_observe' }),
    (error: unknown) => error instanceof UserError && error.status === 403,
  );
  assert.equal(portTouched, false);
  assert.equal(approvals.length, 0);
  assert.deepEqual(recorder.sentinel, []);
});

test('辅助功能未授权时先返回权限失败，且不进入审批与前台锁', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const approvals: DesktopApprovalRequest[] = [];
  const desktop = capability({
    recorder, approvals,
    portOverrides: { getPermissions: async () => ({ screenRecording: 'granted', accessibility: 'denied' as const }) },
  });
  const outcome = await desktop.execute(run(), { tool: 'desktop_type', text: 'hi', requiresApproval: true });
  assert.equal(outcome.event?.desktopAction?.code, 'permission_denied');
  assert.equal(approvals.length, 0);
  assert.deepEqual(recorder.sentinel, []);
});

test('L3 点击必须先 observe 截图，坐标按图元帧反算后再注入', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const holders: Array<DesktopMutexHolder | null> = [];
  const desktop = capability({ recorder, holders });
  const sessionId = randomUUID();
  const pending = run(sessionId, 'task-1');

  const blocked = await desktop.execute(pending, { tool: 'desktop_click', x: 100, y: 200 });
  assert.equal(blocked.event?.desktopAction?.code, 'observation_required');

  await desktop.execute(pending, { tool: 'desktop_observe' });
  const clicked = await desktop.execute(pending, { tool: 'desktop_click', x: 100, y: 200 });
  assert.equal(clicked.event?.desktopAction?.outcome, 'completed');
  assert.equal(clicked.event?.desktopAction?.mutating, true);
  assert.deepEqual(recorder.clicks, [{ x: 50, y: 100, button: 'left', clickCount: 1 }]);
  // 观察本身不改屏、不占前台锁；第一次变更动作才拿锁并亮起接管哨兵。
  assert.deepEqual(recorder.sentinel, [true]);
  assert.equal(holders.at(-1)?.sessionId, sessionId);
  assert.equal(holders.at(-1)?.taskId, 'task-1');
});

test('不可逆动作走统一 Approval：拒绝则失败且不落锁，批准后才执行', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const approvals: DesktopApprovalRequest[] = [];
  const desktop = capability({ recorder, approvals, decisions: [false, true] });
  const pending = run();
  await desktop.execute(pending, { tool: 'desktop_observe' });

  const rejected = await desktop.execute(pending, {
    tool: 'desktop_type', text: '删除', requiresApproval: true, riskReason: '会覆盖原文件',
  });
  assert.equal(rejected.event?.desktopAction?.code, 'approval_rejected');
  assert.equal(approvals[0]?.riskReason, '会覆盖原文件');
  assert.deepEqual(recorder.sentinel, []);

  const approved = await desktop.execute(pending, { tool: 'desktop_type', text: 'hello', requiresApproval: true });
  assert.equal(approved.event?.desktopAction?.outcome, 'completed');
  assert.equal(approvals.length, 2);
  assert.deepEqual(recorder.types, ['hello']);
});

test('急停先中止底层注入再释放锁，并交回需要 abort 的 Run', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const mutex = new InMemoryForegroundDesktopMutex();
  const desktop = capability({ recorder, mutex });
  const sessionId = randomUUID();
  const pending = run(sessionId);
  await desktop.execute(pending, { tool: 'desktop_observe' });
  await desktop.execute(pending, { tool: 'desktop_click', x: 10, y: 10 });
  assert.equal(mutex.current()?.sessionId, sessionId);

  const stopped = await desktop.emergencyStop('user_takeover');
  assert.deepEqual(stopped, { sessionId, runId: pending.runId });
  assert.equal(recorder.aborted, 1);
  assert.equal(mutex.current(), null);
  assert.deepEqual(recorder.sentinel, [true, false]);
  assert.equal(await desktop.emergencyStop('user_request'), null);
});

test('Run 结束时若仍持前台锁，先中止注入再释放', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const holders: Array<DesktopMutexHolder | null> = [];
  const desktop = capability({ recorder, holders });
  const sessionId = randomUUID();
  const pending = run(sessionId);
  await desktop.execute(pending, { tool: 'desktop_observe' });
  await desktop.execute(pending, { tool: 'desktop_click', x: 10, y: 10 });
  assert.equal(holders.at(-1)?.sessionId, sessionId);

  await desktop.onRunSettled(sessionId, { status: 'succeeded' } as never);
  assert.equal(recorder.aborted, 1);
  assert.equal(holders.at(-1), null);
  assert.deepEqual(recorder.sentinel, [true, false]);
});

test('哨兵写入按序落地：释放不会盖掉下一次占用的开启', async () => {
  const writes: boolean[] = [];
  const desktop = capability({
    recorder: { clicks: [], sentinel: [], aborted: 0, types: [] },
    portOverrides: {
      async setTakeoverSentinel(active) {
        await new Promise(resolve => setTimeout(resolve, active ? 1 : 20));
        writes.push(active);
      },
    },
  });
  const first = run();
  const second = run();
  await desktop.execute(first, { tool: 'desktop_type', text: 'a', requiresApproval: true });
  await desktop.onRunSettled(first.session.sessionId, { status: 'succeeded' } as never);
  await desktop.execute(second, { tool: 'desktop_type', text: 'b', requiresApproval: true });
  assert.deepEqual(writes, [true, false, true]);
});

test('哨兵开启失败时不注入：报错并释放前台锁', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const holders: Array<DesktopMutexHolder | null> = [];
  const desktop = capability({
    recorder, holders,
    portOverrides: {
      async setTakeoverSentinel(active) {
        if (active) throw new Error('helper set_sentinel failed');
        recorder.sentinel.push(active);
      },
    },
  });
  const outcome = await desktop.execute(run(), { tool: 'desktop_type', text: 'a', requiresApproval: true });
  assert.equal(outcome.event?.desktopAction?.code, 'desktop_failed');
  assert.match(outcome.event?.desktopAction?.summary ?? '', /接管保护/);
  assert.deepEqual(recorder.types, []);
  assert.equal(holders.at(-1), null);
});

test('R4 关闭桌面操控的调用不登记 Run，急停只交回真正的持锁者', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const mutex = new InMemoryForegroundDesktopMutex();
  await mutex.acquire({
    taskId: 'task-holder', sessionId: '11111111-1111-4111-8111-111111111111', runId: 'run-holder',
    targetApp: 'Finder', actionSummary: 'desktop_type',
  }, new AbortController().signal);
  const desktop = capability({ recorder, settings: { desktopControlEnabled: false }, mutex });
  const ghost = run('11111111-1111-4111-8111-111111111111');
  await desktop.execute(ghost, { tool: 'desktop_click', x: 1, y: 1 });
  const stopped = await desktop.emergencyStop('hotkey');
  assert.equal(stopped?.runId, 'run-holder');
});

test('R4 设置读取期间被中止时不再继续注入', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const controller = new AbortController();
  const desktop = new DesktopCapability({
    port: port(recorder),
    preferences: {
      load: async () => {
        controller.abort();
        return { version: 2, autoContextEnabled: true, desktopControlEnabled: true, ephemeral: false };
      },
    },
    mutex: new InMemoryForegroundDesktopMutex(),
    awaitApproval: async () => ({ approved: true }),
  });
  const aborted = { ...run(), signal: controller.signal };
  const outcome = await desktop.execute(aborted, { tool: 'desktop_type', text: 'a', requiresApproval: true });
  assert.equal(outcome.event?.desktopAction?.code, 'desktop_failed');
  assert.match(outcome.event?.desktopAction?.summary ?? '', /已停止/);
  assert.deepEqual(recorder.types, []);
});

test('观察后台 App 不出坐标帧，点击被拒绝而不是打到别的窗口', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const desktop = capability({
    recorder,
    portOverrides: {
      async getFrontmostContext() {
        return { appName: 'Notes', bundleId: 'com.apple.Notes', pid: 7, windowTitle: 'n', selectedText: null };
      },
    },
  });
  const pending = run();
  const observed = await desktop.execute(pending, { tool: 'desktop_observe', pid: 42 });
  assert.equal((observed.data as { screenshotError?: { code?: string } }).screenshotError?.code, 'capture_target_mismatch');
  const clicked = await desktop.execute(pending, { tool: 'desktop_click', x: 10, y: 10 });
  assert.equal(clicked.event?.desktopAction?.code, 'observation_required');
  assert.deepEqual(recorder.clicks, []);
});

test('只有变更动作可能不确定：观察失败、审批拒绝和执行前失败都不算', async () => {
  const recorder: Recorder = { clicks: [], sentinel: [], aborted: 0, types: [] };
  const desktop = capability({ recorder });
  const sessionId = randomUUID();
  const pending = run(sessionId);
  const event = async (payload: unknown) => {
    const outcome = await desktop.execute(pending, payload);
    return { runId: pending.runId, desktopAction: outcome.event?.desktopAction };
  };
  const turn = (status: 'failed' | 'succeeded') => ({ id: pending.runId, status, agentId: sessionId }) as never;

  const observed = await event({ tool: 'desktop_observe' });
  assert.equal(desktop.isOutcomeUncertain(turn('failed'), [observed] as never), false);

  await desktop.execute(pending, { tool: 'desktop_observe' });
  const clicked = await event({ tool: 'desktop_click', x: 1, y: 1 });
  assert.equal(desktop.isOutcomeUncertain(turn('failed'), [clicked] as never), true);
  assert.equal(desktop.isOutcomeUncertain(turn('succeeded'), [clicked] as never), false);

  const denied = await event({ tool: 'desktop_type', text: 'x', requiresApproval: true }).catch(() => null);
  assert.ok(denied);
  assert.equal(desktop.isOutcomeUncertain(turn('failed'), [{
    runId: pending.runId,
    desktopAction: { tool: 'desktop_type', targetApp: 'Keynote', outcome: 'failed', summary: '辅助功能未授权', mutating: true, code: 'permission_denied' },
  }] as never), false);
});
