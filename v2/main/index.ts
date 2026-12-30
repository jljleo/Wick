import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, net, Notification, screen, shell, systemPreferences } from 'electron';
import { join } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { MacosHelperSupervisor } from '../../src/electron/macos-helper.ts';
import { resolveIslandLayout } from '../../src/electron/island-machine.ts';
import { installWake } from './wake.ts';
import { dragPanel } from './drag.ts';
import { privacyHandlers } from './privacy.ts';
import { finishOnQuit, modelEntry, smokeProfile } from './model-entry.ts';
import { createSettings } from './settings.ts';
import { observeRenewals, piScope } from '../pi/renewal.ts';
import { acceptsHit, type Layout } from '../core/island.ts';
import { createHome, type HomeHost } from './home-host.ts';
import { failureNotices } from './failure-notice.ts';
import { openHomeStore } from './home-store.ts';
import { homeProcess } from './home-process.ts';
import { homeIpc } from './home-ipc.ts';
import { createVoiceEngine } from './voice-engine.ts';
import { createOutput } from './audio.ts';
import { createSpeech } from './speech.ts';
import { playbackEscape } from './playback-escape.ts';

app.setName('Wick V2');
const smoke = process.argv.includes('--wick-v2-smoke');
const profile = smoke
  ? smokeProfile(app.getPath('temp'), process.env.WICK_V2_SMOKE_ID)
  : join(app.getPath('appData'), app.isPackaged ? 'Wick V2 Dev' : 'Wick V2 Preview');
mkdirSync(profile, { recursive: true, mode: 0o700 });
app.commandLine.appendSwitch('user-data-dir', profile);
app.setPath('userData', profile);
app.setPath('sessionData', profile);

// Pi also uses the global fetch for OAuth. Keep Chromium's system proxy, without browser cookies.
const originalFetch = globalThis.fetch;
const piFetch = observeRenewals((input, init) => net.fetch(input instanceof URL ? input.href : input, {
  ...init, cache: 'no-store', credentials: 'omit', redirect: 'error', bypassCustomProtocolHandlers: true,
}));

globalThis.fetch = (input, init) => piScope.getStore() ? piFetch(input, init) : originalFetch(input, init);

async function openIsland(launchId: unknown) {
  if (process.platform === 'darwin') app.setActivationPolicy('regular');
  let ready = false;
  let displayUpdated = false;
  let displays: Awaited<ReturnType<MacosHelperSupervisor['getDisplays']>> = [];
  const helper = new MacosHelperSupervisor({
    binaryPath: join(app.isPackaged ? process.resourcesPath : join(import.meta.dirname, '..'), 'native/wick-helper'),
    onDisplaysChanged: metrics => {
      displayUpdated = true;
      displays = metrics;
      if (ready && !win.isDestroyed()) position();
    },
  });
  const initialDisplays = helper.getDisplays().then(metrics => {
    if (!displayUpdated) displays = metrics;
  }).catch(() => {});
  let display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  let bounds = display.bounds;
  const win = new BrowserWindow({
    show: false, frame: false, transparent: true, hasShadow: false,
    backgroundColor: '#00000000', movable: false, resizable: false,
    enableLargerThanScreen: true, hiddenInMissionControl: true,
    fullscreenable: false, acceptFirstMouse: true, type: 'panel',
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true,
    },
  });
  win.setAlwaysOnTop(true, 'status');
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType: true });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
  win.webContents.session.setPermissionCheckHandler(() => false);
  win.setIgnoreMouseEvents(true, { forward: true });
  const privacy = privacyHandlers(win.webContents, systemPreferences, url => shell.openExternal(url), { cacheMs: 300 });
  const invalidatePrivacy = () => privacy.invalidate();
  app.on('browser-window-focus', invalidatePrivacy);
  const axSub = process.platform === 'darwin'
    ? systemPreferences.subscribeNotification('com.apple.accessibility.api', invalidatePrivacy)
    : undefined;
  ipcMain.handle('island:permissions', privacy.list);
  let home: HomeHost | undefined;
  let closing = false;
  const settings = createSettings(profile, status => {
    home?.modelChanged();
    if (ready && !win.isDestroyed()) win.webContents.send('island:model-status', status);
  }, getHome);
  const granted = (fresh = false) =>
    privacy.granted('accessibility', { fresh }) &&
    privacy.granted('screen', { fresh }) &&
    privacy.granted('microphone', { fresh });
  let changePending = false;
  function changed() {
    if (!ready || changePending || closing) return;
    changePending = true;
    queueMicrotask(() => {
      changePending = false;
      if (ready && !closing && !win.isDestroyed()) win.webContents.send('home:changed');
    });
  }
  const signedPackage = app.isPackaged && !smoke && existsSync(join(process.resourcesPath, '../_CodeSignature/CodeResources'));
  const notices = failureNotices(process.platform === 'darwin' ? Notification : undefined,
    revealIsland, signedPackage ? join(profile, 'failure-notifications') : undefined);
  const engine = createVoiceEngine();
  const output = createOutput(win.webContents, command => win.webContents.send('voice:out', command));
  const speech = createSpeech({
    allowed: () => ready && !!home && !win.isDestroyed() && granted(),
    preferences: () => home!.state().preferences,
    synthesize: engine.synthesize, play: output.play,
    changed: () => { syncEscape(); changed(); },
  });
  const updateEscape = playbackEscape(globalShortcut, () => {
    speech.stop();
    if (ready && !win.isDestroyed()) win.webContents.send('island:dismiss');
  }, unavailable => {
    if (ready && !win.isDestroyed()) win.webContents.send('island:escape-unavailable', unavailable);
  });
  function syncEscape() {
    updateEscape(speech.state().playback, BrowserWindow.getFocusedWindow() !== null);
  }
  app.on('browser-window-focus', syncEscape);
  app.on('browser-window-blur', syncEscape);
  ipcMain.on('voice:receipt', output.receipt);
  function getHome(): HomeHost | undefined {
    if (closing || win.isDestroyed()) return;
    if (home) return home;
    let store;
    try { store = openHomeStore(profile); }
    catch { return undefined; }
    home = createHome(store, {
      model: settings.model,
      open: events => homeProcess(profile, events),
      failed(runId) {
        if (closing || win.isDestroyed() || !granted()) return;
        if (ready) win.webContents.send('home:failure', { type: 'pulse', runId });
        notices.show(runId);
      },
      changed, accepted: speech.stop, published: speech.published, preference: speech.preference,
    });
    return home;
  }
  getHome();
  ipcMain.handle('home:run', homeIpc(
    win.webContents, getHome, granted, text => clipboard.writeText(text), speech,
    () => settings.model() ? undefined : settings.prepare(),
  ));
  const entry = modelEntry(win.webContents, settings);
  ipcMain.handle('island:models', entry.open);
  ipcMain.handle('island:model-status', entry.status);
  let homeSaveFailed = false;
  app.on('before-quit', finishOnQuit(async () => {
    closing = true;
    notices.close();
    speech.close();
    engine.close();
    const results = await Promise.allSettled([home?.shutdown(), settings.shutdown()]);
    homeSaveFailed = results[0].status === 'rejected' || !!results[0].value?.storageFailure;
    return { storageFailure: results.some(result => result.status === 'rejected' || result.value?.storageFailure) };
  }, async () => {
    await dialog.showMessageBox({
      type: 'warning', buttons: ['知道了，退出'], title: 'Wick V2',
      message: homeSaveFailed ? '部分对话或用量未能保存' : '部分模型设置未能保存',
      detail: '请检查磁盘空间和文件权限。重新打开后，请核对对话、默认模型和连接状态。',
    });
  }, () => app.quit()));
  const guide = dragPanel(win, privacy.granted);
  ipcMain.handle('island:settings', async (event, ...args) => {
    const pane = await privacy.open(event, ...args);
    if (pane) await guide.show(pane.id, pane.restricted);
  });
  ipcMain.on('island:hit', (event, ...args) => {
    if (!acceptsHit(event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame, args)) return;
    win.setIgnoreMouseEvents(!args[0], args[0] ? undefined : { forward: true });
  });

  ipcMain.on('island:release', (event, ...args) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || args.length) return;
    if (!win.isFocused()) return;
    win.blur();
  });

  let lastX = NaN, lastY = NaN;
  function position() {
    if (win.isDestroyed()) return;
    display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
    const layout = resolveIslandLayout(display, displays.find(d => d.displayId === display.id));
    const { form, notchWidth, notchHeight, safeAreaTop } = layout.geometry;
    const notch = form === 'notch';
    const value: Layout = { notch, width: notch ? notchWidth : 88, height: notch ? Math.max(notchHeight, safeAreaTop) : 28 };
    win.setBounds(layout.bounds);
    bounds = win.getBounds();
    lastX = NaN;
    win.webContents.send('island:layout', value);
  }
  win.on('move', () => {
    bounds = win.getBounds();
    lastX = NaN;
  });
  let wasInside = false;
  function sample() {
    if (!ready) return;
    const cursor = screen.getCursorScreenPoint();
    if (cursor.x === lastX && cursor.y === lastY) return;
    if (!win.isFocused() && screen.getDisplayNearestPoint(cursor).id !== display.id) position();
    lastX = cursor.x;
    lastY = cursor.y;
    const x = lastX - bounds.x, y = lastY - bounds.y;
    const inside = x >= 0 && x < bounds.width && y >= 0 && y < bounds.height;
    if (inside || wasInside) win.webContents.send('island:pointer', inside ? { x, y } : null);
    wasInside = inside;
  }
  let pendingWake = false;
  let pendingFailure: string | undefined;
  function revealIsland(runId?: string) {
    if (closing || win.isDestroyed()) return;
    if (!ready) {
      pendingWake = true;
      if (runId) pendingFailure = runId;
      return;
    }
    position();
    sample();
    win.show();
    guide.revealIsland();
    if (runId && granted()) win.webContents.send('home:failure', { type: 'reveal', runId });
  }
  if (process.platform === 'darwin') win.once('closed', installWake(() => {
    if (!settings.reveal()) revealIsland();
  }));
  win.webContents.on('did-start-loading', () => { ready = false; speech.surface('locked'); });
  win.webContents.on('did-finish-load', async () => {
    await initialDisplays;
    if (closing || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(true, { forward: true });
    ready = true;
    if (pendingWake) {
      pendingWake = false;
      revealIsland(pendingFailure);
      pendingFailure = undefined;
      return;
    }
    position();
    sample();
    win.showInactive();
  });
  win.on('blur', () => { lastX = NaN; });
  win.webContents.on('render-process-gone', () => win.destroy());
  screen.on('display-metrics-changed', position);
  screen.on('display-removed', position);
  let lastMotion = performance.now();
  let timer: ReturnType<typeof setTimeout>;
  function poll() {
    const x = lastX, y = lastY;
    sample();
    if (x !== lastX || y !== lastY) lastMotion = performance.now();
    timer = setTimeout(poll, performance.now() - lastMotion > 1000 ? 80 : 20);
  }
  poll();
  win.on('closed', () => {
    ready = false;
    notices.close();
    speech.close();
    engine.close();
    ipcMain.off('voice:receipt', output.receipt);
    app.off('browser-window-focus', syncEscape);
    app.off('browser-window-blur', syncEscape);
    app.off('browser-window-focus', invalidatePrivacy);
    if (axSub !== undefined) systemPreferences.unsubscribeNotification(axSub);
    clearTimeout(timer);
    screen.off('display-metrics-changed', position);
    screen.off('display-removed', position);
    void helper.shutdown();
  });
  void notices.restore(launchId);
  void settings.warm();
  await win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('window-all-closed', () => app.quit());
  let launchId: unknown;
  app.once('ready', (_event, info) => { launchId = info?.identifier; });
  app.whenReady().then(() => openIsland(launchId)).catch(error => {
    console.error(error);
    app.quit();
  });
}
