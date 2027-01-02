import assert from 'node:assert/strict';
import { expect } from 'playwright/test';
import { control, driveIsland, isolated } from './controlled-electron.mjs';
import { controlledService } from '../test/model-service.mjs';
import { openModels } from '../main/models.ts';

export async function replayLast(page) {
  const answerId = await page.locator('article[data-role="assistant"]').last().getAttribute('data-message');
  assert.deepEqual(await page.evaluate(answerId => window.home.run({ type: 'read-aloud', answerId }), answerId), { kind: 'ok' });
}

export async function stopPlayback(page, driver) {
  const mode = await driver.island.getAttribute('data-mode');
  const expanded = mode === 'hover' || mode === 'pinned';
  const stop = page.getByRole('button', { name: '停止播报', exact: true });
  await expect(stop).toHaveCount(0);
  if (expanded) {
    await expect(page.locator('header')).toBeVisible();
    await expect(page.locator('header')).not.toContainText(/准备播报|正在播报/);
  } else {
    await driver.expand();
  }
  const before = await driver.island.getAttribute('data-mode');
  await page.keyboard.press('Escape');
  await expect(stop).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => (await window.home.run({ type: 'read' })).state.speech.playback)).toBeNull();
  await expect(driver.island).toHaveAttribute('data-mode', before);
  if (!expanded) {
    await page.keyboard.press('Escape');
    await driver.away();
    await expect(page.locator('section')).toHaveAttribute('inert', '');
    await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  }
}

export async function voiceFixture(packaged, executable) {
  const owned = await isolated();
  const errors = [];
  let app, page, driver, version;
  const events = () => app.evaluate(() => globalThis.fixture.events);
  const count = () => app.evaluate(() => globalThis.fixture.count('inference'));
  const field = () => page.getByRole('textbox', { name: '给 Wick 发消息' });
  const button = name => page.getByRole('button', { name, exact: true });
  const state = () => page.evaluate(async () => (await window.home.run({ type: 'read' })).state);
  async function start() {
    app = await owned.launch(packaged, executable);
    page = await app.firstWindow();
    page.on('pageerror', e => errors.push(e.message));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    version = await control(app, true);
    driver = await driveIsland(app, page);
    await driver.expand();
    await expect(field()).toBeVisible();
    await app.evaluate(({ app, ipcMain, BrowserWindow, globalShortcut }) => {
      const f = globalThis.fixture;
      f.events = [];
      const log = (type, data = {}) => f.events.push({ type, time: Date.now(), ...data });
      const processes = process.getBuiltinModule('node:child_process');
      const spawn = processes.spawn;
      processes.spawn = (path, ...args) => {
        if (!String(path).endsWith('/native/wick-voice')) return spawn(path, ...args);
        const child = spawn(f.missing ? path + '.missing' : path, ...args);
        log('worker', { pid: child.pid });
        f.voice = child;
        child.once('close', () => { if (f.voice === child) f.voice = undefined; });
        if (f.failLoad) child.stdin.write('{}\n');
        if (f.holdSynthesis) {
          const { PassThrough } = process.getBuiltinModule('node:stream');
          const output = new PassThrough();
          const pipe = child.stdout;
          output.cork();
          pipe.on('error', error => output.destroy(error)).pipe(output);
          child.once('exit', () => { pipe.destroy(); output.destroy(); });
          child.stdout = output;
          f.releaseSynthesis = () => { f.holdSynthesis = false; output.uncork(); };
        }
        return child;
      };
      process.getBuiltinModule('node:module').syncBuiltinESMExports();
      const { DatabaseSync } = process.getBuiltinModule('node:sqlite');
      const db = new DatabaseSync(app.getPath('userData') + '/home.sqlite', { readOnly: true });
      const last = db.prepare("SELECT id FROM messages WHERE role='assistant' ORDER BY seq DESC LIMIT 1");
      let seen = last.get()?.id;
      app.once('will-quit', () => db.close());
      const owner = BrowserWindow.getAllWindows()[0].webContents;
      const send = owner.send.bind(owner);
      owner.send = (channel, ...args) => {
        const cmd = args[0];
        if (channel === 'home:changed') {
          const answerId = last.get()?.id;
          if (answerId && seen !== answerId) {
            seen = answerId;
            log('published', { answerId });
            if (f.captureNext) { f.captureNext = false; f.capture = answerId; f.pcm = []; }
            if (f.blockView) f.blocked = true;
          }
          if (f.blocked) return;
        }
        if (channel === 'voice:out') {
          const { id, answerId, part } = cmd;
          const pcm = cmd.audio?.samples;
          log(cmd.type, { id, answerId, part, frames: pcm?.length, audible: pcm?.some(x => Math.abs(x) > 0.05),
            escapeRegistered: globalShortcut.isRegistered('Escape') });
          if (cmd.type === 'play' && f.failOutput) throw new Error('injected device failure');
          if (cmd.type === 'play' && f.capture === answerId) f.pcm.push({ part, samples: pcm });
        }
        return send(channel, ...args);
      };
      const handlers = ipcMain._invokeHandlers;
      const previous = handlers?.get('home:run');
      if (!previous) throw new Error('Electron test instrumentation missing');
      handlers.set('home:run', (event, ...args) => {
        const cmd = args[0];
        if (cmd?.type === 'send' || cmd?.type === 'resend') log('submit', { command: cmd.type });
        if (cmd?.type === 'presented') {
          log('presented', { answerId: cmd.answerId, id: cmd.id });
          if (f.holdAck) return new Promise(resolve => {
            f.releaseAck = () => { f.holdAck = false; resolve(previous(event, ...args)); };
          });
        }
        if (cmd?.type === 'surface') log(cmd.mode);
        const result = previous(event, ...args);
        if (cmd?.type === 'read' && f.blocked) return new Promise(() => {});
        return result;
      });
      ipcMain.on('voice:receipt', (_, cmd) => log(cmd.event, { id: cmd.id, answerId: cmd.answerId, part: cmd.part }));
      f.observe = body => { f.lastInput = JSON.stringify(body.input); log('wire'); };
      f.usage = { input_tokens: 24, output_tokens: 8, total_tokens: 32 };
      const fetch = f.fetch;
      f.fetch = async (...args) => {
        const response = await fetch(...args);
        if (response.headers.get('content-type') === 'text/event-stream') log('response');
        return response;
      };
    });
    await page.evaluate(() => {
      const existing = new Set(Array.from(document.querySelectorAll('article'), a => a.dataset.message));
      globalThis.drawn = [];
      new MutationObserver(() => {
        for (const article of document.querySelectorAll('article[data-role="assistant"]')) {
          const answerId = article.dataset.message;
          if (existing.has(answerId)) continue;
          existing.add(answerId);
          const bubble = article.querySelector('.bubble');
          globalThis.drawn.push({ answerId, text: bubble.textContent, time: Date.now() });
        }
      }).observe(document.querySelector('main'), { subtree: true, childList: true });
    });
  }
  async function launch() {
    const models = await openModels(owned.dir);
    await models.directory.login('openai', 'api_key', { prompt: async () => controlledService().key, notify() {} });
    await models.select({ providerId: 'openai', modelId: 'gpt-5.4' });
    await start();
  }
  async function send(input, text, hold = false) {
    await app.evaluate((_, { text, hold }) => {
      globalThis.fixture.text = text;
      globalThis.fixture.hold = hold ? 'inference' : undefined;
    }, { text, hold });
    await field().fill(input);
    await field().press('Enter');
    await expect(field()).toHaveValue('');
  }
  const release = () => app.evaluate(() => { const f = globalThis.fixture; f.hold = undefined; f.release(); });
  const wait = async (type, from = 0) => {
    const latest = () => app.evaluate((_, { type, from }) => globalThis.fixture.events.slice(from).find(e => e.type === type), { type, from });
    await expect.poll(latest, { timeout: 18_000, intervals: [30, 60, 100, 200] }).toBeTruthy();
    return latest();
  };
  const verify = async () => {
    assert.deepEqual(errors, []);
    const wire = await app.evaluate(() => globalThis.fixture.wire);
    assert.ok(wire.every(c => c.loopback && c.kind === 'inference' && c.authMatched && c.sse), JSON.stringify(wire));
    await owned.verify();
  };
  return {
    launch, field, button, state, events, wait, count, send, release, verify, owned,
    get app() { return app; }, get page() { return page; }, get driver() { return driver; },
    get version() { return version; },
    async restart() { await verify(); await app.close(); await start(); },
    async cleanup() { try { await app?.close(); } finally { await owned.cleanup(); } },
  };
}
