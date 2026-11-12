import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

const fixture = fileURLToPath(new URL('./fixtures/react-workspace-ui.mjs', import.meta.url));

test('真实 Electron：Browser Agent 任务空间与完整生命周期在四档窗口可用', { timeout: 240000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-react-workspace-ui-'));
  const sizes = (process.env.GOALLEAD_UI_SIZES ?? '1500x960,1024x720,390x844,390x610').split(',');
  const env = { ...process.env, TZ: 'America/Los_Angeles', GOALLEAD_UI_SIZES: sizes.join(','), GOALLEAD_USER_DATA_DIR: join(directory, 'profile') };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [fixture, directory], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const deadline = setTimeout(() => child.kill('SIGKILL'), 235000);
  try {
    const exit = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    assert.equal(exit.code, 0, `Electron fixture 失败 (${JSON.stringify(exit)})\n${stdout}\n${stderr}`);
    const line = stdout.split('\n').find(value => value.startsWith('CODELEAD_UI_RESULT '));
    assert.ok(line, `UI fixture 未返回结果\n${stdout}\n${stderr}`);
    const { scenarioNames, results } = JSON.parse(line.slice('CODELEAD_UI_RESULT '.length));
    assert.equal(results.length, sizes.length * scenarioNames.length);
    assert.deepEqual([...new Set(results.map(item => [item.width, item.height].join('×')))], sizes.map(size => size.split('x').join('×')));
    for (const size of sizes) {
      const label = size.split('x').join('×');
      assert.deepEqual(
        results.filter(item => `${item.width}×${item.height}` === label).map(item => item.name),
        scenarioNames,
      );
    }
    for (const result of results) await t.test(`${result.width}×${result.height} ${result.name}`, () => {
      assert.equal(result.error, undefined, result.error);
      assert.deepEqual(result.rendererErrors, []);
      assert.ok(result.screenshots.length > 0);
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
