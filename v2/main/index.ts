import { app, BrowserWindow, clipboard, dialog, globalShortcut, ipcMain, net, Notification, powerMonitor, screen, shell, systemPreferences } from 'electron';
import { execFile, spawn } from 'node:child_process';
import { voiceBinding } from '../core/voice-shortcut.ts';
import { createVoiceCombo } from './voice-combo.ts';
import { join } from 'node:path';
import { existsSync, mkdirSync } from 'node:fs';
import { MacosHelperSupervisor } from '../../src/electron/macos-helper.ts';
import { resolveIslandLayout } from '../../src/electron/island-machine.ts';
import { installWake } from './wake.ts';
import { dragPanel } from './drag.ts';
import { privacyHandlers, screenPreflight } from './privacy.ts';
import { finishOnQuit, modelEntry, smokeProfile } from './model-entry.ts';
import { createSettings } from './settings.ts';
import { observeRenewals, piScope } from '../pi/renewal.ts';
import { acceptsHit, type Layout } from '../core/island.ts';
import { createHome, type HomeHost } from './home-host.ts';
import { failureNotices } from './failure-notice.ts';
import { openHomeStore } from './home-store.ts';
import { homeProcess } from './home-process.ts';
import { homeIpc } from './home-ipc.ts';
import { captureScreen, logHelperFailure } from './voice-window.ts';
import { createVoiceInput } from './voice-input.ts';
import { createVoiceEngine } from './voice-engine.ts';
import { createOutput } from './audio.ts';
import { createSpeech } from './speech.ts';
import { globalEscape } from './playback-escape.ts';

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
    logger: logHelperFailure,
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
  let home: HomeHost | undefined;
  const voiceExecutable = join(process.resourcesPath, 'native/wick-voice');
  const privacy = privacyHandlers(win.webContents, systemPreferences, url => shell.openExternal(url), {
    cacheMs: 300, onDenied: () => home?.clearScenes(),
    preflightScreen: app.isPackaged ? () => screenPreflight(voiceExecutable) : undefined,
  });
  const invalidatePrivacy = () => privacy.invalidate();
  app.on('browser-window-focus', invalidatePrivacy);
  const axSub = process.platform === 'darwin'
    ? systemPreferences.subscribeNotification('com.apple.accessibility.api', () => {
      invalidatePrivacy();
      privacy.granted('accessibility', { fresh: true });
    })
    : undefined;
  ipcMain.handle('island:permissions', privacy.list);
  let closing = false;
  const combo = app.isPackaged && !smoke ? createVoiceCombo(globalShortcut, args =>
    spawn(voiceExecutable, args, {
      stdio: ['pipe', 'pipe', 'ignore'], timeout: args[0] === '--watch-voice-key' ? 65_000 : 0,
    })) : undefined;
  let recordingShortcut = false;
  let savedShortcut = false;
  const settings = createSettings(profile, status => {
    home?.modelChanged();
    input?.modelChanged(status);
    if (ready && !win.isDestroyed()) win.webContents.send('island:model-status', status);
  }, getHome, {
    recording(active) {
      recordingShortcut = active;
      if (active) savedShortcut = false;
      if (suspended || (!active && !savedShortcut)) combo?.reset();
      input?.surface(suspended || recordingShortcut);
    },
    available(value) {
      const binding = voiceBinding(value);
      return !!binding && (!combo || combo.reserve(binding));
    },
    changed() {
      if (recordingShortcut) savedShortcut = true;
      else input?.shortcutChanged();
    },
  });
  const granted = (fresh = false, freshScreen = fresh) =>
    privacy.granted('accessibility', { fresh }) &&
    privacy.granted('screen', { fresh: freshScreen }) &&
    privacy.granted('microphone', { fresh });
  let changePending = false;
  function changed() {
    syncEscape();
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
    allowed: () => ready && !!home && !win.isDestroyed() && !dictating() && granted(),
    preferences: () => home!.state().preferences,
    synthesize: engine.synthesize, play: output.play,
    changed,
  });
  // Only the signed application bundle carries the speech recognition purpose string.
  const input = combo ? createVoiceInput(helper, {
    home: () => home, model: settings.model, status: settings.status, prepare: settings.prepare,
    allowed: freshScreen => ready && !closing && !win.isDestroyed() && granted(true, freshScreen),
    combo,
    held: code => new Promise(resolve => {
      execFile(voiceExecutable, ['--check-voice-key', String(code)],
        { timeout: 1500 }, error => resolve(!error));
    }),
    interrupt: speech.stop, changed,
  }) : undefined;
  function dictating(): boolean {
    return input?.active() ?? false;
  }
  let locked = true;
  let asleep = false;
  let screenLocked = false;
  let suspended = true;
  function syncInput(freshScreen = true) {
    suspended = locked || screenLocked || asleep || !ready || !granted(true, freshScreen);
    if (suspended) home?.clearScenes();
    input?.surface(suspended || recordingShortcut);
    syncEscape();
  }
  const suspend = () => { asleep = true; syncInput(); };
  const resume = () => { asleep = false; syncInput(); };
  const lock = () => { screenLocked = true; syncInput(); };
  const unlock = () => { screenLocked = false; syncInput(); };
  powerMonitor.on('suspend', suspend);
  powerMonitor.on('resume', resume);
  powerMonitor.on('lock-screen', lock);
  powerMonitor.on('unlock-screen', unlock);
  const updateEscape = globalEscape(globalShortcut, target => {
    if (BrowserWindow.getFocusedWindow() || closing || !ready) return;
    if (target.kind === 'dictation') return input?.cancel(target.id);
    if (target.kind === 'playback') return speech.stop(target.id);
    if (!granted(true)) { syncInput(); return; }
    try { home?.stop(target.id); }
    catch { changed(); }
  }, unavailable => {
    if (ready && !closing && !win.isDestroyed()) win.webContents.send('island:escape-unavailable', unavailable);
  });
  function syncEscape() {
    const available = ready && !closing && !suspended && !win.isDestroyed();
    updateEscape(available ? {
      dictation: input?.state(), speech: speech.state(), running: home?.running ?? null,
    } : undefined, !!BrowserWindow.getFocusedWindow());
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
      windows: app.isPackaged && !smoke ? {
        allowed: freshScreen => ready && !locked && !screenLocked && !asleep && !closing &&
          !win.isDestroyed() && granted(true, freshScreen),
        capture: valid => captureScreen(helper, valid, () => screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).bounds),
      } : undefined,
      open: events => homeProcess(profile, events),
      failed(runId) {
        if (closing || win.isDestroyed() || !granted()) return;
        if (ready) win.webContents.send('home:failure', { type: 'pulse', runId });
        notices.show(runId);
      },
      changed, accepted: speech.stop, published: speech.published,
      preference(key, value) {
        if (key === 'inputCaptions') input?.captionsChanged(value);
        else speech.preference(key, value);
      },
    });
    return home;
  }
  getHome();
  ipcMain.handle('home:run', homeIpc(
    win.webContents, getHome, granted, text => clipboard.writeText(text), speech,
    () => settings.model() ? undefined : settings.prepare(),
    {
      state: () => input?.state() ?? null,
      cancel: id => input?.cancel(id),
      surface(value) { locked = value; syncInput(false); },
    },
  ));
  const entry = modelEntry(win.webContents, settings);
  ipcMain.handle('island:models', entry.open);
  ipcMain.handle('island:model-status', entry.status);
  let homeSaveFailed = false;
  app.on('before-quit', finishOnQuit(async () => {
    closing = true;
    syncEscape();
    input?.close();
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
  win.webContents.on('did-start-loading', () => { ready = false; locked = true; syncInput(); speech.surface('locked'); });
  win.webContents.on('did-finish-load', async () => {
    await initialDisplays;
    if (closing || win.isDestroyed()) return;
    win.setIgnoreMouseEvents(true, { forward: true });
    ready = true;
    syncInput();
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
    syncEscape();
    home?.clearScenes();
    input?.close();
    notices.close();
    speech.close();
    engine.close();
    powerMonitor.off('suspend', suspend);
    powerMonitor.off('resume', resume);
    powerMonitor.off('lock-screen', lock);
    powerMonitor.off('unlock-screen', unlock);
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
