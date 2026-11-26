import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { contentSecurityPolicy } from '../src/electron/csp.mjs';

const fixture = fileURLToPath(new URL('./fixtures/react-workspace-ui.mjs', import.meta.url));
const root = fileURLToPath(new URL('../', import.meta.url));
const FULL_SIZES = ['1500x960', '1440x900', '1024x720', '600x800', '390x844', '390x610'];
const EXPECTED_SCENARIOS = [
  'loading',
  'workspace',
  'startup-model-lock',
  'navigation',
  'live-viewport-trajectory',
  'task-draft-and-records',
  'long-title-and-result-card',
  'new-task-authorization',
  'create-result-unknown',
  'create-conflict',
  'create-success',
  'pending-request',
  'screenshot-and-record',
  'narrow-pending-card',
  'model-failure-recovery',
  'task-read-retry',
  'long-conversation-scroll',
  'overlay-escape-stack',
  'finished-intervention-reconciliation',
  'stop-archive-unarchive-delete',
  'empty',
  'refresh-error',
  'browser-pairing-and-tabs',
  'usage',
  'settings',
];

function pngSize(buffer) {
  assert.equal(buffer.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', '不是有效 PNG');
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

test('真实 Electron：Browser Agent 任务空间与完整生命周期在六档窗口可用', { timeout: 300000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-react-workspace-ui-'));
  const sizes = (process.env.GOALLEAD_UI_SIZES ?? FULL_SIZES.join(',')).split(',');
  const cspNonce = randomBytes(18).toString('base64');
  const policy = contentSecurityPolicy(cspNonce);
  const env = {
    ...process.env,
    TZ: 'America/Los_Angeles',
    GOALLEAD_UI_SIZES: sizes.join(','),
    GOALLEAD_UI_CSP_NONCE: cspNonce,
    GOALLEAD_USER_DATA_DIR: join(directory, 'profile'),
  };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [fixture, directory], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const deadline = setTimeout(() => child.kill('SIGKILL'), 295000);
  try {
    const exit = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    assert.equal(exit.code, 0, `Electron fixture 失败 (${JSON.stringify(exit)})\n${stdout}\n${stderr}`);
    const line = stdout.split('\n').find(value => value.startsWith('CODELEAD_UI_RESULT '));
    assert.ok(line, `UI fixture 未返回结果\n${stdout}\n${stderr}`);
    const { scenarioNames, results } = JSON.parse(line.slice('CODELEAD_UI_RESULT '.length));
    const manifestLine = stdout.split('\n').find(value => value.startsWith('CODELEAD_UI_MANIFEST '));
    assert.ok(manifestLine, `UI fixture 未返回截图清单\n${stdout}\n${stderr}`);
    const manifest = JSON.parse(manifestLine.slice('CODELEAD_UI_MANIFEST '.length));
    assert.match(manifest.head, /^[0-9a-f]{40}$/);
    assert.match(manifest.worktreeSha256, /^[0-9a-f]{64}$/);
    assert.match(manifest.sourceTestSha256, /^[0-9a-f]{64}$/);
    assert.match(manifest.build.sha256, /^[0-9a-f]{64}$/);
    assert.ok(manifest.build.files >= 2);
    assert.deepEqual(manifest.securityPolicy, {
      probes: sizes.length,
      policySha256: createHash('sha256').update(policy).digest('hex'),
      inlineScriptBlocked: true,
      inlineStyleBlocked: true,
      nonceStyleApplied: true,
      scriptViolationObserved: true,
      styleViolationObserved: true,
    });
    assert.equal(manifest.partial, JSON.stringify(sizes) !== JSON.stringify(FULL_SIZES));
    assert.deepEqual(manifest.requestedSizes, sizes);
    assert.equal(manifest.review.status, 'pending-review');
    assert.equal(manifest.screenshotCount, manifest.screenshots.length);
    assert.deepEqual(scenarioNames, EXPECTED_SCENARIOS);
    const persisted = JSON.parse(await readFile(fileURLToPath(new URL('../work/react-workspace-ui/manifest.json', import.meta.url)), 'utf8'));
    assert.deepEqual(persisted, manifest);
    const registeredScreenshots = new Map(manifest.screenshots.map(item => [join(root, item.path), item]));
    const resultScreenshots = results.flatMap(item => item.screenshots);
    assert.equal(new Set(resultScreenshots).size, resultScreenshots.length, '截图被多个场景重复登记');
    assert.deepEqual([...resultScreenshots].sort(), [...registeredScreenshots.keys()].sort());
    assert.equal(manifest.screenshotCount, registeredScreenshots.size);
    const resizeResults = results.filter(item => item.name === 'cross-breakpoint-resize');
    assert.equal(resizeResults.length, sizes.includes('1024x720') ? 1 : 0, stdout);
    if (resizeResults.length) assert.deepEqual([resizeResults[0].width, resizeResults[0].height], [390, 610]);
    const regularResults = results.filter(item => item.name !== 'cross-breakpoint-resize');
    assert.equal(regularResults.length, sizes.length * EXPECTED_SCENARIOS.length);
    assert.deepEqual([...new Set(regularResults.map(item => [item.width, item.height].join('×')))], sizes.map(size => size.split('x').join('×')));
    for (const size of sizes) {
      const label = size.split('x').join('×');
      assert.deepEqual(
        regularResults.filter(item => `${item.width}×${item.height}` === label).map(item => item.name),
        EXPECTED_SCENARIOS,
      );
    }
    for (const result of results) await t.test(`${result.width}×${result.height} ${result.name}`, async () => {
      assert.equal(result.error, undefined, result.error);
      assert.deepEqual(result.rendererErrors, []);
      assert.deepEqual(result.consoleErrors, []);
      assert.ok(result.screenshots.length > 0);
      for (const path of result.screenshots) {
        assert.ok(path.includes(`${result.width}x${result.height}-`), `截图尺寸与结果不一致 ${path}`);
        const screenshot = registeredScreenshots.get(path);
        assert.ok(screenshot, `截图未登记 ${path}`);
        const bytes = await readFile(path);
        assert.equal(
          createHash('sha256').update(bytes).digest('hex'),
          screenshot.sha256,
          `截图字节与清单不一致 ${path}`,
        );
        const pixels = pngSize(bytes);
        assert.deepEqual({ width: screenshot.pixelWidth, height: screenshot.pixelHeight }, pixels, `截图像素尺寸与清单不一致 ${path}`);
        assert.ok(pixels.width >= result.width && pixels.height >= result.height, `截图像素尺寸小于逻辑窗口 ${path}`);
      }
    });
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('close', resolve));
      child.kill('SIGKILL'); await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
});
