import assert from 'node:assert/strict';
import { basename, resolve, join } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { expect } from 'playwright/test';
import { openModels } from '../main/models.ts';
import { wickPrompt } from '../core/prompts.ts';
import { driveIsland, isolated } from './controlled-electron.mjs';
import { resolveModel, withServer } from './local-model.mjs';
import { installLocalHome } from './local-home.mjs';

const home = resolve('work/local-model');
const server = resolve(process.env.WICK_TEST_LLAMA_SERVER || join(home, 'bin/llama-server'));
const model = await resolveModel(home, process.env.WICK_TEST_GGUF);
const out = resolve(process.argv[2] ?? 'work/verify-evidence/local-home-' + Date.now());
await mkdir(out, { recursive: true });
const owned = await isolated();
const result = { model: basename(model), syntheticCredentials: true, simulatedPermissions: true, packaged: true,
  provider: 'loopback', checks: [], errors: [], ok: false };
const stop = new AbortController();
for (const event of ['SIGINT', 'SIGTERM']) process.once(event, () => stop.abort(new Error(event)));
const messages = [{ role: 'system', content: wickPrompt }];
async function run(route, input, index) {
  const app = await owned.launch(true);
  const abort = () => { void app.close().catch(() => {}); };
  stop.signal.addEventListener('abort', abort, { once: true });
  const row = { index };
  result.checks.push(row);
  try {
    stop.signal.throwIfAborted();
    const page = await app.firstWindow();
    page.on('pageerror', e => result.errors.push(e.name));
    page.on('console', m => { if (m.type() === 'error') result.errors.push('console'); });
    messages.push({ role: 'user', content: input });
    await app.evaluate(installLocalHome, { profile: owned.userData, ...route, messages });
    const driver = await driveIsland(app, page);
    await driver.expand();
    const field = page.getByRole('textbox', { name: '给 Wick 发消息' });
    await expect(field).toBeVisible();
    const answers = page.locator('[data-role="assistant"]');
    await expect(answers).toHaveCount(index);
    const startState = await app.evaluate(() => [globalThis.fixture.sent, globalThis.fixture.events.length]);
    assert.deepEqual(startState, [0, 0]);
    const start = Date.now();
    await field.fill(input);
    await field.press('Enter');
    const response = answers.nth(index);
    await page.locator('[data-role="assistant"] .bubble, .outcome').nth(index).waitFor({ timeout: 45000 });
    await expect(response).toBeVisible();
    const text = await response.locator('.bubble').innerText();
    assert.ok(text.trim().length);
    if (index) assert.ok(text.includes('小王'), 'follow-up must recover the supplied name');
    messages.push({ role: 'assistant', content: text });
    const id = await response.getAttribute('data-message');
    await expect.poll(() => app.evaluate(() => globalThis.fixture.events.some(e => e.name === 'started')),
      { timeout: 12000 }).toBe(true);
    await page.screenshot({ path: join(out, index ? '02-reopened.png' : '01-first.png'), scale: 'css', omitBackground: true });
    await expect.poll(() => page.evaluate(async () => (await window.home.run({ type: 'read' })).state.speech.playback),
      { timeout: 60000 }).toBeNull();
    const { wire, sent, blocked, events } = await app.evaluate(async () => {
      const f = globalThis.fixture;
      await f.inspect;
      return { wire: f.wire, sent: f.sent, blocked: f.blocked, events: f.events };
    });
    assert.equal(sent, 1);
    assert.equal(blocked, 0);
    assert.equal(wire.status, 200);
    assert.ok(wire.sse && wire.firstText && !wire.invalid && wire.finish === 'stop');
    assert.ok(events.length && events.every(e => e.answerId === id && ['started','ended'].includes(e.name)));
    const db = new DatabaseSync(join(owned.dir, 'home.sqlite'), { readOnly: true });
    try {
      const saved = db.prepare('SELECT time,run_id FROM messages WHERE id=?').get(id);
      const usage = db.prepare("SELECT usage FROM usage_records WHERE run_id=? AND kind='answer'").all(saved.run_id);
      assert.equal(usage.length, 1);
      const { totalTokens } = JSON.parse(usage[0].usage);
      assert.ok(wire.tokens > 0 && totalTokens === wire.tokens);
      assert.ok(saved.time <= events[0].at);
      Object.assign(row, { carried: wire.messages - 2, tokens: totalTokens, firstTextMs: wire.firstText - start,
        publishedMs: saved.time - start, startedMs: events[0].at - start, budget: wire.budget, assistantChars: text.length,
        segments: events.filter(e => e.name === 'ended').length, requests: sent, matched: true });
    } finally { db.close(); }
  } catch (error) {
    row.diagnostics = await app.evaluate(() => {
      const f = globalThis.fixture;
      return f && { sent: f.sent, blocked: f.blocked, wire: f.wire };
    }).catch(() => undefined);
    throw error;
  } finally {
    stop.signal.removeEventListener('abort', abort);
    await app.close();
  }
}
try {
  const models = await openModels(owned.dir);
  await models.directory.login('deepseek', 'api_key', { prompt: async () => 'fixture-local-only', notify() {} });
  await models.select({ providerId: 'deepseek', modelId: 'deepseek-flash' });
  await withServer({ server, model, home: owned.dir, signal: stop.signal }, async route => {
    result.readyMs = route.readyMs;
    await run(route, '我叫小王', 0);
    await run(route, '我叫什么', 1);
  });
  result.serverStopped = true;
  await owned.verify();
  assert.deepEqual(result.errors, []);
  result.ok = true;
} finally {
  result.outbound = owned.escaped();
  await owned.cleanup();
  await writeFile(join(out, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result));
}
