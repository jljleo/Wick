import {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  screen as electronScreen,
  shell,
  systemPreferences,
  Tray,
  utilityProcess,
} from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { isAbsolute } from 'node:path';
import { createHostApp } from './host-app.ts';
import type { HostChildProcess, HostOs } from './host-app.ts';
import type { MacosHelperChildProcess } from './macos-helper.ts';
import type { ScreenPermissionStatus, ScreenOsPort } from '../screen/screen-contract.ts';
import {
  createScreenPermissionProbe,
  createVoicePermissionProbe,
  showNativeOpenDialog,
} from './host-permissions.ts';

// Electron creates GPU/utility children before HostApp.start() can call app.setPath.
// Pass the isolated profile to Electron at module load so every child inherits it.
const isolatedUserDataDir = process.env.WICK_USER_DATA_DIR;
if (isolatedUserDataDir && isAbsolute(isolatedUserDataDir)) {
  app.commandLine?.appendSwitch('user-data-dir', isolatedUserDataDir);
  app.setPath('userData', isolatedUserDataDir);
}

async function triggerMacScreenRegistration(): Promise<void> {
  if (process.platform !== 'darwin') return;
  await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1, height: 1 },
    fetchWindowIcons: false,
  }).catch(() => []);
}

const permissionPort = {
  platform: process.platform,
  getScreenAccessStatus: () => systemPreferences.getMediaAccessStatus('screen') as ScreenPermissionStatus,
  requestMicrophoneAccess: () => systemPreferences.askForMediaAccess('microphone'),
  triggerScreenRegistration: triggerMacScreenRegistration,
  openExternal: (url: string) => shell.openExternal(url),
};
const screenPermissions = createScreenPermissionProbe(permissionPort);
const voicePermissions = createVoicePermissionProbe(permissionPort);

function concealOwnWindows(): () => void {
  const visible = [...ownWindows].filter(window => !window.isDestroyed() && window.isVisible());
  if (process.platform === 'darwin' || process.platform === 'win32') {
    // Use opacity instead of hide/showInactive so a background workbench window never pops above other apps.
    const entries = visible
      .map(window => ({ window, opacity: window.getOpacity() }))
      .filter(entry => entry.opacity > 0);
    for (const entry of entries) entry.window.setOpacity(0);
    return () => {
      for (const entry of entries) {
        if (!entry.window.isDestroyed()) entry.window.setOpacity(entry.opacity);
      }
    };
  }
  for (const window of visible) window.hide();
  return () => {
    for (const window of visible) {
      if (!window.isDestroyed()) window.showInactive();
    }
  };
}

const ownWindows = new Set<BrowserWindow>();
const ownWindowIds = new Set<string>();
const refreshOwnWindowIds = () => {
  ownWindowIds.clear();
  for (const window of ownWindows) {
    if (!window.isDestroyed()) ownWindowIds.add(window.getMediaSourceId());
  }
};

const screenPort: ScreenOsPort = {
  getPermissionStatus: () => screenPermissions.getPermissionStatus(),
  openPermissionSettings: () => screenPermissions.openPermissionSettings(),
  listWindows: async () => {
    await screenPermissions.assertPermission();
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 320, height: 180 },
      fetchWindowIcons: false,
    });
    return sources
      .filter(source => !ownWindowIds.has(source.id) && !/^(Wick|WALLA|GoalLead)$/i.test(source.name))
      .map(source => ({
        id: source.id,
        name: source.name || '未命名窗口',
        thumbnailDataUrl: source.thumbnail.toDataURL(),
      }));
  },
  captureCursorDisplay: async () => {
    await screenPermissions.assertPermission();
    const restoreWindows = concealOwnWindows();
    try {
      await new Promise(resolve => setTimeout(resolve, 150));
      const display = electronScreen.getDisplayNearestPoint(electronScreen.getCursorScreenPoint());
      const sources = await desktopCapturer.getSources({
        types: ['screen'],
        thumbnailSize: {
          width: Math.max(1, Math.round(display.size.width * display.scaleFactor)),
          height: Math.max(1, Math.round(display.size.height * display.scaleFactor)),
        },
        fetchWindowIcons: false,
      });
      const source = sources.find(item => item.display_id === String(display.id));
      if (!source) throw new Error('没有找到光标所在屏幕。');
      return { label: '光标所在屏幕', png: source.thumbnail.toPNG() };
    } finally {
      restoreWindows();
    }
  },
  captureWindow: async sourceId => {
    await screenPermissions.assertPermission();
    const sources = await desktopCapturer.getSources({
      types: ['window'],
      thumbnailSize: { width: 3840, height: 2160 },
      fetchWindowIcons: false,
    });
    const source = sources.find(item => item.id === sourceId);
    if (!source || ownWindowIds.has(source.id)) throw new Error('指定窗口已关闭或不可捕获。');
    return { label: source.name || '指定窗口', png: source.thumbnail.toPNG() };
  },
  createThumbnail: (bytes) => {
    const image = nativeImage.createFromBuffer(bytes);
    if (image.isEmpty()) return null;
    const { width, height } = image.getSize();
    if (width <= 256 && height <= 256) return null;
    const scale = 256 / Math.max(width, height);
    const resized = image.resize({
      width: Math.max(1, Math.round(width * scale)),
      height: Math.max(1, Math.round(height * scale)),
      quality: 'good',
    });
    return { bytes: resized.toJPEG(80), mimeType: 'image/jpeg' };
  },
};

// The only Electron-aware module: it maps OS primitives onto the host composition seam
// and hands startup over to `createHostApp`.
const os: HostOs = {
  systemTheme: {
    isDark: () => nativeTheme.shouldUseDarkColors,
    subscribe(listener) {
      nativeTheme.on('updated', listener);
      return () => nativeTheme.removeListener('updated', listener);
    },
  },
  platform: process.platform,
  app: {
    get isPackaged() { return app.isPackaged; },
    setName: name => app.setName(name),
    getPath: name => app.getPath(name as Parameters<typeof app.getPath>[0]),
    setPath: (name, value) => app.setPath(name as Parameters<typeof app.setPath>[0], value),
    getAppPath: () => app.getAppPath(),
    resourcesPath: process.resourcesPath,
    requestSingleInstanceLock: () => app.requestSingleInstanceLock(),
    whenReady: () => app.whenReady(),
    quit: () => app.quit(),
    relaunch: () => app.relaunch(),
    on: (event, listener) => app.on(event as never, listener),
    removeListener: (event, listener) => app.removeListener(event as never, listener),
  },
  protocol: {
    registerSchemesAsPrivileged: schemes => protocol.registerSchemesAsPrivileged(schemes as never[]),
    handle: (schemeName, handler) => protocol.handle(schemeName, handler as never),
  },
  createWindow: options => {
    const window = new BrowserWindow(options as ConstructorParameters<typeof BrowserWindow>[0]);
    ownWindows.add(window);
    window.once('closed', () => {
      ownWindows.delete(window);
      refreshOwnWindowIds();
    });
    refreshOwnWindowIds();
    return window as never;
  },
  createTray: icon => new Tray(icon as never) as never,
  nativeImage: {
    createFromBitmap: (buffer, size) => nativeImage.createFromBitmap(buffer, size),
  },
  menu: {
    build: template => Menu.buildFromTemplate(template as never) as never,
    setApplicationMenu: menu => { Menu.setApplicationMenu?.(menu as never); },
  },
  dialog: { showErrorBox: (title, message) => { dialog.showErrorBox(title, message); } },
  globalShortcut: {
    register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
    unregister: accelerator => { globalShortcut.unregister(accelerator); },
  },
  ipcMain: {
    handle: (channel, handler) => { ipcMain.handle(channel, handler as (event: IpcMainInvokeEvent, raw: unknown) => Promise<never>); },
    removeHandler: channel => { ipcMain.removeHandler(channel); },
  },
  display: {
    on: (event, listener) => { electronScreen.on(event as never, listener); },
    removeListener: (event, listener) => { electronScreen.removeListener(event as never, listener); },
    getPrimaryDisplay: () => electronScreen.getPrimaryDisplay(),
    getDisplayMatching: bounds => electronScreen.getDisplayMatching(bounds),
    getCursorScreenPoint: () => electronScreen.getCursorScreenPoint(),
    getDisplayNearestPoint: point => electronScreen.getDisplayNearestPoint(point),
    getAllDisplays: () => electronScreen.getAllDisplays(),
  },
  screen: screenPort,
  powerMonitor: {
    getSystemIdleTime: () => powerMonitor.getSystemIdleTime(),
    getSystemIdleState: threshold => powerMonitor.getSystemIdleState(threshold),
    isOnBatteryPower: () => powerMonitor.isOnBatteryPower(),
    on: (event, listener) => { powerMonitor.on(event as never, listener); },
    removeListener: (event, listener) => { powerMonitor.removeListener(event as never, listener); },
  },
  fetchFn: (url, init) => net.fetch(url, init),
  voicePermission: {
    requestMicrophonePermission: () => voicePermissions.requestMicrophonePermission(),
    openPermissionSettings: kind => voicePermissions.openPermissionSettings(kind),
  },
  shell: {
    openExternal: url => shell.openExternal(url),
    openPath: path => shell.openPath(path),
    showItemInFolder: path => { shell.showItemInFolder(path); },
  },
  trashItem: path => shell.trashItem(path),
  showMaterialSaveDialog: async parent => {
    const result = await dialog.showSaveDialog(parent as unknown as BrowserWindow, {
      title: '另存 Wick 草稿', defaultPath: 'Wick 草稿.md',
      filters: [{ name: '文字草稿', extensions: ['md', 'txt'] }],
    });
    return result.canceled ? undefined : result.filePath;
  },
  showOpenDialog: options => showNativeOpenDialog(
    { showOpenDialog: dialogOptions => dialog.showOpenDialog(dialogOptions) },
    options,
  ),
  safeStorage: {
    isEncryptionAvailable: () => safeStorage.isEncryptionAvailable(),
    encryptString: plain => safeStorage.encryptString(plain),
    decryptString: encrypted => safeStorage.decryptString(encrypted),
  },
  forkUtilityProcess: ({ entry, args, env, serviceName }) => {
    const child = utilityProcess.fork(fileURLToPath(new URL(`./${entry}`, import.meta.url)), args, { stdio: 'pipe', serviceName, env });
    return child as unknown as HostChildProcess;
  },
  spawnNativeHelper: binaryPath =>
    spawn(binaryPath, [], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }) as unknown as MacosHelperChildProcess,
};

const host = createHostApp(os);
void host.start().catch(error => host.app.startFailure(error));

export { createHostApp } from './host-app.ts';
