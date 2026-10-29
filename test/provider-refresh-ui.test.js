import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

const fixture = fileURLToPath(new URL('./fixtures/provider-refresh-ui.mjs', import.meta.url));

test('供应商目录在两种窗口保持检索、分组、焦点和错误状态可用', { timeout: 45000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-provider-refresh-ui-'));
  const env = { ...process.env, GOALLEAD_USER_DATA_DIR: join(directory, 'profile') };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [fixture, directory], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const deadline = setTimeout(() => child.kill('SIGKILL'), 40000);
  try {
    const exit = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    assert.equal(exit.code, 0, `Electron UI fixture 失败 (${JSON.stringify(exit)})\n${stdout}\n${stderr}`);
    const line = stdout.split('\n').find(value => value.startsWith('PROVIDER_REFRESH_UI_RESULT '));
    assert.ok(line, `UI fixture 没有返回结果\n${stdout}\n${stderr}`);
    const results = JSON.parse(line.slice('PROVIDER_REFRESH_UI_RESULT '.length));
    assert.deepEqual(results.map(item => [item.width, item.height]), [[1500, 960], [1024, 720]]);
    for (const result of results) {
      assert.equal(result.focusTooltip, true); assert.equal(result.hoverTooltip, true);
      assert.equal(result.within, true); assert.equal(result.overflow, false); assert.deepEqual(result.errors, []);
      assert.equal(result.scrollStates.length, 3); assert.ok(result.keyboardChecks > 0);
    }
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('close', resolve));
      child.kill('SIGKILL'); await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
});
