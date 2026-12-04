import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  protocol,
  screen,
  shell,
  Tray,
  utilityProcess,
} from 'electron';
import type { IpcMainInvokeEvent } from 'electron';
import { createHostApp } from './host-app.ts';
import type { HostChildProcess, HostOs } from './host-app.ts';

// The only Electron-aware module: it maps OS primitives onto the host composition seam
// and hands startup over to `createHostApp`.
const os: HostOs = {
  platform: process.platform,
  app: {
    get isPackaged() { return app.isPackaged; },
    setName: name => app.setName(name),
    getPath: name => app.getPath(name as Parameters<typeof app.getPath>[0]),
    setPath: (name, value) => app.setPath(name as Parameters<typeof app.setPath>[0], value),
    getAppPath: () => app.getAppPath(),
    requestSingleInstanceLock: () => app.requestSingleInstanceLock(),
    whenReady: () => app.whenReady(),
    quit: () => app.quit(),
    on: (event, listener) => app.on(event as never, listener),
    removeListener: (event, listener) => app.removeListener(event as never, listener),
  },
  protocol: {
    registerSchemesAsPrivileged: schemes => protocol.registerSchemesAsPrivileged(schemes as never[]),
    handle: (schemeName, handler) => protocol.handle(schemeName, handler as never),
  },
  createWindow: options => new BrowserWindow(options as ConstructorParameters<typeof BrowserWindow>[0]) as never,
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
  screen: {
    on: (event, listener) => { screen.on(event as never, listener); },
    removeListener: (event, listener) => { screen.removeListener(event as never, listener); },
    getPrimaryDisplay: () => screen.getPrimaryDisplay(),
    getDisplayMatching: bounds => screen.getDisplayMatching(bounds),
    getCursorScreenPoint: () => screen.getCursorScreenPoint(),
    getDisplayNearestPoint: point => screen.getDisplayNearestPoint(point),
  },
  shell: {
    openExternal: url => shell.openExternal(url),
    openPath: path => shell.openPath(path),
    showItemInFolder: path => { shell.showItemInFolder(path); },
  },
  forkUtilityProcess: ({ entry, args, env, serviceName }) => {
    const child = utilityProcess.fork(new URL(`./${entry}`, import.meta.url).pathname, args, { stdio: 'pipe', serviceName, env });
    return child as unknown as HostChildProcess;
  },
};

const host = createHostApp(os);
void host.start().catch(error => host.app.startFailure(error));

export { createHostApp } from './host-app.ts';
export { collectUnreadDeliveryIds, shouldShowDelivery, deliveryKeys, createDeliveryObserver } from './delivery-observer.ts';
