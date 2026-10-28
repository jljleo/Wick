import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

async function until(predicate: () => boolean) {
  for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 10)); }
  throw Error('Electron profile harness timed out');
}

async function startMain(profile: string) {
  const root = await mkdtemp(join(tmpdir(), 'goallead-profile-'));
  const previousProfile = process.env.GOALLEAD_USER_DATA_DIR;
  process.env.GOALLEAD_USER_DATA_DIR = profile;
  const app = new EventEmitter();
  const harness = {
    app, ready: false, quit: false, errors: [] as string[], paths: {} as Record<string, string>,
  };
  class MockWindow extends EventEmitter {
    webContents = Object.assign(new EventEmitter(), { mainFrame: { url: 'goallead://app/index.html' }, setWindowOpenHandler() {} });
    async loadURL() { harness.ready = true; }
    isMinimized() { return false; }
    restore() {} focus() {}
  }
  const electron = {
    BrowserWindow: MockWindow,
    app: Object.assign(app, {
      setName() {},
      setPath(name: string, value: string) { harness.paths[name] = value; },
      getPath: () => profile,
      getAppPath: () => root,
      requestSingleInstanceLock: () => true,
      whenReady: async () => {},
      quit: () => { harness.quit = true; },
    }),
    ipcMain: { handle() {}, removeHandler() {} },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
    shell: { openExternal: async () => {} },
    utilityProcess: { fork: () => { throw new Error('测试中不应启动真实 Agent 子进程'); } },
    dialog: { showErrorBox: (title: string, message: string) => harness.errors.push(`${title}: ${message}`) },
  };
  const harnessKey = '__goalleadProfileHarness';
  Reflect.set(globalThis, harnessKey, { electron, harness });
  const bundle = join(root, 'main.mjs');
  await build({ entryPoints: [resolve('src/electron/main.ts')], outfile: bundle, bundle: true,
    platform: 'node', format: 'esm', plugins: [{ name: 'os-boundaries', setup(plugin) {
      plugin.onResolve({ filter: /^electron$/ }, () => ({ path: 'electron', namespace: 'mock' }));
      plugin.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents:
        `const e=globalThis.${harnessKey}.electron; export const {app,BrowserWindow,dialog,ipcMain,protocol,shell,utilityProcess}=e;` }));
      plugin.onResolve({ filter: /\/pi-host\.ts$/ }, () => ({ path: 'pi-host', namespace: 'agent' }));
      plugin.onLoad({ filter: /.*/, namespace: 'agent' }, () => ({ contents: `
        export class PiHost {
          async load(){} async shutdown(){} async refresh(){return this.snapshot();}
          snapshot(){return {settings:{version:3,agent:{provider:'',model:'',thinkingLevel:'medium'},timeoutMinutes:5,maxTurns:16},catalog:[],locked:false,configurationLocked:false,available:false,detail:'',auth:{state:'idle'},authProvider:null};}
        }` }));
    } }] });
  await import(pathToFileURL(bundle).href);
  return {
    harness,
    async close() {
      harness.app.emit('before-quit', { preventDefault() {} });
      await until(() => harness.quit);
      if (previousProfile === undefined) delete process.env.GOALLEAD_USER_DATA_DIR;
      else process.env.GOALLEAD_USER_DATA_DIR = previousProfile;
      await rm(root, { recursive: true, force: true });
    },
  };
}

test('GOALLEAD_USER_DATA_DIR 使用绝对隔离路径并实际创建数据库', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-absolute-profile-'));
  const profile = join(root, 'isolated');
  const previousProfile = process.env.GOALLEAD_USER_DATA_DIR;
  const session = await startMain(profile);
  try {
    await until(() => session.harness.ready);
    assert.equal(session.harness.paths.userData, profile);
    assert.equal(existsSync(join(profile, 'data', 'goallead.sqlite')), true);
    assert.equal(process.env.GOALLEAD_USER_DATA_DIR, profile);
  } finally { await session.close(); await rm(root, { recursive: true, force: true }); }
});

test('GOALLEAD_USER_DATA_DIR 拒绝相对路径且保留启动错误', async () => {
  const session = await startMain('relative-profile');
  try {
    await until(() => session.harness.quit);
    assert.equal(session.harness.ready, false);
    assert.ok(session.harness.errors.some(error => error.includes('GOALLEAD_USER_DATA_DIR 必须是绝对路径')));
  } finally { await session.close(); }
});
