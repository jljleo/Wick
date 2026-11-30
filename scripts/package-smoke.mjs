import assert from 'node:assert/strict';
import { access, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron as electron } from 'playwright';

if (process.platform !== 'darwin') throw new Error('package:smoke 目前只验证 macOS 产物。');

const appBundle = process.env.GOALLEAD_APP ?? join(process.cwd(), 'release/mac-arm64/GoalLead.app');
const resources = join(appBundle, 'Contents/Resources');
const extensionRoot = resolve(resources, 'extensions/chromium');
const userData = await mkdtemp(join(tmpdir(), 'goallead-package-smoke-'));
let app;
try {
  await access(join(extensionRoot, 'manifest.json'));
  const env = { ...process.env, GOALLEAD_USER_DATA_DIR: userData, GOALLEAD_BRIDGE_PORT: '0' };
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.ELECTRON_RENDERER_URL;
  app = await electron.launch({
    executablePath: join(appBundle, 'Contents/MacOS/GoalLead'),
    env,
    timeout: 30_000,
  });
  await app.firstWindow({ timeout: 30_000 });
  const deadline = Date.now() + 30_000;
  while (app.windows().length < 2 && Date.now() < deadline) await new Promise(resolve => setTimeout(resolve, 50));
  const pages = app.windows();
  assert.equal(pages.length, 2);
  await Promise.all(pages.map(page => page.waitForURL(/^goallead:\/\/app\/index\.html\?window=(companion|main)$/, { waitUntil: 'domcontentloaded' })));
  assert.deepEqual(pages.map(page => page.url()).sort(), [
    'goallead://app/index.html?window=companion',
    'goallead://app/index.html?window=main',
  ]);
  const page = pages.find(page => page.url().endsWith('?window=main'));
  assert.ok(page);
  await page.waitForTimeout(2_000);
  const state = await page.evaluate(() => ({
    title: document.title,
    api: typeof window.goallead?.getWorkspace,
  }));
  const agent = await page.evaluate(() => window.goallead.getAgentState());
  const bridge = await page.evaluate(() => window.goallead.getBrowserBridgeInfo());
  assert.match(state.title, /WALLA/);
  assert.equal(state.api, 'function');
  assert.ok(Array.isArray(agent.catalog) && agent.catalog.length > 0, 'Pi Worker 未返回模型目录。');
  assert.equal(bridge.running, true);
  assert.equal('pairingToken' in bridge, false, 'Renderer 不得暴露任何配对凭证');
  assert.ok(Array.isArray(bridge.pairedBrowsers));
  assert.equal(resolve(bridge.extensionPath), extensionRoot);
  console.log(`Package smoke passed: ${appBundle}`);
} finally {
  await app?.close().catch(() => {});
  await rm(userData, { recursive: true, force: true });
}
