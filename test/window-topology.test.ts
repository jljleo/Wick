import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { createDeliveryObserver, shouldShowDelivery } from '../src/electron/delivery-observer.ts';
import {
  DualWindowController, moveCompanionInputSchema, setAppPreferencesInputSchema, setCompanionDraftDirtyInputSchema,
  setCompanionHotkeyInputSchema, setCompanionModeInputSchema, setCompanionVisibleInputSchema,
  openMainWindowInputSchema, WINDOW_STATE_FILE,
} from '../src/electron/window-topology.ts';
import type { CompanionEvent, CompanionPanelPort, MainWindowPort, Rect } from '../src/electron/window-topology.ts';

const primary = { x: 0, y: 25, width: 1440, height: 875 };

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'walla-topology-'));
  let area: Rect = { ...primary };
  let cursor: Rect = { x: 1440, y: 0, width: 1200, height: 800 };
  const calls: string[] = [];
  let registered = true;
  let throwRegister = false;
  let minimized = false;
  let destroyed = false;
  let panelVisible = false;
  let bounds: Rect = { x: 0, y: 0, width: 1, height: 1 };
  const companionEvents: CompanionEvent[] = [];
  const mainEvents: CompanionEvent[] = [];
  let controller: DualWindowController;
  const panel: CompanionPanelPort = {
    getBounds: () => bounds,
    setBounds(value) { bounds = value; calls.push('bounds'); controller.handleCompanionMoved(value); },
    showInactive() { panelVisible = true; calls.push('inactive'); },
    show() { panelVisible = true; calls.push('panel-show'); },
    focus() { calls.push('panel-focus'); },
    hide() { panelVisible = false; calls.push('panel-hide'); },
    isVisible: () => panelVisible,
    isDestroyed: () => destroyed,
    sendEvent(event) { companionEvents.push(event); },
  };
  const main: MainWindowPort = {
    show() { calls.push('main-show'); }, hide() { calls.push('main-hide'); },
    focus() { calls.push('main-focus'); }, isMinimized: () => minimized,
    restore() { calls.push('main-restore'); }, isDestroyed: () => destroyed,
    sendEvent(event) { mainEvents.push(event); },
  };
  controller = new DualWindowController({ directory,
    screen: { getPrimaryWorkArea: () => area, getWorkAreaForBounds: () => area, getWorkAreaAtCursor: () => cursor },
    shortcuts: { register(accelerator) { calls.push(`register:${accelerator}`); if (throwRegister) throw new Error('conflict'); return registered; },
      unregister(accelerator) { calls.push(`unregister:${accelerator}`); } },
    onEnsureCompanionPanel: () => calls.push('ensure-panel'),
    onEnsureMainWindow: () => calls.push('ensure-main'),
    onVisibilityChanged: visible => calls.push(`visible:${visible}`),
    onHotkeyChanged: () => calls.push('hotkey-changed'),
  });
  return { controller, directory, calls, panel, main, companionEvents, mainEvents,
    setArea(value: Rect) { area = value; }, setCursor(value: Rect) { cursor = value; },
    setRegistered(value: boolean) { registered = value; }, setThrowRegister(value: boolean) { throwRegister = value; },
    setMinimized(value: boolean) { minimized = value; }, setDestroyed(value: boolean) { destroyed = value; },
    async cleanup() { await controller.dispose(); await rm(directory, { recursive: true, force: true }); },
  };
}

test('default bounds, small displays, mode geometry, cursor display, and anchor restoration', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(f.controller.getInitialCompanionBounds(), { x: 1292, y: 752, width: 124, height: 124 });
    assert.deepEqual(f.controller.getInitialMainBounds(), { x: 110, y: 73, width: 1220, height: 780 });
    f.controller.attachCompanion(f.panel);
    assert.deepEqual(f.calls, ['bounds', 'inactive']);
    f.calls.length = 0;
    assert.deepEqual(f.controller.setMode('command').bounds, { x: 1760, y: 266, width: 560, height: 268 });
    const taskId = '6bb098a6-c3d5-4a2f-8a98-b23e55284d91';
    const preview = f.controller.setMode('preview', { taskId });
    assert.deepEqual(preview.bounds, { x: 1700, y: 120, width: 680, height: 560 });
    assert.equal(preview.previewTaskId, taskId);
    assert.equal(f.controller.handleCompanionBlur().mode, 'preview');
    f.controller.setDraftDirty(true);
    assert.equal(f.controller.handleCompanionEscape().mode, 'preview');
    f.controller.setMode('buddy');
    assert.equal(f.controller.getState().previewTaskId, null);
    f.controller.setMode('preview');
    assert.equal(f.controller.handleCompanionEscape().mode, 'buddy');
    assert.deepEqual(f.controller.setMode('bubble').bounds, { x: 1048, y: 528, width: 368, height: 224 });
    assert.deepEqual(f.controller.setMode('buddy').bounds, { x: 1292, y: 752, width: 124, height: 124 });
    assert.ok(!f.calls.includes('panel-focus'));
    for (const mode of ['pill', 'expanded', 'wide', 'maximized']) assert.throws(() => f.controller.setMode(mode as never));
    f.setArea({ x: 0, y: 0, width: 100, height: 100 });
    assert.deepEqual(f.controller.reclampToDisplay().bounds, { x: 0, y: 0, width: 100, height: 100 });
    assert.deepEqual(f.controller.getInitialMainBounds(), { x: 0, y: 0, width: 100, height: 100 });
    f.setCursor({ x: 0, y: 0, width: 100, height: 100 });
    assert.deepEqual(f.controller.setMode('command').bounds, { x: 0, y: 0, width: 100, height: 100 });
    assert.deepEqual(f.controller.setMode('preview').bounds, { x: 0, y: 0, width: 100, height: 100 });
    assert.deepEqual(f.controller.setMode('bubble').bounds, { x: 0, y: 0, width: 100, height: 100 });
  } finally { await f.cleanup(); }
});

test('strict input schemas reject extra fields, old modes, invalid UUIDs and preferences', () => {
  for (const schema of [setCompanionModeInputSchema, setCompanionHotkeyInputSchema, setCompanionVisibleInputSchema,
    setCompanionDraftDirtyInputSchema, moveCompanionInputSchema, setAppPreferencesInputSchema, openMainWindowInputSchema]) {
    assert.equal(schema.safeParse({ extra: true }).success, false);
  }
  assert.equal(moveCompanionInputSchema.safeParse({ x: 1.5, y: 10 }).success, false);
  assert.equal(moveCompanionInputSchema.safeParse({ x: 40000, y: 10 }).success, false);
  assert.equal(setCompanionModeInputSchema.safeParse({ mode: 'pill' }).success, false);
  assert.equal(openMainWindowInputSchema.safeParse({ taskId: 'wrong' }).success, false);
  assert.equal(setAppPreferencesInputSchema.safeParse({ theme: 'other' }).success, false);
  assert.equal(setCompanionModeInputSchema.safeParse({ mode: 'preview', taskId: 'wrong' }).success, false);
  assert.equal(setAppPreferencesInputSchema.safeParse({ homeTaskId: 'wrong' }).success, false);
});

test('summon, hotkey, blur, escape, visibility and pending attach respect focus and drafts', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel); f.controller.attachMain(f.main);
    f.calls.length = 0;
    f.controller.summonCommand();
    assert.deepEqual(f.calls.slice(-2), ['panel-show', 'panel-focus']);
    assert.deepEqual(f.companionEvents.slice(-2).map(e => e.kind), ['state', 'summon']);
    assert.deepEqual(f.mainEvents.slice(-2).map(e => e.kind), ['state', 'summon']);
    f.controller.setDraftDirty(true);
    const before = f.controller.getState();
    f.calls.length = 0;
    assert.deepEqual(f.controller.handleCompanionBlur(), before);
    assert.deepEqual(f.controller.handleCompanionEscape(), before);
    assert.equal(f.calls.length, 0);
    assert.equal(f.controller.toggleFromHotkey().mode, 'buddy');
    assert.ok(!f.calls.includes('panel-focus'));
    f.controller.summonCommand();
    assert.equal(f.controller.handleCompanionBlur().mode, 'buddy');
    f.controller.summonCommand();
    assert.equal(f.controller.handleCompanionEscape().mode, 'buddy');
    f.controller.setMode('bubble');
    assert.equal(f.controller.handleCompanionBlur().mode, 'buddy');
    f.controller.setMode('bubble');
    f.controller.setDraftDirty(true);
    assert.equal(f.controller.handleCompanionBlur().mode, 'bubble');
    f.controller.setDraftDirty(false);
    assert.equal(f.controller.handleCompanionEscape().mode, 'buddy');
    await f.controller.setVisible(false);
    assert.ok(f.calls.includes('visible:false'));
    assert.equal(f.controller.getState().visible, false);
    f.controller.detachCompanion(f.panel);
    f.calls.length = 0;
    f.controller.toggleFromHotkey();
    assert.ok(f.calls.includes('ensure-panel'));
    f.calls.length = 0;
    f.controller.attachCompanion(f.panel);
    assert.deepEqual(f.calls.slice(-2), ['panel-show', 'panel-focus']);
    assert.deepEqual(f.companionEvents.slice(-2).map(e => e.kind), ['state', 'summon']);
    f.controller.toggleFromHotkey();
    assert.equal(f.controller.getState().mode, 'buddy');
    assert.equal(f.calls.at(-1), 'panel-hide');
    await f.controller.setVisible(true);
    assert.equal(f.controller.getState().visible, true);
    assert.ok(f.calls.includes('visible:true'));
  } finally { await f.cleanup(); }
});

test('main routing, close, cross-window events and detached windows', async () => {
  const f = await fixture();
  try {
    f.controller.openMainWindow({ view: 'settings', settingsSection: 'browser' });
    assert.deepEqual(f.calls, ['ensure-main']);
    f.controller.attachMain(f.main);
    f.setMinimized(true); f.calls.length = 0;
    f.controller.openMainWindow({ view: 'settings', settingsSection: 'browser' });
    assert.deepEqual(f.calls, ['main-restore', 'main-show', 'main-focus']);
    assert.deepEqual(f.mainEvents.at(-1), { kind: 'navigate', view: 'settings', settingsSection: 'browser' });
    f.controller.broadcastSync('browser');
    assert.deepEqual(f.mainEvents.at(-1), { kind: 'sync', scope: 'browser' });
    assert.deepEqual(f.controller.handleMainCloseRequested({ quitting: false }), { preventDefault: true });
    assert.equal(f.calls.at(-1), 'main-hide');
    assert.deepEqual(f.controller.handleMainCloseRequested({ quitting: true }), { preventDefault: false });
    f.setDestroyed(true); f.controller.openMainWindow();
    assert.equal(f.calls.at(-1), 'ensure-main');
  } finally { await f.cleanup(); }
});

test('state persistence, v1 compatibility, corrupt recovery, permissions and position handling', async () => {
  const f = await fixture();
  try {
    const path = join(f.directory, WINDOW_STATE_FILE);
    await f.controller.load();
    for (const data of ['{', JSON.stringify({ version: 1, x: 1 }), JSON.stringify({ version: 2, hotkey: 'disabled', visible: true, theme: 'dark', reduceMotion: false, extra: 1 })]) {
      await writeFile(path, data);
      await f.controller.load();
      assert.deepEqual(f.controller.getInitialCompanionBounds(), { x: 1292, y: 752, width: 124, height: 124 });
      assert.equal(f.controller.getState().hotkey, 'Alt+Space');
    }
    await writeFile(path, JSON.stringify({ version: 1, x: 100, y: 200, hotkey: 'Alt+Shift+Space' }));
    await f.controller.load();
    assert.deepEqual(f.controller.getState(), { mode: 'buddy', previewTaskId: null, homeTaskId: null, bounds: { x: 100, y: 200, width: 124, height: 124 }, hotkey: 'Alt+Shift+Space', hotkeyConflict: false, visible: true, theme: 'dark', reduceMotion: false });
    f.controller.attachCompanion(f.panel);
    f.controller.handleCompanionMoved({ x: 250, y: 300, width: 124, height: 124 });
    f.controller.setMode('command');
    f.controller.handleCompanionMoved({ x: 10, y: 30, width: 560, height: 268 });
    assert.deepEqual(f.controller.setMode('buddy').bounds, { x: 250, y: 300, width: 124, height: 124 });
    f.companionEvents.length = 0;
    const homeTaskId = '6bb098a6-c3d5-4a2f-8a98-b23e55284d91';
    await f.controller.setPreferences({ theme: 'light', reduceMotion: true, homeTaskId });
    assert.deepEqual(f.companionEvents.map(event => event.kind), ['state']);
    await f.controller.setVisible(false);
    await f.controller.flush();
    const data = JSON.parse(await readFile(path, 'utf8'));
    assert.deepEqual(data, { version: 2, x: 250, y: 300, hotkey: 'Alt+Shift+Space', visible: false, theme: 'light', reduceMotion: true, homeTaskId });
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
    await f.controller.load();
    assert.equal(f.controller.getState().theme, 'light');
    assert.equal(f.controller.getState().homeTaskId, homeTaskId);
    await f.controller.setPreferences({ homeTaskId: null });
    assert.equal(f.controller.getState().homeTaskId, null);
    assert.equal(f.controller.getState().visible, false);
    f.calls.length = 0;
    f.controller.attachCompanion(f.panel);
    assert.equal(f.panel.isVisible(), false);
    assert.ok(!f.calls.includes('panel-show'));
    await f.controller.resetPosition();
    assert.deepEqual(f.controller.getState().bounds, { x: 1292, y: 752, width: 124, height: 124 });
  } finally { await f.cleanup(); }
});

test('shortcut conflicts, exceptions, disabled and unregister on change', async () => {
  const f = await fixture();
  try {
    f.setRegistered(false);
    assert.equal(f.controller.registerHotkey().hotkeyConflict, true);
    f.setThrowRegister(true);
    assert.equal((await f.controller.setHotkey('Alt+Shift+Space')).hotkeyConflict, true);
    f.setThrowRegister(false); f.setRegistered(true);
    assert.equal((await f.controller.setHotkey('Alt+Space')).hotkeyConflict, false);
    assert.equal((await f.controller.setHotkey('disabled')).hotkeyConflict, false);
    assert.ok(f.calls.includes('unregister:Alt+Space'));
  } finally { await f.cleanup(); }
});

test('display changes clamp each mode without focusing, and bubble summons command', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    for (const mode of ['buddy', 'command', 'bubble'] as const) {
      f.setArea(primary);
      f.setCursor(primary);
      f.controller.setMode(mode);
      f.calls.length = 0;
      f.setArea({ x: 0, y: 0, width: 200, height: 150 });
      const bounds = f.controller.reclampToDisplay().bounds;
      assert.ok(bounds.x >= 0 && bounds.y >= 0 && bounds.x + bounds.width <= 200 && bounds.y + bounds.height <= 150);
      assert.ok(!f.calls.includes('panel-focus'));
    }
    f.calls.length = 0;
    assert.equal(f.controller.toggleFromHotkey().mode, 'command');
    assert.ok(f.calls.includes('panel-show'));
    assert.ok(f.calls.includes('panel-focus'));
  } finally { await f.cleanup(); }
});

test('new state directory is private and the controller never hides the application', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'walla-topology-parent-'));
  const stateDirectory = join(directory, 'state');
  const controller = new DualWindowController({ directory: stateDirectory,
    screen: { getPrimaryWorkArea: () => primary, getWorkAreaForBounds: () => primary, getWorkAreaAtCursor: () => primary },
    shortcuts: { register: () => true, unregister: () => {} },
  });
  try {
    await controller.setHotkey('disabled');
    if (process.platform !== 'win32') assert.equal((await stat(stateDirectory)).mode & 0o777, 0o700);
    const source = await readFile(new URL('../src/electron/window-topology.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /app\.hide/);
  } finally { await controller.dispose(); await rm(directory, { recursive: true, force: true }); }
});

test('moveCompanion clamps, skips disk/events until commit, and ignores non-buddy mode', async () => {
  const f = await fixture();
  try {
    const path = join(f.directory, WINDOW_STATE_FILE);
    f.controller.attachCompanion(f.panel);
    f.companionEvents.length = 0;
    const preview = await f.controller.moveCompanion({ x: 2000, y: -50, commit: false });
    assert.deepEqual(preview.bounds, { x: 1316, y: 25, width: 124, height: 124 });
    assert.equal(f.companionEvents.length, 0);
    await assert.rejects(() => readFile(path, 'utf8'));

    const committed = await f.controller.moveCompanion({ x: 320, y: 180, commit: true });
    assert.deepEqual(committed.bounds, { x: 320, y: 180, width: 124, height: 124 });
    assert.equal(f.companionEvents.at(-1)?.kind, 'state');
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {
      version: 2, x: 320, y: 180, hotkey: 'Alt+Space', visible: true, theme: 'dark', reduceMotion: false, homeTaskId: null,
    });

    f.controller.setMode('command');
    const cmdBounds = f.controller.getState().bounds;
    const ignored = await f.controller.moveCompanion({ x: 100, y: 100, commit: true });
    assert.deepEqual(ignored.bounds, cmdBounds);
  } finally { await f.cleanup(); }
});

test('mainBounds, todoPanelOpen persistence and cold-start pendingNavigation', async () => {
  const f = await fixture();
  try {
    await f.controller.setMainBounds({ x: 1800, y: 120, width: 1000, height: 700 });
    await f.controller.setPreferences({ todoPanelOpen: false });
    await f.controller.load();
    assert.deepEqual(f.controller.getInitialMainBounds(), { x: 440, y: 120, width: 1000, height: 700 });
    assert.equal(f.controller.getState().todoPanelOpen, false);

    f.controller.openMainWindow({ view: 'settings', settingsSection: 'browser' });
    assert.deepEqual(f.controller.getState().pendingNavigation, { view: 'settings', settingsSection: 'browser' });
    assert.deepEqual(f.controller.consumePendingNavigation(), { view: 'settings', settingsSection: 'browser' });
    assert.equal(f.controller.getState().pendingNavigation, undefined);
  } finally { await f.cleanup(); }
});

test('command resize anchors top-left and main focus hides buddy until blur', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.attachMain(f.main);
    const start = f.controller.setMode('command', { focus: true });
    const resized = f.controller.resizeCompanion({ width: 560, height: 360 });
    assert.equal(resized.bounds.y, start.bounds.y);
    assert.equal(resized.bounds.x, primary.width - 560);
    assert.equal(resized.bounds.height, 360);

    f.controller.setMode('buddy', { focus: true });
    assert.equal(f.panel.isVisible(), true);
    f.controller.handleMainFocus();
    assert.equal(f.panel.isVisible(), false);
    f.controller.handleMainBlur();
    assert.equal(f.panel.isVisible(), true);

    f.controller.setMode('command', { focus: true });
    f.calls.length = 0;
    f.controller.handleMainFocus();
    assert.equal(f.controller.getState().mode, 'buddy');
    assert.equal(f.panel.isVisible(), false);
    f.controller.handleMainBlur();
    assert.equal(f.panel.isVisible(), true);
  } finally { await f.cleanup(); }
});

test('unreadTaskIds, resizeCompanion, top-edge bubble flip and double-Escape draft collapse', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const taskId = '11111111-1111-4111-8111-111111111111';
    const taskId2 = '22222222-2222-4222-8222-222222222222';
    const nextState = f.controller.markTasksUnread([taskId, taskId2]);
    assert.deepEqual(nextState.unreadTaskIds, [taskId, taskId2]);

    // Top-edge flip: place anchor near top of primary workArea (y = 25).
    await f.controller.moveCompanion({ x: 500, y: 30, commit: true });
    const flipped = f.controller.setMode('bubble', { focus: false });
    assert.equal(flipped.bubbleBelow, true);
    assert.equal(flipped.bounds.y, 30 + 124);
    assert.deepEqual(flipped.unreadTaskIds, [taskId, taskId2]);

    const resizedBubble = f.controller.resizeCompanion({ width: 396, height: 340 });
    assert.deepEqual({ width: resizedBubble.bounds.width, height: resizedBubble.bounds.height }, { width: 396, height: 340 });
    assert.equal(resizedBubble.bounds.y, 30 + 124);

    // Focusing bubble preserves unread list so renderer selects the target task and clears per viewed task.
    const focusedBubble = f.controller.setMode('bubble', { focus: true });
    assert.deepEqual(focusedBubble.unreadTaskIds, [taskId, taskId2]);
    const clearedOne = f.controller.setMode('buddy', { focus: false, clearUnreadTaskIds: [taskId] });
    assert.deepEqual(clearedOne.unreadTaskIds, [taskId2]);
    const clearedRest = f.controller.setMode('buddy', { focus: false, clearUnreadTaskIds: [taskId2] });
    assert.equal(clearedRest.unreadTaskIds, undefined);

    // Double Escape collapses dirty command mode cleanly while protecting single Escape.
    const cmdState = f.controller.setMode('command', { focus: true, taskId });
    assert.equal(cmdState.commandTaskId, taskId);
    f.controller.setDraftDirty(true);
    f.companionEvents.length = 0;
    assert.equal(f.controller.handleCompanionEscape().mode, 'command');
    assert.equal(f.companionEvents.at(-1)?.kind, 'escape-hint');
    assert.equal(f.controller.handleCompanionEscape().mode, 'buddy');
    assert.equal(f.controller.getState().commandTaskId, undefined);
  } finally { await f.cleanup(); }
});

test('openMainWindowInputSchema accepts handoff taskId (uuid or null) and rejects invalid taskId', () => {
  const validId = '22222222-2222-4222-8222-222222222222';
  assert.equal(
    openMainWindowInputSchema.safeParse({ view: 'workbench', taskId: validId, handoff: { text: '草稿', taskId: validId } }).success,
    true,
  );
  assert.equal(
    openMainWindowInputSchema.safeParse({ view: 'workbench', handoff: { text: '新任务草稿', taskId: null } }).success,
    true,
  );
  assert.equal(
    openMainWindowInputSchema.safeParse({ view: 'workbench', handoff: { text: '非法', taskId: 'not-a-uuid' } }).success,
    false,
  );
});

test('openMainWindow preserves unrelated unread tasks and setHotkey triggers onHotkeyChanged', async () => {
  const f = await fixture();
  try {
    f.controller.attachMain(f.main);
    const taskA = '11111111-1111-4111-8111-111111111111';
    const taskB = '22222222-2222-4222-8222-222222222222';
    f.controller.markTasksUnread([taskA, taskB]);

    f.controller.openMainWindow();
    assert.deepEqual(f.controller.getState().unreadTaskIds, [taskA, taskB]);
    f.controller.openMainWindow({ view: 'workbench' });
    assert.deepEqual(f.controller.getState().unreadTaskIds, [taskA, taskB]);
    f.controller.openMainWindow({ view: 'workbench', taskId: taskA });
    assert.deepEqual(f.controller.getState().unreadTaskIds, [taskB]);

    f.calls.length = 0;
    await f.controller.setHotkey('CommandOrControl+Shift+Space');
    assert.ok(f.calls.includes('hotkey-changed'));
  } finally { await f.cleanup(); }
});

test('任务后台状态变化仅在主窗隐藏且伴侣空闲时请求非激活弹卡', async () => {
  const running = { id: 'work', archivedAt: null, status: 'running' as const, pending: [], browserOutcomeUncertain: false, latestRun: null, browserOutcomeReviewedRunId: null };
  const failed = { ...running, status: 'failed' as const };
  assert.equal(shouldShowDelivery([running], [failed], null, true, true, 'buddy'), false);
  assert.equal(shouldShowDelivery([running], [failed], null, false, true, 'buddy'), true);
  for (const mode of ['command', 'preview']) assert.equal(shouldShowDelivery([running], [failed], null, false, true, mode), false);
  assert.equal(shouldShowDelivery([running], [failed], 'work', false, true, 'buddy'), false);
  assert.equal(shouldShowDelivery([running], [failed], null, false, false, 'buddy'), false);
  assert.equal(shouldShowDelivery([running], [{ ...running, status: 'waiting' }], null, false, true, 'buddy'), true);
  const pending = { ...running, pending: [{ sessionId: 'session', agentName: 'WALLA', plan: null, request: { kind: 'input' as const, requestId: 'request', prompt: '需要确认', options: [] } }] };
  assert.equal(shouldShowDelivery([running], [pending], null, false, true, 'buddy'), true);
  assert.equal(shouldShowDelivery([], [pending], null, false, true, 'buddy'), true);
  assert.equal(shouldShowDelivery([pending], [pending], null, false, true, 'buddy'), false);
  const review = { ...running, browserOutcomeUncertain: true, latestRun: { id: 'run', agentId: 'session', senderAgentId: null, requestId: 'request', status: 'failed' as const, text: '任务', result: null, error: '中断', failure: null, startedAt: '2026-01-01', finishedAt: '2026-01-01' } };
  assert.equal(shouldShowDelivery([running], [review], null, false, true, 'buddy'), true);
  assert.equal(shouldShowDelivery([review], [review], null, false, true, 'buddy'), false);

  // The incremental observer owns the previous snapshot instead of module-level state.
  const observer = createDeliveryObserver();
  observer.reset([running]);
  assert.deepEqual(observer.observe([failed], { homeTaskId: null, mainVisible: false, companionVisible: true, mode: 'buddy' }),
    { unreadIds: ['work'], showBubble: true });
  assert.deepEqual(observer.observe([failed], { homeTaskId: null, mainVisible: false, companionVisible: true, mode: 'buddy' }),
    { unreadIds: [], showBubble: false });
  assert.deepEqual(observer.observe([{ ...failed, status: 'succeeded' }], { homeTaskId: null, mainVisible: true, companionVisible: true, mode: 'buddy' }),
    { unreadIds: [], showBubble: false });
});

test('双窗口伴侣模式保持边距、尺寸和无焦点切换', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-bounds-'));
  const area = { x: 0, y: 25, width: 1440, height: 875 };
  const events: CompanionEvent[] = [];
  let bounds: Rect = { x: 0, y: 0, width: 1, height: 1 };
  let focusCount = 0;
  const panel: CompanionPanelPort = {
    getBounds: () => bounds, setBounds: value => { bounds = value; }, showInactive() {}, show() {},
    focus() { focusCount++; }, hide() {}, isVisible: () => true, isDestroyed: () => false,
    sendEvent: event => events.push(event),
  };
  const controller = new DualWindowController({ directory: dir,
    screen: { getPrimaryWorkArea: () => area, getWorkAreaForBounds: () => area, getWorkAreaAtCursor: () => area },
    shortcuts: { register: () => true, unregister() {} },
  });
  try {
    const initial = controller.getInitialCompanionBounds();
    assert.deepEqual(initial, { x: 1292, y: 752, width: 124, height: 124 });
    assert.equal(initial.y + initial.height, area.y + area.height - 24);
    controller.attachCompanion(panel);
    assert.deepEqual(controller.setMode('command').bounds, { x: 440, y: 329, width: 560, height: 268 });
    assert.deepEqual(controller.setMode('bubble').bounds, { x: 1048, y: 528, width: 368, height: 224 });
    assert.deepEqual(controller.setMode('buddy').bounds, initial);
    assert.equal(focusCount, 0);
    assert.deepEqual(events.map(event => event.kind), ['state', 'state', 'state']);
  } finally { await controller.dispose(); await rm(dir, { recursive: true, force: true }); }
});

test('跨屏拖动、热键与屏幕拔除保持位置和焦点纪律', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-multiscreen-'));
  const primary = { x: 0, y: 0, width: 1440, height: 900 };
  const secondary = { x: -1280, y: 0, width: 1280, height: 720 };
  let secondaryAvailable = true;
  let focusCount = 0;
  let showCount = 0;
  let bounds: Rect = { x: 0, y: 0, width: 1, height: 1 };
  const events: CompanionEvent[] = [];
  const panel: CompanionPanelPort = {
    getBounds: () => bounds, setBounds: value => { bounds = value; }, showInactive() {},
    show() { showCount++; }, focus() { focusCount++; }, hide() {}, isVisible: () => true,
    isDestroyed: () => false, sendEvent: event => events.push(event),
  };
  const controller = new DualWindowController({ directory: dir,
    screen: { getPrimaryWorkArea: () => primary,
      getWorkAreaForBounds: value => secondaryAvailable && value.x < 0 ? secondary : primary,
      getWorkAreaAtCursor: () => secondary },
    shortcuts: { register: () => true, unregister() {} },
  });
  try {
    controller.attachCompanion(panel);
    controller.handleCompanionMoved({ x: -1275, y: 5, width: 124, height: 124 });
    controller.toggleFromHotkey();
    assert.equal(controller.getState().mode, 'command');
    assert.equal(focusCount, 1);
    assert.equal(showCount, 1);
    assert.deepEqual(events.slice(-2).map(event => event.kind), ['state', 'summon']);
    assert.deepEqual(controller.getState().bounds, { x: -920, y: 226, width: 560, height: 268 });
    controller.toggleFromHotkey();
    assert.deepEqual(controller.getState().bounds, { x: -1275, y: 5, width: 124, height: 124 });
    assert.equal(focusCount, 1);
    secondaryAvailable = false;
    const clamped = controller.reclampToDisplay().bounds;
    assert.ok(clamped.x >= primary.x && clamped.y >= primary.y);
    assert.ok(clamped.x + clamped.width <= primary.x + primary.width);
    assert.equal(focusCount, 1);
  } finally { await controller.dispose(); await rm(dir, { recursive: true, force: true }); }
});

test('旧位置恢复、损坏回退与快捷键故障不破坏安全状态', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-persist-'));
  const area = { x: 0, y: 25, width: 1440, height: 875 };
  const controller = new DualWindowController({ directory: dir,
    screen: { getPrimaryWorkArea: () => area, getWorkAreaForBounds: () => area, getWorkAreaAtCursor: () => area },
    shortcuts: { register: () => { throw new Error('busy'); }, unregister() {} },
  });
  try {
    const path = join(dir, WINDOW_STATE_FILE);
    await writeFile(path, JSON.stringify({ version: 1, x: 900, y: 700, hotkey: 'CommandOrControl+Shift+K' }));
    await controller.load();
    assert.deepEqual(controller.getInitialCompanionBounds(), { x: 900, y: 700, width: 124, height: 124 });
    assert.equal(controller.getState().hotkey, 'CommandOrControl+Shift+K');
    assert.equal(controller.registerHotkey().hotkeyConflict, true);
    await assert.rejects(() => controller.setHotkey('F12' as never));
    assert.throws(() => controller.setMode('fullscreen' as never));
    assert.equal((await controller.setHotkey('disabled')).hotkeyConflict, false);
    assert.equal(JSON.parse(await readFile(path, 'utf8')).hotkey, 'disabled');
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);
    await writeFile(path, '{');
    await controller.load();
    assert.equal(controller.getState().hotkey, 'Alt+Space');
    assert.deepEqual(controller.getInitialCompanionBounds(), { x: 1292, y: 752, width: 124, height: 124 });
  } finally { await controller.dispose(); await rm(dir, { recursive: true, force: true }); }
});

test('切到主窗、聚焦主窗或完成交接时自动收起伴侣展开窗，避免遮挡', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.attachMain(f.main);

    f.controller.setMode('command', { focus: true });
    f.controller.setDraftDirty(true);
    f.controller.openMainWindow({ view: 'settings', settingsSection: 'model-usage' });
    assert.equal(f.controller.getState().mode, 'buddy');
    assert.equal(f.calls.at(-1), 'main-focus');

    f.controller.setMode('preview', { taskId: '11111111-1111-4111-8111-111111111111', focus: true });
    assert.equal(f.controller.handleMainFocus().mode, 'buddy');

    const handoffId = '22222222-2222-4222-8222-222222222222';
    f.controller.setMode('command', { focus: true });
    f.controller.setDraftDirty(true);
    f.controller.openMainWindow({ view: 'workbench', handoff: { text: '交接草稿', taskId: null, handoffId } });
    assert.equal(f.controller.handleMainFocus().mode, 'command');
    f.controller.acknowledgeHandoff(handoffId, false);
    assert.equal(f.controller.getState().mode, 'command');
    f.controller.acknowledgeHandoff(handoffId, true);
    assert.equal(f.companionEvents.some(event => event.kind === 'handoff-ack' && event.handoffId === handoffId && event.ok), true);
    assert.equal(f.controller.getState().mode, 'buddy');
  } finally { await f.cleanup(); }
});
