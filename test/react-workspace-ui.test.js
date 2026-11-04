import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

const fixture = fileURLToPath(new URL('./fixtures/react-workspace-ui.mjs', import.meta.url));

test('首页B：真实 Electron 活跃监视、任务群聊、问答、用量与 Agent 在两档窗口可用', { timeout: 100000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-react-workspace-ui-'));
  const env = { ...process.env, TZ: 'America/Los_Angeles', GOALLEAD_USER_DATA_DIR: join(directory, 'profile') };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [fixture, directory], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const deadline = setTimeout(() => child.kill('SIGKILL'), 95000);
  try {
    const exit = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    assert.equal(exit.code, 0, `Electron fixture 失败 (${JSON.stringify(exit)})\n${stdout}\n${stderr}`);
    const line = stdout.split('\n').find(value => value.startsWith('GROUP_WORKSPACE_UI_RESULT '));
    assert.ok(line, `UI fixture 未返回结果\n${stdout}\n${stderr}`);
    const results = JSON.parse(line.slice('GROUP_WORKSPACE_UI_RESULT '.length));
    assert.equal(results.length, 94);
    assert.deepEqual([...new Set(results.map(item => [item.width, item.height].join('×')))], ['1500×960', '1024×720']);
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
