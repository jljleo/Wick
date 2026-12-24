import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  collectUnreadDeliveryIds, createDeliveryObserver, projectIslandSurface, summarizeIslandEnvironment,
} from '../src/electron/island-projector.ts';
import type {
  IslandProjectorInput, IslandSurfaceInputs, IslandTaskSnapshot,
} from '../src/electron/island-projector.ts';
import {
  ISLAND_CANVAS_MAX_SIZE,
  computeDragWakeZones,
  computeFixedCanvasBounds,
  computeVoiceHitRect,
  isInteractiveIslandSurface,
  resolveIslandLayout,
} from '../src/electron/island-machine.ts';
import {
  DualWindowController, setAppPreferencesInputSchema, setCompanionDraftDirtyInputSchema,
  setCompanionHotkeyInputSchema,
  setCompanionStealthInputSchema, setCompanionMousePassthroughInputSchema, setCompanionHoverInputSchema,
  setCompanionSurfaceInputSchema, openMainWindowInputSchema, WINDOW_STATE_FILE,
} from '../src/electron/window-topology.ts';
import type {
  CompanionEvent, CompanionPanelPort, DisplayDescriptor, MainWindowPort, Rect,
} from '../src/electron/window-topology.ts';

const PRIMARY_DISPLAY: DisplayDescriptor = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1440, height: 900 },
  workArea: { x: 0, y: 25, width: 1440, height: 875 },
};
const SECONDARY_DISPLAY: DisplayDescriptor = {
  id: 2,
  bounds: { x: -1280, y: 0, width: 1280, height: 720 },
  workArea: { x: -1280, y: 25, width: 1280, height: 695 },
};
const PRIMARY_CANVAS: Rect = { x: 240, y: 25, width: 960, height: 800 };
const SECONDARY_CANVAS: Rect = { x: -1120, y: 25, width: 960, height: 695 };

const idleInputs: IslandSurfaceInputs = {
  stealth: false,
  desktopControlActive: false,
  voiceListeningActive: false,
  dragInWakeZone: false,
  drawerOpen: false,
  hovering: false,
};

const projectionInput = (overrides: Partial<IslandProjectorInput> = {}): IslandProjectorInput => ({
  tasks: undefined, unreadTaskIds: [], pendingInterventions: [], activeOffers: [], dueCommitments: [],
  focusedTaskId: null, workbenchFocused: false, collapsedOfferIds: [], dismissedInterventionKeys: new Set(),
  homeTaskId: null, island: idleInputs, ...overrides,
});

test('island surface arbitration keeps all ten levels of the projector priority', () => {
  const surfaceOf = (flags: Partial<IslandSurfaceInputs>, extra: Partial<IslandProjectorInput> = {}) =>
    projectIslandSurface(projectionInput({ ...extra, island: { ...idleInputs, ...flags } }));
  assert.deepEqual(
    { surface: surfaceOf({ stealth: true, desktopControlActive: true }).surface, priority: surfaceOf({ stealth: true, desktopControlActive: true }).priority },
    { surface: 'desktop_control', priority: 1 },
  );
  assert.deepEqual(
    { surface: surfaceOf({ stealth: true, voiceListeningActive: true, dragInWakeZone: true, drawerOpen: true }).surface, priority: surfaceOf({ stealth: true, voiceListeningActive: true, dragInWakeZone: true, drawerOpen: true }).priority },
    { surface: 'stealth', priority: 2 },
  );
  assert.deepEqual(
    { surface: surfaceOf({ voiceListeningActive: true, dragInWakeZone: true, drawerOpen: true }).surface, priority: surfaceOf({ voiceListeningActive: true }).priority },
    { surface: 'voice_listening', priority: 3 },
  );
  assert.deepEqual(
    { surface: surfaceOf({ dragInWakeZone: true, drawerOpen: true }).surface, priority: surfaceOf({ dragInWakeZone: true }).priority },
    { surface: 'drop_zone', priority: 3 },
  );
  assert.deepEqual(
    { surface: surfaceOf({ drawerOpen: true }).surface, priority: surfaceOf({ drawerOpen: true }).priority },
    { surface: 'input', priority: 4 },
  );
  const approvalInputs = projectionInput({
    tasks: [{ id: 'approval-task', title: '审批任务', updatedAt: '', action: '', error: null, archivedAt: null, status: 'waiting',
      pending: [{ sessionId: 's', agentName: 'Wick', plan: null, request: null, approval: {
        approvalId: 'a-1', phase: 'requested', capability: 'desktop_click', actionSummary: '点击确认',
        targetApp: 'Notes', riskReason: 'r',
      } }], browserOutcomeUncertain: false, latestRun: null, browserOutcomeReviewedRunId: null }],
    unreadTaskIds: ['delivery-task'],
  });
  assert.deepEqual(
    { surface: projectIslandSurface(approvalInputs).surface, priority: projectIslandSurface(approvalInputs).priority },
    { surface: 'approval', priority: 5 },
  );
  const deliveryInputs = projectionInput({ unreadTaskIds: ['delivery-task'], island: { ...idleInputs, hovering: true } });
  assert.deepEqual(
    { surface: projectIslandSurface(deliveryInputs).surface, priority: projectIslandSurface(deliveryInputs).priority },
    { surface: 'delivery', priority: 6 },
  );
  const offerInputs = projectionInput({
    activeOffers: [{ id: 'offer-1', sourceKind: 'task_settled', dedupKey: 'd', evidenceFingerprint: 'f', category: 'c',
      taskId: null, title: '请缨', reason: '理由', actions: [{ id: 'a', label: '好', kind: 'open_workbench', taskId: null }],
      preview: '', invalidation: { expiresAt: '2999-01-01T00:00:00.000Z' }, status: 'active',
      expiresAt: '2999-01-01T00:00:00.000Z', surfacedAt: null, respondedAt: null, createdAt: '2026-01-01T00:00:00.000Z' }],
    island: { ...idleInputs, hovering: true },
  });
  assert.deepEqual(
    { surface: projectIslandSurface(offerInputs).surface, priority: projectIslandSurface(offerInputs).priority },
    { surface: 'offer', priority: 7 },
  );
  const liveInputs = projectionInput({
    tasks: [{ id: 'live', title: '运行', updatedAt: '', action: '', error: null, archivedAt: null, status: 'running',
      pending: [], browserOutcomeUncertain: false, latestRun: null, browserOutcomeReviewedRunId: null }],
    island: { ...idleInputs, hovering: true },
  });
  assert.deepEqual(
    { surface: projectIslandSurface(liveInputs).surface, priority: projectIslandSurface(liveInputs).priority },
    { surface: 'live_tasks', priority: 8 },
  );
  assert.deepEqual(
    { surface: surfaceOf({ hovering: true }).surface, priority: surfaceOf({ hovering: true }).priority },
    { surface: 'hover_peek', priority: 9 },
  );
  assert.deepEqual(
    { surface: surfaceOf({}).surface, priority: surfaceOf({}).priority },
    { surface: 'idle', priority: 10 },
  );

  for (const surface of ['desktop_control', 'voice_listening', 'drop_zone', 'input', 'approval', 'delivery', 'offer'] as const) {
    assert.equal(isInteractiveIslandSurface(surface), true, surface);
  }
  for (const surface of ['live_tasks', 'hover_peek', 'idle', 'stealth'] as const) {
    assert.equal(isInteractiveIslandSurface(surface), false, surface);
  }
});

test('voice_listening wins priority 2, stays clickable and releases the previous surface', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.setEnvironment({ hasActiveTasks: true, hasPendingIntervention: false });
    assert.equal(f.controller.getState().surface, 'live_tasks');

    const listening = f.controller.setVoiceListeningActive(true);
    assert.equal(listening.surface, 'voice_listening');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });
    assert.equal(f.controller.setEnvironment({ hasActiveTasks: true, hasPendingIntervention: true, pendingInterventionKey: 'task:r2' }).surface,
      'voice_listening');
    assert.equal(f.controller.handleSurface({ action: 'open_preview', taskId: '11111111-1111-4111-8111-111111111111' }).surface,
      'voice_listening');
    assert.equal(f.controller.getState().drawerOpen, false);

    assert.equal(f.controller.setVoiceListeningActive(false).surface, 'approval');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });
  } finally { await f.cleanup(); }
});

test('voice activity owns the compact island and keeps the drawer closed', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.setVoiceListeningActive(true);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });
    f.controller.setVoiceListeningActive(false);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } }, 'S05-3：语音结束必须主动恢复穿透');

    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat' });
    assert.equal(f.controller.getState().drawerOpen, true);
    f.controller.setVoiceListeningActive(true);
    assert.equal(f.controller.getState().drawerOpen, false);
    assert.equal(f.controller.handleSurface({ action: 'open_drawer', tab: 'chat' }).surface, 'voice_listening');
    f.controller.setVoiceListeningActive(false);
    assert.equal(f.controller.getState().surface, 'idle');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } }, '语音结束必须恢复穿透');
  } finally { await f.cleanup(); }
});

test('voice hotkey wake exits stealth, shows the island and persists the wake', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    await f.controller.setStealth(true);
    assert.equal(f.controller.getState().surface, 'stealth');
    assert.equal(f.panel.isVisible(), false);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    const woken = f.controller.setVoiceListeningActive(true);
    assert.equal(woken.stealth, false);
    assert.equal(woken.surface, 'voice_listening');
    assert.equal(f.panel.isVisible(), true);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });
    await f.controller.flush();
    assert.equal(JSON.parse(await readFile(join(f.directory, WINDOW_STATE_FILE), 'utf8')).stealth, false);

    assert.equal(f.controller.setVoiceListeningActive(false).surface, 'idle');
  } finally { await f.cleanup(); }
});

test('fixed island canvas stays centered on the physical display top edge', () => {
  assert.deepEqual(computeFixedCanvasBounds({ x: -1280, y: -40, width: 2560, height: 1440 }), {
    x: -480,
    y: -40,
    width: ISLAND_CANVAS_MAX_SIZE.width,
    height: ISLAND_CANVAS_MAX_SIZE.height,
  });
  assert.deepEqual(computeFixedCanvasBounds({ x: 100, y: 0, width: 640, height: 480 }), {
    x: 100,
    y: 0,
    width: 640,
    height: 480,
  });
  assert.deepEqual(computeFixedCanvasBounds({ x: 0, y: 25, width: 1441, height: 561 }), {
    x: 241,
    y: 25,
    width: 960,
    height: 561,
  });
});

test('M3 原生画布避开菜单栏和底部 Dock，负坐标副屏仍居中', () => {
  const display = { x: -1280, y: -750, width: 1280, height: 650 };
  assert.deepEqual(computeFixedCanvasBounds(display, { x: -1280, y: -716, width: 1190, height: 540 }),
    { x: -1120, y: -716, width: 960, height: 540 });
});

test('display geometry uses a real helper notch and falls back to a pill', () => {
  const display = { id: 7, bounds: { x: 0, y: 0, width: 1512, height: 982 }, workArea: { x: 0, y: 38, width: 1512, height: 944 } };
  const notch = {
    displayId: 7,
    bounds: display.bounds,
    safeAreaTop: 38.4,
    hasNotch: true,
    notchRect: { x: 662, y: 0, width: 188.2, height: 38.4 },
    auxiliaryTopLeft: { x: 0, y: 0, width: 662, height: 38 },
    auxiliaryTopRight: { x: 850, y: 0, width: 662, height: 38 },
  };
  assert.deepEqual(resolveIslandLayout(display, notch).geometry, {
    form: 'notch',
    displayId: 7,
    notchWidth: 188,
    notchHeight: 38,
    safeAreaTop: 38,
    canvasWidth: 960,
    canvasHeight: 800,
  });
  assert.deepEqual(resolveIslandLayout(display, null).geometry, {
    form: 'pill',
    displayId: 7,
    notchWidth: 0,
    notchHeight: 0,
    safeAreaTop: 0,
    canvasWidth: 960,
    canvasHeight: 800,
  });
  assert.equal(resolveIslandLayout(display, { ...notch, hasNotch: false, notchRect: null }).geometry.form, 'pill');
  assert.equal(resolveIslandLayout({ ...display, id: 8 }, notch).geometry.form, 'pill');
});

test('drag wake zones cover only helper-known displays with a 48px minimum height', () => {
  const displays = [
    { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 } },
    { id: 2, bounds: { x: 1512, y: 0, width: 1200, height: 800 } },
    { id: 3, bounds: { x: -1280, y: 0, width: 1280, height: 720 } },
  ];
  const helperDisplays = [
    {
      displayId: 1,
      bounds: displays[0]!.bounds,
      safeAreaTop: 38,
      hasNotch: true,
      notchRect: { x: 662, y: 0, width: 188, height: 38 },
      auxiliaryTopLeft: null,
      auxiliaryTopRight: null,
    },
    {
      displayId: 2,
      bounds: displays[1]!.bounds,
      safeAreaTop: 0,
      hasNotch: false,
      notchRect: null,
      auxiliaryTopLeft: null,
      auxiliaryTopRight: null,
    },
    {
      displayId: 99,
      bounds: { x: 0, y: 0, width: 100, height: 100 },
      safeAreaTop: 0,
      hasNotch: false,
      notchRect: null,
      auxiliaryTopLeft: null,
      auxiliaryTopRight: null,
    },
  ];
  assert.deepEqual(computeDragWakeZones(displays, helperDisplays), [
    { displayId: 1, rect: { x: 396, y: 0, width: 720, height: 48 } },
    { displayId: 2, rect: { x: 1752, y: 0, width: 720, height: 48 } },
  ]);
  // S05-2：拖拽进入唤醒带时只有活跃屏抬高到能覆盖投放卡片（safeAreaTop + 100），其它屏保持 48px。
  assert.deepEqual(computeDragWakeZones(displays, helperDisplays, 1), [
    { displayId: 1, rect: { x: 396, y: 0, width: 720, height: 138 } },
    { displayId: 2, rect: { x: 1752, y: 0, width: 720, height: 48 } },
  ]);
  assert.equal(computeDragWakeZones(displays, helperDisplays, 2)[1]!.rect.height, 136, '无刘海屏也至少抬高到 136px');
});

const cloneRect = (value: Rect): Rect => ({ ...value });
const cloneDisplay = (display: DisplayDescriptor): DisplayDescriptor => ({
  ...display, bounds: cloneRect(display.bounds), workArea: cloneRect(display.workArea),
});

function displayContaining(displays: DisplayDescriptor[], bounds: Rect): DisplayDescriptor {
  const centerX = bounds.x + bounds.width / 2;
  const centerY = bounds.y + bounds.height / 2;
  return displays.find(display =>
    centerX >= display.bounds.x && centerX < display.bounds.x + display.bounds.width
    && centerY >= display.bounds.y && centerY < display.bounds.y + display.bounds.height)
    ?? displays[0]!;
}

async function fixture(initialDisplays: DisplayDescriptor[] = [PRIMARY_DISPLAY], systemTheme?: import('../src/electron/window-topology.ts').SystemThemePort) {
  const directory = await mkdtemp(join(tmpdir(), 'walla-topology-'));
  let displays = initialDisplays.map(cloneDisplay);
  let cursorDisplayId = displays[0]!.id;
  const calls: string[] = [];
  let registered = true;
  let throwRegister = false;
  let minimized = false;
  let panelDestroyed = false;
  let mainDestroyed = false;
  let panelVisible = false;
  let bounds: Rect = { x: 0, y: 0, width: 1, height: 1 };
  let clock = 0;
  const setBoundsCalls: Rect[] = [];
  const ignoreCalls: Array<{ ignore: boolean; options?: { forward?: boolean } }> = [];
  const companionEvents: CompanionEvent[] = [];
  const mainEvents: CompanionEvent[] = [];
  const panel: CompanionPanelPort = {
    getBounds: () => ({ ...bounds }),
    setBounds(value) { bounds = { ...value }; setBoundsCalls.push({ ...value }); calls.push('bounds'); },
    showInactive() { panelVisible = true; calls.push('inactive'); },
    show() { panelVisible = true; calls.push('panel-show'); },
    focus() { calls.push('panel-focus'); },
    releaseFocus() { calls.push('panel-release'); },
    hide() { panelVisible = false; calls.push('panel-hide'); },
    isVisible: () => panelVisible,
    isDestroyed: () => panelDestroyed,
    setIgnoreMouseEvents(ignore, options) {
      ignoreCalls.push({ ignore, ...(options ? { options } : {}) });
      calls.push(ignore ? 'passthrough-on' : 'passthrough-off');
    },
    sendEvent(event) { companionEvents.push(event); },
  };
  const main: MainWindowPort = {
    show() { calls.push('main-show'); }, hide() { calls.push('main-hide'); },
    focus() { calls.push('main-focus'); }, isMinimized: () => minimized,
    restore() { calls.push('main-restore'); }, isDestroyed: () => mainDestroyed,
    sendEvent(event) { mainEvents.push(event); },
  };
  const controller = new DualWindowController({
    directory,
    systemTheme,
    screen: {
      getPrimaryDisplay: () => cloneDisplay(displays[0]!),
      getDisplayMatching: value => cloneDisplay(displayContaining(displays, value)),
      getDisplayAtCursor: () => cloneDisplay(displays.find(display => display.id === cursorDisplayId) ?? displays[0]!),
      getAllDisplays: () => displays.map(cloneDisplay),
    },
    shortcuts: {
      register(accelerator) {
        calls.push(`register:${accelerator}`);
        if (throwRegister) throw new Error('conflict');
        return registered;
      },
      unregister(accelerator) { calls.push(`unregister:${accelerator}`); },
    },
    onEnsureCompanionPanel: () => calls.push('ensure-panel'),
    onEnsureMainWindow: () => calls.push('ensure-main'),
    onVisibilityChanged: visible => calls.push(`visible:${visible}`),
    onHotkeyChanged: () => calls.push('hotkey-changed'),
    now: () => clock,
  });
  return {
    controller, directory, calls, panel, main, companionEvents, mainEvents, setBoundsCalls, ignoreCalls,
    setDisplays(value: DisplayDescriptor[]) {
      displays = value.map(cloneDisplay);
      if (!displays.some(display => display.id === cursorDisplayId)) cursorDisplayId = displays[0]!.id;
    },
    setCursorDisplay(id: number) { cursorDisplayId = id; },
    advance(ms: number) { clock += ms; },
    setRegistered(value: boolean) { registered = value; },
    setThrowRegister(value: boolean) { throwRegister = value; },
    setMinimized(value: boolean) { minimized = value; },
    setPanelDestroyed(value: boolean) { panelDestroyed = value; },
    setMainDestroyed(value: boolean) { mainDestroyed = value; },
    async cleanup() { await controller.dispose(); await rm(directory, { recursive: true, force: true }); },
  };
}

test('fixed transparent canvas starts below the menu bar and live mode switches never move it', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(f.controller.getInitialCompanionBounds(), PRIMARY_CANVAS);
    assert.deepEqual(f.controller.getInitialMainBounds(), { x: 110, y: 73, width: 1220, height: 780 });
    const initial = f.controller.getState();
    assert.equal(initial.surface, 'idle');
    assert.deepEqual(initial.displayGeometry, {
      form: 'pill', displayId: 1, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 960, canvasHeight: 800,
    });
    assert.equal(initial.helperStatus, 'unsupported');

    f.controller.attachCompanion(f.panel);
    assert.deepEqual(f.panel.getBounds(), PRIMARY_CANVAS);
    assert.equal(f.setBoundsCalls.length, 1);
    f.calls.length = 0;

    const taskId = '6bb098a6-c3d5-4a2f-8a98-b23e55284d91';
    const chat = f.controller.handleSurface({ action: 'open_drawer', tab: 'chat' });
    assert.equal(chat.surface, 'input');
    assert.deepEqual(chat.bounds, PRIMARY_CANVAS);
    const tasks = f.controller.handleSurface({ action: 'open_drawer', tab: 'tasks' });
    assert.equal(tasks.surface, 'input');
    assert.deepEqual(tasks.bounds, PRIMARY_CANVAS);
    const preview = f.controller.handleSurface({ action: 'open_preview', taskId });
    assert.equal(preview.surface, 'input');
    assert.equal(preview.previewTaskId, taskId);
    assert.equal(preview.drawerTab, 'tasks');
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).previewTaskId, null);
    for (const action of ['pill', 'expanded', 'wide', 'maximized']) {
      assert.throws(() => f.controller.handleSurface({ action } as never));
    }

    assert.equal(f.setBoundsCalls.length, 1);
    assert.equal(f.calls.includes('bounds'), false);
    assert.deepEqual(f.panel.getBounds(), PRIMARY_CANVAS);
    assert.equal(f.setBoundsCalls.length, 1);

    const small = { id: 3, bounds: { x: 0, y: 0, width: 100, height: 100 }, workArea: { x: 0, y: 0, width: 100, height: 100 } };
    f.setDisplays([small]);
    assert.deepEqual(f.controller.handleDisplayChange().bounds, { x: 0, y: 0, width: 100, height: 100 });
    assert.deepEqual(f.panel.getBounds(), { x: 0, y: 0, width: 100, height: 100 });
    assert.equal(f.setBoundsCalls.length, 2);
    assert.deepEqual(f.controller.getInitialMainBounds(), { x: 0, y: 0, width: 100, height: 100 });
  } finally { await f.cleanup(); }
});

test('strict input schemas reject extra fields, wrong actions, invalid UUIDs and preferences', () => {
  for (const schema of [setCompanionHotkeyInputSchema,
    setCompanionStealthInputSchema, setCompanionMousePassthroughInputSchema, setCompanionHoverInputSchema,
    setCompanionSurfaceInputSchema, setCompanionDraftDirtyInputSchema,
    setAppPreferencesInputSchema, openMainWindowInputSchema]) {
    assert.equal(schema.safeParse({ extra: true }).success, false);
  }
  assert.equal(openMainWindowInputSchema.safeParse({ taskId: 'wrong' }).success, false);
  assert.equal(setAppPreferencesInputSchema.safeParse({ theme: 'other' }).success, false);
  assert.equal(setAppPreferencesInputSchema.safeParse({ homeTaskId: 'wrong' }).success, false);
  assert.equal(setCompanionStealthInputSchema.safeParse({ stealth: 'yes' }).success, false);
  assert.equal(setCompanionMousePassthroughInputSchema.safeParse({ ignore: 1 }).success, false);
  assert.equal(setCompanionHoverInputSchema.safeParse({ hovering: 'yes' }).success, false);
  assert.equal(setCompanionSurfaceInputSchema.safeParse({ action: 'open_preview' }).success, false);
  assert.equal(setCompanionSurfaceInputSchema.safeParse({ action: 'open_preview', taskId: 'wrong' }).success, false);
  assert.equal(setCompanionSurfaceInputSchema.safeParse({ action: 'open_drawer', tab: 'other' }).success, false);
  assert.equal(setCompanionSurfaceInputSchema.safeParse({ action: 'open_drawer', extra: true }).success, false);
  assert.equal(setCompanionSurfaceInputSchema.safeParse({ action: 'collapse', clearUnreadTaskIds: ['wrong'] }).success, false);
  assert.equal(setCompanionSurfaceInputSchema.safeParse({ action: 'dismiss_delivery', clearUnreadTaskIds: [] }).success, true);
  assert.equal(setCompanionSurfaceInputSchema.safeParse({
    action: 'open_drawer', tab: 'tasks', taskId: null, focus: true,
  }).success, true);
});

test('host arbitrates every surface and click-through cannot be unlocked by the renderer', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });
    assert.equal(f.controller.getState().surface, 'idle');

    f.controller.setMousePassthrough({ ignore: false });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });
    f.controller.setMousePassthrough({ ignore: true });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    const input = f.controller.getState();
    assert.equal(input.surface, 'input');
    assert.equal(input.drawerOpen, true);
    assert.equal(input.drawerTab, 'chat');
    assert.equal(f.ignoreCalls.at(-1)?.ignore, false);
    assert.ok(f.calls.includes('panel-show'));
    assert.ok(f.calls.includes('panel-focus'));

    f.controller.setMousePassthrough({ ignore: true });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } },
      'renderer hit-testing governs every surface except native drag');

    f.controller.handleSurface({ action: 'collapse' });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });
    assert.equal(f.controller.getState().surface, 'idle');

    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true });
    assert.equal(f.controller.getState().surface, 'drop_zone');
    assert.equal(f.ignoreCalls.at(-1)?.ignore, false);
    f.controller.setDragState({ active: false, hasFiles: true, inWakeZone: true });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    f.controller.setEnvironment({ hasActiveTasks: true, hasPendingIntervention: false });
    assert.equal(f.controller.getState().surface, 'live_tasks');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });
    const state = f.controller.setEnvironment({ hasActiveTasks: false, hasPendingIntervention: true,
      pendingInterventionKey: 'task:request', pendingTaskId: 'actual-owner' });
    assert.equal(state.projection.groupedQueue.approvals[0]?.taskId, 'actual-owner');
    assert.equal(f.controller.getState().surface, 'approval');
    assert.equal(f.ignoreCalls.at(-1)?.ignore, true, 'approval cards stay click-through until the pointer is over them');
    f.controller.setMousePassthrough({ ignore: false });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });
    f.controller.setMousePassthrough({ ignore: true });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });
    f.controller.setEnvironment({ hasActiveTasks: false, hasPendingIntervention: false, pendingInterventionKey: null });

    const taskId = '11111111-1111-4111-8111-111111111111';
    const unread = f.controller.markTasksUnread([taskId]);
    assert.equal(unread.surface, 'delivery');
    assert.equal(f.ignoreCalls.at(-1)?.ignore, true);
    f.controller.setMousePassthrough({ ignore: false });
    assert.equal(f.ignoreCalls.at(-1)?.ignore, false);
    f.controller.handleSurface({ action: 'dismiss_delivery' });
    assert.equal(f.controller.getState().surface, 'idle');
    assert.equal(f.controller.getState().unreadTaskIds, undefined);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    f.controller.setHover(true);
    assert.equal(f.controller.getState().surface, 'hover_peek');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });
    f.controller.setMousePassthrough({ ignore: false });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });
    f.controller.setHover(false);

    await f.controller.setStealth(true);
    const hidden = f.controller.getState();
    assert.equal(hidden.stealth, true);
    assert.equal(hidden.surface, 'stealth');
    assert.equal(f.panel.isVisible(), false);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });
    await f.controller.setStealth(false);
    assert.equal(f.controller.getState().stealth, false);
    assert.equal(f.panel.isVisible(), true);
  } finally { await f.cleanup(); }
});

test('helper notch detection moves the canvas to the display edge until the notch is removed', async () => {
  const f = await fixture([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
  try {
    f.controller.attachCompanion(f.panel);
    const notch = {
      displayId: 1,
      bounds: PRIMARY_DISPLAY.bounds,
      safeAreaTop: 38.4,
      hasNotch: true,
      notchRect: { x: 626, y: 0, width: 188.2, height: 38.4 },
      auxiliaryTopLeft: { x: 0, y: 0, width: 626, height: 38 },
      auxiliaryTopRight: { x: 814, y: 0, width: 626, height: 38 },
    };
    const external = {
      displayId: 2,
      bounds: SECONDARY_DISPLAY.bounds,
      safeAreaTop: 0,
      hasNotch: false,
      notchRect: null,
      auxiliaryTopLeft: null,
      auxiliaryTopRight: null,
    };
    f.controller.setHelperDisplays([notch]);
    const notchCanvas = { ...PRIMARY_CANVAS, y: 0 };
    assert.deepEqual(f.panel.getBounds(), notchCanvas);
    assert.deepEqual(f.controller.getState().displayGeometry, {
      form: 'notch', displayId: 1, notchWidth: 188, notchHeight: 38, safeAreaTop: 38, canvasWidth: 960, canvasHeight: 800,
    });
    assert.equal(f.controller.setHelperStatus('ready').helperStatus, 'ready');
    assert.deepEqual(f.controller.getDragWakeZones(), [
      { displayId: 1, rect: { x: 360, y: 0, width: 720, height: 48 } },
    ]);
    assert.deepEqual(f.panel.getBounds(), notchCanvas);
    assert.deepEqual(f.setBoundsCalls, [PRIMARY_CANVAS, notchCanvas]);

    f.controller.setHelperDisplays([notch, external]);
    assert.deepEqual(f.controller.getDragWakeZones(), [
      { displayId: 1, rect: { x: 360, y: 0, width: 720, height: 48 } },
      { displayId: 2, rect: { x: -1000, y: 0, width: 720, height: 48 } },
    ]);
    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true, displayId: 1 });
    assert.deepEqual(f.controller.getDragWakeZones(), [
      { displayId: 1, rect: { x: 360, y: 0, width: 720, height: 138 } },
      { displayId: 2, rect: { x: -1000, y: 0, width: 720, height: 48 } },
    ], 'S05-2：进入唤醒带的活跃屏抬高投放区，其余屏保持 48px');
    f.controller.setDragState({ active: false, hasFiles: true, inWakeZone: true });
    assert.deepEqual(f.controller.getDragWakeZones(), [
      { displayId: 1, rect: { x: 360, y: 0, width: 720, height: 48 } },
      { displayId: 2, rect: { x: -1000, y: 0, width: 720, height: 48 } },
    ], 'S05-2：松手后立即收回 48px');
    assert.equal(f.setBoundsCalls.length, 2);

    f.controller.setHelperDisplays([external]);
    assert.equal(f.controller.getState().displayGeometry.form, 'pill');
    assert.deepEqual(f.controller.getDragWakeZones(), [
      { displayId: 2, rect: { x: -1000, y: 0, width: 720, height: 48 } },
    ]);
    assert.deepEqual(f.panel.getBounds(), PRIMARY_CANVAS);
    assert.deepEqual(f.setBoundsCalls, [PRIMARY_CANVAS, notchCanvas, PRIMARY_CANVAS]);
  } finally { await f.cleanup(); }
});

test('a notch above the primary display stays anchored across surface changes, migration and metrics refresh', async () => {
  const upper = {
    id: 2,
    bounds: { x: 0, y: -1117, width: 1728, height: 1117 },
    workArea: { x: 0, y: -1084, width: 1728, height: 1084 },
  };
  const notch = {
    displayId: 2, bounds: upper.bounds, safeAreaTop: 32, hasNotch: true,
    notchRect: { x: 772, y: -1117, width: 185, height: 32 },
    auxiliaryTopLeft: null, auxiliaryTopRight: null,
  };
  const canvas = { x: 384, y: -1117, width: 960, height: 800 };
  const f = await fixture([PRIMARY_DISPLAY, upper]);
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.setHelperDisplays([notch]);
    f.setCursorDisplay(2);
    const voice = f.controller.setVoiceListeningActive(true);
    assert.deepEqual(voice.bounds, canvas);
    assert.deepEqual(computeVoiceHitRect(voice.bounds, voice.displayGeometry),
      { x: 612, y: -1117, width: 504, height: 82 });
    assert.deepEqual(computeVoiceHitRect(voice.bounds, voice.displayGeometry, true),
      { x: 612, y: -1117, width: 505, height: 82 });
    f.controller.setVoiceListeningActive(false);
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat' });
    f.controller.handleSurface({ action: 'collapse' });
    f.controller.setHelperDisplays([notch]);
    f.setDisplays([PRIMARY_DISPLAY, { ...upper, workArea: upper.bounds }]);
    f.controller.handleDisplayChange();
    assert.deepEqual(f.setBoundsCalls, [PRIMARY_CANVAS, canvas]);

    f.setCursorDisplay(1);
    f.controller.setVoiceListeningActive(true);
    f.controller.setVoiceListeningActive(false);
    f.setDisplays([PRIMARY_DISPLAY, upper]);
    f.controller.handleDisplayChange();
    f.setCursorDisplay(2);
    f.controller.setVoiceListeningActive(true);
    assert.deepEqual(f.setBoundsCalls, [PRIMARY_CANVAS, canvas, PRIMARY_CANVAS, canvas]);
  } finally { await f.cleanup(); }
});

test('S05-4: starting a voice capture migrates the island to the cursor display', async () => {
  const f = await fixture([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
  try {
    f.controller.attachCompanion(f.panel);
    f.setCursorDisplay(2);
    assert.equal(f.controller.setVoiceListeningActive(true).displayGeometry.displayId, 2);
    assert.deepEqual(f.panel.getBounds(), SECONDARY_CANVAS);
    f.controller.setVoiceListeningActive(false);
    f.setCursorDisplay(1);
    f.controller.setVoiceListeningActive(true);
    assert.equal(f.controller.getState().displayGeometry.displayId, 1);
  } finally { await f.cleanup(); }
});

test('S05-6: reduce-motion keeps the island on its display instead of chasing the cursor', async () => {
  const f = await fixture([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
  try {
    f.controller.attachCompanion(f.panel);
    await f.controller.setPreferences({ reduceMotion: true });
    f.setCursorDisplay(2);
    f.advance(900);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 1, '减弱动效时不跟随光标换屏');
    assert.equal(f.setBoundsCalls.length, 1);
    await f.controller.setPreferences({ reduceMotion: false });
    f.controller.followCursor();
    f.advance(900);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 2, '关闭减弱动效后恢复跟随');
  } finally { await f.cleanup(); }
});

test('multi-display follow needs a 450ms dwell on the other display and respects interaction guards', async () => {
  const f = await fixture([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
  try {
    f.controller.attachCompanion(f.panel);
    assert.equal(f.setBoundsCalls.length, 1);
    assert.deepEqual(f.controller.getState().displayGeometry, {
      form: 'pill', displayId: 1, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 960, canvasHeight: 800,
    });

    f.setCursorDisplay(2);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 1, '光标刚进入另一块屏时不移动');
    f.advance(449);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 1, '不足 450ms 停留不移动');
    f.advance(1);
    const moved = f.controller.followCursor();
    assert.deepEqual(moved.bounds, SECONDARY_CANVAS);
    assert.equal(moved.displayGeometry.displayId, 2);
    assert.deepEqual(f.panel.getBounds(), SECONDARY_CANVAS);
    assert.equal(f.setBoundsCalls.length, 2);

    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat' });
    f.setCursorDisplay(1);
    f.advance(900);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 2);
    f.controller.handleSurface({ action: 'collapse' });
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 2, '切回光标屏仍需重新停留');
    f.advance(450);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 1);
    assert.equal(f.setBoundsCalls.length, 3);

    f.controller.setDraftDirty(true);
    f.setCursorDisplay(2);
    f.advance(900);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 1);
    f.controller.setDraftDirty(false);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 1);
    f.advance(450);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 2);
    assert.equal(f.setBoundsCalls.length, 4);

    f.controller.setHover(true);
    f.setCursorDisplay(1);
    f.advance(900);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 2, 'hover_peek 不跟随光标');
    f.controller.setHover(false);
    f.controller.setVoiceListeningActive(true);
    assert.equal(f.controller.getState().displayGeometry.displayId, 1, 'S05-4：录音开始时迁移到光标所在屏');
    f.advance(900);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 1, '录音期间不跟随光标');
    f.controller.setVoiceListeningActive(false);
    f.controller.setAppHidden(true);
    f.setCursorDisplay(2);
    f.advance(900);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 1, 'Cmd+H 隐藏时不跟随光标');
    f.controller.setAppHidden(false);

    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: false });
    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true });
    assert.equal(f.controller.getState().displayGeometry.displayId, 2, '进入拖拽唤醒带时切到光标所在屏');
    f.setCursorDisplay(1);
    f.advance(900);
    assert.equal(f.controller.followCursor().displayGeometry.displayId, 2, '拖拽唤醒带锁定当前屏');
    f.controller.setDragState({ active: false, hasFiles: true, inWakeZone: true });

    f.setDisplays([PRIMARY_DISPLAY]);
    const removed = f.controller.handleDisplayChange();
    assert.deepEqual(removed.bounds, PRIMARY_CANVAS);
    assert.equal(removed.displayGeometry.displayId, 1);

    const callsBeforeSameTopology = f.setBoundsCalls.length;
    f.controller.handleDisplayChange();
    assert.equal(f.setBoundsCalls.length, callsBeforeSameTopology);
  } finally { await f.cleanup(); }
});

test('explicit wake and helper drag use the target display before locking interaction', async () => {
  const f = await fixture([PRIMARY_DISPLAY, SECONDARY_DISPLAY]);
  try {
    f.controller.attachCompanion(f.panel);
    await f.controller.setStealth(true);
    f.setCursorDisplay(2);
    const summoned = f.controller.toggleFromHotkey();
    assert.equal(summoned.displayGeometry.displayId, 2);
    assert.deepEqual(summoned.bounds, SECONDARY_CANVAS);
    assert.equal(f.setBoundsCalls.at(-1)?.x, SECONDARY_CANVAS.x);

    f.controller.handleSurface({ action: 'collapse' });
    f.controller.setHelperStatus('ready');
    f.setCursorDisplay(1);
    const dragged = f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true, displayId: 2 });
    assert.equal(dragged.surface, 'drop_zone');
    assert.equal(dragged.displayGeometry.displayId, 2);
    assert.deepEqual(dragged.bounds, SECONDARY_CANVAS);
    f.setCursorDisplay(1);
    const stillDragging = f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true, displayId: 1 });
    assert.equal(stillDragging.displayGeometry.displayId, 2, '拖拽唤醒带保持进入时的屏幕');
  } finally { await f.cleanup(); }
});

test('desktop control banner stays clickable in stealth while its transparent margins pass clicks through', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    await f.controller.setStealth(true);
    assert.equal(f.panel.isVisible(), false);
    const banner = { taskId: 'task-1', targetApp: 'Finder', actionSummary: '整理桌面文件', stopShortcutLabel: '⌥Esc' };
    f.controller.setDesktopControl(banner);
    assert.equal(f.panel.isVisible(), true, '急停条在隐身/投屏时必须可见');
    assert.equal(f.ignoreCalls.at(-1)?.ignore, false, '急停条必须可点，否则用户无法中断');
    const state = f.controller.getState();
    assert.deepEqual(state.desktopControl, banner);
    assert.equal(state.surface, 'desktop_control');
    f.controller.setMousePassthrough({ ignore: true });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } }, '急停条两侧的透明区域应放行菜单点击');
    f.controller.setMousePassthrough({ ignore: false });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false }, '移回急停条后必须立即可点');
    f.controller.setDesktopControl(null);
    assert.equal(f.controller.getState().desktopControl, null);
    assert.equal(f.panel.isVisible(), false);
    assert.equal(f.ignoreCalls.at(-1)?.ignore, true);
    f.controller.setDesktopControl(banner);
    f.controller.setMousePassthrough({ ignore: true });
    f.controller.setDesktopControl(null);
    f.controller.setDesktopControl(banner);
    assert.equal(f.ignoreCalls.at(-1)?.ignore, false, '新急停条不能继承上一次的穿透状态');
  } finally { await f.cleanup(); }
});

test('desktop control banner rejects malformed metadata and ignores repeated updates', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    assert.throws(() => f.controller.setDesktopControl({ taskId: '', targetApp: 'Finder', actionSummary: 'x', stopShortcutLabel: '⌥Esc' }));
    const banner = { taskId: 'task-1', targetApp: 'Finder', actionSummary: '整理桌面文件', stopShortcutLabel: '⌥Esc' };
    f.controller.setDesktopControl(banner);
    const events = f.companionEvents.length;
    f.controller.setDesktopControl({ ...banner });
    assert.equal(f.companionEvents.length, events, '相同急停元数据不重复广播');
  } finally { await f.cleanup(); }
});

test('stealth persists, hotkey or tray summon exits it and opens the chat drawer', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.attachMain(f.main);
    const path = join(f.directory, WINDOW_STATE_FILE);
    await f.controller.setStealth(true);
    assert.deepEqual(f.controller.getState(), {
      previewTaskId: null, homeTaskId: null, hotkey: 'Alt+Space', hotkeyConflict: false,
      bounds: PRIMARY_CANVAS, surface: 'stealth', drawerOpen: false, drawerTab: 'chat',
      stealth: true, displayGeometry: {
        form: 'pill', displayId: 1, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 960, canvasHeight: 800,
      },
      helperStatus: 'unsupported', theme: 'dark', reduceMotion: false, desktopControl: null,
      projection: {
        surface: 'stealth', priority: 2, focusCard: null, pendingCount: 0, overflowCount: 0,
        groupedQueue: { approvals: [], deliveries: [], offers: [] },
      },
    });
    assert.equal(f.panel.isVisible(), false);
    assert.ok(f.calls.includes('panel-hide'));
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {
      version: 3, hotkey: 'Alt+Space', stealth: true, theme: 'dark', reduceMotion: false, homeTaskId: null,
    });

    f.calls.length = 0;
    f.companionEvents.length = 0;
    f.mainEvents.length = 0;
    const summoned = f.controller.toggleFromHotkey();
    assert.equal(summoned.stealth, false);
    assert.equal(summoned.drawerOpen, true);
    assert.equal(summoned.drawerTab, 'chat');
    assert.equal(summoned.surface, 'input');
    assert.ok(f.calls.includes('panel-show'));
    assert.ok(f.calls.includes('panel-focus'));
    assert.deepEqual(f.companionEvents.map(event => event.kind), ['state', 'summon']);
    assert.deepEqual(f.mainEvents.map(event => event.kind), ['state', 'summon']);
    await f.controller.flush();
    assert.equal(JSON.parse(await readFile(path, 'utf8')).stealth, false);

    const collapsed = f.controller.toggleFromHotkey();
    assert.equal(collapsed.drawerOpen, false);
    assert.equal(collapsed.surface, 'idle');
    assert.equal(f.panel.isVisible(), true, 'the idle island remains visible over the desktop');

    await f.controller.setStealth(true);
    assert.equal(f.controller.getState().stealth, true);
    await f.controller.setStealth(false);
    assert.equal(f.controller.getState().stealth, false);

    f.controller.detachCompanion(f.panel);
    f.calls.length = 0;
    const pending = f.controller.summonCommand();
    assert.equal(pending.surface, 'input');
    assert.ok(f.calls.includes('ensure-panel'));
    f.controller.attachCompanion(f.panel);
    assert.ok(f.calls.includes('panel-show'));
    assert.ok(f.calls.includes('panel-focus'));
    assert.deepEqual(f.companionEvents.slice(-2).map(event => event.kind), ['state', 'summon']);
  } finally { await f.cleanup(); }
});

test('stealth ignores passive requests but explicit focus wakes and persists the island', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    await f.controller.setStealth(true);
    const focusCalls = f.calls.filter(call => call === 'panel-focus').length;
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: false });
    assert.equal(f.panel.isVisible(), false);
    assert.equal(f.calls.filter(call => call === 'panel-focus').length, focusCalls);
    assert.equal(f.controller.getState().surface, 'stealth');

    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    assert.equal(f.controller.getState().stealth, false);
    assert.equal(f.panel.isVisible(), true);
    assert.equal(f.calls.filter(call => call === 'panel-focus').length, focusCalls + 1);
    await f.controller.flush();
    assert.equal(JSON.parse(await readFile(join(f.directory, WINDOW_STATE_FILE), 'utf8')).stealth, false);

    await f.controller.setStealth(true);
    f.controller.handleSurface({
      action: 'open_preview',
      taskId: '11111111-1111-4111-8111-111111111111',
      focus: true,
    });
    assert.equal(f.controller.getState().stealth, false);
    assert.equal(f.panel.isVisible(), true);
  } finally { await f.cleanup(); }
});

test('collapsing approval suppresses only the current intervention set', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.setEnvironment({ hasActiveTasks: false, hasPendingIntervention: true, pendingInterventionKey: 'task:request-a' });
    assert.equal(f.controller.getState().surface, 'approval');

    const collapsed = f.controller.handleSurface({ action: 'collapse' });
    assert.equal(collapsed.surface, 'idle');
    assert.equal(collapsed.drawerOpen, false);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    f.controller.setEnvironment({ hasActiveTasks: false, hasPendingIntervention: true, pendingInterventionKey: 'task:request-a' });
    assert.equal(f.controller.getState().surface, 'idle');

    f.controller.setEnvironment({ hasActiveTasks: false, hasPendingIntervention: true, pendingInterventionKey: 'task:request-b' });
    assert.equal(f.controller.getState().surface, 'approval');
    f.controller.handleSurface({ action: 'collapse' });
    assert.equal(f.controller.getState().surface, 'idle');

    f.controller.summonCommand();
    assert.equal(f.controller.getState().surface, 'input');
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'approval');
  } finally { await f.cleanup(); }
});

test('surface transitions clear stale drag, hover, preview and drawer state', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const taskId = '11111111-1111-4111-8111-111111111111';

    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true });
    assert.equal(f.controller.getState().surface, 'drop_zone');
    const chat = f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    assert.equal(chat.surface, 'input');
    assert.equal(chat.drawerOpen, true);

    f.controller.handleSurface({ action: 'open_preview', taskId, focus: true });
    assert.equal(f.controller.getState().previewTaskId, taskId);
    const chatAfterPreview = f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    assert.equal(chatAfterPreview.previewTaskId, null);
    f.controller.handleSurface({ action: 'collapse' });

    f.controller.setHover(true);
    assert.equal(f.controller.getState().surface, 'hover_peek');
    const collapsed = f.controller.handleSurface({ action: 'collapse' });
    assert.equal(collapsed.surface, 'idle');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true });
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');

    f.controller.setHover(true);
    f.controller.markTasksUnread([taskId]);
    assert.equal(f.controller.getState().surface, 'delivery');
    const dismissed = f.controller.handleSurface({ action: 'dismiss_delivery' });
    assert.equal(dismissed.surface, 'idle');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });
  } finally { await f.cleanup(); }
});

test('summon and tasks drawer clear stale preview, drag and hover state', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const taskId = '11111111-1111-4111-8111-111111111111';

    f.controller.handleSurface({ action: 'open_preview', taskId, focus: true });
    const tasks = f.controller.handleSurface({ action: 'open_drawer', tab: 'tasks', focus: true });
    assert.equal(tasks.drawerTab, 'tasks');
    assert.equal(tasks.previewTaskId, null);

    f.controller.handleSurface({ action: 'open_preview', taskId, focus: true });
    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true });
    f.controller.setHover(true);
    const summoned = f.controller.summonCommand();
    assert.equal(summoned.surface, 'input');
    assert.equal(summoned.drawerTab, 'chat');
    assert.equal(summoned.previewTaskId, null);
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
  } finally { await f.cleanup(); }
});

test('entering stealth clears stale hover and drag wake state', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.setHover(true);
    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true });

    assert.equal((await f.controller.setStealth(true)).surface, 'stealth');
    assert.equal((await f.controller.setStealth(false)).surface, 'idle');
  } finally { await f.cleanup(); }
});

test('main focus keeps the island visible, collapses unhanded drawers and respects handoff', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.attachMain(f.main);
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    f.controller.setDraftDirty(true);
    f.calls.length = 0;
    const focused = f.controller.handleMainFocus();
    assert.equal(focused.drawerOpen, false);
    assert.equal(f.panel.isVisible(), true);
    assert.equal(f.calls.includes('panel-hide'), false);

    f.controller.handleSurface({ action: 'open_preview', taskId: '11111111-1111-4111-8111-111111111111', focus: true });
    assert.equal(f.controller.handleMainFocus().drawerOpen, false);
    assert.equal(f.panel.isVisible(), true);

    const handoffId = '22222222-2222-4222-8222-222222222222';
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    f.controller.setDraftDirty(true);
    f.controller.openMainWindow({ view: 'workbench', handoff: { text: '交接草稿', taskId: null, handoffId } });
    assert.equal(f.controller.handleMainFocus().surface, 'input');
    f.companionEvents.length = 0;
    f.controller.acknowledgeHandoff(handoffId, false);
    assert.equal(f.controller.getState().surface, 'input');
    f.controller.acknowledgeHandoff(handoffId, true);
    assert.equal(f.companionEvents.some(event => event.kind === 'handoff-ack' && event.handoffId === handoffId && event.ok), true);
    assert.equal(f.controller.getState().drawerOpen, false);
    assert.equal(f.panel.isVisible(), true);

    const firstHandoff = '33333333-3333-4333-8333-333333333333';
    const secondHandoff = '44444444-4444-4444-8444-444444444444';
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    f.controller.openMainWindow({ view: 'workbench', handoff: { text: '第一次', taskId: null, handoffId: firstHandoff } });
    f.controller.openMainWindow({ view: 'workbench', handoff: { text: '第二次', taskId: null, handoffId: secondHandoff } });
    f.controller.acknowledgeHandoff(firstHandoff, true);
    assert.equal(f.controller.getState().drawerOpen, true, '迟到的旧交接确认不得收起新抽屉');
    f.controller.acknowledgeHandoff(secondHandoff, true);
    assert.equal(f.controller.getState().drawerOpen, false);
  } finally { await f.cleanup(); }
});

test('main focus keeps unrelated unread deliveries and approval still outranks them', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const taskId = '55555555-5555-4555-8555-555555555555';
    f.controller.setEnvironment({ hasActiveTasks: false, hasPendingIntervention: false, pendingInterventionKey: null });
    f.controller.markTasksUnread([taskId]);
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    f.companionEvents.length = 0;
    const focused = f.controller.handleMainFocus();
    assert.equal(focused.surface, 'delivery', 'workbench focus on another task must not swallow this delivery');
    assert.deepEqual(f.companionEvents.map(event => event.kind), ['state']);
    assert.equal(f.companionEvents[0]?.kind === 'state' ? f.companionEvents[0].state.surface : null, 'delivery');

    // Approval is canonical priority over delivery even while the workbench is focused.
    f.controller.setEnvironment({ hasActiveTasks: false, hasPendingIntervention: true, pendingInterventionKey: 'task:request' });
    const withApproval = f.controller.getState();
    assert.equal(withApproval.surface, 'approval');
    assert.equal(withApproval.projection.groupedQueue.deliveries.length, 1, 'unread delivery survives behind approval');

    assert.equal(f.controller.ackDelivery(taskId).projection.groupedQueue.deliveries.length, 0);
    f.controller.setEnvironment({ hasActiveTasks: true, hasPendingIntervention: false, pendingInterventionKey: null });
    f.controller.handleMainBlur();
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    const live = f.controller.handleMainFocus();
    assert.equal(live.surface, 'live_tasks');
  } finally { await f.cleanup(); }
});

test('helper loss clears drag interaction but keeps physical notch geometry until display bounds change', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const notch = {
      displayId: 1,
      bounds: PRIMARY_DISPLAY.bounds,
      safeAreaTop: 38,
      hasNotch: true,
      notchRect: { x: 626, y: 0, width: 188, height: 38 },
      auxiliaryTopLeft: { x: 0, y: 0, width: 626, height: 38 },
      auxiliaryTopRight: { x: 814, y: 0, width: 626, height: 38 },
    };
    f.controller.setHelperDisplays([notch]);
    f.controller.setHelperStatus('ready');
    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true, displayId: 1 });
    assert.equal(f.controller.getState().surface, 'drop_zone');
    assert.equal(f.ignoreCalls.at(-1)?.ignore, false);

    const degraded = f.controller.setHelperStatus('degraded');
    assert.equal(degraded.surface, 'idle');
    assert.equal(degraded.displayGeometry.form, 'notch');
    assert.equal(degraded.displayGeometry.notchWidth, 188);
    assert.equal(f.panel.getBounds().y, 0);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    const resized = { ...PRIMARY_DISPLAY, bounds: { x: 0, y: 0, width: 1280, height: 800 } };
    f.setDisplays([resized]);
    const changed = f.controller.handleDisplayChange();
    assert.equal(changed.displayGeometry.form, 'pill');
    assert.deepEqual(f.controller.getDragWakeZones(), []);
    assert.equal(f.panel.getBounds().y, 25);

    f.controller.setHelperStatus('ready');
    const calls = f.setBoundsCalls.length;
    assert.equal(f.controller.setHelperDisplays([notch]).displayGeometry.form, 'pill',
      '尺寸不符的 helper 快照不能把小胶囊移入菜单栏');
    assert.equal(f.setBoundsCalls.length, calls);
    f.setDisplays([PRIMARY_DISPLAY]);
    assert.equal(f.controller.handleDisplayChange().displayGeometry.form, 'notch',
      'Electron 更新到同一尺寸后应采用先到达的 helper 快照');
    assert.deepEqual(f.panel.getBounds(), { ...PRIMARY_CANVAS, y: 0 });
  } finally { await f.cleanup(); }
});

test('application hiding keeps the island down and main focus stays observable', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.attachMain(f.main);
    assert.equal(f.controller.isMainFocused(), false);
    f.controller.handleMainFocus();
    assert.equal(f.controller.isMainFocused(), true);
    f.controller.handleMainBlur();
    assert.equal(f.controller.isMainFocused(), false, 'Cmd+H 模糊主窗后不得再认为主窗在前台');

    f.controller.setAppHidden(true);
    const calls = f.calls.length;
    f.controller.handleDisplayChange();
    assert.equal(f.calls.slice(calls).includes('inactive'), false, 'Cmd+H 隐藏后不得 showInactive');
    f.controller.setAppHidden(false);
    assert.equal(f.calls.slice(calls).includes('inactive'), true);
  } finally { await f.cleanup(); }
});

test('cold-start navigation carries only explicit resetTask intent', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.openMainWindow({ view: 'workbench', resetTask: true });
    assert.deepEqual(f.controller.getState().pendingNavigation, { view: 'workbench', resetTask: true });
    assert.deepEqual(f.controller.consumePendingNavigation(), { view: 'workbench', resetTask: true });
    assert.equal(f.controller.getState().pendingNavigation, undefined);

    f.controller.openMainWindow({ view: 'workbench' });
    assert.deepEqual(f.controller.getState().pendingNavigation, { view: 'workbench' });
  } finally { await f.cleanup(); }
});

test('window-state v1/v2 migrates to v3, drops coordinates and keeps private permissions', async () => {
  const f = await fixture();
  try {
    const path = join(f.directory, WINDOW_STATE_FILE);
    await f.controller.load();
    for (const data of ['{', JSON.stringify({ version: 1, x: 1 }), JSON.stringify({ version: 2, hotkey: 'disabled', visible: true, theme: 'dark', reduceMotion: false, extra: 1 })]) {
      await writeFile(path, data);
      await f.controller.load();
      assert.deepEqual(f.controller.getInitialCompanionBounds(), PRIMARY_CANVAS);
      assert.equal(f.controller.getState().hotkey, 'Alt+Space');
      assert.equal(f.controller.getState().stealth, false);
    }

    await writeFile(path, JSON.stringify({ version: 1, x: 100, y: 200, hotkey: 'Alt+Shift+Space' }));
    await f.controller.load();
    const migratedV1 = f.controller.getState();
    assert.equal(migratedV1.hotkey, 'Alt+Shift+Space');
    assert.equal(migratedV1.stealth, false);
    assert.deepEqual({ ...migratedV1.bounds }, PRIMARY_CANVAS);
    assert.equal(JSON.stringify(migratedV1).includes('"x":100'), false);

    const homeTaskId = '6bb098a6-c3d5-4a2f-8a98-b23e55284d91';
    await writeFile(path, JSON.stringify({
      version: 2, x: 250, y: 300, hotkey: 'CommandOrControl+Shift+K', visible: false,
      theme: 'light', reduceMotion: true, homeTaskId,
      mainBounds: { x: 1800, y: 120, width: 1000, height: 700 },
      todoPanelOpen: false, suggestionDismissed: true,
    }));
    await f.controller.load();
    const migratedV2 = f.controller.getState();
    assert.equal(migratedV2.stealth, true);
    assert.equal(migratedV2.theme, 'light');
    assert.equal(migratedV2.reduceMotion, true);
    assert.equal(migratedV2.homeTaskId, homeTaskId);
    assert.equal(migratedV2.todoPanelOpen, false);
    assert.equal(migratedV2.suggestionDismissed, true);
    assert.deepEqual(f.controller.getInitialMainBounds(), { x: 440, y: 120, width: 1000, height: 700 });

    await f.controller.setPreferences({ theme: 'dark', reduceMotion: false });
    await f.controller.setStealth(false);
    await f.controller.flush();
    assert.deepEqual(JSON.parse(await readFile(path, 'utf8')), {
      version: 3, hotkey: 'CommandOrControl+Shift+K', stealth: false, theme: 'dark', reduceMotion: false,
      homeTaskId, mainBounds: { x: 440, y: 120, width: 1000, height: 700 },
      todoPanelOpen: false, suggestionDismissed: true,
    });
    if (process.platform !== 'win32') assert.equal((await stat(path)).mode & 0o777, 0o600);

    await writeFile(path, JSON.stringify({
      version: 3, hotkey: 'Alt+Space', stealth: false, theme: 'dark', reduceMotion: false, homeTaskId: null, extra: true,
    }));
    await f.controller.load();
    const reset = f.controller.getState();
    assert.equal(reset.hotkey, 'Alt+Space');
    assert.equal(reset.homeTaskId, null);
    assert.equal(reset.todoPanelOpen, undefined);
    assert.equal(reset.suggestionDismissed, undefined);

    await writeFile(path, JSON.stringify({ version: 1, x: 100 }));
    await f.controller.load();
    assert.equal(f.controller.getState().hotkey, 'Alt+Space');
    await writeFile(path, JSON.stringify({ version: 1, y: 200 }));
    await f.controller.load();
    assert.equal(f.controller.getState().hotkey, 'Alt+Space');
    await writeFile(path, JSON.stringify({ version: 1, y: 200, hotkey: 'Alt+Shift+Space' }));
    await f.controller.load();
    assert.equal(f.controller.getState().hotkey, 'Alt+Space');
  } finally { await f.cleanup(); }
});

test('preferences, main bounds and cold-start navigation survive a reload', async () => {
  const f = await fixture();
  try {
    await f.controller.setMainBounds({ x: 1800, y: 120, width: 1000, height: 700 });
    await f.controller.setPreferences({ todoPanelOpen: false, suggestionDismissed: true });
    await f.controller.load();
    assert.deepEqual(f.controller.getInitialMainBounds(), { x: 440, y: 120, width: 1000, height: 700 });
    assert.equal(f.controller.getState().todoPanelOpen, false);
    assert.equal(f.controller.getState().suggestionDismissed, true);

    f.controller.openMainWindow({ view: 'settings', settingsSection: 'browser' });
    assert.deepEqual(f.controller.getState().pendingNavigation, { view: 'settings', settingsSection: 'browser' });
    assert.deepEqual(f.controller.consumePendingNavigation(), { view: 'settings', settingsSection: 'browser' });
    assert.equal(f.controller.getState().pendingNavigation, undefined);
  } finally { await f.cleanup(); }
});

test('shortcut conflicts, exceptions, disabled hotkeys and dispose cleanup', async () => {
  const f = await fixture();
  try {
    f.setRegistered(false);
    assert.equal(f.controller.registerHotkey().hotkeyConflict, true);
    f.setThrowRegister(true);
    assert.equal((await f.controller.setHotkey('Alt+Shift+Space')).hotkeyConflict, true);
    f.setThrowRegister(false);
    f.setRegistered(true);
    assert.equal((await f.controller.setHotkey('Alt+Space')).hotkeyConflict, false);
    assert.equal((await f.controller.setHotkey('disabled')).hotkeyConflict, false);
    assert.ok(f.calls.includes('unregister:Alt+Space'));
    await f.controller.setHotkey('Alt+Space');
    await f.controller.dispose();
    assert.ok(f.calls.includes('unregister:Alt+Space'));
  } finally { await f.cleanup(); }
});

test('legacy no-content projection keeps unread delivery until pruneUnreadTasks clears deleted ids', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const taskA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const taskB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    f.controller.markTasksUnread([taskA, taskB]);
    assert.equal(f.controller.getState().surface, 'delivery');

    const kept = f.controller.pruneUnreadTasks(new Set([taskA]));
    assert.deepEqual(kept.unreadTaskIds, [taskA], 'only the deleted task id is pruned');

    const cleared = f.controller.pruneUnreadTasks(new Set());
    assert.equal(cleared.surface, 'idle');
    assert.equal(cleared.unreadTaskIds, undefined);
    assert.equal(cleared.projection.pendingCount, 0);
  } finally { await f.cleanup(); }
});

test('main routing, close, cross-window events and detached windows', async () => {
  const f = await fixture();
  try {
    f.controller.openMainWindow({ view: 'settings', settingsSection: 'browser' });
    assert.deepEqual(f.calls, ['ensure-main']);
    f.controller.attachMain(f.main);
    f.setMinimized(true);
    f.calls.length = 0;
    f.controller.openMainWindow({ view: 'settings', settingsSection: 'browser' });
    assert.deepEqual(f.calls, ['main-restore', 'main-show', 'main-focus']);
    assert.deepEqual(f.mainEvents.at(-1), { kind: 'navigate', view: 'settings', settingsSection: 'browser' });
    f.controller.broadcastSync('browser');
    assert.deepEqual(f.mainEvents.at(-1), { kind: 'sync', scope: 'browser' });
    assert.deepEqual(f.controller.handleMainCloseRequested({ quitting: false }), { preventDefault: true });
    assert.equal(f.calls.at(-1), 'main-hide');
    assert.deepEqual(f.controller.handleMainCloseRequested({ quitting: true }), { preventDefault: false });
    f.setMainDestroyed(true);
    f.controller.openMainWindow();
    assert.equal(f.calls.at(-1), 'ensure-main');
  } finally { await f.cleanup(); }
});

test('drawer, unread delivery and draft-protected collapse use surface state', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const taskId = '11111111-1111-4111-8111-111111111111';
    const taskId2 = '22222222-2222-4222-8222-222222222222';
    const nextState = f.controller.markTasksUnread([taskId, taskId2]);
    assert.deepEqual(nextState.unreadTaskIds, [taskId, taskId2]);
    assert.equal(nextState.surface, 'delivery');

    const dismissed = f.controller.handleSurface({ action: 'dismiss_delivery', clearUnreadTaskIds: [taskId, taskId2] });
    assert.equal(dismissed.surface, 'idle');
    assert.equal(dismissed.unreadTaskIds, undefined);

    const preview = f.controller.handleSurface({ action: 'open_preview', taskId });
    assert.equal(preview.surface, 'input');
    assert.equal(preview.previewTaskId, taskId);
    assert.equal(f.controller.handleCompanionBlur().surface, 'input');
    f.controller.setDraftDirty(true);
    assert.equal(f.controller.handleCompanionBlur().surface, 'input');
    f.controller.setDraftDirty(false);
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    assert.equal(f.controller.getState().previewTaskId, null);

    const command = f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true, taskId });
    assert.equal(command.commandTaskId, taskId);
    f.controller.setDraftDirty(true);
    assert.equal(f.controller.handleCompanionBlur().surface, 'idle');
    f.controller.setDraftDirty(false);
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    assert.equal(f.controller.getState().commandTaskId, undefined);

    const tasksDrawer = f.controller.handleSurface({ action: 'open_drawer', tab: 'tasks', taskId: null });
    assert.equal(tasksDrawer.surface, 'input');
    assert.equal(tasksDrawer.drawerTab, 'tasks');
    assert.equal(tasksDrawer.previewTaskId, null);
    assert.equal(f.controller.handleCompanionBlur().surface, 'idle', '任务列表失焦后立即收起');
    assert.equal(f.controller.getState().drawerOpen, false);
    f.calls.length = 0;
    const chatDrawer = f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    assert.equal(chatDrawer.surface, 'input');
    assert.equal(chatDrawer.drawerTab, 'chat');
    assert.ok(f.calls.includes('panel-focus'));
    f.controller.setDraftDirty(true);
    assert.equal(f.controller.handleCompanionBlur().drawerOpen, true, '普通聊天有草稿时失焦保留抽屉');
    f.controller.setDraftDirty(false);
    assert.equal(f.controller.handleCompanionBlur().drawerOpen, false, '清空后失焦收起');
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');

    f.controller.markTasksUnread([taskId, taskId2]);
    assert.deepEqual(f.controller.handleSurface({
      action: 'open_drawer', tab: 'chat', clearUnreadTaskIds: [taskId],
    }).unreadTaskIds, [taskId2]);
    assert.equal(f.controller.handleSurface({
      action: 'dismiss_delivery', clearUnreadTaskIds: [taskId2],
    }).unreadTaskIds, undefined);
  } finally { await f.cleanup(); }
});

test('opening the workbench preserves unrelated unread tasks and hotkey changes notify', async () => {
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

test('new state directory is private and the controller never hides the application', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'walla-topology-parent-'));
  const stateDirectory = join(directory, 'state');
  const controller = new DualWindowController({
    directory: stateDirectory,
    screen: {
      getPrimaryDisplay: () => cloneDisplay(PRIMARY_DISPLAY),
      getDisplayMatching: () => cloneDisplay(PRIMARY_DISPLAY),
      getDisplayAtCursor: () => cloneDisplay(PRIMARY_DISPLAY),
      getAllDisplays: () => [cloneDisplay(PRIMARY_DISPLAY)],
    },
    shortcuts: { register: () => true, unregister: () => {} },
  });
  try {
    await controller.setHotkey('disabled');
    if (process.platform !== 'win32') assert.equal((await stat(stateDirectory)).mode & 0o777, 0o700);
    const source = await readFile(new URL('../src/electron/window-topology.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /app\.hide/);
  } finally { await controller.dispose(); await rm(directory, { recursive: true, force: true }); }
});

test('delivery observation tracks unread ids per item and never clears everything for a visible workbench', async () => {
  const running: IslandTaskSnapshot = { id: 'work', title: '工作', updatedAt: '2026-01-01T00:00:00.000Z', action: '进行中', error: null, archivedAt: null, status: 'running' as const, pending: [], browserOutcomeUncertain: false, latestRun: null, browserOutcomeReviewedRunId: null };
  const failed: IslandTaskSnapshot = { ...running, status: 'failed' as const };
  assert.deepEqual(collectUnreadDeliveryIds([running], [failed], null), ['work']);
  assert.deepEqual(collectUnreadDeliveryIds([running], [failed], 'work'), []);
  assert.deepEqual(collectUnreadDeliveryIds([running], [{ ...running, status: 'waiting' }], null), ['work']);
  const pending: IslandTaskSnapshot = { ...running, pending: [{ sessionId: 'session', agentName: 'Wick', plan: null, request: { kind: 'input' as const, requestId: 'request', prompt: '需要确认', options: [] } }] };
  assert.deepEqual(collectUnreadDeliveryIds([running], [pending], null), ['work']);
  assert.deepEqual(collectUnreadDeliveryIds([], [pending], null), ['work']);
  assert.deepEqual(collectUnreadDeliveryIds([pending], [pending], null), []);
  const approvalPending: IslandTaskSnapshot = { ...running, id: 'approval', status: 'waiting' as const,
    pending: [{ sessionId: 'session', agentName: 'Wick', request: null, plan: null,
      approval: { approvalId: 'approval-1', phase: 'requested' as const, capability: 'desktop_click',
        actionSummary: '点击「发送」', targetApp: 'Safari', riskReason: '会提交表单' } }] };
  assert.deepEqual(collectUnreadDeliveryIds([running], [approvalPending], null), ['approval'], '高危审批同样触发预警');
  const review: IslandTaskSnapshot = { ...running, browserOutcomeUncertain: true, latestRun: { id: 'run', agentId: 'session', senderAgentId: null, requestId: 'request', status: 'failed' as const, text: '任务', result: null, error: '中断', failure: null, startedAt: '2026-01-01', finishedAt: '2026-01-01' } };
  assert.deepEqual(collectUnreadDeliveryIds([running], [review], null), ['work']);
  assert.deepEqual(collectUnreadDeliveryIds([review], [review], null), []);

  const observer = createDeliveryObserver();
  observer.reset([running]);
  assert.deepEqual(observer.observe([failed], { homeTaskId: null, workbenchFocused: false, focusedTaskId: null }), { unreadIds: ['work'] });
  assert.deepEqual(observer.observe([failed], { homeTaskId: null, workbenchFocused: false, focusedTaskId: null }), { unreadIds: [] });
  observer.reset([running]);
  assert.deepEqual(observer.observe([failed], { homeTaskId: null, workbenchFocused: true, focusedTaskId: 'other' }),
    { unreadIds: ['work'] }, 'workbench on another task never swallows this delivery');
  observer.reset([running]);
  assert.deepEqual(observer.observe([failed], { homeTaskId: null, workbenchFocused: true, focusedTaskId: 'work' }),
    { unreadIds: [] }, 'the task already on screen counts as read');
});

test('island environment counts review and pending work but excludes home and archived tasks', () => {
  const running: IslandTaskSnapshot = {
    id: 'running', title: '运行', updatedAt: '2026-01-01T00:00:00.000Z', action: '进行中', error: null,
    archivedAt: null, status: 'running', pending: [], browserOutcomeUncertain: false,
    latestRun: null, browserOutcomeReviewedRunId: null,
  };
  const pending: IslandTaskSnapshot = {
    ...running,
    id: 'pending',
    status: 'waiting',
    pending: [{ sessionId: 'session', agentName: 'Wick', plan: null,
      request: { kind: 'input', requestId: 'request', prompt: '需要确认', options: [] } }],
  };
  const review: IslandTaskSnapshot = {
    ...running,
    id: 'review',
    status: 'failed',
    browserOutcomeUncertain: true,
    latestRun: { id: 'run', agentId: 'session', senderAgentId: null, requestId: 'request', status: 'failed',
      text: '任务', result: null, error: '中断', failure: null, startedAt: '2026-01-01', finishedAt: '2026-01-01' },
  };
  const home: IslandTaskSnapshot = { ...pending, id: 'home' };
  const archived: IslandTaskSnapshot = { ...pending, id: 'archived', archivedAt: '2026-01-01' };
  const environment = summarizeIslandEnvironment([running, pending, review, home, archived], 'home');
  assert.equal(environment.hasActiveTasks, true);
  assert.equal(environment.hasPendingIntervention, true);
  assert.match(environment.pendingInterventionKey ?? '', /session:request:request/);
  const approvalEnvironment = summarizeIslandEnvironment([{ ...pending, id: 'approval', pending: [{ sessionId: 'session',
    agentName: 'Wick', request: null, plan: null, approval: { approvalId: 'approval-1', phase: 'requested',
      capability: 'desktop_click', actionSummary: '点击「发送」', targetApp: 'Safari', riskReason: '会提交表单' } }] }], null);
  assert.equal(approvalEnvironment.hasPendingIntervention, true);
  assert.equal(approvalEnvironment.pendingInterventionKey, 'session:approval:approval-1');
  assert.match(environment.pendingInterventionKey ?? '', /review:run/);
  assert.equal(environment.pendingInterventionKey?.includes('home'), false);
  assert.deepEqual(summarizeIslandEnvironment([home, archived], 'home'), {
    hasActiveTasks: false,
    hasPendingIntervention: false,
    pendingInterventionKey: null,
  });
  assert.equal(summarizeIslandEnvironment([{ ...running, id: 'waiting-work', status: 'waiting' }], null).hasActiveTasks, true);
  assert.equal(summarizeIslandEnvironment([waitingHome()], 'home').hasActiveTasks, false);

  function waitingHome(): IslandTaskSnapshot { return { ...running, id: 'home', status: 'waiting' }; }
});

test('controller per-item read, same-task merge and Tier-1 offer collapse converge from host content', async () => {
  const f = await fixture();
  try {
    const taskA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const taskB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const task = (id: string, overrides: Partial<IslandTaskSnapshot> = {}): IslandTaskSnapshot => ({
      id, title: id === taskA ? '任务 A' : '任务 B', updatedAt: '2026-12-13T08:00:00.000Z',
      action: '已完成', error: null, archivedAt: null, status: 'succeeded', pending: [],
      browserOutcomeUncertain: false, latestRun: null, browserOutcomeReviewedRunId: null, ...overrides,
    });
    const offer = (id: string, taskId: string | null) => ({
      id, sourceKind: 'task_settled' as const, dedupKey: `d-${id}`, evidenceFingerprint: 'f', category: 'follow_up',
      taskId, title: '要不要继续？', reason: '任务刚结束。', actions: [{ id: 'ask', label: '继续', kind: 'dispatch_home' as const, prompt: '继续' }],
      preview: '', invalidation: { expiresAt: '2999-01-01T00:00:00.000Z', boundTaskId: taskId },
      status: 'active' as const, expiresAt: '2999-01-01T00:00:00.000Z', surfacedAt: null, respondedAt: null,
      createdAt: '2026-12-13T08:01:00.000Z',
    });
    const offerId = '99999999-9999-4999-8999-999999999999';

    f.controller.attachCompanion(f.panel);
    f.controller.setIslandContent({ tasks: [task(taskA), task(taskB)], activeOffers: [] });
    f.controller.markTasksUnread([taskB]);
    f.controller.setFocusedTask(taskA);
    f.controller.handleMainFocus();
    assert.equal(f.controller.getState().surface, 'delivery', 'workbench on A keeps B unread');
    assert.equal(f.controller.getState().projection.groupedQueue.deliveries[0]?.taskId, taskB);

    const readB = f.controller.setFocusedTask(taskB);
    assert.equal(readB.surface, 'idle');
    assert.equal(readB.unreadTaskIds, undefined);
    assert.equal(readB.projection.pendingCount, 0);

    f.controller.handleMainBlur();
    f.controller.markTasksUnread([taskB]);
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    const due = { ...offer(crypto.randomUUID(), taskB), sourceKind: 'commitment_due' as const };
    const delayed = f.controller.setIslandContent({ tasks: [task(taskA), task(taskB)], activeOffers: [due] });
    assert.equal(delayed.surface, 'delivery', '同一任务的新提醒要唤起已收起的交付');
    assert.equal(delayed.projection.pendingCount, 1);
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    assert.equal(f.controller.setIslandContent({ tasks: [task(taskA), task(taskB)], activeOffers: [due] }).surface,
      'idle', '同一提醒不得随快照重放');
    assert.equal(f.controller.setIslandContent({ tasks: [task(taskA), task(taskB)], activeOffers: [] }).surface,
      'idle', '撤回提醒不得唤起旧结果');
    assert.equal(f.controller.setIslandContent({ tasks: [task(taskA), task(taskB)], activeOffers: [offer(offerId, taskB)] }).surface,
      'delivery', '同一任务的另一条提醒仍可唤起');
    f.controller.markTasksUnread([taskB]);
    const merged = f.controller.getState();
    assert.equal(merged.surface, 'delivery');
    assert.equal(merged.projection.focusCard?.kind, 'delivery');
    assert.equal(merged.projection.focusCard?.kind === 'delivery' ? merged.projection.focusCard.mergedOffer?.offerId : null, offerId);
    assert.equal(merged.projection.pendingCount, 1);
    assert.deepEqual(merged.projection.groupedQueue.offers, []);

    const acked = f.controller.ackDelivery(taskB);
    assert.equal(acked.surface, 'offer');
    assert.equal(acked.projection.pendingCount, 1);
    const collapsed = f.controller.collapseOffer(offerId);
    assert.equal(collapsed.surface, 'idle');
    assert.equal(collapsed.projection.pendingCount, 1, 'collapse keeps the badge count');
    assert.equal(collapsed.projection.groupedQueue.offers[0]?.offerId, offerId);
    assert.equal(collapsed.projection.groupedQueue.offers[0]?.collapsed, true);

    f.controller.setFocusedTask(taskB);
    f.controller.setIslandContent({ tasks: [task(taskA)], activeOffers: [] });
    assert.equal(f.controller.getState().projection.pendingCount, 0, 'withdrawn offer and archived task leave no residue');
    assert.equal(f.controller.getFocusedTaskId(), null, 'archiving/deleting the focused task clears focus state');
  } finally { await f.cleanup(); }
});

test('collapsing an offer surface reconciles mouse passthrough for idle and live_tasks', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const offer = (id: string) => ({
      id, sourceKind: 'task_settled' as const, dedupKey: `d-${id}`, evidenceFingerprint: 'f', category: 'follow_up',
      taskId: null, title: '要不要继续？', reason: '任务刚结束。',
      actions: [{ id: 'ask', label: '继续', kind: 'dispatch_home' as const, prompt: '继续' }],
      preview: '', invalidation: { expiresAt: '2999-01-01T00:00:00.000Z' },
      status: 'active' as const, expiresAt: '2999-01-01T00:00:00.000Z', surfacedAt: null, respondedAt: null,
      createdAt: '2026-12-13T08:01:00.000Z',
    });
    const firstOffer = offer('99999999-9999-4999-8999-999999999999');
    f.controller.setIslandContent({ tasks: [], activeOffers: [firstOffer] });
    assert.equal(f.controller.getState().surface, 'offer');
    f.controller.setMousePassthrough({ ignore: false });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });

    const collapsedIdle = f.controller.collapseOffer(firstOffer.id);
    assert.equal(collapsedIdle.surface, 'idle');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } },
      'offer → idle collapse must restore click-through');

    const taskId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const running: IslandTaskSnapshot = {
      id: taskId, title: '运行中的任务', updatedAt: '2026-12-13T08:00:00.000Z', action: '进行中', error: null,
      archivedAt: null, status: 'running', pending: [], browserOutcomeUncertain: false, latestRun: null,
      browserOutcomeReviewedRunId: null,
    };
    const secondOffer = offer('88888888-8888-4888-8888-888888888888');
    f.controller.setIslandContent({ tasks: [running], activeOffers: [secondOffer] });
    assert.equal(f.controller.getState().surface, 'offer');
    f.controller.setMousePassthrough({ ignore: false });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });

    const collapsedLive = f.controller.collapseOffer(secondOffer.id);
    assert.equal(collapsedLive.surface, 'live_tasks');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } },
      'offer → live_tasks collapse must restore click-through');
  } finally { await f.cleanup(); }
});

test('同名 Codex 待办按回执会话标号，补充不占号，重排后保持同一审批', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    const approval = {
      taskId: second, title: 'Codex · 登录页', summary: '等待回答',
      interventionKey: 'external:input:two', external: 'input' as const,
    };
    const receipt = (externalSessionId: string) => ({
      externalSessionId, dispatchId: crypto.randomUUID(), executor: 'Codex' as const,
      deliveryMode: 'started' as const, receiptState: 'running' as const, projectPath: '/shop', userRawText: '确认提示方式',
    });
    const dispatchId = crypto.randomUUID();
    const delivery = {
      kind: 'delivery' as const, taskId: dispatchId, title: 'Codex · 登录页', summary: '核对结果',
      status: 'succeeded' as const, reviewRequired: false, mergedOffer: null,
      external: { externalSessionId: second, turnId: 'turn', verification: {
        requirements: [], reportedItems: [], verifiedItems: [], unverifiedGaps: [], pendingNextTurnSupplements: [],
        needsUserDecision: [], wickTokens: 0 as const, externalTokens: null, followupId: null, read: false,
      } },
    };
    for (const [order, title] of [
      [[first, first, second], 'Codex 2 · 登录页'], [[second, first], 'Codex 1 · 登录页'],
      [[second], 'Codex · 登录页'], [[first], 'Codex 2 · 登录页'], [[], 'Codex · 登录页'],
    ] as const) {
      const { projection } = f.controller.setIslandContent({
        tasks: [], pendingInterventions: [approval], externalReceipts: order.map(receipt),
      });
      assert.equal(projection.focusCard?.kind, 'approval');
      assert.equal(projection.focusCard.interventionKey, approval.interventionKey);
      assert.equal(projection.focusCard.title, title);
      assert.equal(projection.groupedQueue.approvals[0]?.title, title);
      const externalReceipts = order.map(receipt);
      const pending = f.controller.setIslandContent({ tasks: [], externalReceipts, externalDeliveries: [delivery] });
      assert.equal(pending.projection.groupedQueue.deliveries[0]?.title, title);
      assert.equal(pending.projection.groupedQueue.deliveries[0]?.taskId, dispatchId);
      const read = { ...delivery, external: {
        ...delivery.external, verification: { ...delivery.external.verification, read: true },
      } };
      f.controller.handleSurface({ action: 'open_drawer', tab: 'tasks' });
      const recent = f.controller.setIslandContent({ tasks: [], externalReceipts, externalDeliveries: [read] });
      assert.equal(recent.projection.recentExternalDelivery?.title, title);
      assert.equal(recent.projection.recentExternalDelivery?.external?.externalSessionId, second);
      assert.equal(recent.projection.recentExternalDelivery?.taskId, dispatchId);
      if (order[0] === first) assert.equal(recent.projection.externalReceipts?.[0]?.sessionNumber, 1);
      assert.equal(recent.projection.externalReceipts?.length ?? 0, order.length);
      assert.equal(delivery.title, 'Codex · 登录页');
      f.controller.handleSurface({ action: 'collapse' });
    }
    const earlier = { ...delivery, taskId: crypto.randomUUID(), external: { ...delivery.external, externalSessionId: first } };
    const bothDone = f.controller.setIslandContent({ tasks: [], externalDeliveries: [earlier, delivery] });
    assert.deepEqual(bothDone.projection.groupedQueue.deliveries.map(card => [card.title, card.taskId]), [
      ['Codex 1 · 登录页', earlier.taskId], ['Codex 2 · 登录页', dispatchId],
    ]);
  } finally { await f.cleanup(); }
});

test('controller anti-hijack keeps current approval focus when newer or earlier-timestamp approvals arrive', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const taskA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const taskB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const homeId = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
    const approvalA = {
      taskId: taskA, title: '任务 A', summary: '删除缓存',
      interventionKey: `${taskA}:approval:a1`, arrivalSeq: 1, occurredAt: '2026-12-15T10:00:05.000Z',
    };
    const approvalB = {
      taskId: taskB, title: '任务 B', summary: '写入脚本',
      interventionKey: `${taskB}:approval:b2`, arrivalSeq: 2, occurredAt: '2026-12-15T10:00:06.000Z',
    };
    const persistedOlder = {
      taskId: homeId, title: '旧恢复方案', summary: '历史待确认',
      interventionKey: `${homeId}:plan:p0:1`, occurredAt: '2026-12-15T09:00:00.000Z',
    };

    // 1. 仅到达 approvalB（假设已聚焦）
    const s1 = f.controller.setIslandContent({ tasks: [], pendingInterventions: [approvalB] });
    assert.equal(s1.surface, 'approval');
    assert.equal(s1.projection.focusCard?.kind, 'approval');
    assert.equal(s1.projection.focusCard.interventionKey, approvalB.interventionKey);

    // 2. 新到达 approvalA（更小 arrivalSeq）与 persistedOlder（更早时间），防误点焦点必须仍锁定在 approvalB
    const s2 = f.controller.setIslandContent({
      tasks: [],
      pendingInterventions: [approvalA, approvalB, persistedOlder],
    });
    assert.equal(s2.projection.focusCard?.kind, 'approval');
    assert.equal(s2.projection.focusCard.interventionKey, approvalB.interventionKey);
    assert.equal(s2.projection.pendingCount, 3);
    assert.equal(s2.projection.overflowCount, 2);

    // 3. 工作台乱序解掉 approvalA，焦点仍稳定在 approvalB
    const s3 = f.controller.setIslandContent({
      tasks: [],
      pendingInterventions: [approvalB, persistedOlder],
    });
    assert.equal(s3.projection.focusCard?.kind, 'approval');
    assert.equal(s3.projection.focusCard.interventionKey, approvalB.interventionKey);
    assert.equal(s3.projection.overflowCount, 1);

    // 4. 处理掉 approvalB 后，焦点顺延到剩余队列队首 persistedOlder
    const s4 = f.controller.setIslandContent({
      tasks: [],
      pendingInterventions: [persistedOlder],
    });
    assert.equal(s4.projection.focusCard?.kind, 'approval');
    assert.equal(s4.projection.focusCard.interventionKey, persistedOlder.interventionKey);
    assert.equal(s4.projection.overflowCount, 0);
  } finally { await f.cleanup(); }
});

test('hover_peek clears on blur, main focus, drawer/main transitions, and cursor-outside watchdog', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    f.controller.attachMain(f.main);

    // 切到其它应用触发 blur 时，hover_peek 必须立刻收回 idle 并恢复穿透。
    f.controller.setHover(true);
    assert.equal(f.controller.getState().surface, 'hover_peek');
    assert.equal(f.controller.handleCompanionBlur().surface, 'idle');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    // 主窗聚焦后再失焦，不得把之前的 hover_peek 复活出来。
    f.controller.setHover(true);
    assert.equal(f.controller.handleMainFocus().surface, 'idle');
    assert.equal(f.controller.handleMainBlur().surface, 'idle');

    // 从 hover_peek 点开抽屉或打开主工作台，随后收起/切走也不得残留 hover_peek。
    f.controller.setHover(true);
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');

    f.controller.setHover(true);
    f.controller.openMainWindow({ view: 'workbench' });
    assert.equal(f.controller.getState().surface, 'idle');
  } finally { await f.cleanup(); }

  // 宿主兜底检查：指针离开顶部悬停区后（例如 macOS 漏发 pointerleave），主动收起 hover_peek。
  const directory = await mkdtemp(join(tmpdir(), 'walla-hover-guard-'));
  let cursor = { x: 720, y: 20 };
  const panel: CompanionPanelPort = {
    getBounds: () => ({ x: 360, y: 0, width: 720, height: 560 }),
    setBounds() {}, showInactive() {}, show() {}, focus() {}, hide() {},
    isVisible: () => true, isDestroyed: () => false, sendEvent() {},
  };
  const controller = new DualWindowController({
    directory,
    screen: {
      getPrimaryDisplay: () => cloneDisplay(PRIMARY_DISPLAY),
      getDisplayMatching: () => cloneDisplay(PRIMARY_DISPLAY),
      getDisplayAtCursor: () => cloneDisplay(PRIMARY_DISPLAY),
      getAllDisplays: () => [cloneDisplay(PRIMARY_DISPLAY)],
      getCursorScreenPoint: () => cursor,
    },
    shortcuts: { register: () => true, unregister() {} },
  });
  try {
    controller.attachCompanion(panel);
    controller.setHover(true);
    assert.equal(controller.getState().surface, 'hover_peek');
    assert.equal(controller.reconcileHoverCursor().surface, 'hover_peek');
    cursor = { x: 720, y: 400 };
    assert.equal(controller.reconcileHoverCursor().surface, 'idle');
  } finally {
    await controller.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('computeVoiceHitRect matches notch, pill, and narrow display bounds', () => {
  const notchRect = computeVoiceHitRect(
    { x: 396, y: 0, width: 720, height: 560 },
    { form: 'notch', displayId: 1, notchWidth: 188, notchHeight: 38, safeAreaTop: 38, canvasWidth: 720, canvasHeight: 560 },
  );
  assert.deepEqual(notchRect, { x: 504, y: 0, width: 504, height: 88 });

  const pillRect = computeVoiceHitRect(
    { x: 360, y: 0, width: 720, height: 560 },
    { form: 'pill', displayId: 2, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 720, canvasHeight: 560 },
  );
  assert.deepEqual(pillRect, { x: 486, y: 0, width: 468, height: 58 });

  const narrowRect = computeVoiceHitRect(
    { x: 0, y: 0, width: 320, height: 480 },
    { form: 'pill', displayId: 3, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 320, canvasHeight: 480 },
  );
  assert.deepEqual(narrowRect, { x: 8, y: 0, width: 304, height: 58 });
});

test('blur and main focus invoke onCompanionDismiss for voice listening without dropping dirty drawers', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'walla-dismiss-'));
  let dismissCalls = 0;
  let visible = true;
  const panel: CompanionPanelPort = {
    getBounds: () => PRIMARY_CANVAS,
    setBounds() {},
    showInactive() { visible = true; },
    show() { visible = true; },
    focus() {},
    hide() { visible = false; },
    isVisible: () => visible,
    isDestroyed: () => false,
    sendEvent() {},
  };
  const main: MainWindowPort = {
    show() {}, hide() {}, focus() {}, isMinimized: () => false, restore() {}, isDestroyed: () => false, sendEvent() {},
  };
  const controller = new DualWindowController({
    directory,
    screen: {
      getPrimaryDisplay: () => cloneDisplay(PRIMARY_DISPLAY),
      getDisplayMatching: () => cloneDisplay(PRIMARY_DISPLAY),
      getDisplayAtCursor: () => cloneDisplay(PRIMARY_DISPLAY),
      getAllDisplays: () => [cloneDisplay(PRIMARY_DISPLAY)],
    },
    shortcuts: { register: () => true, unregister() {} },
    onCompanionDismiss: () => {
      dismissCalls += 1;
      controller.setVoiceListeningActive(false);
    },
  });
  try {
    controller.attachCompanion(panel);
    controller.attachMain(main);

    controller.handleCompanionBlur();
    controller.handleMainFocus();
    controller.handleMainBlur();
    assert.equal(dismissCalls, 0);

    // 语音活动态和抽屉状态分离，失焦应停止语音并收回抽屉，草稿由 renderer 父层保留。
    controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    controller.setDraftDirty(true);
    controller.setVoiceListeningActive(true);
    assert.equal(controller.getState().surface, 'voice_listening');
    const afterBlur = controller.handleCompanionBlur();
    assert.equal(dismissCalls, 1);
    assert.equal(afterBlur.surface, 'idle');
    assert.equal(afterBlur.drawerOpen, false);

    controller.setDraftDirty(false);
    controller.handleSurface({ action: 'collapse' });
    controller.setVoiceListeningActive(true);
    assert.equal(controller.getState().surface, 'voice_listening');
    const afterMainFocus = controller.handleMainFocus();
    assert.equal(dismissCalls, 2);
    assert.equal(afterMainFocus.surface, 'idle');
  } finally {
    await controller.dispose();
    await rm(directory, { recursive: true, force: true });
  }
});

test('permission setup supports per-kind dismiss, collapse passthrough restore, and completedFlash lifecycle', async () => {
  const f = await fixture();
  const axStep = {
    kind: 'accessibility' as const,
    title: '我需要监听你的语音快捷键',
    description: '只在你触发语音快捷键时响应，不记录其他输入。',
    actionLabel: '开启辅助功能',
  };
  const screenStep = {
    kind: 'screenRecording' as const,
    title: '我需要看到你的屏幕',
    description: '只有你按下快捷键时，我才会看屏幕。',
    actionLabel: '开启录屏权限',
  };
  const micStep = {
    kind: 'microphone' as const,
    title: '我需要听到你的声音',
    description: '只在你按住说话时录音，原始音频不落盘。',
    actionLabel: '开启麦克风权限',
  };
  try {
    f.controller.attachCompanion(f.panel);
    const shown = f.controller.setPermissionSetup({ steps: [axStep, screenStep], totalSteps: 2, completedCount: 0 });
    assert.equal(shown.surface, 'permission_setup');
    assert.equal(shown.permissionSetup?.steps.length, 2);
    // 权限卡走 renderer 命中区模型（forward: true），等待轮询重复刷新不得把 透明画布锁成点击黑洞。
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });
    const countBeforePoll = f.ignoreCalls.length;
    f.controller.setPermissionSetup({ steps: [axStep, screenStep], totalSteps: 2, completedCount: 0, waitingKind: 'accessibility' });
    assert.equal(f.ignoreCalls.length, countBeforePoll);

    // 未完成权限校验前，不得通过 open_drawer 进入正式对话抽屉。
    const blockedDrawer = f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    assert.equal(blockedDrawer.surface, 'permission_setup');
    assert.equal(blockedDrawer.drawerOpen, false);

    // 在 permission_setup 可见时收起，写入 per-kind dismiss 且同一组缺失步骤被动刷新不会反复弹出。
    const collapsed = f.controller.handleSurface({ action: 'collapse' });
    assert.equal(collapsed.surface, 'idle');
    assert.equal(collapsed.permissionSetup, undefined);
    assert.equal(f.controller.hasPendingPermissions(), true);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    const ignoredAgain = f.controller.setPermissionSetup({ steps: [axStep, screenStep], totalSteps: 2, completedCount: 0 });
    assert.equal(ignoredAgain.surface, 'idle');

    // 权限仍未通过时，悬停/点击/快捷键唤醒灵动岛不得进入 hover_peek 或正式抽屉，而是直接重开权限引导卡。
    const hoveredReopen = f.controller.setHover(true);
    assert.equal(hoveredReopen.surface, 'permission_setup');
    assert.equal(hoveredReopen.permissionSetup?.steps.length, 2);
    assert.equal(hoveredReopen.permissionSetup?.waitingKind, undefined);

    assert.equal(f.controller.toggleFromHotkey().surface, 'idle');
    assert.equal(f.controller.toggleFromHotkey().surface, 'permission_setup');
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    assert.equal(f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true }).surface, 'permission_setup');
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');

    // 新增未忽略的步骤会只展示新步骤。
    const newStep = f.controller.setPermissionSetup({ steps: [axStep, micStep], totalSteps: 2, completedCount: 0 });
    assert.equal(newStep.surface, 'permission_setup');
    assert.deepEqual(newStep.permissionSetup?.steps.map(step => step.kind), ['microphone']);

    // 全部授权完成后进入 completedFlash，且冗余空刷新不会提前截断，之后才解锁正式 hover_peek 与抽屉。
    const completed = f.controller.setPermissionSetup({ steps: [], totalSteps: 2, completedCount: 2 });
    assert.equal(completed.surface, 'permission_setup');
    assert.equal(completed.permissionSetup?.completedFlash, true);
    assert.equal(f.controller.hasPendingPermissions(), false);
    const redundant = f.controller.setPermissionSetup({ steps: [], totalSteps: 0, completedCount: 0 });
    assert.equal(redundant.permissionSetup?.completedFlash, true);

    assert.equal(f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true }).surface, 'input');
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });
    f.controller.setPermissionSetup({ steps: [], totalSteps: 0, completedCount: 0 });
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: false });
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    assert.equal(f.controller.setHover(true).surface, 'hover_peek');
    assert.equal(f.controller.setHover(false).surface, 'idle');

    // 显式 forcePermissionSetup 可解除单类忽略；dispose 清理完成态定时器不抛错。
    f.controller.dismissPermissionSetup();
    f.controller.forcePermissionSetup(['accessibility']);
    const forced = f.controller.setPermissionSetup({ steps: [axStep], totalSteps: 1, completedCount: 0 });
    assert.equal(forced.surface, 'permission_setup');

    // 模型未配置步骤在用户点击「配置模型」收起后仍保持门禁；在设置页配好模型后即使原卡已收起也应闪现完成态并解锁。
    const modelStep = {
      kind: 'model' as const,
      title: '我需要连接一个模型',
      description: '配置至少一个可用模型并设为默认，才能开始对话和执行任务。',
      actionLabel: '配置模型',
    };
    const modelShown = f.controller.setPermissionSetup({ steps: [modelStep], totalSteps: 1, completedCount: 0 });
    assert.equal(modelShown.surface, 'permission_setup');
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    assert.equal(f.controller.hasPendingPermissions(), true);
    assert.equal(f.controller.setHover(true).surface, 'permission_setup');
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    const modelDone = f.controller.setPermissionSetup({ steps: [], totalSteps: 0, completedCount: 0 });
    assert.equal(modelDone.surface, 'permission_setup');
    assert.equal(modelDone.permissionSetup?.completedFlash, true);
    assert.equal(modelDone.permissionSetup?.totalSteps, 1);
    assert.equal(f.controller.hasPendingPermissions(), false);
    assert.equal(f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true }).surface, 'input');
  } finally {
    await f.cleanup();
  }
});

test('M3 新安装跟随系统，显式主题不随系统改变，重载保留选择并释放原生订阅', async () => {
  let dark = false;
  const listeners = new Set<() => void>();
  const f = await fixture([PRIMARY_DISPLAY], {
    isDark: () => dark,
    subscribe: listener => { listeners.add(listener); return () => listeners.delete(listener); },
  });
  try {
    await f.controller.load();
    f.controller.attachCompanion(f.panel);
    assert.equal(f.controller.getState().theme, 'light');
    assert.equal(f.controller.getState().followSystem, true);
    dark = true;
    listeners.forEach(fn => fn());
    assert.equal(f.controller.getState().theme, 'dark');
    assert.equal(f.companionEvents.at(-1)?.kind, 'state');
    await f.controller.setPreferences({ theme: 'light' });
    await f.controller.load();
    assert.equal(f.controller.getState().theme, 'light');
    assert.equal(f.controller.getState().followSystem, undefined);
    listeners.forEach(fn => fn());
    assert.equal(f.controller.getState().theme, 'light');
    await f.controller.setPreferences({ theme: 'system' });
    await f.controller.load();
    assert.equal(f.controller.getState().theme, 'dark');
    assert.equal(f.controller.getState().followSystem, true);
    assert.equal(listeners.size, 1);
  } finally { await f.cleanup(); }
  assert.equal(listeners.size, 0);
});

test('M3 专注只留待办，不丢队列、急停、主动入口或设置，静音保留视觉提示', async () => {
  const f = await fixture();
  try {
    await f.controller.load();
    f.controller.attachCompanion(f.panel);
    assert.equal(setAppPreferencesInputSchema.safeParse({ responseMode: 'stealth' }).success, false);
    await f.controller.setPreferences({ responseMode: 'focus' });
    await f.controller.load();
    assert.equal(f.controller.getState().responseMode, 'focus');
    const item = { taskId: crypto.randomUUID(), title: '修复登录', summary: '需要确认', interventionKey: 'approval:one' };
    const state = f.controller.setIslandContent({ tasks: [], pendingInterventions: [item] });
    assert.equal(state.projection.pendingCount, 1);
    assert.equal(state.surface, 'idle');
    assert.equal(state.stealth, false);
    assert.equal(f.controller.handleSurface({ action: 'open_drawer', tab: 'tasks', focus: true }).surface, 'input');
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    assert.equal(f.controller.setVoiceListeningActive(true).surface, 'voice_listening');
    f.controller.setVoiceListeningActive(false);
    assert.equal((await f.controller.setPreferences({ responseMode: 'silent' })).surface, 'approval');
    assert.equal(f.controller.getState().projection.pendingCount, 1);
  } finally { await f.cleanup(); }
});

test('收起一批简报只暂停展示，未读可重看，新的交付和审批仍能出现', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const [a, b, c] = [crypto.randomUUID(), crypto.randomUUID(), crypto.randomUUID()] as const;
    const deliveryId = (state: ReturnType<typeof f.controller.getState>) => {
      const card = state.projection.focusCard;
      assert.equal(card?.kind, 'delivery');
      return card.taskId;
    };
    f.controller.markTasksUnread([a, b]);
    assert.equal(f.controller.getState().surface, 'delivery');
    const folded = f.controller.handleSurface({ action: 'collapse' });
    assert.equal(folded.surface, 'idle');
    assert.deepEqual(folded.unreadTaskIds, [a, b]);
    assert.equal(folded.projection.pendingCount, 2);
    assert.deepEqual(folded.projection.groupedQueue.deliveries.map(card => card.taskId), [a, b]);
    const reopened = f.controller.handleSurface({ action: 'show_item', kind: 'delivery', key: b });
    assert.equal(reopened.surface, 'delivery');
    assert.equal(deliveryId(reopened), b);
    assert.deepEqual(reopened.unreadTaskIds, [a, b]);
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    assert.equal(deliveryId(f.controller.markTasksUnread([c])), c);
    assert.equal(f.controller.ackDelivery(c).surface, 'idle');
    assert.equal(deliveryId(f.controller.markTasksUnread([a])), a);
    assert.deepEqual(f.controller.ackDelivery(a).unreadTaskIds, [b]);
    assert.equal(f.controller.setEnvironment({
      hasPendingIntervention: true, hasActiveTasks: false, pendingTaskId: c, pendingInterventionKey: 'confirm',
    }).surface, 'approval');
  } finally { await f.cleanup(); }
});

test('收起仅抑制相同的 Codex 简报，迟到证据和重新未读会再次提示，不唤醒其他会话', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const delivery = (taskId: string, read = false, unverifiedGaps: string[] = []) => ({
      taskId, kind: 'delivery' as const, title: 'Codex', summary: '核对结果',
      status: 'succeeded' as const, reviewRequired: false, mergedOffer: null,
      external: { externalSessionId: taskId, turnId: 'turn', verification: {
        requirements: [], reportedItems: [], verifiedItems: [], unverifiedGaps, pendingNextTurnSupplements: [],
        needsUserDecision: [], wickTokens: 0 as const, externalTokens: null, followupId: null, read,
      } },
    });
    const update = (card?: ReturnType<typeof delivery>) => f.controller.setIslandContent({
      tasks: [], externalDeliveries: [delivery('other'), ...(card ? [card] : [])],
    });
    const collapse = () => assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    const check = () => {
      const { focusCard, pendingCount } = f.controller.getState().projection;
      assert.equal(focusCard?.kind, 'delivery');
      assert.equal(focusCard.taskId, 'login');
      assert.equal(pendingCount, 2);
    };
    update(delivery('login'));
    collapse();
    assert.equal(update(delivery('login')).surface, 'idle');
    update(delivery('login', false, ['移动端测试']));
    check();
    collapse();
    assert.equal(update(delivery('login', true, ['移动端测试'])).surface, 'idle');
    update(delivery('login', false, ['移动端测试']));
    check();
    collapse();
    assert.equal(update().surface, 'idle');
    update(delivery('login'));
    check();
  } finally { await f.cleanup(); }
});

test('M3 明确查看指定条目不视为同意或已读，后台变化不能替换阅读中的结果，过期选择不能误开另一项', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const taskId = crypto.randomUUID();
    const approval = { taskId: crypto.randomUUID(), interventionKey: 'e:login:2', title: '登录', summary: '需要确认' };
    const report: IslandTaskSnapshot = { id: taskId, title: '周报', status: 'succeeded', archivedAt: null,
      pending: [], updatedAt: '2026-12-20', action: '', error: null, latestRun: null, browserOutcomeUncertain: false, browserOutcomeReviewedRunId: null };
    f.controller.setIslandContent({ tasks: [report], pendingInterventions: [approval] });
    f.controller.markTasksUnread([taskId]);
    const show = { action: 'show_item', kind: 'delivery', key: taskId } as const;
    const approve = { action: 'show_item', kind: 'approval', key: approval.interventionKey } as const;
    assert.equal(setCompanionSurfaceInputSchema.safeParse({ ...approve, approved: true }).success, false);
    assert.equal(setCompanionSurfaceInputSchema.safeParse({ ...show, clearUnreadTaskIds: [taskId] }).success, false);
    assert.equal(f.controller.getState().surface, 'approval');
    const opened = f.controller.handleSurface(show);
    assert.equal(opened.surface, 'delivery');
    assert.deepEqual(opened.unreadTaskIds, [taskId]);
    assert.equal(opened.projection.pendingCount, 2);
    const callCount = f.calls.filter(c => c === 'panel-focus').length;
    const newer = { ...approval, interventionKey: 'e:login:3', title: '第二件事' };
    const refreshed = f.controller.setIslandContent({ tasks: [report], pendingInterventions: [newer, approval] });
    assert.equal(refreshed.projection.focusCard?.kind, 'delivery');
    assert.equal(refreshed.projection.overflowCount, 2);
    assert.equal(f.calls.filter(c => c === 'panel-focus').length, callCount);
    await f.controller.setPreferences({ responseMode: 'focus' });
    const picked = f.controller.handleSurface(approve).projection.focusCard;
    assert.ok(picked?.kind === 'approval');
    assert.equal(picked.title, '登录');
    assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'idle');
    f.controller.handleSurface({ action: 'open_drawer', tab: 'tasks', focus: true });
    f.controller.setIslandContent({ tasks: [report], pendingInterventions: [newer] });
    assert.equal(f.controller.handleSurface(approve).surface, 'input');
    assert.equal(f.controller.getState().projection.pendingCount, 2);
    const next = f.controller.handleSurface({ ...approve, key: newer.interventionKey }).projection.focusCard;
    assert.ok(next?.kind === 'approval');
    assert.equal(next.title, '第二件事');
    assert.equal(f.controller.ackDelivery(taskId).surface, 'approval');
    f.controller.setIslandContent({ tasks: [report], pendingInterventions: [] });
    assert.equal(f.controller.getState().surface, 'idle');
  } finally { await f.cleanup(); }
});

test('指针正在查看交付时，新审批先排队，移开后展示。问题解决后释放焦点且不抢占其他抽屉', async () => {
  const f = await fixture();
  try {
    f.controller.attachCompanion(f.panel);
    const id = crypto.randomUUID();
    const report: IslandTaskSnapshot = { id, title: '周报', status: 'succeeded', archivedAt: null,
      pending: [], updatedAt: '2026-12-20', action: '', error: null, latestRun: null, browserOutcomeUncertain: false, browserOutcomeReviewedRunId: null };
    const approval = { taskId: crypto.randomUUID(), interventionKey: 'q:login', title: '登录', summary: '请确认' };
    f.controller.setIslandContent({ tasks: [report] }, [id]);
    f.controller.setMousePassthrough({ ignore: false });
    const reading = f.controller.setIslandContent({ tasks: [report], pendingInterventions: [approval] });
    assert.equal(reading.surface, 'delivery');
    assert.equal(reading.projection.pendingCount, 2);
    assert.equal(f.controller.setMousePassthrough({ ignore: true }).surface, 'approval');
    f.controller.handleSurface({ action: 'show_item', kind: 'approval', key: approval.interventionKey });
    const released = () => f.calls.filter(call => call === 'panel-release').length;
    assert.equal(released(), 0);
    f.controller.setIslandContent({ tasks: [report], pendingInterventions: [] });
    assert.equal(released(), 1);
    f.controller.setIslandContent({ tasks: [report], pendingInterventions: [approval] });
    f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    f.controller.setIslandContent({ tasks: [report], pendingInterventions: [] });
    assert.equal(released(), 1);
  } finally { await f.cleanup(); }
});

test('抽屉或语音结束展示的持久化待办须锁定，新到实时审批不能替换原输入', async () => {
  for (const overlay of ['drawer', 'voice', 'reading']) {
    const f = await fixture();
    try {
      f.controller.attachCompanion(f.panel);
      const a = { taskId: crypto.randomUUID(), interventionKey: 'first', title: '文稿', summary: '请确认' };
      const b = { taskId: crypto.randomUUID(), interventionKey: 'later', title: '登录', summary: '请决定', arrivalSeq: 1 };
      const id = crypto.randomUUID();
      const delivery: IslandTaskSnapshot = { id, title: '周报', status: 'succeeded', archivedAt: null, pending: [],
        updatedAt: '', action: '', error: null, latestRun: null, browserOutcomeUncertain: false, browserOutcomeReviewedRunId: null };
      if (overlay === 'drawer') f.controller.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
      else if (overlay === 'voice') f.controller.setVoiceListeningActive(true);
      else {
        f.controller.setIslandContent({ tasks: [delivery] }, [id]);
        f.controller.handleSurface({ action: 'show_item', kind: 'delivery', key: id });
      }
      f.controller.setIslandContent({ tasks: [delivery], pendingInterventions: [a] });
      if (overlay === 'drawer') f.controller.handleSurface({ action: 'collapse' });
      else if (overlay === 'voice') f.controller.setVoiceListeningActive(false);
      else f.controller.ackDelivery(id);
      assert.equal(f.controller.getState().surface, 'approval');
      const current = f.controller.setIslandContent({ tasks: [delivery], pendingInterventions: [a, b] });
      const focus = current.projection.focusCard;
      assert.equal(focus?.kind === 'approval' && focus.interventionKey, 'first', overlay);
      assert.equal(f.controller.handleSurface({ action: 'collapse' }).surface, 'approval');
      const collapsed = f.controller.handleSurface({ action: 'collapse' });
      assert.equal(collapsed.surface, 'idle', '逐个收起不会反复弹出第一项');
      assert.equal(collapsed.projection.pendingCount, 2);
      assert.equal(f.controller.handleSurface({ action: 'show_item', kind: 'approval', key: 'later' }).surface, 'approval');
    } finally { await f.cleanup(); }
  }
});
