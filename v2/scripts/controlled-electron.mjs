import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { pathToFileURL } from 'node:url';

export async function blurIsland(app, page) {
  const win = await app.browserWindow(page);
  await app.evaluate(({ app }) => app.focus({ steal: true }));
  await win.evaluate(w => w.focus());
  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    await page.waitForFunction(() => document.hasFocus());
    await win.evaluate(w => w.blur());
    await page.waitForFunction(() => !document.hasFocus());
    assert.equal(await win.evaluate(w => w.isFocused()), false);
  } finally {
    await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await cdp.detach();
  }
}

export async function focusEditor(profile) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const editor = await electron.launch({ args: [resolve('v2/test/editor.cjs'), '--wick-v2-fixture',
    '--user-data-dir=' + join(profile, 'editor')], env });
  try {
    const other = await editor.firstWindow();
    const editorWindow = await editor.browserWindow(other);
    await other.locator('input').click();
    await other.locator('input').evaluate(el => el.setSelectionRange(2, 2));
    return {
      cursor: async () => [
        await editorWindow.evaluate(win => win.isFocused()) && await other.evaluate(() => document.hasFocus()),
        await other.evaluate(() => document.activeElement?.selectionStart),
      ],
      close: () => editor.close(),
    };
  } catch (error) {
    await editor.close();
    throw error;
  }
}

export async function isolated() {
  const id = randomBytes(16).toString('hex');
  const userData = join(resolve(tmpdir()), 'wick-v2-smoke-' + id);
  await mkdir(userData, { mode: 0o700 });
  const dir = await realpath(userData);
  await writeFile(join(dir, '.isolated'), id, { mode: 0o600 });
  const legacy = await mkdtemp(join(tmpdir(), 'wick-legacy-fixture-'));
  const pi = join(legacy, 'data/pi');
  await mkdir(pi, { recursive: true });
  const raw = JSON.stringify({ openai: { type: 'api_key', key: 'synthetic-legacy-only' } });
  await writeFile(join(pi, 'auth.json'), raw, { mode: 0o600 });
  await writeFile(join(pi, 'settings.json'), '{"defaultModel":"gpt-4.1"}');
  const env = { ...process.env, WICK_V2_SMOKE_ID: id, PI_CODING_AGENT_DIR: pi,
    WICK_USER_DATA_DIR: legacy, OPENAI_API_KEY: 'synthetic-ambient-only' };
  delete env.ELECTRON_RUN_AS_NODE;
  let escaped = 0;
  const deny = createServer((_, res) => { escaped++; res.writeHead(403).end(); });
  deny.on('connect', (_, socket) => { escaped++; socket.destroy(); });
  await new Promise((resolve, reject) => deny.once('error', reject).listen(0, '127.0.0.1', resolve));
  const proxy = '--proxy-server=http://127.0.0.1:' + deny.address().port;
  const exe = resolve('v2/release', process.arch === 'arm64' ? 'mac-arm64' : 'mac', 'Wick V2.app/Contents/MacOS/Wick V2');
  return {
    dir, userData, exe, escaped: () => escaped,
    launch: async (packaged, standalone) => {
      const app = await electron.launch({
        ...(packaged ? { executablePath: standalone ?? exe } : {}),
        ...(standalone ? { cwd: dir } : {}),
        args: [...(packaged ? [] : [resolve('v2/dist/main/index.mjs')]), '--wick-v2-smoke', proxy],
        env, timeout: 15000,
      });
      await app.evaluate(({ Notification }) => {
        globalThis.notifications = [];
        Notification.isSupported = () => true;
        Notification.getHistory = async () => globalThis.notifications;
        Notification.prototype.show = function () { globalThis.notifications.push(this); };
      });
      return app;
    },
    async verify() {
      assert.ok(await readFile(join(pi, 'auth.json'), 'utf8') === raw);
      assert.deepEqual((await readdir(pi)).sort(), ['auth.json', 'settings.json']);
      assert.equal(escaped, 0, 'unexpected external connection attempts');
    },
    async cleanup() {
      deny.close();
      deny.closeAllConnections();
      if (await readFile(join(dir, '.isolated'), 'utf8') === id) await rm(dir, { recursive: true });
      await rm(legacy, { recursive: true });
    },
  };
}

export async function control(app, realTransport = false) {
  const url = pathToFileURL(resolve('v2/test/model-service.mjs')).href;
  return app.evaluate(async ({ app, net, shell }, { url, realTransport }) => {
    const { basename } = process.getBuiltinModule('node:path');
    if (!/^wick-v2-smoke-[A-Za-z0-9-]+$/.test(basename(app.getPath('userData')))) throw new Error('smoke only');
    const vm = process.getBuiltinModule('node:vm');
    const load = vm.runInThisContext('url => import(url)', { importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
    const { controlledService, loopback } = await load(url);
    const fake = controlledService();
    globalThis.fixture = fake;
    fake.load = name => load(process.getBuiltinModule('node:url').pathToFileURL(
      (app.isPackaged ? app.getAppPath() + '/dist/main/' : process.cwd() + '/v2/dist/main/') + name + '.mjs').href);
    fake.pages = [];
    fake.callbacks = [];
    const transport = realTransport ? await loopback(net, fake) : fake;
    if (realTransport) app.once('will-quit', () => transport.close());
    net.fetch = async (input, init) => {
      if (init.credentials !== 'omit' || init.redirect !== 'error' || init.cache !== 'no-store') {
        throw new Error('unexpected network settings');
      }
      return transport.fetch(input, init);
    };
    shell.openExternal = async address => {
      const url = new URL(address);
      fake.pages.push(url.origin + url.pathname);
      if (url.origin + url.pathname !== 'https://auth.openai.com/api/accounts/authorize') throw new Error('unexpected auth page');
      if (fake.browser === 'hold') return;
      const target = new URL(url.searchParams.get('redirect_uri'));
      if (target.href !== 'http://127.0.0.1:1455/auth/callback') throw new Error('unexpected callback');
      target.search = new URLSearchParams({ state: url.searchParams.get('state'), code: 'fixture-code', client_id: 'fixture-client' });
      if (fake.browser === 'deny') target.searchParams.set('error', 'access_denied');
      await new Promise((resolve, reject) => {
        process.getBuiltinModule('node:http').get(target, { agent: false }, response => {
          fake.callbacks.push(response.statusCode);
          let html = '';
          response.setEncoding('utf8').on('data', chunk => { html += chunk; });
          response.on('end', () => {
            fake.wickCallback = html.includes('Wick') && html.includes('授权成功') && !html.includes('fixture-');
            resolve();
          });
        }).on('error', reject);
      });
    };
    return { electron: process.versions.electron, node: process.versions.node, packaged: app.isPackaged };
  }, { url, realTransport });
}

export async function controlScreenProbe(app) {
  return app.evaluateHandle(({ app, systemPreferences }) => {
    if (!process.argv.includes('--wick-v2-smoke') ||
        !process.getBuiltinModule('node:path').basename(app.getPath('userData')).startsWith('wick-v2-smoke-')) {
      throw new Error('smoke only');
    }
    const child = process.getBuiltinModule('node:child_process');
    const spawn = child.spawnSync;
    const probe = { status: undefined };
    child.spawnSync = (path, args, options) => {
      if (path !== process.resourcesPath + '/native/wick-voice' || args?.[0] !== '--check-screen') {
        return spawn(path, args, options);
      }
      if (probe.status !== undefined) return { status: probe.status };
      return { status: systemPreferences.getMediaAccessStatus('screen') === 'granted' ? 0 : 1 };
    };
    process.getBuiltinModule('node:module').syncBuiltinESMExports();
    return probe;
  });
}

export async function driveIsland(app, page, initial = 'granted') {
  await controlScreenProbe(app);
  await app.evaluate(({ BrowserWindow, screen, systemPreferences }, initial) => {
    const fake = globalThis.fixture;
    fake.permission = initial;
    const win = BrowserWindow.getAllWindows()[0];
    fake.point = false;
    screen.getCursorScreenPoint = () => {
      const { x, y, width } = win.getBounds();
      if (fake.point === 'caption') return { x: x + Math.round(width / 2) - 200, y: y + 36 };
      if (typeof fake.point === 'object') return { x: x + fake.point.x, y: y + fake.point.y };
      return { x: x + Math.round(width / 2) - (fake.point ? 0 : 360), y: y + (fake.point ? 14 : 160) };
    };
    systemPreferences.isTrustedAccessibilityClient = () => fake.permission !== 'denied';
    systemPreferences.getMediaAccessStatus = id => {
      if (fake.permission === 'error') throw new Error('unavailable');
      return fake.permission === id || fake.permission === 'denied' ? 'denied' : 'granted';
    };
    systemPreferences.askForMediaAccess = async () => { throw new Error('consent disabled'); };
  }, initial);
  page.setDefaultTimeout(5000);
  await page.locator('main[data-form]').waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  const island = page.locator('main');
  const away = () => app.evaluate(() => { globalThis.fixture.point = false; });
  const permission = value => app.evaluate((_, value) => { globalThis.fixture.permission = value; }, value);
  const expand = async () => {
    await app.evaluate(() => { globalThis.fixture.point = true; });
    await page.waitForFunction(() => {
      const main = document.querySelector('main');
      return ['hover', 'pinned'].includes(main?.dataset.mode) && !main.querySelector('section').inert &&
        !document.getAnimations().length;
    });
  };
  const open = async (entry = '#models') => {
    const next = app.waitForEvent('window', { timeout: 5000 });
    await page.locator(entry).click();
    await away();
    const panel = await next;
    await panel.waitForURL('**/settings.html', { timeout: 4500 });
    await panel.getByRole('heading', { name: '默认模型' }).waitFor({ timeout: 4500 });
    return panel;
  };
  const openConversation = async () => {
    const panel = await open();
    await panel.getByRole('button', { name: '对话', exact: true }).click();
    return panel;
  };
  return { expand, away, permission, open, openConversation, island };
}

export async function checkLayouts(app, island, check) {
  const original = await island.evaluate(el => ({
    notch: el.dataset.form === 'notch',
    width: parseFloat(el.style.getPropertyValue('--rest')),
    height: parseFloat(el.style.getPropertyValue('--safe')),
  }));
  const layouts = await app.evaluateHandle(({ BrowserWindow }) => {
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send;
    contents.send = function (channel, ...args) {
      if (channel !== 'island:layout') return send.call(this, channel, ...args);
    };
    return {
      show(value) { send.call(contents, 'island:layout', value); },
      restore(value) {
        contents.send = send;
        contents.send('island:layout', value);
      },
    };
  });
  const alternate = original.notch ? { notch: false, width: 88, height: 28 } : { notch: true, width: 185, height: 32 };
  try {
    for (const layout of [original, alternate]) {
      await layouts.evaluate((mock, value) => mock.show(value), layout);
      const form = layout.notch ? 'notch' : 'pill';
      await island.page().locator('main[data-form="' + form + '"]').waitFor();
      await check(layout, form);
    }
  } finally {
    await layouts.evaluate((mock, value) => mock.restore(value), original);
    await layouts.dispose();
  }
}

export async function checkCompactBounds(island, layout, motion) {
  const bounds = await island.boundingBox();
  const status = island.locator('#island-status');
  const mark = motion ? await status.locator('svg').boundingBox() : null;
  const text = await status.locator('span').boundingBox();
  assert.equal(bounds.height, layout.height);
  assert.equal(bounds.width, layout.width + (layout.notch ? 128 : 0));
  assert.ok(text.x >= bounds.x && text.x + text.width <= bounds.x + bounds.width);
  if (motion) assert.ok(mark && mark.x + mark.width <= bounds.x + bounds.width);
  if (mark) assert.ok(text.x + text.width < mark.x);
  for (const item of [text, mark].filter(Boolean)) {
    assert.ok(item.y >= bounds.y && item.y + item.height <= bounds.y + bounds.height);
  }
  if (layout.notch) {
    const center = bounds.x + bounds.width / 2;
    assert.ok(text.x + text.width <= center - layout.width / 2);
    if (mark) assert.ok(mark.x >= center + layout.width / 2);
  }
  return { bounds, mark };
}
