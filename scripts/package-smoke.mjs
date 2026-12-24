import assert from 'node:assert/strict';
import { spawn, execFileSync, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, mkdtemp, readFile, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { createInterface } from 'node:readline';
import { _electron as electron } from 'playwright';
import { inspectRunningProfile } from './profile-preflight.mjs';

if (process.platform !== 'darwin') throw new Error('package:smoke 目前只验证 macOS 产物。');

const archDir = process.arch === 'arm64' ? 'mac-arm64' : 'mac';
const appBundle = await realpath(process.env.WICK_APP ?? join(process.cwd(), 'release', archDir, 'Wick.app'));
const resources = join(appBundle, 'Contents/Resources');
const extensionRoot = resolve(resources, 'extensions/chromium');
const helperBinary = resolve(resources, 'native/wick-helper');
const userData = await mkdtemp(join(tmpdir(), 'wick-package-smoke-'));
let app;
try {
  await access(join(extensionRoot, 'manifest.json'));
  await access(helperBinary);
  // helper 只能以 extraResources 形式存在；asar 里再出现一份会让签名与权限判定各说各话。
  const asarContents = await readFile(join(resources, 'app.asar'));
  assert.equal(asarContents.includes('dist/native/wick-helper'), false, 'app.asar 不得包含 dist/native/wick-helper 副本');
  assert.notEqual((await stat(helperBinary)).mode & 0o111, 0, 'wick-helper 必须可执行。');
  const helperPlist = execFileSync('otool', ['-P', helperBinary], { encoding: 'utf8' });
  for (const key of ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription', 'NSScreenCaptureUsageDescription']) {
    assert.ok(helperPlist.includes(key), `wick-helper 二进制缺少内嵌 ${key}（tccd 只读取 helper 自身的 __TEXT,__info_plist）`);
  }
  const infoPlist = JSON.parse(execFileSync('plutil', ['-convert', 'json', '-o', '-', join(appBundle, 'Contents/Info.plist')], { encoding: 'utf8' }));
  for (const key of ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription', 'NSScreenCaptureUsageDescription']) {
    assert.ok(typeof infoPlist[key] === 'string' && infoPlist[key].length > 0, `打包产物 Info.plist 缺少 ${key}`);
  }
  const helper = spawn(helperBinary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  const helperExited = new Promise((resolveExit, rejectExit) => {
    const timer = setTimeout(() => rejectExit(new Error('wick-helper 未在 shutdown 后退出。')), 10_000);
    helper.once('error', error => { clearTimeout(timer); rejectExit(error); });
    helper.once('exit', code => { clearTimeout(timer); resolveExit(code); });
  });
  const lines = createInterface({ input: helper.stdout });
  const mailbox = [];
  const waiters = [];
  lines.on('line', line => {
    let message;
    try { message = JSON.parse(line); } catch { message = null; }
    const waiter = waiters.findIndex(item => item.predicate(message));
    if (waiter >= 0) waiters.splice(waiter, 1)[0].resolve(message);
    else mailbox.push(message);
  });
  const nextMessage = predicate => {
    const index = mailbox.findIndex(predicate);
    if (index >= 0) return Promise.resolve(mailbox.splice(index, 1)[0]);
    return new Promise((resolveMessage, reject) => {
      const timer = setTimeout(() => reject(new Error('wick-helper 握手超时。')), 10_000);
      waiters.push({ predicate, resolve: message => { clearTimeout(timer); resolveMessage(message); } });
    });
  };
  const ready = await nextMessage(message => message?.kind === 'event' && message?.event === 'ready');
  assert.equal(ready.v, 1);
  assert.ok(ready.capabilities.includes('display_geometry') && ready.capabilities.includes('drag_monitor'));
  assert.ok(ready.capabilities.includes('native_speech'), 'wick-helper 必须声明 native_speech 能力');
  assert.ok(ready.capabilities.includes('desktop_control'), '打包产物的 wick-helper 必须声明 desktop_control 能力');
  const pingId = `ping-${randomUUID()}`;
  helper.stdin.write(`${JSON.stringify({ v: 1, id: pingId, cmd: 'ping' })}\n`);
  const ping = await nextMessage(message => message?.kind === 'response' && message?.id === pingId);
  assert.equal(ping.ok, true);
  assert.equal(ping.data.pong, true);
  const shutdownId = `shutdown-${randomUUID()}`;
  helper.stdin.write(`${JSON.stringify({ v: 1, id: shutdownId, cmd: 'shutdown' })}\n`);
  const shutdown = await nextMessage(message => message?.kind === 'response' && message?.id === shutdownId);
  assert.equal(shutdown.ok, true);
  const exitCode = await helperExited;
  lines.close();
  assert.equal(exitCode, 0);
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([k, v]) => k !== 'ELECTRON_RUN_AS_NODE' && k !== 'ELECTRON_RENDERER_URL' && typeof v === 'string',
    ),
  );
  env.WICK_USER_DATA_DIR = userData;
  env.WICK_BRIDGE_PORT = '0';
  app = await electron.launch({
    executablePath: join(appBundle, 'Contents/MacOS/Wick'),
    env,
    timeout: 30_000,
  });
  const companionPage = await app.firstWindow({ timeout: 30_000 });
  await companionPage.waitForURL('wick://app/index.html?window=companion', { waitUntil: 'domcontentloaded' });
  await new Promise(resolve => setTimeout(resolve, 400));
  assert.equal(app.windows().length, 1, '打包产物冷启动只应拉起灵动岛，不得自动弹出工作台');
  await companionPage.evaluate(() => window.wick.openMainWindow({ view: 'workbench' }));
  const deadline = Date.now() + 30_000;
  while (app.windows().length < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
  const pages = app.windows();
  assert.equal(pages.length, 2);
  const appProcess = app.process();
  assert.ok(appProcess?.pid, '打包产物主进程必须暴露有效 PID，才能检查子进程 profile 隔离。');
  const profileReport = inspectRunningProfile({
    rootPid: appProcess.pid,
    appBundle,
    userData,
    forbiddenProfiles: [join(homedir(), 'Library', 'Application Support', 'Wick')],
  });
  assert.equal(profileReport.ok, true, `打包产物子进程必须全部使用隔离 profile: ${JSON.stringify(profileReport)}`);
  await Promise.all(pages.map(page => page.waitForURL(/^wick:\/\/app\/index\.html\?window=(companion|main)$/, { waitUntil: 'domcontentloaded' })));
  assert.deepEqual(pages.map(page => page.url()).sort(), [
    'wick://app/index.html?window=companion',
    'wick://app/index.html?window=main',
  ]);
  const page = pages.find(page => page.url().endsWith('?window=main'));
  assert.ok(page);
  // 渲染进程的报错在打包产物里最容易静默消失：两个窗口都要盯着。
  const pageErrors = [];
  for (const window of pages) {
    window.on('pageerror', error => pageErrors.push(`pageerror: ${error.message}`));
    window.on('console', message => {
      if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`);
    });
  }
  await page.waitForTimeout(2_000);
  const state = await page.evaluate(() => ({
    title: document.title,
    api: typeof window.wick?.getWorkspace,
  }));
  const agent = await page.evaluate(() => window.wick.getAgentState());
  const bridge = await page.evaluate(() => window.wick.getBrowserBridgeInfo());
  assert.match(state.title, /Wick/);
  assert.equal(state.api, 'function');
  assert.ok(Array.isArray(agent.catalog) && agent.catalog.length > 0, 'Pi Worker 未返回模型目录。');
  assert.equal(bridge.running, true);
  assert.equal('pairingToken' in bridge, false, 'Renderer 不得暴露任何配对凭证');
  assert.ok(Array.isArray(bridge.pairedBrowsers));
  assert.equal(resolve(bridge.extensionPath), extensionRoot);
  const companion = await page.evaluate(async () => window.wick.getCompanionState());
  assert.equal(companion.helperStatus, 'ready', '打包产物里的 wick-helper 必须握手成功');
  const voice = await page.evaluate(() => window.wick.getVoiceState());
  for (const key of ['phase', 'permissions', 'models', 'settings', 'workerStatus']) {
    assert.ok(key in voice, `VoiceStateSnapshot 缺少 ${key}`);
  }
  assert.equal(typeof voice.audioLevel, 'number');
  assert.equal(voice.helperSpeechAvailable, true, '打包产物里的 wick-helper 必须声明原生语音能力');
  const screenSettings = await page.evaluate(() => window.wick.getScreenSettings());
  for (const key of ['autoContextEnabled', 'desktopControlEnabled', 'ephemeral']) {
    assert.ok(key in screenSettings, `ScreenSettings 缺少 ${key}`);
  }
  const permission = await page.evaluate(() => window.wick.getScreenPermission());
  assert.ok(['granted', 'denied', 'unknown', 'restricted', 'not-determined'].includes(permission),
    `ScreenPermissionStatus 非法: ${String(permission)}`);
  const voiceJson = JSON.stringify(voice);
  for (const forbidden of ['pcm16', 'audioChunk', 'rawAudio', 'rt_', 'sk-']) {
    assert.equal(voiceJson.includes(forbidden), false, `VoiceStateSnapshot 不得暴露原始音频或密钥: ${forbidden}`);
  }
  assert.deepEqual(pageErrors, [], '打包产物的渲染进程不得出现 console/page 错误');
  // sherpa-onnx 是 asarUnpack 的原生模块：必须在打包后的资源路径里也能加载。
  // 打包后的原生模块用产物自带的二进制以 ELECTRON_RUN_AS_NODE 加载：这才是真实运行时路径。
  const sherpaProbe = spawnSync(
    join(appBundle, 'Contents/MacOS/Wick'),
    ['-e', 'try { process.stdout.write(String(Object.keys(require(process.argv[1])).length)); } catch (error) { process.stdout.write(`ERR ${error.code ?? error.message}`); }', join(resources, 'app.asar.unpacked/node_modules/sherpa-onnx-node')],
    { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8' },
  );
  const sherpaLoadable = Number(sherpaProbe.stdout) > 0;
  assert.equal(sherpaLoadable, true, `打包产物必须能加载 sherpa-onnx-node: ${sherpaProbe.stdout || sherpaProbe.stderr}`);
  console.log(`Package smoke passed: ${appBundle}`);
} finally {
  await app?.close().catch(() => {});
  await rm(userData, { recursive: true, force: true });
}
