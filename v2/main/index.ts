import { app, BrowserWindow, ipcMain, screen, shell, systemPreferences } from 'electron';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { MacosHelperSupervisor } from '../../src/electron/macos-helper.ts';
import { resolveIslandLayout } from '../../src/electron/island-machine.ts';
import { dragPanel } from './drag.ts';
import { privacyHandlers } from './privacy.ts';
import { acceptsHit, type Layout } from '../core/island.ts';

app.setName('Wick V2');
const profile = process.argv.includes('--wick-v2-smoke')
  ? mkdtempSync(join(app.getPath('temp'), 'wick-v2-smoke-'))
  : join(app.getPath('appData'), app.isPackaged ? 'Wick V2 Dev' : 'Wick V2 Preview');
mkdirSync(profile, { recursive: true, mode: 0o700 });
app.commandLine.appendSwitch('user-data-dir', profile);
app.setPath('userData', profile);
app.setPath('sessionData', profile);

async function openIsland() {
  if (process.platform === 'darwin') app.setActivationPolicy('accessory');
  let ready = false;
  const helper = new MacosHelperSupervisor({
    binaryPath: join(app.isPackaged ? process.resourcesPath : join(import.meta.dirname, '..'), 'native/wick-helper'),
    onDisplaysChanged: metrics => { if (ready) { displays = metrics; position(); } },
  });
  let displays = await helper.getDisplays().catch(() => []);
  let display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  let bounds = display.bounds;
  const win = new BrowserWindow({
    show: false, frame: false, transparent: true, hasShadow: false,
    backgroundColor: '#00000000', movable: false, resizable: false,
    enableLargerThanScreen: true, hiddenInMissionControl: true, skipTaskbar: true,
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
  const privacy = privacyHandlers(win.webContents, systemPreferences, url => shell.openExternal(url));
  ipcMain.handle('island:permissions', privacy.list);
  const showGuide = dragPanel(win, privacy.granted);
  ipcMain.handle('island:settings', async (event, ...args) => {
    const id = await privacy.open(event, ...args);
    if (id) await showGuide(id);
  });
  ipcMain.on('island:hit', (event, ...args) => {
    if (!acceptsHit(event.sender === win.webContents && event.senderFrame === win.webContents.mainFrame, args)) return;
    win.setIgnoreMouseEvents(!args[0], args[0] ? undefined : { forward: true });
  });

  ipcMain.on('island:release', (event, ...args) => {
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame || args.length) return;
    if (!win.isFocused()) return;
    win.blur();
    if (process.platform === 'darwin') {
      app.hide();
      win.showInactive();
    }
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
  win.webContents.on('did-finish-load', () => {
    win.setIgnoreMouseEvents(true, { forward: true });
    ready = true;
    position();
    sample();
    win.showInactive();
  });
  win.on('blur', () => { lastX = NaN; });
  win.webContents.on('render-process-gone', () => win.destroy());
  screen.on('display-metrics-changed', position);
  screen.on('display-removed', position);
  const timer = setInterval(sample, 20);
  win.on('closed', () => {
    ready = false;
    clearInterval(timer);
    screen.off('display-metrics-changed', position);
    screen.off('display-removed', position);
    void helper.shutdown();
  });
  await win.loadFile(join(import.meta.dirname, '../renderer/index.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(openIsland).catch(error => {
    console.error(error);
    app.quit();
  });
}
