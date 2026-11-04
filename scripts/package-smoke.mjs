import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright';
import { createBrowserWorker } from '../src/worker-runtime.ts';
import { createLocalBrowserExecutor } from '../src/worker-local.ts';

if (process.platform !== 'darwin') throw new Error('package:smoke 目前只验证 macOS 产物。');

const appBundle = process.env.GOALLEAD_APP ?? join(process.cwd(), 'release/mac-arm64/GoalLead.app');
const resources = join(appBundle, 'Contents/Resources');
const userData = await mkdtemp(join(tmpdir(), 'goallead-package-smoke-'));
const browserRoot = join(resources, 'workers/browser');
const python = join(browserRoot, '.venv/bin/python');
const worker = createBrowserWorker({
  id: randomUUID(),
  executor: createLocalBrowserExecutor({
    workspace: join(userData, 'browser'),
    command: [python, join(browserRoot, 'browser_use_cli.py')],
    launcherCommand: [python, join(browserRoot, 'launcher.py')],
  }),
});
let app;
try {
  const failed = await worker.execute({ executionId: randomUUID(), session: 'smoke', code: 'nonexistent_package_smoke_helper()', timeoutMs: 30_000 });
  assert.equal(failed.outcome, 'failed', JSON.stringify(failed));
  assert.notEqual(failed.exitCode, 0);
  assert.match(failed.stderr, /NameError/);
  const executed = await worker.execute({ executionId: randomUUID(), session: 'smoke', code: "print('PACKAGE_BROWSER_READY')\nprint(js('1 + 1'))", timeoutMs: 30_000 });
  assert.equal(executed.outcome, 'completed', JSON.stringify(executed));
  assert.match(executed.stdout, /PACKAGE_BROWSER_READY\s+2/);
  await worker.close();
  app = await electron.launch({
    executablePath: join(appBundle, 'Contents/MacOS/GoalLead'),
    env: { ...process.env, GOALLEAD_USER_DATA_DIR: userData },
    timeout: 30_000,
  });
  const page = await app.firstWindow({ timeout: 30_000 });
  await page.waitForLoadState('domcontentloaded');
  assert.equal(page.url(), 'goallead://app/index.html');
  await page.waitForTimeout(2_000);
  const state = await page.evaluate(() => ({
    title: document.title,
    api: typeof window.goallead?.getWorkspace,
  }));
  const agent = await page.evaluate(() => window.goallead.getAgentState());
  assert.match(state.title, /GoalLead/);
  assert.equal(state.api, 'function');
  assert.ok(Array.isArray(agent.catalog) && agent.catalog.length > 0, 'Pi Worker 未返回模型目录。');
  const chromium = await readdir(join(browserRoot, 'chromium'), { recursive: true });
  assert.ok(chromium.some(path => path.endsWith('chrome-headless-shell')), '随包 Chromium 缺失。');
  console.log(`Package smoke passed: ${appBundle}`);
} finally {
  try { await worker.close(); }
  finally {
    await app?.close().catch(() => {});
    await rm(userData, { recursive: true, force: true });
  }
}
