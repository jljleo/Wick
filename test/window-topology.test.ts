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
  computeVoiceErrorHitRect,
  isInteractiveIslandSurface,
  resolveDisplayGeometry,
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
const PRIMARY_CANVAS: Rect = { x: 360, y: 0, width: 720, height: 560 };
const SECONDARY_CANVAS: Rect = { x: -1000, y: 0, width: 720, height: 560 };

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
  focusedTaskId: null, workbenchFocused: false, collapsedOfferIds: [], dismissedInterventionKey: null,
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
    x: -360,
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
    x: 361,
    y: 25,
    width: 720,
    height: 560,
  });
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
  assert.deepEqual(resolveDisplayGeometry(display, notch), {
    form: 'notch',
    displayId: 7,
    notchWidth: 188,
    notchHeight: 38,
    safeAreaTop: 38,
    canvasWidth: 720,
    canvasHeight: 560,
  });
  assert.deepEqual(resolveDisplayGeometry(display, null), {
    form: 'pill',
    displayId: 7,
    notchWidth: 0,
    notchHeight: 0,
    safeAreaTop: 0,
    canvasWidth: 720,
    canvasHeight: 560,
  });
  assert.equal(resolveDisplayGeometry(display, { ...notch, hasNotch: false, notchRect: null }).form, 'pill');
  assert.equal(resolveDisplayGeometry({ ...display, id: 8 }, notch).form, 'pill');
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

async function fixture(initialDisplays: DisplayDescriptor[] = [PRIMARY_DISPLAY]) {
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

test('fixed transparent canvas anchors the physical top edge and live mode switches never move it', async () => {
  const f = await fixture();
  try {
    assert.deepEqual(f.controller.getInitialCompanionBounds(), PRIMARY_CANVAS);
    assert.deepEqual(f.controller.getInitialMainBounds(), { x: 110, y: 73, width: 1220, height: 780 });
    const initial = f.controller.getState();
    assert.equal(initial.surface, 'idle');
    assert.deepEqual(initial.displayGeometry, {
      form: 'pill', displayId: 1, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 720, canvasHeight: 560,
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

test('helper displays update notch geometry, status and drag wake zones without moving the canvas', async () => {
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
    assert.deepEqual(f.controller.getState().displayGeometry, {
      form: 'notch', displayId: 1, notchWidth: 188, notchHeight: 38, safeAreaTop: 38, canvasWidth: 720, canvasHeight: 560,
    });
    assert.equal(f.controller.setHelperStatus('ready').helperStatus, 'ready');
    assert.deepEqual(f.controller.getDragWakeZones(), [
      { displayId: 1, rect: { x: 360, y: 0, width: 720, height: 48 } },
    ]);
    assert.deepEqual(f.panel.getBounds(), PRIMARY_CANVAS);
    assert.equal(f.setBoundsCalls.length, 1);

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

    f.controller.setHelperDisplays([external]);
    assert.equal(f.controller.getState().displayGeometry.form, 'pill');
    assert.deepEqual(f.controller.getDragWakeZones(), [
      { displayId: 2, rect: { x: -1000, y: 0, width: 720, height: 48 } },
    ]);
    assert.deepEqual(f.panel.getBounds(), PRIMARY_CANVAS);
    assert.equal(f.setBoundsCalls.length, 1);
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
      form: 'pill', displayId: 1, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 720, canvasHeight: 560,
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

test('desktop control banner owns the island in stealth and lifts click-through until it clears', async () => {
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
    f.controller.setDesktopControl(null);
    assert.equal(f.controller.getState().desktopControl, null);
    assert.equal(f.panel.isVisible(), false);
    assert.equal(f.ignoreCalls.at(-1)?.ignore, true);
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
        form: 'pill', displayId: 1, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 720, canvasHeight: 560,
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
    f.controller.setHelperDisplays([{
      displayId: 1,
      bounds: PRIMARY_DISPLAY.bounds,
      safeAreaTop: 38,
      hasNotch: true,
      notchRect: { x: 626, y: 0, width: 188, height: 38 },
      auxiliaryTopLeft: { x: 0, y: 0, width: 626, height: 38 },
      auxiliaryTopRight: { x: 814, y: 0, width: 626, height: 38 },
    }]);
    f.controller.setHelperStatus('ready');
    f.controller.setDragState({ active: true, hasFiles: true, inWakeZone: true, displayId: 1 });
    assert.equal(f.controller.getState().surface, 'drop_zone');
    assert.equal(f.ignoreCalls.at(-1)?.ignore, false);

    const degraded = f.controller.setHelperStatus('degraded');
    assert.equal(degraded.surface, 'idle');
    assert.equal(degraded.displayGeometry.form, 'notch');
    assert.equal(degraded.displayGeometry.notchWidth, 188);
    assert.deepEqual(f.ignoreCalls.at(-1), { ignore: true, options: { forward: true } });

    const resized = { ...PRIMARY_DISPLAY, bounds: { x: 0, y: 0, width: 1280, height: 800 } };
    f.setDisplays([resized]);
    const changed = f.controller.handleDisplayChange();
    assert.equal(changed.displayGeometry.form, 'pill');
    assert.deepEqual(f.controller.getDragWakeZones(), []);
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
    f.controller.setIslandContent({ tasks: [task(taskA), task(taskB)], activeOffers: [offer(offerId, taskB)] });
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

test('computeVoiceErrorHitRect matches notch, pill, and narrow display bounds', () => {
  const notchRect = computeVoiceErrorHitRect(
    { x: 396, y: 0, width: 720, height: 560 },
    { form: 'notch', displayId: 1, notchWidth: 188, notchHeight: 38, safeAreaTop: 38, canvasWidth: 720, canvasHeight: 560 },
  );
  assert.deepEqual(notchRect, { x: 504, y: 0, width: 504, height: 88 });

  const pillRect = computeVoiceErrorHitRect(
    { x: 360, y: 0, width: 720, height: 560 },
    { form: 'pill', displayId: 2, notchWidth: 0, notchHeight: 0, safeAreaTop: 0, canvasWidth: 720, canvasHeight: 560 },
  );
  assert.deepEqual(pillRect, { x: 486, y: 0, width: 468, height: 58 });

  const narrowRect = computeVoiceErrorHitRect(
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
