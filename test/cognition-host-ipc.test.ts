import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { z } from 'zod';
import { UserError } from '../src/storage/domain.ts';
import { cognitionSettingsSchema, type CognitionSettings, type CognitionSettingsPatch } from '../src/core/cognition-settings.ts';
import type {
  CognitionActionCommand, CognitionModule, DreamRunReport, SystemPowerSnapshot,
} from '../src/core/cognition-contract.ts';
import { ElectronPowerAdapter } from '../src/electron/power-adapter.ts';
import type { PowerMonitorPort } from '../src/electron/power-adapter.ts';
import { CognitionIdleScheduler } from '../src/electron/cognition-scheduler.ts';
import { IPC_MANIFEST } from '../src/electron/ipc-manifest.ts';
import { registerIpcActions } from '../src/electron/ipc-actions.ts';
import type { IpcActionDependencies, RegisterIpcAction } from '../src/electron/ipc-actions.ts';

const now = '2026-12-13T08:00:00.000Z';
const report = (status: DreamRunReport['status'] = 'committed'): DreamRunReport => ({
  status, ranAt: now, processedTurns: 1, addedInferred: 0, narrowedCount: 0,
  expiredCount: 0, discardedByTombstone: 0,
});

class FakeMonitor implements PowerMonitorPort {
  idleSeconds = 300;
  idleState: 'active' | 'idle' | 'locked' | 'unknown' = 'active';
  onBattery = false;
  readonly listeners = new Map<string, Set<() => void>>();
  getSystemIdleTime() { return this.idleSeconds; }
  getSystemIdleState() { return this.idleState; }
  isOnBatteryPower() { return this.onBattery; }
  on(event: string, listener: () => void) {
    const set = this.listeners.get(event) ?? new Set();
    set.add(listener);
    this.listeners.set(event, set);
  }
  removeListener(event: string, listener: () => void) { this.listeners.get(event)?.delete(listener); }
  emit(event: string) { for (const listener of [...(this.listeners.get(event) ?? [])]) listener(); }
  listenerCount() { return [...this.listeners.values()].reduce((total, set) => total + set.size, 0); }
}

function stubCognition(handler?: (signal: AbortSignal) => Promise<DreamRunReport>) {
  const calls: Array<{ manual: boolean; signal: AbortSignal }> = [];
  const cognition: Pick<CognitionModule, 'consolidate'> = {
    consolidate: async (signal, options) => {
      calls.push({ manual: options?.manual === true, signal });
      return handler ? handler(signal) : report();
    },
  };
  return { cognition, calls };
}

function schedulerFixture(overrides: {
  settings?: Partial<CognitionSettings>;
  snapshot?: Partial<SystemPowerSnapshot>;
  hasActiveRun?: boolean;
  handler?: (signal: AbortSignal) => Promise<DreamRunReport>;
} = {}) {
  const stub = stubCognition(overrides.handler);
  let settings = cognitionSettingsSchema.parse({ version: 1, ...overrides.settings });
  let snapshot: SystemPowerSnapshot = {
    idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: false, ...overrides.snapshot,
  };
  let active = overrides.hasActiveRun ?? false;
  const scheduler = new CognitionIdleScheduler({
    cognition: stub.cognition,
    settings: () => settings,
    power: { snapshot: () => snapshot },
    hasActiveRun: () => active,
    intervalMs: 10,
    onError: () => {},
  });
  return {
    scheduler, calls: stub.calls,
    setSettings(patch: Partial<CognitionSettings>) {
      settings = cognitionSettingsSchema.parse({ ...settings, ...patch });
    },
    setSnapshot(patch: Partial<SystemPowerSnapshot>) { snapshot = { ...snapshot, ...patch }; },
    setActiveRun(value: boolean) { active = value; },
  };
}

test('A04-1 ElectronPowerAdapter 只观测 idle/锁屏/电池/休眠，绝不使用 powerSaveBlocker', async () => {
  const source = await readFile(new URL('../src/electron/power-adapter.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /powerSaveBlocker\s*[.(]/);
  assert.doesNotMatch(source, /import[^;]*powerSaveBlocker/);
  const monitor = new FakeMonitor();
  const adapter = new ElectronPowerAdapter({ monitor });
  const interrupts: string[] = [];
  const off = adapter.onInterrupt(reason => interrupts.push(reason));
  monitor.idleSeconds = 900;
  assert.deepEqual(adapter.snapshot(), {
    idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: false,
  });
  monitor.onBattery = true;
  monitor.emit('lock-screen');
  assert.equal(adapter.snapshot().idleState, 'locked');
  monitor.emit('user-did-become-active');
  assert.equal(interrupts.at(-1), 'user_active');

  monitor.emit('suspend');
  assert.equal(adapter.snapshot().suspended, true);
  assert.equal(interrupts.at(-1), 'suspend');
  monitor.emit('resume');
  assert.equal(adapter.snapshot().suspended, false);
  assert.equal(adapter.snapshot().onBattery, true);
  assert.equal(interrupts.at(-1), 'unlock', 'resume 必须细化为 unlock 供主动提醒零调用复核');
  monitor.emit('unlock-screen');
  assert.equal(interrupts.at(-1), 'unlock', 'unlock-screen 必须细化为 unlock');

  off();
  monitor.emit('suspend');
  assert.equal(interrupts.filter(reason => reason === 'suspend').length, 1);
  const listeners = monitor.listenerCount();
  adapter.dispose();
  adapter.dispose();
  assert.equal(monitor.listenerCount(), 0, 'dispose 必须幂等注销全部监听');
  assert.ok(listeners > 0);

  const degraded = new ElectronPowerAdapter({ monitor: null });
  assert.deepEqual(degraded.snapshot(), {
    idleSeconds: 0, idleState: 'unknown', onBattery: false, suspended: false,
  });
  degraded.dispose();
});

test('A04-3 空闲调度只在无活跃 Run、电量允许且达到空闲阈值时自动触发', async () => {
  const f = schedulerFixture();
  const tick = () => new Promise(resolve => setImmediate(resolve));
  f.setSnapshot({ idleSeconds: 60, idleState: 'active' });
  f.scheduler.check();
  await tick();
  assert.equal(f.calls.length, 0);
  f.setSnapshot({ idleSeconds: 600, idleState: 'idle' });
  f.scheduler.check();
  await tick();
  assert.equal(f.calls.length, 1);
  assert.equal(f.calls[0]?.manual, false);

  f.setActiveRun(true);
  f.setSnapshot({ idleSeconds: 1200, idleState: 'idle' });
  f.scheduler.check();
  await tick();
  assert.equal(f.calls.length, 1, '有活跃 Run 时不得启动自动整理');
  f.setActiveRun(false);

  f.setSnapshot({ idleSeconds: 1200, idleState: 'idle', onBattery: true });
  f.scheduler.check();
  await tick();
  assert.equal(f.calls.length, 1, '未允许电池时不得自动整理');
  f.setSettings({ allowOnBattery: true });
  f.scheduler.check();
  await tick();
  assert.equal(f.calls.length, 2);

  f.setSnapshot({ idleSeconds: 1200, idleState: 'idle', suspended: true });
  f.scheduler.check();
  await tick();
  assert.equal(f.calls.length, 2, '休眠中不得自动整理');
  f.setSnapshot({ idleSeconds: 1200, idleState: 'locked', suspended: false });
  f.setSettings({ dreamerEnabled: false });
  f.scheduler.check();
  await tick();
  assert.equal(f.calls.length, 2, '关闭空闲整理后不得自动触发');
});

test('A04-3 用户回来、休眠或 shutdown 立即中断在途整理并等待清理', async () => {
  let started = false;
  let aborted = false;
  const f = schedulerFixture({
    handler: signal => new Promise(resolve => {
      started = true;
      signal.addEventListener('abort', () => {
        aborted = true;
        resolve(report('aborted'));
      });
    }),
  });
  f.scheduler.check();
  while (!started) await new Promise(resolve => setTimeout(resolve, 0));
  f.scheduler.notifyUserActive();
  assert.equal(aborted, true);
  await new Promise(resolve => setImmediate(resolve));

  started = false; aborted = false;
  f.scheduler.check();
  while (!started) await new Promise(resolve => setTimeout(resolve, 0));
  f.scheduler.notifySuspend();
  assert.equal(aborted, true);
  await new Promise(resolve => setImmediate(resolve));

  started = false; aborted = false;
  f.scheduler.check();
  while (!started) await new Promise(resolve => setTimeout(resolve, 0));
  await f.scheduler.stop();
  assert.equal(aborted, true);
  await f.scheduler.stop();
});

test('A04-4 「现在整理」跳过空闲/电池门禁，但活跃 Run 或已在整理时返回 409', async () => {
  const f = schedulerFixture({ snapshot: { idleSeconds: 0, idleState: 'active', onBattery: true } });
  f.setActiveRun(true);
  await assert.rejects(f.scheduler.triggerManual(), error => error instanceof UserError && error.status === 409);
  f.setActiveRun(false);
  const manual = await f.scheduler.triggerManual();
  assert.equal(manual.status, 'committed');
  assert.equal(f.calls.at(-1)?.manual, true);

  let release: ((value: DreamRunReport) => void) | undefined;
  f.setSnapshot({ idleSeconds: 0, idleState: 'active', onBattery: false });
  const stubRunning = schedulerFixture({ handler: () => new Promise(resolve => { release = resolve; }) });
  const running = stubRunning.scheduler.triggerManual();
  await new Promise(resolve => setTimeout(resolve, 0));
  await assert.rejects(stubRunning.scheduler.triggerManual(),
    error => error instanceof UserError && error.status === 409);
  release?.(report());
  assert.equal((await running).status, 'committed');
});

test('A04-3 start() 按间隔轮询且 stop() 清理定时器，幂等关闭不泄漏', async t => {
  const f = schedulerFixture();
  t.after(async () => { await f.scheduler.stop(); });
  f.scheduler.start();
  await new Promise(resolve => setTimeout(resolve, 35));
  const counted = f.calls.length;
  assert.ok(counted >= 1);
  await f.scheduler.stop();
  await new Promise(resolve => setTimeout(resolve, 35));
  assert.equal(f.calls.length, counted);
  f.scheduler.start();
  await f.scheduler.stop();
});

test('A04-2/A04-4 4 条认知 IPC 走单一 manifest 真源，载荷经 Zod .strict() 校验且 409 原样上抛', async () => {
  assert.deepEqual(IPC_MANIFEST.cognitionInspect, { channel: 'cognition:inspect', packArgs: 'none' });
  assert.deepEqual(IPC_MANIFEST.cognitionApplyAction,
    { channel: 'cognition:apply-action', packArgs: 'single', syncScope: 'workspace' });
  assert.deepEqual(IPC_MANIFEST.cognitionUpdateSettings,
    { channel: 'cognition:update-settings', packArgs: 'single' });
  assert.deepEqual(IPC_MANIFEST.cognitionTriggerDream,
    { channel: 'cognition:trigger-dream', packArgs: 'none', syncScope: 'workspace' });

  const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
  const registerAction = (<T,>(method: string, schema: { parse(value: unknown): T },
    operation: (input: T, meta: { senderIsMain: boolean }) => unknown) => {
    handlers.set(method, async (input: unknown) => operation(schema.parse(input), { senderIsMain: true }));
  }) as unknown as RegisterIpcAction;
  let settings = cognitionSettingsSchema.parse({ version: 1 });
  const snapshot = { preferences: [], attentions: [], lastDreamReport: null };
  const applied: unknown[] = [];
  registerIpcActions(registerAction, {
    lead: {}, companion: { broadcastSync: () => {} }, store: {}, agentRuntime: {}, browserBridge: {},
    cognition: {
      inspect: () => ({ snapshot, settings }),
      apply: (command: CognitionActionCommand) => {
        applied.push(command);
        return { ok: true, itemId: '11111111-1111-4111-8111-111111111111', version: 1, snapshot };
      },
      updateSettings: async (patch: CognitionSettingsPatch) => {
        settings = cognitionSettingsSchema.parse({ ...settings, ...patch });
        return settings;
      },
      triggerDream: () => { throw new UserError('当前有任务正在执行或整理中，请稍后再试。', 409); },
    },
    openExternal: async () => {}, revealBrowserExtension: async () => {}, reportRendererEvent: () => {},
  } as unknown as IpcActionDependencies);
  for (const method of ['cognitionInspect', 'cognitionApplyAction', 'cognitionUpdateSettings',
    'cognitionTriggerDream']) assert.equal(handlers.has(method), true, method);

  assert.deepEqual(await handlers.get('cognitionInspect')?.(undefined), { snapshot, settings });
  await handlers.get('cognitionApplyAction')!({ action: 'remember', scope: 'global', content: '先给结论' });
  assert.equal((applied[0] as { action: string }).action, 'remember');
  await assert.rejects(
    handlers.get('cognitionApplyAction')!({ action: 'remember', scope: 'global', unknownKey: true }),
    error => error instanceof z.ZodError,
  );
  await assert.rejects(
    handlers.get('cognitionApplyAction')!({ action: 'remember', scope: 'global' }),
    error => error instanceof z.ZodError,
  );
  assert.equal((await handlers.get('cognitionUpdateSettings')!({ maxDreamsPerDay: 3 }) as { maxDreamsPerDay: number })
    .maxDreamsPerDay, 3);
  await assert.rejects(handlers.get('cognitionUpdateSettings')!({ unknownKey: true }),
    error => error instanceof z.ZodError);
  await assert.rejects(handlers.get('cognitionTriggerDream')!(undefined),
    error => error instanceof UserError && error.status === 409);
});
