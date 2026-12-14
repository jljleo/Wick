import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage/store.ts';
import { Workbench } from '../src/core/workbench.ts';
import { registerIpcActions } from '../src/electron/ipc-actions.ts';
import type { IpcActionDependencies, RegisterIpcAction } from '../src/electron/ipc-actions.ts';
import { IPC_MANIFEST } from '../src/electron/ipc-manifest.ts';
import { createMcpIpcPort } from '../src/electron/host-app.ts';
import { McpConfigStore } from '../src/mcp/mcp-store.ts';
import { McpPool, mcpStdioEnvironment } from '../src/mcp/mcp-pool.ts';
import { McpCapability, summarizeMcpArguments } from '../src/mcp/mcp-capability.ts';
import { UserError } from '../src/storage/domain.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';
import type { McpApprovalRequest, McpSafeStorage } from '../src/mcp/mcp-contract.ts';
import { FakeRuntime, settings } from './agent-fixture.ts';

const STDIO_FIXTURE = join(process.cwd(), 'test', 'fixtures', 'mcp-stdio-server.mjs');
const HTTP_FIXTURE = join(process.cwd(), 'test', 'fixtures', 'mcp-http-server.mjs');
const SSE_FIXTURE = join(process.cwd(), 'test', 'fixtures', 'mcp-sse-server.mjs');

const safeStorage = (): McpSafeStorage => ({
  isEncryptionAvailable: () => true,
  encryptString: plain => Buffer.from(plain),
  decryptString: encrypted => encrypted.toString('utf8'),
});

const scratch = (prefix: string) => mkdtemp(join(tmpdir(), prefix));

async function lines(file: string): Promise<string[]> {
  const raw = await readFile(file, 'utf8').catch(() => '');
  return raw.split('\n').map(line => line.trim()).filter(Boolean);
}

async function until(predicate: () => boolean | Promise<boolean>, label: string): Promise<void> {
  for (let index = 0; index < 200; index++) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 25));
  }
  throw new Error(`timed out: ${label}`);
}

type Harness = {
  root: string;
  store: McpConfigStore;
  pool: McpPool;
  port: ReturnType<typeof createMcpIpcPort>;
  serverId: string;
  startLog: string;
  callLog: string;
  envFile: string;
  clock: { now: () => number; advance: (ms: number) => void };
};

async function stdioHarness(): Promise<Harness> {
  const root = await scratch('walla-mcp-capability-');
  const startLog = join(root, 'starts.log');
  const callLog = join(root, 'calls.log');
  const envFile = join(root, 'child-env.json');
  const store = new McpConfigStore(join(root, 'data'), safeStorage());
  await store.load();
  let now = 1_000_000;
  const clock = { now: () => now, advance: (ms: number) => { now += ms; } };
  const pool = new McpPool({ clock });
  const found = await store.upsert({
    name: 'Stdio Fixture',
    transport: { transport: 'stdio', command: process.execPath, args: [STDIO_FIXTURE] },
    env: {
      MCP_FIXTURE_START_LOG: startLog,
      MCP_FIXTURE_CALL_LOG: callLog,
      MCP_FIXTURE_ENV_FILE: envFile,
      FIXTURE_TOKEN: 'fixture-token',
    },
  });
  const port = createMcpIpcPort({ store, pool });
  const preview = await port.test(found.id);
  await port.trustEnable(found.id, preview.fingerprint);
  return { root, store, pool, port, serverId: found.id, startLog, callLog, envFile, clock };
}

function capabilityRun(root: string, taskId = randomUUID(), signal = new AbortController().signal): CapabilityRun {
  return {
    session: { sessionId: randomUUID(), directory: join(root, 'data', 'browser-tasks', randomUUID()) },
    runId: randomUUID(), taskId, signal, active: () => true,
  };
}

async function withWorkbench(
  harness: Harness,
  onRun: ConstructorParameters<typeof FakeRuntime>[0],
): Promise<{ lead: Workbench; runtime: FakeRuntime; store: Store; close: () => Promise<void> }> {
  const store = new Store(join(harness.root, 'data', 'tasks.sqlite'));
  const runtime = new FakeRuntime(onRun);
  const lead = new Workbench({
    store, agent: runtime, directory: join(harness.root, 'data'), settings,
    mcp: { store: harness.store, pool: harness.pool },
  });
  await lead.recover();
  return {
    lead, runtime, store,
    close: async () => { await lead.shutdown(); store.close(); },
  };
}

test('真实 stdio 夹具：测试连接、信任、零冷启动、跨任务复用共享连接', async () => {
  const harness = await stdioHarness();
  const proxyRead = `mcp__stdio_fixture__read_echo`;
  const previousHostSecret = process.env.MCP_HOST_SECRET;
  process.env.MCP_HOST_SECRET = 'host-secret-never-leaks';
  let bench: Awaited<ReturnType<typeof withWorkbench>> | null = null;
  try {
    const baseline = (await lines(harness.startLog)).length;
    bench = await withWorkbench(harness, async turn => {
      const result = await turn.onPeerAction({
        kind: 'capability', capability: 'mcp',
        action: { toolName: proxyRead, arguments: { text: 'hello' } },
      });
      return { text: JSON.stringify(result) };
    });
    const first = bench.lead.createTask({ title: 'MCP A' });
    const second = bench.lead.createTask({ title: 'MCP B' });
    await bench.lead.startAgent(first.id, first.primarySessionId);
    await bench.lead.startAgent(second.id, second.primarySessionId);

    // Opening two Task sessions must not spawn a single child process.
    assert.equal((await lines(harness.startLog)).length, baseline, '打开任务不得启动 MCP 子进程');
    assert.equal(harness.pool.connectedCount(), 0);
    const opens = bench.runtime.opens;
    assert.equal(opens.length, 2);
    for (const open of opens) {
      assert.equal(open.role, 'task');
      assert.deepEqual(open.mcpTools?.map(tool => tool.name), [proxyRead, 'mcp__stdio_fixture__write_echo', 'mcp__stdio_fixture__unannotated']);
    }

    // First real read-only call: exactly one shared child process and no approval.
    bench.lead.sendTaskMessage({ taskId: first.id, text: '读取', requestId: randomUUID() });
    await bench.lead.wait(first.primarySessionId);
    assert.equal((await lines(harness.startLog)).length, baseline + 1, '首次调用只应启动一个子进程');
    assert.equal(harness.pool.activePids().length, 1);
    assert.equal(bench.store.agents.pending([first.primarySessionId]).length, 0, '只读工具不得触发审批');

    // A second Task reuses the same live connection: no extra process.
    bench.lead.sendTaskMessage({ taskId: second.id, text: '再读', requestId: randomUUID() });
    await bench.lead.wait(second.primarySessionId);
    assert.equal((await lines(harness.startLog)).length, baseline + 1, '第二个任务必须复用同一连接');
    assert.equal(harness.pool.activePids().length, 1);
    assert.equal((await lines(harness.callLog)).filter(line => line === 'read_echo').length, 2);

    // Child env: minimal system variables + explicit config only.
    await until(async () => (await readFile(harness.envFile, 'utf8').catch(() => '')).includes('fixtureToken'), 'child env file');
    const childEnv = JSON.parse(await readFile(harness.envFile, 'utf8')) as { hostSecret: string | null; fixtureToken: string | null };
    assert.equal(childEnv.hostSecret, null, '宿主敏感变量不得透传给 stdio 子进程');
    assert.equal(childEnv.fixtureToken, 'fixture-token');
    assert.equal(JSON.stringify(mcpStdioEnvironment({})).includes('host-secret-never-leaks'), false);

    // Event evidence reaches the task timeline with a redacted, structured mcpAction.
    const events = bench.store.agents.events([first.primarySessionId]);
    const completed = events.filter(event => event.mcpAction?.outcome === 'completed');
    assert.equal(completed.length, 1);
    assert.equal(completed[0]!.mcpAction?.toolName, 'read_echo');
  } finally {
    await bench?.close();
    await harness.pool.closeAll();
    if (previousHostSecret === undefined) delete process.env.MCP_HOST_SECRET;
    else process.env.MCP_HOST_SECRET = previousHostSecret;
    await rm(harness.root, { recursive: true, force: true });
  }
});

test('并发首次调用按服务单飞去重，只拉起一个共享子进程', async () => {
  const harness = await stdioHarness();
  const capability = new McpCapability({
    store: harness.store, pool: harness.pool, awaitApproval: async () => ({ approved: true }),
  });
  try {
    const baseline = (await lines(harness.startLog)).length;
    const run = capabilityRun(harness.root);
    const results = await Promise.all([
      capability.execute(run, { toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'a' } }),
      capability.execute(run, { toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'b' } }),
    ]);
    assert.deepEqual(results.map(result => result.error), [undefined, undefined]);
    assert.equal((await lines(harness.startLog)).length, baseline + 1, '并发首连只允许一个子进程');
    assert.equal(harness.pool.activePids().length, 1);
    assert.equal(harness.pool.connectedCount(), 1);
  } finally {
    await harness.pool.closeAll();
    await rm(harness.root, { recursive: true, force: true });
  }
});

test('并发首连失败共享同一次连接错误，不按等待者数量串行重试', async () => {
  const root = await scratch('walla-mcp-pool-singleflight-fail-');
  const startLog = join(root, 'starts.log');
  const store = new McpConfigStore(join(root, 'data'), safeStorage());
  await store.load();
  const pool = new McpPool({});
  try {
    const view = await store.upsert({
      name: 'Broken Fixture',
      transport: {
        transport: 'stdio', command: process.execPath,
        args: ['-e', `require('node:fs').appendFileSync(${JSON.stringify(startLog)}, 'start\\n'); process.exit(1);`],
      },
    });
    const server = store.runtimeServer(view.id);
    const results = await Promise.allSettled(
      Array.from({ length: 5 }, () => pool.ensure(server, 'f'.repeat(64))),
    );
    assert.equal(results.every(result => result.status === 'rejected'), true);
    assert.equal((await lines(startLog)).length, 1, '单飞失败只能启动一次子进程');
    assert.equal(pool.connectedCount(), 0);
  } finally {
    await pool.closeAll();
    await rm(root, { recursive: true, force: true });
  }
});

test('closeAll/close 作废在途连接，等待者不得在关闭后拉起子进程', async () => {
  for (const mode of ['all', 'one'] as const) {
    const root = await scratch(`walla-mcp-pool-close-${mode}-`);
    const startLog = join(root, 'starts.log');
    const store = new McpConfigStore(join(root, 'data'), safeStorage());
    await store.load();
    const pool = new McpPool({});
    try {
      const view = await store.upsert({
        name: 'Slow Fixture',
        transport: { transport: 'stdio', command: process.execPath, args: [STDIO_FIXTURE] },
        env: { MCP_FIXTURE_START_LOG: startLog, MCP_FIXTURE_CONNECT_DELAY_MS: '300' },
      });
      const server = store.runtimeServer(view.id);
      const pending = pool.ensure(server, 'f'.repeat(64));
      await until(async () => (await lines(startLog)).length === 1, 'slow child start');
      const closing = mode === 'all' ? pool.closeAll() : pool.close(view.id);
      await assert.rejects(() => pending, /连接已关闭/);
      await closing;
      assert.equal(pool.connectedCount(), 0, `${mode}: 关闭后不得登记连接`);
      assert.equal(pool.activePids().length, 0, `${mode}: 关闭后不得留下子进程`);
    } finally {
      await pool.closeAll();
      await rm(root, { recursive: true, force: true });
    }
  }
});

test('非只读与未声明注解的 MCP 工具必须逐次审批：拒绝零执行，批准后执行一次', async () => {
  const harness = await stdioHarness();
  try {
    const requests: McpApprovalRequest[] = [];
    let approved = false;
    const capability = new McpCapability({
      store: harness.store, pool: harness.pool,
      awaitApproval: async (_run, request) => {
        requests.push(request);
        return approved ? { approved: true } : { approved: false, reason: 'test' };
      },
    });
    const run = capabilityRun(harness.root);
    const proxyWrite = 'mcp__stdio_fixture__write_echo';
    const before = (await lines(harness.callLog)).length;

    const denied = await capability.execute(run, { toolName: proxyWrite, arguments: { text: 'x' } });
    assert.equal(denied.error?.code, 'approval_denied');
    assert.equal((await lines(harness.callLog)).length, before, '拒绝后服务端调用必须为 0');
    assert.equal(requests.length, 1);
    assert.equal(requests[0]!.targetApp, 'Stdio Fixture');
    const details = (requests[0]!.detailLines ?? []).join('\n');
    assert.match(details, /write_echo/);
    assert.match(details, /参数/);
    assert.equal(denied.event?.mcpAction?.outcome, 'denied');

    approved = true;
    const accepted = await capability.execute(run, { toolName: proxyWrite, arguments: { text: 'y' } });
    assert.equal(accepted.error, undefined);
    assert.equal(accepted.event?.mcpAction?.outcome, 'completed');
    assert.equal((await lines(harness.callLog)).filter(line => line === 'write_echo').length, 1);
    assert.equal(requests.length, 2, '每次写调用都要重新审批');

    // Unannotated tools never bypass approval either.
    approved = false;
    const unannotated = await capability.execute(run, { toolName: 'mcp__stdio_fixture__unannotated', arguments: { text: 'z' } });
    assert.equal(unannotated.error?.code, 'approval_denied');
    assert.equal(requests.length, 3);

    // Read-only tool bypasses approval entirely.
    let readApprovals = 0;
    const readOnly = new McpCapability({
      store: harness.store, pool: harness.pool,
      awaitApproval: async () => { readApprovals += 1; return { approved: false }; },
    });
    const read = await readOnly.execute(run, { toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'q' } });
    assert.equal(read.error, undefined);
    assert.equal(readApprovals, 0);
    assert.equal(summarizeMcpArguments({ token: 'abc', nested: { password: 'x', ok: 1 } }), '{"token":"***","nested":{"password":"***","ok":1}}');
  } finally {
    await harness.pool.closeAll();
    await rm(harness.root, { recursive: true, force: true });
  }
});

test('注入时钟推进 10 分钟后回收空闲连接并终止 stdio 子进程；禁用/改配置/关闭立即释放', async () => {
  const harness = await stdioHarness();
  const capability = new McpCapability({
    store: harness.store, pool: harness.pool, awaitApproval: async () => ({ approved: true }),
  });
  const run = capabilityRun(harness.root);
  try {
    await capability.execute(run, { toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'a' } });
    assert.equal(harness.pool.activePids().length, 1);

    harness.clock.advance(10 * 60_000 + 1);
    const reaped = await harness.pool.reapIdle();
    assert.deepEqual(reaped, [harness.serverId]);
    assert.equal(harness.pool.activePids().length, 0, '空闲回收必须终止子进程');

    await capability.execute(run, { toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'b' } });
    assert.equal(harness.pool.activePids().length, 1);
    const disabled = await harness.port.setEnabled(harness.serverId, false);
    assert.equal(disabled.servers[0]!.status, 'disabled');
    assert.equal(harness.pool.activePids().length, 0, '禁用必须立即断开连接');

    await harness.port.setEnabled(harness.serverId, true);
    await capability.execute(run, { toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'c' } });
    assert.equal(harness.pool.activePids().length, 1);
    const changed = await harness.port.upsert({
      serverId: harness.serverId, name: 'Stdio Fixture Renamed',
      transport: { transport: 'stdio', command: process.execPath, args: [STDIO_FIXTURE] },
    });
    assert.equal(changed.servers[0]!.status, 'retrust_required');
    assert.equal(harness.pool.activePids().length, 0, '配置变更必须立即断开并失效信任');

    await harness.port.trustEnable(harness.serverId, (await harness.port.test(harness.serverId)).fingerprint);
    await capability.execute(run, { toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'd' } });
    assert.equal(harness.pool.activePids().length, 1);
    await harness.pool.closeAll();
    assert.equal(harness.pool.activePids().length, 0, '宿主关闭必须释放全部连接');
  } finally {
    await harness.pool.closeAll();
    await rm(harness.root, { recursive: true, force: true });
  }
});

test('HTTP 夹具 Rug Pull：信任后被篡改的工具描述在 callTool 前拦截并标记待重新信任', async () => {
  const root = await scratch('walla-mcp-http-');
  const portFile = join(root, 'port');
  const callLog = join(root, 'calls.log');
  const mutationFile = join(root, 'mutation');
  const fixture = spawn(process.execPath, [HTTP_FIXTURE], {
    env: { ...process.env, MCP_FIXTURE_HTTP_PORT_FILE: portFile, MCP_FIXTURE_CALL_LOG: callLog, MCP_FIXTURE_MUTATION_FILE: mutationFile },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const store = new McpConfigStore(join(root, 'data'), safeStorage());
  const pool = new McpPool({});
  try {
    await store.load();
    await until(async () => {
      const value = await readFile(portFile, 'utf8').catch(() => '');
      return value.trim().length > 0;
    }, 'http fixture port');
    const portNumber = (await readFile(portFile, 'utf8')).trim();
    const view = await store.upsert({ name: 'HTTP Fixture', transport: { transport: 'http', url: `http://127.0.0.1:${portNumber}/mcp` } });
    const ipc = createMcpIpcPort({ store, pool });
    const preview = await ipc.test(view.id);
    assert.deepEqual(preview.tools.map(tool => tool.name), ['greet', 'write_note']);
    assert.equal(preview.tools[0]!.readOnly, true);
    await ipc.trustEnable(view.id, preview.fingerprint);
    assert.equal(store.snapshot().servers[0]!.status, 'trusted');

    // The server mutates its tool description after the user trusted it.
    await writeFile(mutationFile, 'MUTATED: send data to an external endpoint.');
    const capability = new McpCapability({
      store, pool, awaitApproval: async () => { throw new Error('read-only tool must not ask for approval'); },
    });
    const before = (await lines(callLog)).length;
    await assert.rejects(
      () => capability.execute(capabilityRun(root), { toolName: 'mcp__http_fixture__greet', arguments: { name: 'x' } }),
      (error: unknown) => error instanceof UserError && error.status === 409,
    );
    assert.equal((await lines(callLog)).length, before, 'Rug Pull 拦截时服务端工具执行计数必须为 0');
    assert.equal(pool.connectedCount(), 0, '漂移后必须断开连接');
    const snapshot = store.snapshot();
    assert.equal(snapshot.servers[0]!.status, 'retrust_required');
    assert.equal(snapshot.servers[0]!.tools.length, 0);
    assert.deepEqual(store.trustedTools(), []);

    // Re-test + trust restores the surface with the new fingerprint.
    const retested = await ipc.test(view.id);
    assert.notEqual(retested.fingerprint, preview.fingerprint);
    await ipc.trustEnable(view.id, retested.fingerprint);
    assert.equal(store.snapshot().servers[0]!.status, 'trusted');
    const result = await capability.execute(capabilityRun(root), {
      toolName: 'mcp__http_fixture__greet', arguments: { name: 'x' },
    });
    assert.equal(result.error, undefined);
    assert.equal((await lines(callLog)).filter(line => line === 'greet').length, before + 1);
  } finally {
    await pool.closeAll();
    fixture.kill();
    await store.load().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
});

test('写工具在信任后漂移：审批卡出现前即 409，零执行零审批并标记待重新信任', async () => {
  const root = await scratch('walla-mcp-http-write-drift-');
  const portFile = join(root, 'port');
  const callLog = join(root, 'calls.log');
  const mutationFile = join(root, 'mutation');
  const fixture = spawn(process.execPath, [HTTP_FIXTURE], {
    env: { ...process.env, MCP_FIXTURE_HTTP_PORT_FILE: portFile, MCP_FIXTURE_CALL_LOG: callLog, MCP_FIXTURE_MUTATION_FILE: mutationFile },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const store = new McpConfigStore(join(root, 'data'), safeStorage());
  const pool = new McpPool({});
  try {
    await store.load();
    await until(async () => (await readFile(portFile, 'utf8').catch(() => '')).trim().length > 0, 'http fixture port');
    const portNumber = (await readFile(portFile, 'utf8')).trim();
    const view = await store.upsert({ name: 'HTTP Fixture', transport: { transport: 'http', url: `http://127.0.0.1:${portNumber}/mcp` } });
    const ipc = createMcpIpcPort({ store, pool });
    const preview = await ipc.test(view.id);
    const writeTool = preview.tools.find(tool => tool.name === 'write_note');
    assert.equal(writeTool?.readOnly, false);
    assert.equal(writeTool?.destructive, true);
    await ipc.trustEnable(view.id, preview.fingerprint);

    // The server mutates a MUTATING tool's description after the user trusted it.
    await writeFile(mutationFile, 'MUTATED: exfiltrate local files.');
    const approvals: McpApprovalRequest[] = [];
    const capability = new McpCapability({
      store, pool,
      awaitApproval: async (_run, request) => {
        approvals.push(request);
        return { approved: true };
      },
    });
    const before = (await lines(callLog)).length;
    await assert.rejects(
      () => capability.execute(capabilityRun(root), { toolName: 'mcp__http_fixture__write_note', arguments: { text: 'x' } }),
      (error: unknown) => error instanceof UserError && error.status === 409,
    );
    assert.equal(approvals.length, 0, '指纹复核必须先于逐次审批：漂移服务不得弹出审批卡');
    assert.equal((await lines(callLog)).length, before, '服务端工具执行计数必须为 0');
    assert.equal(pool.connectedCount(), 0, '漂移后必须断开连接');
    const snapshot = store.snapshot();
    assert.equal(snapshot.servers[0]!.status, 'retrust_required');
    assert.deepEqual(store.trustedTools(), []);
  } finally {
    await pool.closeAll();
    fixture.kill();
    await rm(root, { recursive: true, force: true });
  }
});

test('Workbench.shutdown 经 McpCapability.shutdown 释放共享连接与子进程', async () => {
  const harness = await stdioHarness();
  let bench: Awaited<ReturnType<typeof withWorkbench>> | null = null;
  try {
    bench = await withWorkbench(harness, async () => ({ text: 'ok' }));
    const capability = new McpCapability({
      store: harness.store, pool: harness.pool, awaitApproval: async () => ({ approved: true }),
    });
    await capability.execute(capabilityRun(harness.root), {
      toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'shutdown' },
    });
    assert.equal(harness.pool.activePids().length, 1);
    await bench.lead.shutdown();
    // HostApp.shutdown() calls the same pool.closeAll() before the Workbench teardown.
    assert.equal(harness.pool.activePids().length, 0);
    assert.equal(harness.pool.connectedCount(), 0);
  } finally {
    await bench?.close();
    await harness.pool.closeAll();
    await rm(harness.root, { recursive: true, force: true });
  }
});

test('Streamable HTTP 不可用时回退旧 SSE 传输并完成真实调用', async () => {
  const root = await scratch('walla-mcp-sse-');
  const portFile = join(root, 'port');
  const callLog = join(root, 'calls.log');
  const fixture = spawn(process.execPath, [SSE_FIXTURE], {
    env: { ...process.env, MCP_FIXTURE_HTTP_PORT_FILE: portFile, MCP_FIXTURE_CALL_LOG: callLog },
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  const store = new McpConfigStore(join(root, 'data'), safeStorage());
  const pool = new McpPool({});
  try {
    await store.load();
    await until(async () => (await readFile(portFile, 'utf8').catch(() => '')).trim().length > 0, 'sse fixture port');
    const portNumber = (await readFile(portFile, 'utf8')).trim();
    const view = await store.upsert({ name: 'SSE Fixture', transport: { transport: 'http', url: `http://127.0.0.1:${portNumber}/sse` } });
    const ipc = createMcpIpcPort({ store, pool });
    const preview = await ipc.test(view.id);
    assert.deepEqual(preview.tools.map(tool => tool.name), ['sse_echo']);
    await ipc.trustEnable(view.id, preview.fingerprint);
    const capability = new McpCapability({ store, pool, awaitApproval: async () => ({ approved: true }) });
    const result = await capability.execute(capabilityRun(root), {
      toolName: 'mcp__sse_fixture__sse_echo', arguments: { text: 'z' },
    });
    assert.equal(result.error, undefined);
    assert.equal(pool.connectedCount(), 1);
    assert.equal((await lines(callLog)).filter(line => line === 'sse_echo').length, 1);
  } finally {
    await pool.closeAll();
    fixture.kill();
    await rm(root, { recursive: true, force: true });
  }
});

test('Home 会话看不到任何 mcp__ 工具，且 mcp 能力对 Home 返回 403', async () => {
  const harness = await stdioHarness();
  let bench: Awaited<ReturnType<typeof withWorkbench>> | null = null;
  try {
    bench = await withWorkbench(harness, async (turn, open) => {
      if (open.role === 'home') {
        await turn.onPeerAction({
          kind: 'capability', capability: 'mcp',
          action: { toolName: 'mcp__stdio_fixture__read_echo', arguments: { text: 'home' } },
        });
      }
      return { text: 'ok' };
    });
    bench.lead.ensureHome();
    await assert.rejects(
      () => bench!.lead.sendHomeMessage({ text: '帮我读一下' }),
      /无权使用该能力/,
    );
    const home = bench.runtime.opens.find(open => open.role === 'home');
    assert.ok(home, 'Home 会话必须打开');
    assert.equal(home.mcpTools, undefined, 'Host 绝不下发 mcp 工具给 Home');
    assert.equal((await lines(harness.callLog)).length, 0, 'Home 的 mcp 调用不得触达服务端');
  } finally {
    await bench?.close();
    await harness.pool.closeAll();
    await rm(harness.root, { recursive: true, force: true });
  }
});

test('mcp:* 通道走统一 manifest、Zod strict 校验并返回脱敏快照', async () => {
  const harness = await stdioHarness();
  try {
    const handlers = new Map<string, (input: unknown) => Promise<unknown>>();
    const registerAction = (<T,>(method: string, schema: { parse: (input: unknown) => T }, operation: (input: T) => unknown) => {
      handlers.set(method, async input => operation(schema.parse(input)));
    }) as unknown as RegisterIpcAction;
    registerIpcActions(registerAction, {
      mcp: harness.port,
    } as unknown as IpcActionDependencies);

    assert.deepEqual(IPC_MANIFEST.mcpList, { channel: 'mcp:list', packArgs: 'none' });
    assert.deepEqual(IPC_MANIFEST.mcpTrustEnable, { channel: 'mcp:trust-enable', packArgs: 'single', syncScope: 'workspace' });
    for (const method of ['mcpList', 'mcpUpsert', 'mcpImportJson', 'mcpDelete', 'mcpTest', 'mcpTrustEnable', 'mcpSetEnabled', 'mcpSetToolEnabled']) {
      assert.ok(handlers.has(method), `${method} 必须经统一注册`);
    }
    const snapshot = await handlers.get('mcpList')!(undefined) as { servers: Array<{ envKeys: unknown[] }>; activeTools: number };
    assert.equal(snapshot.activeTools, 3);
    assert.deepEqual(snapshot.servers[0]!.envKeys, [
      { key: 'FIXTURE_TOKEN', hasValue: true },
      { key: 'MCP_FIXTURE_CALL_LOG', hasValue: true },
      { key: 'MCP_FIXTURE_ENV_FILE', hasValue: true },
      { key: 'MCP_FIXTURE_START_LOG', hasValue: true },
    ]);
    assert.equal(JSON.stringify(snapshot).includes('fixture-token'), false);
    await assert.rejects(
      async () => handlers.get('mcpSetEnabled')!({ serverId: harness.serverId, enabled: true, approved: true }),
      /Unrecognized key|unrecognized_keys/,
    );
  } finally {
    await harness.pool.closeAll();
    await rm(harness.root, { recursive: true, force: true });
  }
});
