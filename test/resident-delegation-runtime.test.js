import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { recoverAgentProcess } from '../src/process.ts';

const fixture = fileURLToPath(new URL('./fixtures/resident-delegation-runtime.mjs', import.meta.url));

async function confirmProcessesStopped(directory) {
  const raw = await readFile(join(directory, 'processes.jsonl'), 'utf8').catch(error => {
    if (error.code === 'ENOENT') return '';
    throw error;
  });
  const processes = raw.split('\n').filter(Boolean).map(line => JSON.parse(line));
  const stopped = await Promise.all(processes.map(({ pid, marker }) => recoverAgentProcess(pid, marker)));
  assert.ok(stopped.every(Boolean), `无法确认测试进程退出，保留隔离目录：${directory}`);
  return processes.length;
}

async function runScenario(scenario, expectCrash = false) {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-resident-delegation-'));
  const env = { ...process.env, GOALLEAD_USER_DATA_DIR: join(directory, 'profile') };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(electron, [fixture, directory, scenario], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.setEncoding('utf8').on('data', chunk => { stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr += chunk; });
  let timedOut = false;
  const deadline = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 55000);
  try {
    const exit = await new Promise((resolve, reject) => {
      child.once('error', reject);
      child.once('close', (code, signal) => resolve({ code, signal }));
    });
    assert.equal(timedOut, false, `测试超时\n${stdout}\n${stderr}`);
    if (expectCrash) {
      assert.equal(exit.signal, 'SIGKILL', `未观察到预期崩溃\n${stdout}\n${stderr}`);
      return;
    }
    assert.equal(exit.code, 0, `真实驻留委派失败 (${JSON.stringify(exit)})\n${stdout}\n${stderr}`);
    const line = stdout.split('\n').find(value => value.startsWith('RESIDENT_DELEGATION_RESULT '));
    assert.ok(line, `没有返回委派结果\n${stdout}\n${stderr}`);
    return JSON.parse(line.slice('RESIDENT_DELEGATION_RESULT '.length));
  } finally {
    clearTimeout(deadline);
    if (child.exitCode === null && child.signalCode === null) {
      const exited = new Promise(resolve => child.once('close', resolve));
      child.kill('SIGKILL'); await exited;
    }
    const processCount = await confirmProcessesStopped(directory);
    if (expectCrash) assert.ok(processCount >= 3, '需要记录目录进程及父子驻留进程');
    if (child.pid) await rm(join(fileURLToPath(new URL('../work/', import.meta.url)), `resident-delegation-${child.pid}`), { recursive: true, force: true });
    await rm(directory, { recursive: true, force: true });
  }
}

test('真实驻留委派：元数据写入前崩溃仍确认本次进程退出', { timeout: 60000 }, async () => {
  await runScenario('early-crash', true);
});

for (const scenario of ['success', 'cancel-child', 'pause-child', 'exit-child', 'crash-child', 'crash-parent', 'shutdown', 'human-wait', 'human-cancel', 'human-cancel-event', 'human-budget', 'call-limit', 'self-delegation', 'peer-cycle', 'depth-limit', 'shared-budget', 'failure-usage', 'failure-usage-missed', 'browser-screenshot']) {
  test(`真实驻留委派生命周期：${scenario}`, { timeout: 60000, concurrency: false }, async () => {
    if (scenario === 'success') {
      assert.deepEqual(await runScenario(scenario), {
        parentSummary: true, childReplies: 2, participantReused: true, sqlitePersisted: true, utilityProcesses: true,
      });
      return;
    }
    assert.deepEqual(await runScenario(scenario), { scenario, lifecycleVerified: true });
  });
}

test('真实驻留委派：应用崩溃后恢复不重放', { timeout: 60000 }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'goallead-resident-crash-'));
  const env = { ...process.env, GOALLEAD_USER_DATA_DIR: join(directory, 'profile') };
  delete env.ELECTRON_RUN_AS_NODE;
  let crashPid;
  async function run(scenario) {
    const child = spawn(electron, [fixture, directory, scenario], { env, stdio: ['ignore', 'pipe', 'pipe'] });
    if (scenario === 'crash-app') crashPid = child.pid;
    let output = '';
    let timedOut = false;
    child.stdout.setEncoding('utf8').on('data', chunk => { output += chunk; });
    child.stderr.setEncoding('utf8').on('data', chunk => { output += chunk; });
    const deadline = setTimeout(() => { timedOut = true; child.kill('SIGKILL'); }, 25000);
    try {
      const exit = await new Promise((resolve, reject) => {
        child.once('error', reject);
        child.once('close', (code, signal) => resolve({ code, signal }));
      });
      return { ...exit, output, timedOut };
    } finally { clearTimeout(deadline); }
  }
  try {
    const crashed = await run('crash-app');
    assert.equal(crashed.timedOut, false, crashed.output);
    assert.equal(crashed.signal, 'SIGKILL', crashed.output);
    const recovered = await run('recover-crash');
    assert.equal(recovered.timedOut, false, recovered.output);
    assert.equal(recovered.code, 0, recovered.output);
    assert.ok(recovered.output.includes('"interrupted":2,"restarted":0'), recovered.output);
  } finally {
    await confirmProcessesStopped(directory);
    if (crashPid) await rm(join(fileURLToPath(new URL('../work/', import.meta.url)), `resident-delegation-${crashPid}`), { recursive: true, force: true });
    await rm(directory, { recursive: true, force: true });
  }
});
