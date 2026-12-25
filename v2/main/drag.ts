import { app, BrowserWindow, nativeImage, screen, shell } from 'electron';
import { createInterface } from 'node:readline';
import { execFile, spawn } from 'node:child_process';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import type { PrivacyId } from '../core/island.ts';
import { panelBounds } from './placement.ts';

const helper = join(app.isPackaged ? process.resourcesPath : join(import.meta.dirname, '..'), 'native/settings-bounds');
const run = promisify(execFile);

async function applicationImage(file: string, kind: '--preview' | '--icon') {
  const result = await run(helper, [kind, file], { encoding: 'buffer', timeout: 2000 }).catch(() => undefined);
  const icon = result && nativeImage.createFromBuffer(result.stdout);
  if (icon && !icon.isEmpty()) return icon;
  const fallback = await app.getFileIcon(file, { size: 'normal' });
  return kind === '--preview' ? fallback.resize({ width: 28, height: 28 }) : fallback;
}

function followSettings(panel: BrowserWindow) {
  const watcher = spawn(helper, [], { stdio: ['ignore', 'pipe', 'ignore'] });
  const lines = createInterface({ input: watcher.stdout });
  const first = Promise.withResolvers<void>();
  const fallback = setTimeout(first.resolve, 900);
  let located = false;
  lines.on('line', line => {
    const [x, y, width, height] = line.split(' ').map(Number);
    if (panel.isDestroyed() || x === undefined || y === undefined || !width || !height ||
        width < 480 || height < 320 || ![x, y, width, height].every(Number.isSafeInteger)) return;
    const settings = { x, y, width, height };
    panel.setBounds(panelBounds(screen.getDisplayMatching(settings).workArea, settings));
    located = true;
    first.resolve();
  });
  watcher.on('error', () => first.resolve());
  watcher.on('close', code => {
    first.resolve();
    if (located && code === 0 && !panel.isDestroyed()) panel.close();
  });
  panel.once('closed', () => {
    first.resolve();
    lines.close();
    watcher.kill();
  });
  return first.promise.finally(() => clearTimeout(fallback));
}

export function dragPanel(island: BrowserWindow, granted: (id: PrivacyId) => boolean) {
  let current: BrowserWindow | undefined;
  let generation = 0;
  const file = resolve(app.getPath('exe'), '../../..');
  const notify = (visible: boolean) => {
    if (!island.isDestroyed()) island.webContents.send('island:guide', visible);
  };
  function clear() {
    generation++;
    const old = current;
    current = undefined;
    old?.destroy();
  }
  island.on('closed', clear);
  island.webContents.on('did-start-loading', clear);

  return async (id: PrivacyId) => {
    clear();
    if (id === 'microphone' || granted(id) || !file.endsWith('.app')) return;
    const token = generation;
    const [icon, image] = await Promise.all([applicationImage(file, '--icon'), applicationImage(file, '--preview')]);
    if (token !== generation || granted(id)) return;
    const display = screen.getDisplayMatching(island.getBounds());
    const panel = new BrowserWindow({
      ...panelBounds(display.workArea), type: 'panel', show: false, frame: false,
      resizable: false, minimizable: false, maximizable: false, fullscreenable: false,
      vibrancy: 'popover', visualEffectState: 'active', transparent: true, hasShadow: true, skipTaskbar: true, acceptFirstMouse: true,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false,
        preload: join(import.meta.dirname, '../preload/drag.cjs') },
    });
    current = panel;
    panel.setAlwaysOnTop(true, 'floating');
    const wc = panel.webContents;
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', event => event.preventDefault());
    wc.on('render-process-gone', () => panel.destroy());
    wc.ipc.on('guide:action', (event, ...args: unknown[]) => {
      if (current !== panel || event.sender !== wc || !event.senderFrame || event.senderFrame !== wc.mainFrame || args.length !== 1) return;
      switch (args[0]) {
        case 'close': panel.close(); break;
        case 'reveal': shell.showItemInFolder(file); break;
        case 'drag': wc.startDrag({ file, icon: image }); break;
      }
    });
    const poll = setInterval(() => { if (granted(id)) panel.close(); }, 1000);
    panel.once('closed', () => {
      clearInterval(poll);
      if (current !== panel) return;
      current = undefined;
      notify(false);
    });
    try {
      await Promise.all([followSettings(panel), panel.loadFile(join(import.meta.dirname, '../renderer/drag.html'))]);
      if (current !== panel) return;
      wc.send('guide:app', { name: basename(file, '.app'), id, png: icon.toPNG() });
      if (island.isFocused()) island.blur();
      notify(true);
      panel.showInactive();
    } catch (error) {
      if (current !== panel) return;
      panel.destroy();
      throw error;
    }
  };
}
