import assert from 'node:assert/strict';
import { mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';
import { expect } from 'playwright/test';

const out = resolve(process.argv[2] ?? 'work/verify-evidence/wick-v2-' + Date.now());
await mkdir(out, { recursive: true });
delete process.env.ELECTRON_RUN_AS_NODE;
const app = await electron.launch({ args: [resolve('v2/dist/main/index.mjs'), '--wick-v2-smoke'], timeout: 15000 });
const shots = [], consoleErrors = [], pageErrors = [];
let profile;
try {
  const page = await app.firstWindow({ timeout: 10000 });
  page.on('pageerror', error => pageErrors.push(error.message));
  page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });
  page.setDefaultTimeout(4000);
  profile = await app.evaluate(({ app }) => app.getPath('userData'));
  assert.ok(basename(profile).startsWith('wick-v2-smoke-'));
  const island = page.locator('main');
  const mode = value => expect(island).toHaveAttribute('data-mode', value);
  await expect(island).toBeVisible();
  assert.equal(await page.evaluate(() => typeof window.wick), 'undefined');
  assert.deepEqual(await page.evaluate(() => Object.keys(window.island).sort()), ['hit', 'release', 'subscribe']);
  const cursor = await app.evaluateHandle(({ screen, BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows();
    if (windows.length !== 1) throw new Error('Expected a single island');
    const win = windows[0];
    const bounds = win.getBounds();
    const display = screen.getDisplayMatching(bounds);
    const ignore = win.setIgnoreMouseEvents.bind(win);
    let passthrough;
    win.setIgnoreMouseEvents = (value, opts) => { passthrough = value; ignore(value, opts); };
    let point = screen.getCursorScreenPoint();
    screen.getCursorScreenPoint = () => point;
    return {
      move(x, y) { point = { x: bounds.x + Math.round(bounds.width / 2) + x, y: bounds.y + y }; },
      state() { return { focused: win.isFocused(), passthrough, y: bounds.y, top: display.bounds.y, workTop: display.workArea.y }; },
    };
  });
  const initial = await app.evaluate(({ screen }) => screen.getCursorScreenPoint());
  assert.ok(Number.isFinite(initial?.x) && Number.isFinite(initial?.y), 'Expected a valid cursor before the first move');
  const move = (x, y) => cursor.evaluate((c, args) => c.move(...args), [x, y]);
  const state = () => cursor.evaluate(c => c.state());
  const shot = async name => {
    await page.waitForFunction(() => document.getAnimations().length === 0);
    const path = join(out, name + '.png');
    await page.screenshot({ path, omitBackground: true, scale: 'css', clip: { x: 0, y: 0, width: 960, height: 420 } });
    shots.push(path);
  };
  await move(-330, 150);
  await mode('idle');
  const layout = await island.evaluate(el => ({
    form: el.dataset.form, width: parseFloat(el.style.getPropertyValue('--rest')),
    height: parseFloat(el.style.getPropertyValue('--safe')),
  }));
  const host = await state();
  assert.equal(host.y, layout.form === 'notch' ? host.top : host.workTop);
  assert.equal(host.focused, false);
  const width = () => island.evaluate(el => el.offsetWidth);
  await expect.poll(width).toBe(layout.width);
  assert.equal(await island.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(0, 0, 0)');
  await move(Math.ceil(layout.width / 2) + 2, 14);
  await page.waitForTimeout(140);
  await mode('idle');
  await shot('idle');
  for (const theme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme: theme, reducedMotion: 'no-preference' });
    await page.mouse.move(1, 1);
    await move(0, 14);
    await mode('hover');
    await expect.poll(width).toBe(620);
    assert.equal((await state()).focused, host.focused);
    assert.equal((await state()).passthrough, false);
    await move(268, layout.height + 16);
    await page.waitForTimeout(180);
    await mode('hover');
    await shot('hover-' + theme);
    await page.locator('#collapse').click();
    await expect.poll(width).toBe(layout.width);
    await move(-330, 120);
    await mode('idle');
    assert.equal((await state()).passthrough, true);
  }
  for (let i = 0; i < 5; i++) {
    await move(0, 14);
    await mode('hover');
    await move(-330, 150);
    await mode('idle');
    await page.waitForTimeout(45);
  }
  await move(0, 14);
  await mode('hover');
  await island.click({ position: { x: 200, y: 100 } });
  await mode('pinned');
  await expect(page.locator('input')).toBeFocused();
  await page.keyboard.type('wick-v2');
  await move(-330, 150);
  await page.waitForTimeout(180);
  await mode('pinned');
  await move(0, 14);
  await expect.poll(async () => (await state()).passthrough).toBe(false);
  await page.keyboard.press('Escape');
  await mode('suppressed');
  await expect.poll(async () => (await state()).focused).toBe(false);
  await expect.poll(width).toBe(layout.width);
  await move(-330, 150);
  await mode('idle');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await move(0, 14);
  await mode('hover');
  await expect(page.locator('input')).toHaveValue('wick-v2');
  assert.equal(await island.evaluate(el => el.getAnimations({ subtree: true }).length), 0);
  await move(-330, 150);
  await mode('idle');
  await app.evaluate(({ BrowserWindow }) => {
    BrowserWindow.getAllWindows()[0].webContents.send('island:layout', { notch: false, width: 88, height: 28 });
  });
  await expect(island).toHaveAttribute('data-form', 'pill');
  await expect.poll(width).toBe(88);
  await move(0, 15);
  await mode('hover');
  await move(0, 150);
  await page.waitForTimeout(180);
  await mode('hover');
  assert.equal((await state()).passthrough, false);
  await page.reload();
  await mode('idle');
  await expect.poll(async () => (await state()).passthrough).toBe(true);
  await move(0, 14);
  await mode('hover');
  await expect.poll(async () => (await state()).passthrough).toBe(false);
  await move(-330, 160);
  await mode('idle');
  assert.deepEqual([consoleErrors, pageErrors], [[], []]);
  console.log(JSON.stringify({ ok: true, layout, host, shots, consoleErrors, pageErrors }, null, 2));
} finally {
  await app.close();
  if (profile && dirname(profile) === resolve(tmpdir()) && basename(profile).startsWith('wick-v2-smoke-')) {
    await rm(profile, { recursive: true, force: true });
  }
}
