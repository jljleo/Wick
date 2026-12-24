import assert from 'node:assert/strict';
import { expect } from 'playwright/test';
import { assertIslandBlack } from './assert-island-black.mjs';
import { execFileSync, fork, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Store, TASK_DATABASE } from '../src/storage/store.ts';
import { VOICE_MODEL_MANIFEST, VoiceModelManager } from '../src/voice/voice-models.ts';

if (process.platform !== 'darwin') {
  throw new Error('smoke:voice 目前只验证 macOS 语音链路。');
}

const withNetwork = process.argv.includes('--with-network');
const rootDir = fileURLToPath(new URL('../', import.meta.url));
const require = createRequire(join(rootDir, 'package.json'));
const { _electron: electron } = require('playwright');
const electronPath = String(require('electron'));

// dist 里的 helper/worker 必须比源码新，否则跑的是上一次构建的旧逻辑。
async function newestMtime(dir) {
  let newest = 0;
  for (const file of await listAllFiles(dir)) newest = Math.max(newest, (await stat(file)).mtimeMs);
  return newest;
}
for (const [artifact, sourceDir] of [
  [join(rootDir, 'dist/native/wick-helper'), join(rootDir, 'native/macos-helper')],
  [join(rootDir, 'dist/electron/voice-worker.mjs'), join(rootDir, 'src/voice')],
]) {
  const info = await stat(artifact).catch(() => null);
  assert.ok(info, `${artifact} 不存在，请先运行 npm run build。`);
  assert.ok(info.mtimeMs >= await newestMtime(sourceDir),
    `${artifact} 早于 ${sourceDir} 的最新改动，请重新构建后再跑 smoke:voice。`);
}

const results = [];
let helperProcess = null;
let workerProcess = null;
function record(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} | ${name}${detail ? ` — ${detail}` : ''}`);
}

async function listAllFiles(dir) {
  const out = [];
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch { return out; }
  for (const entry of entries) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...await listAllFiles(full));
    else out.push(full);
  }
  return out;
}

const userData = await mkdtemp(join(tmpdir(), 'wick-e2e-voice-'));
const dataDir = join(userData, 'data');
let app;

try {
  // Seed a fixture model config so voice E2E tests unlock past the model-readiness gate.
  const piDir = join(dataDir, 'pi');
  await mkdir(piDir, { recursive: true });
  await writeFile(join(piDir, 'auth.json'), JSON.stringify({ openai: { type: 'api_key', key: 'sk-fixture-only' } }));
  await writeFile(join(piDir, 'settings.json'), JSON.stringify({
    version: 3,
    agent: { provider: 'openai', model: 'gpt-5.4-mini', thinkingLevel: 'medium' },
    timeoutMinutes: 5,
    maxTurns: 16,
  }));
  // Pre-seed one regular work task in isolated SQLite so we can test Task vs Home routing cleanly
  const seedStore = new Store(join(dataDir, TASK_DATABASE));
  seedStore.workspace.createTask({
    title: 'E2E目标任务B',
    model: { provider: 'openai', model: 'gpt-5', thinkingLevel: 'medium' },
  });
  seedStore.close();

  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k, v]) => k !== 'ELECTRON_RUN_AS_NODE' && k !== 'ELECTRON_RENDERER_URL' && typeof v === 'string',
    ),
  );
  env.WICK_USER_DATA_DIR = userData;
  env.WICK_BRIDGE_PORT = '0';
  env.WICK_VOICE_SMOKE_MOCK = '1';

  app = await electron.launch({
    executablePath: electronPath,
    args: [rootDir],
    env,
    timeout: 30_000,
  });

  const initialCompanion = await app.firstWindow({ timeout: 30_000 });
  await initialCompanion.waitForURL('wick://app/index.html?window=companion', { waitUntil: 'domcontentloaded' });
  assert.equal(app.windows().length, 1, '语音 E2E 冷启动只应拉起灵动岛，不得弹出工作台');
  await initialCompanion.evaluate(() => window.wick.openMainWindow({ view: 'workbench' }));
  const deadline = Date.now() + 30_000;
  while (app.windows().length < 2 && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  const pages = app.windows();
  assert.equal(pages.length, 2, `Expected 2 Electron windows, got ${pages.length}`);
  await Promise.all(pages.map(page => page.waitForURL(/^wick:\/\/app\/index\.html\?window=(companion|main)$/, { waitUntil: 'domcontentloaded' })));
  const main = pages.find(page => page.url().endsWith('window=main'));
  const companion = pages.find(page => page.url().endsWith('window=companion'));
  assert.ok(main && companion);

  const consoleErrors = [];
  const pageErrors = [];
  for (const [name, page] of [['main', main], ['companion', companion]]) {
    page.on('console', msg => { if (msg.type() === 'error') consoleErrors.push(`${name}: ${msg.text()}`); });
    page.on('pageerror', err => pageErrors.push(`${name}: ${err.message}`));
  }

  await main.getByTestId('nav-workbench').waitFor({ state: 'visible', timeout: 15_000 });
  await companion.getByTestId('companion-root').waitFor({ state: 'attached', timeout: 15_000 });

  const waitForSurface = async (expected, timeout = 8000) => {
    await companion.waitForFunction(
      target => document.querySelector('[data-testid="companion-root"]')?.getAttribute('data-surface') === target,
      expected,
      { timeout },
    );
    if (expected !== 'stealth') await assertIslandBlack(companion);
  };

  const waitForSpeech = (page, partial = true) => expect.poll(() => page.evaluate(async requireText => {
    const state = await window.wick.getVoiceState();
    return state.phase === 'listening' && (!requireText || state.partialTranscript.length > 0);
  }, partial), { intervals: [50], timeout: partial ? 5000 : 30_000 }).toBe(true);

  // --- Scenario 1: Voice Settings + Hotkey Cross-Link + 0o600 Persistence ---
  await main.getByTestId('nav-settings').click();
  await main.locator('.settings-nav button', { hasText: '语音交互' }).click();
  await main.getByRole('heading', { name: '语音交互' }).waitFor({ state: 'visible', timeout: 5000 });

  // Toggle "识别后直接发送" OFF (review mode)
  const autoSendSwitch = main.getByRole('checkbox', { name: '识别后直接发送' });
  await autoSendSwitch.waitFor({ state: 'visible' });
  assert.equal(await autoSendSwitch.getAttribute('aria-checked'), 'true', 'autoSend should default to true');
  await autoSendSwitch.click();
  await main.waitForFunction(() => {
    const sw = document.querySelector('[role="checkbox"][aria-label="识别后直接发送"]');
    return sw?.getAttribute('aria-checked') === 'false';
  });

  // Verify 1.0x label renders cleanly, then switch TTS speed to 1.2x
  await main.getByRole('button', { name: '1.0x' }).waitFor({ state: 'visible' });
  await main.getByRole('button', { name: '1.2x' }).click();
  await main.waitForTimeout(200);

  // Click refresh status ("刷新状态") — exercises live permission probe
  await main.getByRole('button', { name: '刷新状态' }).click();
  await main.waitForTimeout(200);

  // Cross-link to "灵动岛与快捷键" and back
  await main.getByRole('button', { name: '配置语音快捷键' }).click();
  await main.getByRole('heading', { name: '灵动岛与快捷键' }).waitFor({ state: 'visible', timeout: 5000 });
  await main.getByRole('button', { name: '前往语音交互设置' }).click();
  await main.getByRole('heading', { name: '语音交互' }).waitFor({ state: 'visible', timeout: 5000 });

  // Verify persisted data/voice-settings.json + 0o600 mode
  const settingsFile = join(dataDir, 'voice-settings.json');
  const st = await stat(settingsFile);
  assert.equal(st.mode & 0o777, 0o600, `voice-settings.json mode must be 0600, got ${(st.mode & 0o777).toString(8)}`);
  const savedSettings = JSON.parse(await readFile(settingsFile, 'utf8'));
  assert.equal(savedSettings.autoSendAfterTranscription, false);
  assert.equal(savedSettings.ttsSpeed, 1.2);
  record('S1: Voice Settings + Cross-Link + 0600 Persistence', true, 'mode=0600, autoSend=false, ttsSpeed=1.2');

  // --- Scenario 2: Main Window Home Mic -> Workbench-origin listening (island stays idle) -> Stop in Main -> Home Draft ONLY ---
  await main.getByTestId('nav-workbench').click();
  await main.locator('.permanent-chat').waitFor({ state: 'visible', timeout: 8000 });
  await main.getByRole('button', { name: '语音输入' }).click();
  await waitForSpeech(main, false);
  assert.equal(
    await companion.getByTestId('companion-root').getAttribute('data-surface'),
    'idle',
    'Main-window-initiated voice capture must NOT wake the companion island into voice_listening',
  );
  await waitForSpeech(main);
  assert.equal(
    await companion.getByTestId('companion-root').getAttribute('data-surface'),
    'idle',
    'Companion island must stay idle for the duration of main-window voice capture',
  );
  await main.getByRole('button', { name: '停止并识别' }).click();
  await main.waitForFunction(() => {
    const el = document.querySelector('textarea[aria-label="Wick 消息"]');
    return el instanceof HTMLTextAreaElement && el.value.includes('你好，Wick');
  }, null, { timeout: 8000 });
  const homeVal = await main.getByLabel('Wick 消息').inputValue();
  assert.ok(homeVal.includes('你好，Wick'), `Expected Home draft transcript, got: ${homeVal}`);
  await main.getByText('已填入语音转写，请核对后发送。').waitFor({ state: 'visible', timeout: 5000 });
  const compSurfaceAfterMain = await companion.getByTestId('companion-root').getAttribute('data-surface');
  assert.equal(compSurfaceAfterMain, 'idle', `Main-initiated review draft must NOT wake companion (got ${compSurfaceAfterMain})`);
  record('S2: Main Home Mic -> Workbench Listening (Island Idle) -> Stop in Main -> Review Draft ONLY in Main Home', true, `surface=${compSurfaceAfterMain}`);

  await main.getByLabel('Wick 消息').fill('');

  // --- Scenario 3: Task Composer Mic Appends Without Overwriting & Isolates from Home ---
  await main.locator('.task-sidebar button', { hasText: 'E2E目标任务B' }).first().click();
  const taskTextarea = main.locator('textarea').first();
  await taskTextarea.waitFor({ state: 'visible', timeout: 8000 });
  await taskTextarea.fill('请补充：');
  await main.getByRole('button', { name: '语音输入' }).click();
  await waitForSpeech(main, false);
  assert.equal(
    await companion.getByTestId('companion-root').getAttribute('data-surface'),
    'idle',
    'Task-composer-initiated voice capture must NOT wake the companion island into voice_listening',
  );
  await waitForSpeech(main);
  assert.equal(
    await companion.getByTestId('companion-root').getAttribute('data-surface'),
    'idle',
    'Companion island must stay idle during task-composer voice capture',
  );
  await main.getByRole('button', { name: '停止并识别' }).click();
  await main.waitForFunction(() => {
    const el = document.querySelector('textarea');
    return Boolean(el && el.value.includes('请补充：') && el.value.includes('你好，Wick'));
  }, null, { timeout: 8000 });
  assert.equal(
    await companion.getByTestId('companion-root').getAttribute('data-surface'),
    'idle',
    'Task-composer review draft must stay in main window without waking companion',
  );
  const taskVal = await taskTextarea.inputValue();
  assert.ok(taskVal.startsWith('请补充：') && taskVal.includes('你好，Wick'), `Task draft should append cleanly, got: ${taskVal}`);
  await main.getByRole('button', { name: '返回专属对话' }).click();
  await main.locator('.permanent-chat').waitFor({ state: 'visible', timeout: 8000 });
  assert.equal(await main.getByLabel('Wick 消息').inputValue(), '', 'Home composer must NOT receive Task transcript');
  record('S3: Task Mic Appends Cleanly & Isolates from Home', true);

  // --- Scenario 4: Companion-Initiated Home Review Draft While Main Views Task B ---
  await main.locator('.task-sidebar button', { hasText: 'E2E目标任务B' }).first().click();
  await taskTextarea.waitFor({ state: 'visible', timeout: 8000 });
  const taskValBefore = await taskTextarea.inputValue();
  await companion.evaluate(() => window.wick.startVoiceCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' }));
  await waitForSurface('voice_listening');
  await waitForSpeech(companion);
  if ((await companion.evaluate(() => window.wick.getCompanionState())).displayGeometry.form === 'notch') {
    const notch = companion.locator('.island-form-notch.island-surface-voice_listening');
    await notch.scrollIntoViewIfNeeded();
    const { x, width } = await notch.boundingBox();
    // The SVG can compute as opaque black while its parent clips everything outside the shell.
    const png = await companion.screenshot({ omitBackground: true, scale: 'css' });
    const corners = await app.evaluate(({ nativeImage }, { data, positions }) => {
      const pixels = nativeImage.createFromBuffer(Buffer.from(data, 'base64')).toBitmap();
      return positions.map(left => pixels.readUInt32LE(Math.floor(left) * 4));
    }, { data: png.toString('base64'), positions: [x - 3, x + width + 3] });
    assert.deepEqual(corners, [0xff000000, 0xff000000], '聆听时刘海两侧外伸的弧角必须贴顶且不透明');
  }
  await companion.getByRole('button', { name: '停止并识别' }).click();
  await waitForSurface('input', 8000);
  await companion.waitForFunction(() => {
    const el = document.querySelector('textarea');
    return Boolean(el && el.value.includes('你好，Wick'));
  }, null, { timeout: 8000 });
  assert.equal(await taskTextarea.inputValue(), taskValBefore, 'Main Task B draft must NOT be polluted by Companion Home draft');
  await companion.locator('textarea').first().fill('');
  await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));
  await waitForSurface('idle', 5000);
  record('S4: Companion Home Review Draft Stays in Companion & Does Not Clobber Main Task B', true);

  // --- Scenario 5: Cancel via Close Button Produces Zero Draft ---
  await companion.evaluate(() => window.wick.startVoiceCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' }));
  await waitForSurface('voice_listening');
  await companion.getByRole('button', { name: '取消语音' }).click();
  await waitForSurface('idle', 5000);
  const voiceStateAfterCancel = await companion.evaluate(() => window.wick.getVoiceState());
  assert.equal(voiceStateAfterCancel.phase, 'idle');
  record('S5: Cancel via Cancel Button Discards Cleanly (Zero Draft)', true);

  // --- Scenario 6: Cancel via Escape While Main Window Has Focus ---
  await main.bringToFront();
  await companion.evaluate(() => window.wick.startVoiceCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' }));
  await waitForSurface('voice_listening');
  await main.keyboard.press('Escape');
  await waitForSurface('idle', 5000);
  const voiceStateAfterEsc = await main.evaluate(() => window.wick.getVoiceState());
  assert.equal(voiceStateAfterEsc.phase, 'idle');
  record('S6: Escape in Main Window Cancels Active Voice Capture', true);

  // --- Scenario 7: Stealth Exit on Explicit Voice Capture ---
  await companion.evaluate(() => window.wick.setCompanionStealth({ stealth: true }));
  await waitForSurface('stealth', 5000);
  await companion.evaluate(() => window.wick.startVoiceCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' }));
  await waitForSurface('voice_listening', 5000);
  const compAfterWake = await companion.evaluate(() => window.wick.getCompanionState());
  assert.equal(compAfterWake.stealth, false, 'Voice capture must exit stealth mode');
  await companion.getByRole('button', { name: '取消语音' }).click();
  await waitForSurface('idle', 5000);
  record('S7: Explicit Voice Wake Exits Stealth Mode', true);

  // --- Scenario 8: Auto-Send ON + model rejects credentials -> send_failed draft ---
  await app.evaluate((_, fixture) => {
    process.env.NODE_OPTIONS = `--import=${fixture}`;
  }, new URL('../test/fixtures/voice-model-failure.mjs', import.meta.url).href);
  const currentVoice = await main.evaluate(() => window.wick.getVoiceState());
  await main.evaluate(settings => window.wick.setVoiceSettings({ ...settings, autoSendAfterTranscription: true }), currentVoice.settings);

  // Explicit attachments stay in the composer even when bare speech normally sends immediately.
  const picked = join(userData, 'voice-image.png');
  await writeFile(picked, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64'));
  await app.evaluate(({ dialog }, path) => {
    const original = dialog.showOpenDialog;
    dialog.showOpenDialog = async () => {
      dialog.showOpenDialog = original;
      return { canceled: false, filePaths: [path] };
    };
  }, picked);
  await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }));
  const beforePhoto = await companion.evaluate(async () => (await window.wick.getHome()).messages.length);
  await companion.getByRole('button', { name: '添加文件', exact: true }).click();
  const photo = companion.getByRole('button', { name: '移除图片 voice-image.png' });
  await photo.waitFor({ timeout: 5000 });
  await companion.getByRole('button', { name: '语音输入', exact: true }).click();
  await waitForSurface('voice_listening', 5000);
  await waitForSpeech(companion);
  await companion.getByRole('button', { name: '停止并识别' }).click();
  await waitForSurface('input', 8000);
  await companion.getByText('已填入语音转写，请核对后发送。', { exact: true }).waitFor({ timeout: 5000 });
  assert.equal(await companion.evaluate(async () => (await window.wick.getHome()).messages.length), beforePhoto);
  await assert.rejects(stat(join(userData, 'voice-model-status')), { code: 'ENOENT' });
  assert.ok(await photo.isVisible());
  const photoDraft = companion.getByTestId('companion-command-input');
  assert.match(await photoDraft.inputValue(), /你好，Wick/);
  await photo.click();
  await photo.waitFor({ state: 'detached' });
  await photoDraft.fill('');
  await companion.evaluate(() => window.wick.setCompanionSurface({ action: 'collapse' }));
  await waitForSurface('idle', 5000);
  record('S7b: Picked Image + Auto-Send ON -> Review in Original Draft', true);

  await companion.evaluate(() => window.wick.startVoiceCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' }));
  await waitForSurface('voice_listening', 5000);
  await waitForSpeech(companion);
  await companion.getByRole('button', { name: '停止并识别' }).click();
  await waitForSurface('input', 8000);
  await companion.waitForFunction(() => {
    const el = document.querySelector('textarea');
    return Boolean(el && el.value.includes('你好，Wick'));
  }, null, { timeout: 8000 });
  const alertText = await companion.evaluate(() => document.querySelector('[role="alert"]')?.textContent?.trim() ?? '');
  const failureState = await companion.evaluate(() => window.wick.getVoiceState());
  const visibleFailure = alertText || (failureState.phase === 'error' ? failureState.error?.message ?? 'error' : '');
  assert.ok(visibleFailure, `自动发送失败必须给用户可见的错误提示，当前 phase=${failureState.phase}`);
  assert.equal(await readFile(join(userData, 'voice-model-status'), 'utf8'), '401');
  record('S8: Auto-Send Failure Preserves Transcript in Draft (Zero Lost Speech)', true, `visibleError=${visibleFailure.slice(0, 40)}`);

  // --- Scenario 9: IslandDrawer Speaker Toggle Persists ttsEnabled ---
  const ttsBefore = (await companion.evaluate(() => window.wick.getVoiceState())).settings.ttsEnabled;
  const speakerBtn = companion.getByRole('button', { name: '语音播报' });
  await speakerBtn.waitFor({ state: 'visible', timeout: 5000 });
  assert.equal(await speakerBtn.getAttribute('aria-pressed'), String(ttsBefore));
  await speakerBtn.click();
  await companion.waitForTimeout(300);
  const ttsAfter = (await companion.evaluate(() => window.wick.getVoiceState())).settings.ttsEnabled;
  assert.equal(ttsAfter, !ttsBefore, 'Drawer speaker button must toggle ttsEnabled');
  assert.equal(await speakerBtn.getAttribute('aria-pressed'), String(ttsAfter));
  if (!ttsAfter) await speakerBtn.click();
  await companion.locator('[aria-label="语音播报"][aria-pressed="true"]').waitFor({ timeout: 3000 });
  await companion.getByRole('combobox', { name: '发送目标' }).click({ timeout: 5000 });
  await companion.getByRole('option', { name: '对话选项' }).click({ timeout: 5000 });
  const modelPicker = companion.getByRole('button', { name: '选择模型' });
  await modelPicker.waitFor({ state: 'visible', timeout: 3000 });
  await speakerBtn.focus();
  await companion.keyboard.press('Enter');
  await companion.locator('[aria-label="语音播报"][aria-pressed="false"]').waitFor({ timeout: 3000 });
  await companion.keyboard.press('Escape');
  await modelPicker.waitFor({ state: 'hidden', timeout: 3000 });
  assert.ok(await speakerBtn.isVisible(), '关闭对话选项后，输入框仍保留语音播报');
  assert.ok(await companion.getByTestId('companion-command-input').evaluate(el => document.activeElement === el),
    '键盘关闭对话选项后焦点应回到输入框');
  await companion.keyboard.press('Escape');
  await companion.getByTestId('companion-command-input').waitFor({ state: 'hidden', timeout: 3000 });
  record('S9: IslandDrawer Speaker Button Toggles ttsEnabled', true, `${ttsBefore} -> ${ttsAfter}`);

  // --- Scenario 9b: Combo Voice Hotkey Registration + Restore ---
  const beforeCombo = (await main.evaluate(() => window.wick.getVoiceState())).settings;
  const afterCombo = await main.evaluate(settings => window.wick.setVoiceSettings({ ...settings, voiceHotkey: 'Alt+Shift+V' }), beforeCombo);
  assert.equal(afterCombo.settings.voiceHotkey, 'Alt+Shift+V');
  const restoredKey = await main.evaluate(settings => window.wick.setVoiceSettings({ ...settings, voiceHotkey: 'RightOption' }), afterCombo.settings);
  assert.equal(restoredKey.settings.voiceHotkey, 'RightOption');
  record('S9b: Combo Voice Hotkey Switch & Restore to RightOption', true);

  await app.close();
  app = null;

  // --- Scenario 10: Zero Audio Files on Disk & Zero Console/Page Errors ---
  const allFiles = await listAllFiles(userData);
  const audioFiles = allFiles.filter(file => /\.(wav|pcm|mp3|ogg|m4a|raw|aiff|flac)$/i.test(file));
  assert.deepEqual(audioFiles, [], `Found forbidden audio files on disk: ${audioFiles.join(', ')}`);
  assert.deepEqual(consoleErrors, [], `Console errors: ${consoleErrors.join('; ')}`);
  assert.deepEqual(pageErrors, [], `Page errors: ${pageErrors.join('; ')}`);
  record('S10: Zero Audio Files on Disk & Zero Console/Page Errors', true, `${allFiles.length} profile files checked`);

  // --- Scenario 11: Real wick-helper Binary Live Voice Protocol E2E ---
  const helperBin = join(rootDir, 'dist/native/wick-helper');
  const helper = spawn(helperBin, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  helperProcess = helper;
  const helperExit = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('helper exit timeout')), 8000);
    helper.once('exit', code => { clearTimeout(timer); resolve(code); });
    helper.once('error', err => { clearTimeout(timer); reject(err); });
  });
  const rl = createInterface({ input: helper.stdout });
  const queue = [];
  const waiters = [];
  rl.on('line', line => {
    let msg;
    try { msg = JSON.parse(line); } catch { msg = null; }
    const idx = waiters.findIndex(w => w.pred(msg));
    if (idx >= 0) waiters.splice(idx, 1)[0].res(msg);
    else queue.push(msg);
  });
  const nextMsg = pred => {
    const idx = queue.findIndex(pred);
    if (idx >= 0) return Promise.resolve(queue.splice(idx, 1)[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('helper msg timeout')), 8000);
      waiters.push({ pred, res: msg => { clearTimeout(timer); resolve(msg); } });
    });
  };
  const sendCmd = async (cmd, extra = {}) => {
    const id = `${cmd}-${randomUUID()}`;
    helper.stdin.write(`${JSON.stringify({ v: 1, id, cmd, ...extra })}\n`);
    return nextMsg(msg => msg?.kind === 'response' && msg?.id === id);
  };
  const ready = await nextMsg(msg => msg?.kind === 'event' && msg?.event === 'ready');
  assert.ok(ready.capabilities.includes('native_speech'), `Missing native_speech: ${JSON.stringify(ready.capabilities)}`);
  for (const key of ['right_option', 'left_option', 'fn', 'none']) {
    const r = await sendCmd('set_voice_hotkey', { key, holdMs: 300 });
    assert.equal(r.ok, true, `set_voice_hotkey ${key} failed: ${JSON.stringify(r)}`);
  }
  const badKey = await sendCmd('set_voice_hotkey', { key: 'bogus_key', holdMs: 300 });
  assert.equal(badKey.ok, false, 'bogus_key must be rejected');
  const perms = await sendCmd('get_speech_permissions');
  assert.equal(perms.ok, true);
  assert.ok(['not-determined', 'granted', 'denied', 'restricted', 'unknown'].includes(perms.data.microphone));
  assert.ok(['not-determined', 'granted', 'denied', 'restricted', 'unknown'].includes(perms.data.speechRecognition));
  const stopIdle = await sendCmd('stop_playback');
  assert.equal(stopIdle.ok, true);
  const cancelIdle = await sendCmd('cancel_audio_capture');
  assert.equal(cancelIdle.ok, true);
  helper.stdin.write('{not-json\n');
  const pingAfterBad = await sendCmd('ping');
  assert.equal(pingAfterBad.ok, true);
  const shut = await sendCmd('shutdown');
  assert.equal(shut.ok, true);
  assert.equal(await helperExit, 0);
  rl.close();
  record('S11: Real wick-helper Live Voice Protocol E2E', true, `perms=${JSON.stringify(perms.data)}`);

  // --- Scenario 12: Model Download + Real doctor.mjs CLI Redaction E2E ---
  const fixtureBytes = Buffer.from('fixture-silero-vad-onnx-bytes-for-voice-e2e');
  const fixtureSha256 = createHash('sha256').update(fixtureBytes).digest('hex');
  const mgr = withNetwork
    ? new VoiceModelManager({ userDataDir: userData, fetchFn: (url, init) => fetch(url, init) })
    : new VoiceModelManager({
        userDataDir: userData,
        fetchFn: async () => new Response(fixtureBytes, {
          status: 200,
          headers: { 'content-length': String(fixtureBytes.byteLength) },
        }),
        manifest: {
          'vad-silero': {
            ...VOICE_MODEL_MANIFEST['vad-silero'],
            sizeBytes: fixtureBytes.byteLength,
            sha256: fixtureSha256,
          },
        },
      });
  await mgr.init();
  const dl = await mgr.download('vad-silero', { mirror: 'cn' });
  assert.equal(dl.installed, true);
  const expectedVadBytes = withNetwork ? VOICE_MODEL_MANIFEST['vad-silero'].sizeBytes : fixtureBytes.byteLength;
  assert.equal(dl.bytesTotal, expectedVadBytes);

  const doctorRaw = execFileSync(process.execPath, [join(rootDir, 'scripts/doctor.mjs'), '--json'], {
    env: { ...process.env, WICK_USER_DATA_DIR: userData },
    encoding: 'utf8',
    timeout: 15_000,
  });
  assert.equal(doctorRaw.includes('你好，Wick'), false, 'doctor output must NEVER contain transcript text');
  const doctor = JSON.parse(doctorRaw);
  assert.equal(doctor.nativeHelper?.helperPrivacyPlistOk, true, `helperPrivacyPlistOk must be true: ${JSON.stringify(doctor.nativeHelper)}`);
  assert.ok(doctor.voice, 'doctor report must include voice section');
  assert.equal(doctor.voice.helperNativeSpeech, true, `doctor.voice.helperNativeSpeech must be true, got ${JSON.stringify(doctor.voice)}`);
  assert.ok(
    doctor.voice.permissions && typeof doctor.voice.permissions.microphone === 'string' && typeof doctor.voice.permissions.speechRecognition === 'string',
    `doctor.voice.permissions must report live macOS states, got ${JSON.stringify(doctor.voice.permissions)}`,
  );
  assert.equal(doctor.voice.settings?.ttsSpeed, 1.2);
  assert.equal(doctor.voice.models?.['vad-silero']?.files, 1);
  assert.equal(doctor.voice.models?.['vad-silero']?.bytes, expectedVadBytes);
  record(
    `S12: ${withNetwork ? 'Real CN' : 'Offline Fixture'} vad-silero Download + doctor.mjs Live Permissions & Redacted Diagnostics E2E`,
    true,
    `helperNativeSpeech=true, helperPrivacyPlistOk=true, vadBytes=${doctor.voice.models['vad-silero'].bytes}`,
  );

  // --- Scenario 13: Real Compiled dist/electron/voice-worker.mjs Fork & IPC Protocol E2E ---
  const workerPath = join(rootDir, 'dist/electron/voice-worker.mjs');
  const worker = fork(workerPath, [], { stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  workerProcess = worker;
  const workerMsgs = [];
  const workerWaiters = [];
  worker.on('message', msg => {
    const idx = workerWaiters.findIndex(w => w.pred(msg));
    if (idx >= 0) workerWaiters.splice(idx, 1)[0].res(msg);
    else workerMsgs.push(msg);
  });
  const nextWorkerMsg = pred => {
    const idx = workerMsgs.findIndex(pred);
    if (idx >= 0) return Promise.resolve(workerMsgs.splice(idx, 1)[0]);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('voice-worker timeout')), 8000);
      workerWaiters.push({ pred, res: msg => { clearTimeout(timer); resolve(msg); } });
    });
  };
  const workerExited = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('voice-worker exit timeout')), 8000);
    worker.once('exit', code => { clearTimeout(timer); resolve(code); });
  });
  const missingId = randomUUID();
  worker.send({
    id: missingId,
    type: 'init_stt',
    vadModelPath: join(mgr.getModelDir('vad-silero'), 'silero_vad.onnx'),
    sttModelDir: join(userData, 'nonexistent-stt'),
    languageHint: 'auto',
  });
  const missingRes = await nextWorkerMsg(msg => msg?.id === missingId);
  assert.equal(missingRes.ok, false);
  assert.equal(missingRes.code, 'model_missing');
  // 模型文件齐全但内容非法：失败码既不能是 model_missing 也不能是 runtime_unavailable，
  // 说明 sherpa-onnx-node 在编译产物里真的加载过。
  const probeDir = join(userData, 'stt-probe');
  await mkdir(probeDir, { recursive: true });
  await writeFile(join(probeDir, 'tokens.txt'), 'x 0\n');
  await writeFile(join(probeDir, 'model.int8.onnx'), 'not-an-onnx-model');
  const loadId = randomUUID();
  worker.send({
    id: loadId,
    type: 'init_stt',
    vadModelPath: join(mgr.getModelDir('vad-silero'), 'silero_vad.onnx'),
    sttModelDir: probeDir,
    languageHint: 'auto',
  });
  const loadRes = await nextWorkerMsg(msg => msg?.id === loadId);
  assert.equal(loadRes.ok, false, `残缺模型必须初始化失败: ${JSON.stringify(loadRes)}`);
  assert.notEqual(loadRes.code, 'model_missing', '模型文件齐全时不应报 model_missing');
  assert.notEqual(loadRes.code, 'runtime_unavailable', 'sherpa-onnx-node 必须能在打包产物内加载');
  const cancelId = randomUUID();
  worker.send({ id: cancelId, type: 'cancel_stt' });
  const cancelRes = await nextWorkerMsg(msg => msg?.id === cancelId);
  assert.equal(cancelRes.ok, true);
  const relId = randomUUID();
  worker.send({ id: relId, type: 'release_models' });
  const relRes = await nextWorkerMsg(msg => msg?.id === relId);
  assert.equal(relRes.ok, true);
  const shutId = randomUUID();
  worker.send({ id: shutId, type: 'shutdown' });
  const shutRes = await nextWorkerMsg(msg => msg?.id === shutId);
  assert.equal(shutRes.ok, true);
  assert.equal(await workerExited, 0);
  record('S13: Real Compiled dist/electron/voice-worker.mjs Process Protocol E2E', true);

  assert.ok(results.every(result => result.ok));
  console.log(`\nALL ${results.length} E2E SCENARIOS PASSED`);
} catch (error) {
  console.error('E2E FAILURE:', error);
  process.exitCode = 1;
} finally {
  await app?.close().catch(() => {});
  helperProcess?.kill('SIGKILL');
  workerProcess?.kill('SIGKILL');
  await rm(userData, { recursive: true, force: true });
}
