import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

let win, handle;
export const app = {}, nativeTheme = {}, shell = {}, ipcMain = { handle(_, run) { handle = run; } };
export class BrowserWindow extends EventEmitter {
  webContents = Object.assign(new EventEmitter(), { mainFrame: {}, setWindowOpenHandler() {} });
  constructor() { super(); win = this; }
  async loadFile(page) { this.webContents.getURL = () => pathToFileURL(page).href; }
  isDestroyed() { return false; }
  isFocused() { return this.focused; }
  show() {}
  focus() { this.focused = true; }
  destroy() { this.emit('closed'); }
}

test('settings window releases shortcut recording on blur, reload and renderer crash', async t => {
  const hook = registerHooks({ resolve(name, context, next) {
    if (name === 'electron' && context.parentURL?.endsWith('/main/settings.ts')) {
      return { url: import.meta.url, shortCircuit: true };
    }
    return next(name, context);
  } });
  t.after(() => hook.deregister());
  const { createSettings } = await import('../main/settings.ts');
  const history = [];
  const settings = createSettings('', assert.fail, assert.fail, {
    recording: value => history.push(value), available: assert.fail, changed: assert.fail,
  });
  await settings.open();
  const sender = win.webContents;
  const start = () => handle({ sender, senderFrame: sender.mainFrame },
    { type: 'voice-key-recording', id: crypto.randomUUID(), active: true });
  await start();
  win.focused = false;
  win.emit('blur');
  assert.deepEqual(history, [true, false]);
  assert.equal((await start()).kind, 'error');
  win.focus();
  await start();
  sender.emit('did-start-navigation', { isMainFrame: true, url: sender.getURL() });
  assert.deepEqual(history, [true, false, true, false]);
  await start();
  sender.emit('render-process-gone');
  assert.deepEqual(history, [true, false, true, false, true, false]);
  await settings.shutdown();
});
