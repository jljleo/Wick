import { app, utilityProcess } from 'electron';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, writeFile, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = process.argv[2];
const entry = process.argv[3] ?? 'control';
const provider = 'kimi-coding';
const k31 = { id: 'k9-synthetic-remote-test', name: 'Kimi Synthetic Remote', api: 'openai-completions', provider,
  baseUrl: 'https://api.kimi.com/coding/v1', reasoning: true, input: ['text', 'image'],
  cost: { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 0 }, contextWindow: 1048576, maxTokens: 131072,
  thinkingLevelMap: { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: 'max' },
  compat: { supportsReasoningEffort: true, thinkingFormat: 'openai' }, type: 'chat' };
app.setPath('userData', join(directory, 'profile'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
const fixturePath = join(directory, 'catalog-response.json');
const logPath = join(directory, 'requests.log');
const cachePath = join(directory, 'pi', 'models-cache.json');
const setFixture = (status, models, delayMs = 0) => writeFile(fixturePath, JSON.stringify({ status, models, delayMs }));
const requestCount = async () => {
  try { return (await readFile(logPath, 'utf8')).trim().split('\n').filter(Boolean).length; }
  catch { return 0; }
};

// Keep the bundle under the project so production external packages resolve exactly as they do in dist/.
async function bundle(source, workerPath) {
  await build({ entryPoints: [join(root, source)], outfile: workerPath, bundle: true,
    packages: 'external', platform: 'node', format: 'esm', target: 'node24' });
}

function forkWorker(workerPath, serviceName, env = {}, stdio = 'pipe') {
  const child = utilityProcess.fork(workerPath, ['--goallead-catalog-test'], {
    stdio, serviceName, env: { ...process.env, ...env },
  });
  if (stdio === 'pipe') { child.stdout?.resume(); child.stderr?.on('data', chunk => console.error(String(chunk))); }
  return child;
}

// One isolated worker process, one raw message: proves the entry rejects foreign protocol input.
function attempt(workerPath, message) {
  const child = forkWorker(workerPath, 'GoalLead Worker Protocol Test');
  return new Promise((resolve, reject) => {
    const messages = [];
    const timer = setTimeout(() => { child.kill(); reject(new Error('worker timeout')); }, 10000);
    child.on('message', output => messages.push(output));
    child.once('exit', code => { clearTimeout(timer); resolve({ code, messages }); });
    child.postMessage(message);
  });
}

async function main() {
  await app.whenReady();
  if (entry.startsWith('session')) return sessionWorker();
  return controlWorker();
}

async function sessionWorker() {
  const workerPath = join(root, 'dist', 'electron', 'pi-session-worker.mjs');
  try {
    // One fresh Electron app per case: proves the entry's own protocol boundary without cross-child coupling.
    if (entry === 'session-foreign') {
      // Control-plane message must never be sniffed into a Run session.
      const foreign = await attempt(workerPath, { kind: 'inspect', directory: join(directory, 'pi'), mode: 'cache' });
      assert.equal(foreign.code, 0, JSON.stringify(foreign));
      assert.deepEqual(foreign.messages, [{ kind: 'agent_error', runId: null, error: 'Agent 请求格式无效。' }]);
      console.log(`PI_SESSION_WORKER_RESULT ${JSON.stringify({ foreignMessageRejected: true })}`);
      return;
    }
    // A Run turn before any session bind is a protocol error, not an open; the worker survives it.
    const runId = '11111111-1111-4111-8111-111111111111';
    const child = utilityProcess.fork(workerPath, ['--goallead-catalog-test'], { serviceName: 'GoalLead Session Protocol Test' });
    const messages = [];
    const exited = new Promise((resolve, reject) => {
      const timer = setTimeout(() => { child.kill(); reject(new Error('session worker timeout')); }, 10000);
      child.once('exit', code => { clearTimeout(timer); resolve(code); });
    });
    child.on('message', message => messages.push(message));
    child.postMessage({ kind: 'agent_turn', runId, text: '尚未绑定时不得执行', maxTurns: 16 });
    for (let attempt = 0; attempt < 100 && messages.length === 0; attempt++) await new Promise(resolve => setTimeout(resolve, 50));
    assert.deepEqual(messages, [{ kind: 'agent_error', runId, error: 'Agent 尚未就绪或正在处理消息。' }]);
    child.postMessage({ kind: 'agent_close' });
    assert.equal(await exited, 0);
    console.log(`PI_SESSION_WORKER_RESULT ${JSON.stringify({ runBeforeBindRejected: true, closedExit: 0 })}`);
  } finally { app.quit(); }
}

async function controlWorker() {
  const workerPath = join(root, 'work', `pi-control-worker-runtime-${process.pid}.mjs`);
  await bundle('src/pi/pi-control-worker.ts', workerPath);
  // Resident protocol input must be rejected by the control entry, never routed to a session.
  const foreign = await attempt(workerPath, { kind: 'agent_close' });
  assert.equal(foreign.code, 0, JSON.stringify(foreign));
  assert.deepEqual(foreign.messages, [{ kind: 'error', message: '模型请求格式无效。' }]);
  async function operation(input, options = {}) {
    const child = forkWorker(workerPath, 'GoalLead Catalog Test', {
      NODE_OPTIONS: `--import=${join(root, 'test/fixtures/pi-worker-fetch-stub.mjs')}`,
      GOALLEAD_CATALOG_FIXTURE: fixturePath, GOALLEAD_CATALOG_LOG: logPath,
    });
    return new Promise((resolve, reject) => {
      let catalog, authState; const messages = [];
      const poll = options.cancelAfterRequest ? setInterval(() => { void requestCount().then(count => {
        if (count < options.cancelAfterRequest) return;
        clearInterval(poll); child.postMessage({ kind: 'stop' });
      }); }, 10) : null;
      const timer = setTimeout(() => { child.kill(); reject(new Error('worker timeout')); }, 10000);
      child.on('message', message => {
        messages.push(message);
        if (message.kind === 'prompt' && message.prompt) child.postMessage({ kind: 'auth_reply', value: 'synthetic-worker-test-not-real' });
        if (message.kind === 'catalog') catalog = message.catalog;
        if (message.kind === 'auth_state') authState = message;
        if (message.kind === 'error' && !options.allowError) { clearTimeout(timer); child.kill(); reject(new Error(message.message)); }
      });
      child.once('exit', code => {
        clearTimeout(timer); if (poll) clearInterval(poll);
        if (code === 0 && (catalog || authState)) resolve({ catalog, authState, messages });
        else reject(new Error(`worker exit ${code}: ${JSON.stringify(messages)}`));
      });
      child.postMessage(input);
    });
  }
  const hasK31 = result => result.catalog.find(item => item.id === provider)?.models.some(model => model.id === k31.id) === true;
  try {
    await setFixture(200, [k31]);
    const login = await operation({ kind: 'login', directory: join(directory, 'pi'), provider, authType: 'api_key' });
    assert.equal(hasK31(login), true); assert.equal(await requestCount(), 1, '首次连接后自动刷新');

    const cached = await operation({ kind: 'inspect', directory: join(directory, 'pi'), mode: 'cache' });
    assert.equal(hasK31(cached), true); assert.equal(await requestCount(), 1, '缓存恢复不联网');

    const cache = JSON.parse(await readFile(cachePath, 'utf8'));
    cache[provider].checkedAt = 0;
    await writeFile(cachePath, JSON.stringify(cache));
    const automatic = await operation({ kind: 'inspect', directory: join(directory, 'pi'), mode: 'auto' });
    assert.equal(hasK31(automatic), true); assert.equal(await requestCount(), 2, '过期缓存应自动联网');

    const fresh = await operation({ kind: 'inspect', directory: join(directory, 'pi'), mode: 'auto' });
    assert.equal(hasK31(fresh), true); assert.equal(await requestCount(), 2, '四小时窗口内不重复请求');

    const forced = await operation({ kind: 'inspect', directory: join(directory, 'pi'), mode: 'force' });
    assert.equal(hasK31(forced), true); assert.equal(await requestCount(), 3, '手动刷新绕过四小时窗口');

    await setFixture(503, []);
    const failed = await operation({ kind: 'inspect', directory: join(directory, 'pi'), mode: 'force' });
    const warning = failed.catalog.find(item => item.id === provider)?.warning;
    assert.match(warning ?? '', /目录刷新失败/); assert.equal(hasK31(failed), true);

    const nextRequest = await requestCount() + 1;
    await setFixture(200, [k31], 30000);
    const cancelled = await operation({ kind: 'login', directory: join(directory, 'pi'), provider, authType: 'api_key' },
      { cancelAfterRequest: nextRequest, allowError: true });
    assert.deepEqual(cancelled.authState, { kind: 'auth_state', provider, configured: true });
    console.log(`PI_WORKER_RESULT ${JSON.stringify({ foreignMessageRejected: true, loginAutomaticRefresh: true,
      crossWorkerCache: true, staleAutomaticRefresh: true, freshWindowReused: true, manualForce: true,
      failureWarning: warning, retainedAfterFailure: true, cancellationRechecked: true,
      cancellationReported: true, requests: await requestCount() })}`);
  } finally { await rm(workerPath, { force: true }); app.quit(); }
}
void main().catch(error => { console.error(error); app.exit(1); });
