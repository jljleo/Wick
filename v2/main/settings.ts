import { app, BrowserWindow, ipcMain, nativeTheme, shell } from 'electron';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { ModelStatus } from '../core/model.ts';
import type { ModelHost } from './model-host.ts';
import type { HomeHost } from './home-host.ts';
import { readModelStatus } from '../pi/model-status.ts';
import { settingsSession, type ShortcutHooks } from './settings-ipc.ts';

export function createSettings(
  profile: string, status: (value: ModelStatus) => void, home: () => HomeHost | undefined, hooks?: ShortcutHooks,
) {
  let window: BrowserWindow | undefined;
  const page = join(import.meta.dirname, '../renderer/settings.html');
  const trusted = pathToFileURL(page).href;
  const owner = () => window?.webContents.getURL() === trusted ? window.webContents : undefined;
  const loadHost = () => import('./model-host.ts');
  let preload: Promise<typeof import('./model-host.ts') | undefined> | undefined;
  let requested = false;

  async function warm() {
    if (preload || requested || window || session.closing) return;
    preload = loadHost().catch(() => undefined);
    await preload;
  }

  const session = settingsSession<ModelHost>({
    owner, status, home, hooks,
    focused: () => window?.isFocused() === true,
    readStatus: () => readModelStatus(profile),
    send: view => owner()?.send('settings:view', view),
    quit: () => app.quit(),
    async provide(changed) {
      requested = true;
      const { createModelHost } = (preload && await preload) ?? await loadHost();
      return createModelHost(profile, {
        changed, openExternal: async url => {
          if (session.closing) throw new Error('closing');
          if (!owner()) throw new Error('stale');
          await shell.openExternal(url);
        },
      });
    },
  });
  ipcMain.handle('settings:run', session.handle);

  function reveal() {
    if (!window || window.isDestroyed() || session.closing) return false;
    if (window.isMinimized()) window.restore();
    window.show();
    window.focus();
    return true;
  }

  async function open() {
    if (session.closing) return false;
    if (reveal()) {
      if (session.current()?.snapshot().status !== 'ready') owner()?.send('settings:show-model');
      return true;
    }
    const win = new BrowserWindow({
      width: 900, height: 640, minWidth: 420, minHeight: 460, show: false, fullscreenable: false,
      title: 'Wick · 设置', titleBarStyle: 'hiddenInset',
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#fafafa',
      webPreferences: {
        preload: join(import.meta.dirname, '../preload/settings.cjs'),
        sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, spellcheck: false,
      },
    });
    window = win;
    const wc = win.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', event => event.preventDefault());
    wc.on('will-frame-navigate', event => event.preventDefault());
    win.on('blur', session.stopRecording);
    win.on('hide', session.stopRecording);
    wc.on('did-start-navigation', event => {
      if (event.isMainFrame) session.stopRecording();
      if (event.isMainFrame && event.url !== trusted) wc.stop();
    });
    wc.on('did-navigate', (_, url) => {
      if (url !== trusted) win.destroy();
    });
    wc.on('will-attach-webview', event => event.preventDefault());
    wc.on('render-process-gone', () => win.destroy());
    win.on('closed', () => {
      window = undefined;
      session.release();
    });
    try {
      await win.loadFile(page);
      if (win.isDestroyed() || session.closing) return false;
      win.show();
      win.focus();
      return true;
    } catch {
      if (!win.isDestroyed()) win.destroy();
      return false;
    }
  }

  return { open, reveal, warm, status: session.status, prepare: session.prepare, shutdown: session.shutdown, model: session.current };
}
