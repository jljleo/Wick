import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect } from 'playwright/test';
import { control, isolated, driveIsland, focusEditor } from './controlled-electron.mjs';
import { replayLast, stopPlayback } from './voice-fixture.mjs';
import { controlledService } from '../test/model-service.mjs';
import { openModels } from '../main/models.ts';

const packaged = process.argv.includes('--packaged');
const out = resolve(process.argv.slice(2).find(arg => !arg.startsWith('--')) ?? 'work/verify-evidence/home-' + Date.now());
await mkdir(out, { recursive: true });
const owned = await isolated();
let app, page, driver, version, editor;
const errors = [], shots = [];
const results = {};
const current = async (entry = 'hover') => {
  app = await owned.launch(packaged);
  page = await app.firstWindow();
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  version = await control(app, true);
  await app.evaluate(({ clipboard }) => {
    const f = globalThis.fixture;
    f.contexts = [];
    f.observe = body => {
      f.contexts.push(JSON.stringify(body.input));
      if (Array.isArray(f.responses)) f.text = f.responses.shift() ?? '完成';
    };
    clipboard.writeText = value => { f.copied = value; };
  });
  driver = await driveIsland(app, page);
  if (!results.openSizes) await page.evaluate(() => {
    const island = document.querySelector('main');
    window.openSizes = [];
    const observer = new MutationObserver(() => {
      if (island.dataset.mode !== 'hover') return;
      const size = getComputedStyle(island).getPropertyValue('--height');
      if (window.openSizes.at(-1) !== size) window.openSizes.push(size);
      if (island.querySelector('textarea')) observer.disconnect();
    });
    observer.observe(island, { attributes: true, childList: true, subtree: true });
  });
  if (entry === 'idle') return;
  if (entry === 'click') {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    const stopTracking = await page.evaluateHandle(() => {
      const island = document.querySelector('main');
      const offsets = [];
      const record = () => offsets.push(island.scrollTop);
      island.addEventListener('scroll', record);
      return () => {
        island.removeEventListener('scroll', record);
        return offsets;
      };
    });
    await page.locator('#trigger').click();
    await expect(driver.island).toHaveAttribute('data-mode', 'pinned');
    await expect(field()).toBeFocused();
    await page.keyboard.type('draft');
    await expect(field()).toHaveValue('draft');
    await page.waitForFunction(() => !document.querySelector('main').getAnimations().length);
    const offsets = await stopTracking.evaluate(stop => stop());
    await stopTracking.dispose();
    assert.deepEqual(offsets, [], 'the island must not scroll while opening');
    await expect(field()).toBeFocused();
    await field().fill('');
  } else await driver.expand();
};
async function checkLayouts(check) {
  const original = await driver.island.evaluate(el => ({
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
      await expect(driver.island).toHaveAttribute('data-form', form);
      await check(layout, form);
    }
  } finally {
    await layouts.evaluate((mock, value) => mock.restore(value), original);
    await layouts.dispose();
  }
}
const shot = async (name, target = page) => {
  await target.waitForFunction(() => !document.getAnimations().some(a => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity));
  await target.screenshot({ path: join(out, name + '.png'), omitBackground: true, scale: 'css' });
  shots.push(name);
};
const count = async () => app.evaluate(() => globalThis.fixture.count('inference'));
const field = () => page.getByRole('textbox', { name: '给 Wick 发消息' });
const button = name => page.getByRole('button', { name, exact: true });
async function send(text) {
  await field().fill(text);
  await field().press('Enter');
  await expect(field()).toHaveValue('');
}
const thread = () => page.locator('#thread');
const companion = () => page.locator('header .xiaowai');
const message = text => page.getByText(text, { exact: true });
const reopen = async entry => { await app.close(); await current(entry); };
const dbPath = join(owned.dir, 'home.sqlite');
const latestRequest = () => app.evaluate(() => globalThis.fixture.contexts.at(-1));
const finish = async () => {
  await expect(button('停止执行')).toHaveCount(0);
  await expect(page.locator('[data-role="assistant"]').last()).toBeAttached();
};
async function verifyAnswerCopy(text) {
  const answer = thread().locator('article[data-role="assistant"]').last();
  const bubble = answer.locator('.bubble');
  await expect(answer.locator('button')).toHaveCount(0);
  await expect(bubble).toHaveCSS('user-select', 'text');
  await bubble.selectText();
  const selected = await bubble.evaluate(() => {
    const selection = window.getSelection();
    const result = { text: selection.toString(), canCopy: document.queryCommandEnabled('copy') };
    selection.removeAllRanges();
    return result;
  });
  assert.deepEqual(selected, { text, canCopy: true });
  const id = await answer.getAttribute('data-message');
  assert.deepEqual(await page.evaluate(id => window.home.run({ type: 'copy', id }), id), { kind: 'ok' });
  assert.equal(await app.evaluate(() => globalThis.fixture.copied), text);
}
const voice = target => target.getByRole('switch', { name: '语音回答' });
try {
  const models = await openModels(owned.dir);
  await models.directory.login('openai', 'api_key', { prompt: async () => controlledService().key, notify() {} });
  await models.directory.login('anthropic', 'api_key', { prompt: async () => controlledService().key, notify() {} });
  await models.select({ providerId: 'openai', modelId: 'gpt-5.4' });
  await current();
  await expect(field()).toBeVisible();
  results.openSizes = await page.evaluate(() => window.openSizes);
  assert.deepEqual(results.openSizes, ['368px'], 'first hover should expand to one height');
  await driver.away();
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await button('展开 Wick').click();
  await expect(driver.island).toHaveAttribute('data-mode', 'pinned');
  await expect(field()).toBeFocused();
  await page.keyboard.type('direct');
  await expect(field()).toHaveValue('direct');
  await expect(companion()).toHaveAttribute('data-motion', 'listen');
  await expect(companion().locator('.echo')).toHaveAttribute('opacity', '1');
  await shot('00-typing');
  await field().fill('');
  const settings = await driver.openConversation();
  await expect(voice(settings)).toHaveAttribute('aria-checked', 'true');
  await expect(settings.getByRole('switch')).toHaveCount(2);
  await expect(settings.getByText(/保持上下文缓存|保温请求/)).toHaveCount(0);
  await expect(settings.getByRole('switch', { name: '回答字幕' })).toHaveAttribute('aria-checked', 'false');
  await voice(settings).focus();
  await settings.keyboard.press('Space');
  await expect(voice(settings)).toHaveAttribute('aria-checked', 'false');
  for (const theme of ['light', 'dark']) {
    await settings.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
    await settings.evaluate(() => { document.querySelector('main').scrollTop = 1000; });
    await shot('00-preferences-' + theme, settings);
  }
  await settings.close();
  await driver.expand();
  const frozen = new DatabaseSync(dbPath);
  frozen.exec('BEGIN EXCLUSIVE');
  let readFailure;
  try {
    readFailure = await driver.openConversation();
    await expect(readFailure.getByRole('alert')).toContainText('无法读取对话设置');
    await expect(readFailure.getByRole('switch')).toHaveCount(0);
    await readFailure.evaluate(() => { document.querySelector('main').scrollTop = 1000; });
    await shot('00-unreadable-preferences', readFailure);
  } finally { frozen.exec('ROLLBACK'); frozen.close(); }
  await readFailure.getByRole('button', { name: '重新读取对话设置' }).click();
  await expect(readFailure.getByRole('switch')).toHaveCount(2);
  await expect(voice(readFailure)).toHaveAttribute('aria-checked', 'false');
  await readFailure.close();
  await driver.expand();
  results.preferencesRecovered = true;
  await expect(button('发送')).toBeDisabled();
  await shot('01-empty');
  await field().fill('  ');
  await field().press('Enter');
  await field().fill('我叫小王');
  await field().dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  await expect(field()).toHaveValue('我叫小王');
  assert.equal(await count(), 0);
  await app.evaluate(() => {
    const f = globalThis.fixture;
    f.hold = 'inference';
    f.text = '记住了，你叫小王。';
  });
  await button('发送').click();
  await expect(field()).toHaveValue('');
  await expect(button('停止执行')).toBeVisible();
  await expect(page.getByText('我叫小王', { exact: true })).toBeVisible();
  await expect.poll(count).toBe(1);
  const thinking = () => thread().getByRole('status', { name: '正在思考' });
  await expect(thinking()).toBeInViewport({ ratio: 1 });
  await expect(page.locator('header')).not.toContainText(/思考|停止/);
  await expect(companion()).toHaveAttribute('data-motion', 'think');
  await expect(thread().locator('.xiaowai')).toHaveCount(0);
  await expect(thread().locator('[data-role="assistant"]')).toHaveCount(0);
  await shot('02-thinking');
  await app.evaluate(() => { const f = globalThis.fixture; f.hold = undefined; f.release(); });
  await expect(page.getByText('记住了，你叫小王。', { exact: true })).toBeVisible();
  await expect(thinking()).toHaveCount(0);
  await expect(companion()).toHaveAttribute('data-motion', 'complete');
  await expect(companion().locator('.lid').first()).toHaveAttribute('opacity', '1');
  await shot('03-response');
  await verifyAnswerCopy('记住了，你叫小王。');
  const homeCount = () => app.evaluate(({ app }) => app.getAppMetrics().filter(m => m.name === 'Wick Home').length);
  for (const retry of ['history', 'settings']) {
    await app.close();
    const locked = new DatabaseSync(dbPath);
    locked.exec('BEGIN EXCLUSIVE');
    let panel;
    try {
      await current();
      await expect(button('重新读取记录')).toBeVisible();
      assert.equal(await homeCount(), 0);
      if (retry === 'settings') {
        panel = await driver.openConversation();
        await expect(panel.getByRole('button', { name: '重新读取对话设置' })).toBeVisible();
      } else await shot('03-startup-lock');
    } finally { locked.exec('ROLLBACK'); locked.close(); }
    if (panel) {
      await panel.getByRole('button', { name: '重新读取对话设置' }).click();
      await expect(panel.getByRole('switch')).toHaveCount(2);
      await expect(voice(panel)).toHaveAttribute('aria-checked', 'false');
      await panel.close();
      await driver.expand();
    } else await button('重新读取记录').click();
    await expect(message('记住了，你叫小王。')).toBeVisible();
    await expect(button('重新读取记录')).toHaveCount(0);
    await expect.poll(homeCount).toBe(1);
    if (retry === 'history') {
      await replayLast(page);
      await expect.poll(() => page.evaluate(async () =>
        (await window.home.run({ type: 'read' })).state.speech.playback?.phase), { timeout: 8000 }).toBe('playing');
      await stopPlayback(page, driver);
    }
    assert.equal(await count(), 0);
  }
  results.startupLockRecovered = true;
  await reopen();
  await expect(message('我叫小王')).toBeVisible();
  assert.equal(await companion().getAttribute('data-motion'), 'wake', 'history must not replay completion');
  const prefs = await page.evaluate(async () => (await window.home.run({ type: 'read' })).state.preferences);
  assert.deepEqual(prefs, { voice: false, captions: false });
  assert.equal(await count(), 0);
  await app.evaluate(() => { globalThis.fixture.text = '你叫小王。'; });
  await send('我叫什么？');
  await expect(message('你叫小王。')).toBeVisible();
  assert.match(await latestRequest(), /我叫小王.*记住了.*我叫什么/);
  results.sameHome = true;
  await app.evaluate(() => {
    const f = globalThis.fixture;
    f.hold = 'inference';
    f.responses = ['旧候选不展示', '预算五千，只看苹果电脑。\n\n先确认内存，再比较存储空间。'];
  });
  await send('挑一台电脑');
  await expect.poll(count).toBe(2);
  for (const text of ['预算五千', '只要苹果', '只要苹果']) await send(text);
  await expect(message('只要苹果')).toHaveCount(2);
  const group = await thread().locator('article[data-role="user"]').evaluateAll(items =>
    items.slice(-4).map(el => ({
      gap: el.getBoundingClientRect().top - el.previousElementSibling.getBoundingClientRect().bottom,
      corner: getComputedStyle(el.querySelector('.bubble')).borderBottomRightRadius,
    })));
  assert.deepEqual(group.map(m => m.gap), [12, 3, 3, 3]);
  assert.deepEqual(group.map(m => m.corner), ['18px', '18px', '18px', '5px']);
  await expect(thinking()).toBeInViewport({ ratio: 1 });
  await shot('04-supplement');
  await app.evaluate(() => { const f = globalThis.fixture; f.hold = undefined; f.release(); });
  await finish();
  await expect(page.locator('[data-role="assistant"]').last()).toContainText('预算五千，只看苹果电脑。');
  await expect(page.getByText(/旧候选不展示/)).toHaveCount(0);
  assert.match(await latestRequest(), /挑一台电脑.*旧候选不展示.*预算五千.*只要苹果.*只要苹果/);
  assert.equal(await count(), 3);
  results.coveredInputs = 4;
  await shot('05-final');

  const lock = new DatabaseSync(dbPath);
  lock.exec('BEGIN EXCLUSIVE');
  try {
    await field().fill('磁盘忙时保存这份草稿');
    await field().press('Enter');
    await expect(page.getByRole('alert').first()).toBeVisible();
    await expect(field()).toHaveValue('磁盘忙时保存这份草稿');
    assert.equal(await count(), 3);
    await shot('06-save-failure');
  } finally { lock.exec('ROLLBACK'); lock.close(); }
  await button('重新读取记录').click();
  await expect(field()).toHaveValue('磁盘忙时保存这份草稿');
  await expect(button('发送')).toBeEnabled();
  await field().fill('');
  await app.evaluate(() => { globalThis.fixture.fault.inference = 'hang'; });
  await send('明确停止暗号');
  await expect.poll(count).toBe(4);
  await send('先别停');
  await expect(button('停止执行')).toBeEnabled();
  await send('请停止当前回答');
  await expect(message('已停止').last()).toBeVisible();
  await expect(message('请停止当前回答')).toHaveCount(0);
  await expect(companion()).toHaveAttribute('data-motion', 'stop');
  await shot('07-stop');
  const notifications = () => app.evaluate(() => globalThis.notifications.map(({ id, title, body, silent }) =>
    ({ id, title, body, silent })));
  assert.deepEqual(await notifications(), []);
  await app.evaluate(() => {
    globalThis.fixture.fault.inference = 503;
    globalThis.fixture.hold = 'inference';
    globalThis.fixture.release = undefined;
  });
  await send('网络失败暗号');
  await expect.poll(() => app.evaluate(() => !!globalThis.fixture.release)).toBe(true);
  await driver.away();
  await page.evaluate(() => {
    const drawer = document.querySelector('section');
    const watch = new MutationObserver(() => {
      if (!drawer.inert) return;
      window.drawerVisibleOnClose = drawer.checkVisibility({ opacityProperty: true, visibilityProperty: true });
      watch.disconnect();
    });
    watch.observe(drawer, { attributes: true, attributeFilter: ['inert'] });
  });
  await page.keyboard.press('Escape');
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  assert.equal(await page.evaluate(() => window.drawerVisibleOnClose), false, '收起后不应残留标题和按钮');
  const trigger = page.locator('#trigger');
  const thinkingStatus = trigger.getByRole('status', { name: '正在思考' });
  await expect(thinkingStatus).toHaveText('思考');
  await expect(thinkingStatus.locator('.xiaowai')).toHaveAttribute('data-motion', 'think');
  await expect(companion()).toHaveCount(0);
  await checkLayouts(async (layout, form) => {
    await shot('07-thinking-' + form);
    const bounds = await driver.island.boundingBox();
    const mark = await thinkingStatus.locator('svg').boundingBox();
    const text = await thinkingStatus.locator('span').boundingBox();
    assert.ok(mark.x >= bounds.x && text.x + text.width <= bounds.x + bounds.width);
    assert.ok(mark.y >= bounds.y && mark.y + mark.height <= bounds.y + bounds.height);
    assert.ok(mark.x + mark.width < text.x && bounds.height === layout.height);
    if (layout.notch) {
      const center = bounds.x + bounds.width / 2;
      assert.ok(mark.x + mark.width <= center - layout.width / 2);
      assert.ok(text.x >= center + layout.width / 2);
      assert.ok(bounds.width <= layout.width + 76);
    }
  });
  editor = await focusEditor(owned.dir);
  await expect.poll(editor.cursor).toEqual([true, 2]);
  await app.evaluate(() => { const f = globalThis.fixture; f.hold = undefined; f.release(); });
  const status = page.locator('[role="status"][data-marker="failed"]');
  await expect(status).toHaveText('回答失败服务暂不可用，请稍后重试。', { timeout: 2600 });
  const firstFailure = await page.evaluate(async () => (await window.home.run({ type: 'read' })).page.items.at(-1));
  assert.equal(firstFailure.status, 'failed');
  assert.equal(firstFailure.error, 'service-error');
  const alert = { id: 'wick-v2-failure:' + firstFailure.runId, title: 'Wick', body: '回答失败，点按查看详情。', silent: true };
  assert.deepEqual(await notifications(), [alert]);
  const started = Date.now();
  await checkLayouts(async (layout, form) => {
    await shot('08-error-' + form);
    const bounds = await driver.island.boundingBox();
    assert.equal(bounds.width, layout.width);
    assert.equal(bounds.height, layout.height);
    await expect(status).toBeVisible();
    await expect(status).toHaveCSS('pointer-events', 'none');
    await expect(status.locator('svg')).toBeVisible();
    const mark = await status.boundingBox();
    assert.equal(mark.y, bounds.y + bounds.height);
    assert.ok(mark.height > 32 && mark.height <= 80);
    assert.ok(Math.abs(mark.x + mark.width / 2 - bounds.x - bounds.width / 2) < 1);
    assert.ok(await status.evaluate(el => {
      const { left, top, width, height } = el.getBoundingClientRect();
      const target = document.elementFromPoint(left + width / 2, top + height / 2);
      return target && !target.closest('main, [data-marker]') &&
        el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight;
    }));
    assert.deepEqual(await editor.cursor(), [true, 2]);
    const sides = await driver.island.evaluate(el => {
      const { left, right, top, height } = el.getBoundingClientRect();
      return [left - 2, right + 2].map(x => el.contains(document.elementFromPoint(x, top + height / 2)));
    });
    assert.deepEqual(sides, [false, false]);
    results[form] = bounds;
    results[form + 'Notice'] = mark;
  });
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('home:changed'));
  await page.waitForFunction(() => document.querySelector('#trigger')?.textContent === '' &&
    !document.querySelector('[data-marker="failed"]'), undefined, { timeout: 4600 });
  results.failureMs = Date.now() - started;
  assert.ok(results.failureMs >= 3000 && results.failureMs < 4600);
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await shot('08-rest');
  assert.deepEqual(await editor.cursor(), [true, 2]);
  await editor.close();
  editor = undefined;
  assert.deepEqual(await notifications(), [alert]);
  await app.evaluate(() => { globalThis.notifications[0].emit('click', {}); });
  await expect(driver.island).toHaveAttribute('data-mode', 'pinned');
  const failed = page.locator('.outcome[data-status="failed"]');
  await expect(failed).toContainText('回答失败服务暂不可用');
  await expect(failed).toBeInViewport();
  const failureRow = failed.locator('..');
  await expect(failureRow).toHaveCSS('margin-top', '12px');
  await expect(failureRow.locator('.bubble')).toHaveCSS('border-bottom-right-radius', '5px');
  await shot('08-error');
  await page.keyboard.press('Escape');
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await expect(trigger).toHaveText('');
  await expect(status).toHaveCount(0);
  await driver.expand();
  await expect(failed).toContainText('回答失败服务暂不可用');
  await app.evaluate(() => { delete globalThis.fixture.fault.inference; });
  await send('继续');
  await finish();
  assert.match(await latestRequest(), /明确停止暗号.*先别停.*本轮执行已停止.*网络失败暗号.*本轮执行失败/s);
  assert.doesNotMatch(await latestRequest(), /请停止当前回答|磁盘忙时/);
  assert.equal(await count(), 6);
  await app.evaluate(() => { globalThis.fixture.fault.inference = 400; });
  await send('展开时失败');
  await expect(failed.last()).toContainText('回答失败服务商未接受本次请求，请切换模型。');
  await expect.poll(async () => (await notifications()).length).toBe(2);
  await driver.away();
  await page.keyboard.press('Escape');
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await expect(trigger).toHaveText('');
  await expect(status).toHaveCount(0);
  await driver.expand();
  await app.evaluate(() => { globalThis.fixture.fault.inference = 'hang'; });
  await send('退出前正在发送');
  await expect.poll(count).toBe(8);
  await send('退出前的补充');
  await reopen();
  await expect(page.locator('.outcome[data-status="stopped"]')).toHaveCount(2);
  assert.equal(await companion().getAttribute('data-motion'), 'wake', 'history must not replay stopping');
  await reopen();
  assert.equal(await count(), 0);
  await expect(page.locator('.outcome[data-status="stopped"]')).toHaveCount(2);
  await expect(page.getByRole('button', { name: /重试/ })).toHaveCount(0);
  results.reopenedTwice = true;
  assert.deepEqual(await notifications(), []);
  await send('继续上次的选择');
  await finish();
  assert.match(await latestRequest(), /明确停止暗号.*网络失败暗号.*展开时失败.*退出前正在发送.*退出前的补充.*本轮执行已停止/s);
  for (let i = 0; i < 17; i++) { await send('分页测试 ' + (i + 1)); await finish(); }
  await reopen('idle');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await expect(thread().locator('article')).toHaveCount(40);
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  await expect(page.locator('#trigger')).toBeVisible();
  const measureHover = await driver.island.evaluateHandle(island => {
    const changes = [];
    const observer = new ResizeObserver(() => {
      if (island.dataset.mode === 'hover') changes.push(performance.now());
    });
    observer.observe(island);
    return () => {
      observer.disconnect();
      return changes.slice(1).map((time, i) => Math.round(time - changes[i]));
    };
  });
  await driver.expand();
  const gaps = await measureHover.evaluate(finish => finish());
  await measureHover.dispose();
  assert.ok(gaps.length > 0, 'first hover must animate with history restored');
  await expect(driver.island).toHaveAttribute('data-mode', 'hover');
  await expect(message('分页测试 17')).toBeInViewport();
  assert.equal(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFocused()), false);
  assert.equal(await count(), 0);
  results.firstHoverMaxGapMs = Math.max(...gaps);
  await reopen('click');
  await expect(page.locator('article')).toHaveCount(40);
  await expect(message('我叫小王')).toHaveCount(0);
  await expect(message('分页测试 17')).toBeInViewport();
  await shot('09-first-click');
  results.firstClickRestored = true;
  await app.evaluate(() => { globalThis.fixture.hold = 'inference'; globalThis.fixture.text = '阅读时到达的长答复。'.repeat(20); });
  await send('等待新回答');
  await expect.poll(count).toBe(1);
  await driver.away();
  await page.keyboard.press('Escape');
  editor = await focusEditor(owned.dir);
  const { cursor } = editor;
  await expect.poll(cursor).toEqual([true,2]);
  await driver.expand();
  await expect(driver.island).toHaveAttribute('data-mode', 'hover');
  await thread().evaluate(el => { el.scrollTop = 1; });
  await expect(message('我叫小王')).toHaveCount(1);
  const reading = () => thread().evaluate(el => el.scrollTop);
  assert.ok(await reading() > 100);
  await thread().evaluate(el => { el.scrollTop = 0; });
  await expect(message('我叫小王')).toBeInViewport();
  const top = await reading();
  await app.evaluate(() => { const f = globalThis.fixture; f.hold = undefined; f.release(); });
  await finish();
  await expect(page.locator('[data-role="assistant"]').last()).toContainText('阅读时到达');
  assert.equal(await reading(), top);
  assert.deepEqual(await cursor(), [true,2]);
  await shot('09-reading');
  await driver.away();
  await expect(driver.island).toHaveAttribute('data-mode', 'idle');
  assert.deepEqual(await cursor(), [true,2]);
  results.focus = { otherProcess: true, caret: 2, scrollPreserved: true };
  await editor.close();
  editor = undefined;
  await driver.expand();
  await expect(page.locator('[data-role="assistant"]').last()).toBeInViewport();
  await field().click();
  await driver.away();
  await expect(driver.island).toHaveAttribute('data-mode', 'pinned');
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme, reducedMotion: 'reduce' });
    await expect(driver.island).toHaveCSS('background-color', 'rgb(18, 19, 21)');
    assert.equal(await page.evaluate(() => document.getAnimations().length), 0);
    assert.ok(await page.evaluate(() => [...document.fonts].some(f => f.family === 'Geist' && f.status === 'loaded')));
    await shot('10-history-' + colorScheme);
  }
  await reopen();
  const earlierFailure = page.locator('[data-message="' + firstFailure.id + '"] .outcome');
  await expect(earlierFailure).toHaveCount(0);
  await field().fill('保留正在编辑的内容');
  const reveal = { type: 'reveal', runId: firstFailure.runId };
  await app.evaluate(({ BrowserWindow }, event) => {
    const island = BrowserWindow.getAllWindows()[0];
    island.webContents.send('island:guide', 'closed');
    island.webContents.send('home:failure', event);
  }, reveal);
  await expect(driver.island).toHaveAttribute('data-mode', 'pinned');
  await expect(earlierFailure).toBeInViewport();
  await expect(earlierFailure).toContainText('服务暂不可用');
  await expect(field()).toHaveValue('保留正在编辑的内容');
  assert.deepEqual(await notifications(), []);
  await shot('10-older-failure');
  await field().fill('');
  results.olderFailure = true;
  await driver.permission('denied');
  await expect(driver.island).toHaveAttribute('data-locked', 'true');
  await expect(page.locator('article, input, textarea')).toHaveCount(0);
  assert.equal(await page.evaluate(async () => (await window.home.run({ type: 'read' })).error), 'permission');
  await driver.permission('granted');
  await driver.expand();
  await expect(field()).toBeVisible();
  await app.evaluate(() => { globalThis.fixture.fault.inference = 'hang'; });
  const beforeChange = await count();
  await send('在旧模型上思考');
  await expect.poll(count).toBe(beforeChange + 1);
  const changed = await driver.open();
  const choose = (panel, selection) => panel.evaluate(selection => window.settings.run({ type: 'select', selection }), selection);
  const other = await choose(changed, { providerId: 'anthropic', modelId: 'claude-sonnet-4-6' });
  assert.equal(other.model.selection.providerId, 'anthropic');
  const removed = await changed.evaluate(() => window.settings.run({ type: 'disconnect', providerId: 'anthropic', confirm: true }));
  assert.equal(removed.model.status, 'setup');
  await changed.close();
  await driver.expand();
  await expect(field()).toHaveCount(0);
  await expect(page.locator('#setup-model')).toBeVisible();
  assert.ok((await page.evaluate(() => window.home.run({ type: 'read' }))).state.running);
  await expect(button('停止执行')).toBeEnabled();
  await shot('11-running-without-default');
  await button('停止执行').click();
  await expect(message('已停止').last()).toBeVisible();
  await expect(button('停止执行')).toHaveCount(0);
  assert.equal(await count(), beforeChange + 1);
  results.stoppedAfterModelChange = true;
  const panel = await driver.open('#setup-model');
  assert.equal((await choose(panel, { providerId: 'openai', modelId: 'gpt-5.4' })).model.status, 'ready');
  await panel.locator('[data-detail="openai"]').click();
  await panel.getByRole('button', { name: '断开连接', exact: true }).click();
  await panel.getByRole('button', { name: '确认断开', exact: true }).click();
  await expect(panel.locator('[data-detail="openai"]')).toHaveCount(0);
  await panel.close();
  await driver.expand();
  await expect(field()).toHaveCount(0);
  await expect(page.locator('#setup-model')).toBeVisible();
  await verifyAnswerCopy('阅读时到达的长答复。'.repeat(20));
  results.historyWithoutModel = true;
  await shot('11-unavailable');
  assert.deepEqual(errors, []);
  await owned.verify();
  const report = { ok: true, version, shots, errors, results, outbound: owned.escaped() };
  await writeFile(join(out, 'journey.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  await editor?.close();
  await app?.close();
  await owned.cleanup();
}
