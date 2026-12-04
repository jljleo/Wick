import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';

const fixture = fileURLToPath(new URL('./fixtures/pi-worker-runtime.mjs', import.meta.url));
const dist = fileURLToPath(new URL('../dist/electron/', import.meta.url));

test('构建产物包含独立的控制面与会话 Worker 入口', async () => {
  for (const entry of ['pi-control-worker.mjs', 'pi-session-worker.mjs']) await access(join(dist, entry));
});

test('主进程构建产物及其共享 chunk 不包含 Pi SDK 运行时依赖', async () => {
  const queue = [resolve(dist, 'main.mjs')];
  const visited = new Set();
  const relImportRe = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"](\.\.?\/[^'"]+)['"]/g;
  const piImportRe = /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)['"]@earendil-works\/pi-/;

  while (queue.length) {
    const file = queue.shift();
    if (!file || visited.has(file)) continue;
    visited.add(file);
    const code = await readFile(file, 'utf8');
    assert.equal(piImportRe.test(code), false, `${file} 不得包含 @earendil-works/pi-* 运行时依赖`);
    for (const match of code.matchAll(relImportRe)) {
      queue.push(resolve(dirname(file), match[1]));
    }
  }
  assert.ok(visited.size >= 2, `期望检查 main.mjs 及至少一个共享 chunk，实际仅检查 ${visited.size} 个文件`);
});

async function runFixture(entry) {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-worker-runtime-'));
  const env = { ...process.env, GOALLEAD_USER_DATA_DIR: join(directory, 'profile') };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [fixture, directory, entry], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  const deadline = setTimeout(() => child.kill('SIGKILL'), 40000);
  try {
    const exit = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    assert.equal(exit.code, 0, `Electron worker fixture 失败 (${JSON.stringify(exit)})\n${stdout}\n${stderr}`);
    const prefix = entry.startsWith('session') ? 'PI_SESSION_WORKER_RESULT ' : 'PI_WORKER_RESULT ';
    const line = stdout.split('\n').find(value => value.startsWith(prefix));
    assert.ok(line, `worker fixture 没有返回结果\n${stdout}\n${stderr}`);
    return JSON.parse(line.slice(prefix.length));
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('close', resolve));
      child.kill('SIGKILL'); await exited;
    }
    await rm(directory, { recursive: true, force: true });
  }
}

test('模型目录 worker：登录、缓存、自动检查、手动刷新与失败警告', { timeout: 45000 }, async () => {
  assert.deepEqual(await runFixture('control'), {
    foreignMessageRejected: true,
    loginAutomaticRefresh: true, crossWorkerCache: true, staleAutomaticRefresh: true,
    freshWindowReused: true, manualForce: true,
    failureWarning: '模型目录刷新失败，仍显示当前可用模型；请检查网络后重试。',
    retainedAfterFailure: true, cancellationRechecked: true, cancellationReported: true, requests: 7,
  });
});

test('常驻会话 worker：未绑定执行与关闭均按协议应答', { timeout: 45000 }, async () => {
  assert.deepEqual(await runFixture('session'), { runBeforeBindRejected: true, closedExit: 0 });
});

test('常驻会话 worker：拒绝控制面消息而不是当作会话协议', { timeout: 45000 }, async () => {
  assert.deepEqual(await runFixture('session-foreign'), { foreignMessageRejected: true });
});
