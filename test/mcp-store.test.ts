import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { McpConfigStore } from '../src/mcp/mcp-store.ts';
import { mcpFingerprint } from '../src/mcp/mcp-fingerprint.ts';
import { MAX_ACTIVE_MCP_TOOLS, mcpToolDefinitionSchema } from '../src/mcp/mcp-contract.ts';
import { UserError } from '../src/storage/domain.ts';
import { PathBoundaryGuard } from '../src/local/path-boundary.ts';
import type { McpSafeStorage, McpToolDefinition } from '../src/mcp/mcp-contract.ts';

function fakeSafeStorage(available = true): McpSafeStorage {
  return {
    isEncryptionAvailable: () => available,
    encryptString: plain => Buffer.from(`sealed:${plain}`, 'utf8').reverse(),
    decryptString: encrypted => Buffer.from(encrypted).reverse().toString('utf8').replace(/^sealed:/, ''),
  };
}

async function scratch(): Promise<{ root: string; store: McpConfigStore; safe: McpSafeStorage }> {
  const root = await mkdtemp(join(tmpdir(), 'walla-mcp-store-'));
  const safe = fakeSafeStorage();
  const store = new McpConfigStore(root, safe);
  await store.load();
  return { root, store, safe };
}

const stdioServer = (name: string, env: Record<string, string> = { FIXTURE_TOKEN: 'plain-secret-value' }) => ({
  name,
  transport: { transport: 'stdio' as const, command: process.execPath, args: ['server.mjs'] },
  env,
});

const tools: McpToolDefinition[] = [
  mcpToolDefinitionSchema.parse({ name: 'read_echo', description: 'read', inputSchema: { type: 'object' },
    annotations: { readOnlyHint: true, destructiveHint: false } }),
];

test('safeStorage 可用时配置落盘不含明文凭据，快照只暴露键名', async () => {
  const { root, store } = await scratch();
  const view = await store.upsert(stdioServer('Fixture'));
  const raw = await readFile(join(root, 'mcp-servers.json'), 'utf8');
  assert.equal(raw.includes('plain-secret-value'), false, '配置文件中不得出现明文 Token');
  const legacyCredentials = await readFile(join(root, 'mcp-credentials.json'), 'utf8').catch(() => '');
  const sealedCredentials = await readFile(join(root, 'pi', 'mcp-credentials.json'), 'utf8').catch(() => '');
  assert.equal(legacyCredentials.includes('plain-secret-value'), false);
  assert.equal(sealedCredentials.includes('plain-secret-value'), false, '加密可用时不得回退到明文凭据块');
  assert.equal((await stat(join(root, 'mcp-servers.json'))).mode & 0o777, 0o600);
  assert.deepEqual(view.envKeys, [{ key: 'FIXTURE_TOKEN', hasValue: true }]);
  assert.equal(JSON.stringify(store.snapshot()).includes('plain-secret-value'), false);

  const reloaded = new McpConfigStore(root, fakeSafeStorage());
  await reloaded.load();
  assert.deepEqual(reloaded.runtimeServer(view.id).transport, {
    transport: 'stdio', command: process.execPath, args: ['server.mjs'], cwd: null,
    env: { FIXTURE_TOKEN: 'plain-secret-value' },
  });
  assert.equal(JSON.stringify(reloaded.snapshot()).includes('plain-secret-value'), false, '重载后快照仍须脱敏');
});

test('无系统密钥链时回退为隔离的 0o600 凭据块，主配置仍不含明文', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-mcp-store-fallback-'));
  const store = new McpConfigStore(root, fakeSafeStorage(false));
  await store.load();
  const view = await store.upsert({
    name: 'Remote', transport: { transport: 'http', url: 'https://mcp.example.com/mcp' },
    headers: { Authorization: 'Bearer top-secret' },
  });
  const raw = await readFile(join(root, 'mcp-servers.json'), 'utf8');
  // 回退明文块必须落在 data/pi 硬禁根内，本地文件工具与 stdio 沙箱都读不到。
  const credentialPath = join(root, 'pi', 'mcp-credentials.json');
  const block = await readFile(credentialPath, 'utf8');
  assert.equal(raw.includes('top-secret'), false);
  assert.equal(block.includes('top-secret'), true);
  assert.equal((await stat(credentialPath)).mode & 0o777, 0o600);
  await assert.rejects(async () => stat(join(root, 'mcp-credentials.json')), '不得在 data 根目录生成明文凭据块');
  assert.deepEqual(view.headerKeys, [{ key: 'Authorization', hasValue: true }]);
  assert.equal(JSON.stringify(store.snapshot()).includes('top-secret'), false);

  const reloaded = new McpConfigStore(root, fakeSafeStorage(false));
  await reloaded.load();
  assert.deepEqual(reloaded.runtimeServer(view.id).transport, {
    transport: 'http', url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer top-secret' },
  });
});

test('JSON 损坏时保留原文件并显式报错，快照携带配置错误', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-mcp-store-corrupt-'));
  const file = join(root, 'mcp-servers.json');
  await writeFile(file, '{ not json', { mode: 0o600 });
  const store = new McpConfigStore(root, fakeSafeStorage());
  await assert.rejects(store.load(), (error: unknown) => error instanceof UserError && error.status === 500);
  assert.equal(await readFile(file, 'utf8'), '{ not json', '损坏文件必须原样保留');
  const snapshot = store.snapshot();
  assert.deepEqual(snapshot.servers, []);
  assert.match(snapshot.configError ?? '', /原文件已保留/);
  await assert.rejects(async () => store.upsert(stdioServer('Blocked')), /原文件已保留/);
});

test('传输地址校验：拒绝非本机明文 http 与内嵌凭据，放行 https 与回环 http', async () => {
  const { store } = await scratch();
  await assert.rejects(
    async () => store.upsert({ name: 'Bad', transport: { transport: 'http', url: 'http://example.com/mcp' } }),
    (error: unknown) => error instanceof UserError && error.status === 400,
  );
  await assert.rejects(
    async () => store.upsert({ name: 'Creds', transport: { transport: 'http', url: 'https://user:pass@example.com/mcp' } }),
    (error: unknown) => error instanceof UserError && error.status === 400,
  );
  await store.upsert({ name: 'Tls', transport: { transport: 'http', url: 'https://example.com/mcp' } });
  await store.upsert({ name: 'Loopback', transport: { transport: 'http', url: 'http://127.0.0.1:3001/mcp' } });
  await store.upsert({ name: 'Localhost', transport: { transport: 'http', url: 'http://localhost:3002/mcp' } });
  assert.equal(store.snapshot().servers.length, 3);
});

test('标准 mcpServers JSON 导入后全部处于 unverified，非法片段不产生半成品', async () => {
  const { store } = await scratch();
  const ids = await store.importJson(JSON.stringify({
    mcpServers: {
      Local: { command: process.execPath, args: ['a.mjs'], env: { LOCAL_TOKEN: 'x' } },
      Remote: { url: 'https://mcp.example.com/mcp', headers: { Authorization: 'Bearer y' } },
    },
  }));
  assert.equal(ids.length, 2);
  const snapshot = store.snapshot();
  assert.deepEqual(snapshot.servers.map(server => server.status), ['unverified', 'unverified']);
  assert.deepEqual(snapshot.servers.map(server => server.tools.length), [0, 0]);
  assert.deepEqual(snapshot.servers[0]!.envKeys, [{ key: 'LOCAL_TOKEN', hasValue: true }]);

  await assert.rejects(
    async () => store.importJson(JSON.stringify({
      mcpServers: { Good: { command: process.execPath }, Evil: { url: 'http://example.com/mcp' } },
    })),
    (error: unknown) => error instanceof UserError && error.status === 400,
  );
  assert.equal(store.snapshot().servers.length, 2, '导入失败不得留下半成品服务');
  await assert.rejects(async () => store.importJson('{'), /无法解析/);
});

test('配置变更使既有信任失效并清空缓存工具；重新信任后恢复暴露', async () => {
  const { store } = await scratch();
  const view = await store.upsert(stdioServer('Fixture'));
  const runtime = store.runtimeServer(view.id);
  const fingerprint = mcpFingerprint({ transport: runtime.transport, tools });
  await store.trust(view.id, fingerprint, tools);
  assert.equal(store.snapshot().servers[0]!.status, 'disabled');
  await store.setEnabled(view.id, true);
  let snapshot = store.snapshot();
  assert.equal(snapshot.servers[0]!.status, 'trusted');
  assert.equal(snapshot.activeTools, 1);
  assert.deepEqual(store.trustedTools().map(tool => tool.name), ['mcp__fixture__read_echo']);

  await store.upsert({ ...stdioServer('Fixture', { FIXTURE_TOKEN: 'rotated' }), serverId: view.id });
  snapshot = store.snapshot();
  assert.equal(snapshot.servers[0]!.status, 'retrust_required');
  assert.equal(snapshot.servers[0]!.tools.length, 0);
  assert.deepEqual(store.trustedTools(), []);

  await store.trust(view.id, fingerprint, tools);
  assert.equal(store.snapshot().servers[0]!.status, 'trusted');
});

test('信任与单工具启用受 40 个活跃工具上限约束', async () => {
  const { store } = await scratch();
  const many = Array.from({ length: MAX_ACTIVE_MCP_TOOLS }, (_, index) => mcpToolDefinitionSchema.parse({
    name: `tool_${index}`, description: '', inputSchema: { type: 'object' },
  }));
  const first = await store.upsert(stdioServer('First'));
  const firstFingerprint = mcpFingerprint({ transport: store.runtimeServer(first.id).transport, tools: many });
  await store.trust(first.id, firstFingerprint, many);
  await store.setEnabled(first.id, true);
  assert.equal(store.snapshot().activeTools, MAX_ACTIVE_MCP_TOOLS);
  assert.equal(store.snapshot().limitReached, true);

  const second = await store.upsert(stdioServer('Second'));
  await assert.rejects(
    async () => store.trust(second.id, mcpFingerprint({ transport: store.runtimeServer(second.id).transport, tools }), tools),
    (error: unknown) => error instanceof UserError && error.status === 409,
  );
  // Disabling a tool frees a slot, and enabling past the cap is refused again.
  await store.setToolEnabled(first.id, 'tool_0', false);
  await store.trust(second.id, mcpFingerprint({ transport: store.runtimeServer(second.id).transport, tools }), tools);
  await store.setEnabled(second.id, true);
  await assert.rejects(
    async () => store.setToolEnabled(first.id, 'tool_0', true),
    (error: unknown) => error instanceof UserError && error.status === 409,
  );
});

test('启用服务必须已信任且启用后的活跃工具总数不得超过上限', async () => {
  const { store } = await scratch();
  const many = Array.from({ length: MAX_ACTIVE_MCP_TOOLS }, (_, index) => mcpToolDefinitionSchema.parse({
    name: `tool_${index}`, description: '', inputSchema: { type: 'object' },
  }));
  const pending = await store.upsert(stdioServer('Pending'));
  await assert.rejects(
    async () => store.setEnabled(pending.id, true),
    (error: unknown) => error instanceof UserError && error.status === 409,
  );

  // Trust while disabled, then fill the global cap with another server before enabling.
  const first = await store.upsert(stdioServer('First'));
  const second = await store.upsert(stdioServer('Second'));
  await store.trust(first.id, mcpFingerprint({ transport: store.runtimeServer(first.id).transport, tools: many }), many);
  await store.trust(second.id, mcpFingerprint({ transport: store.runtimeServer(second.id).transport, tools }), tools);
  await store.setEnabled(first.id, true);
  await assert.rejects(
    async () => store.setEnabled(second.id, true),
    (error: unknown) => error instanceof UserError && error.status === 409,
  );
  assert.equal(store.snapshot().activeTools, MAX_ACTIVE_MCP_TOOLS);
  await store.setEnabled(first.id, false);
  await store.setEnabled(second.id, true);
  assert.equal(store.snapshot().activeTools, 1);
});

test('落盘失败回滚内存配置与凭据，不留下幽灵服务', async () => {
  const { root, store } = await scratch();
  const first = await store.upsert(stdioServer('First'));
  const file = join(root, 'mcp-servers.json');
  const original = await readFile(file, 'utf8');
  await rm(file);
  await mkdir(file); // `rename(tmp, file)` now fails after the in-memory mutation.

  await assert.rejects(async () => store.upsert(stdioServer('Second')), /EISDIR|ENOTEMPTY|EEXIST|ENOTDIR/);
  assert.deepEqual(store.snapshot().servers.map(server => server.id), [first.id], '失败写入必须回滚内存服务列表');
  await assert.rejects(async () => store.delete(first.id), /EISDIR|ENOTEMPTY|EEXIST|ENOTDIR/);
  assert.equal(store.snapshot().servers[0]?.id, first.id, '失败删除必须恢复原服务');

  await rm(file, { recursive: true, force: true });
  await writeFile(file, original);
  const second = await store.upsert(stdioServer('Second'));
  assert.equal(store.snapshot().servers.some(server => server.id === second.id), true);
});

test('MCP 配置与回退凭据文件处于本地文件硬禁边界内', async () => {
  const root = await mkdtemp(join(tmpdir(), 'walla-mcp-boundary-'));
  const guard = new PathBoundaryGuard({ dataDirectory: root });
  await writeFile(join(root, 'mcp-servers.json'), '{}\n');
  await mkdir(join(root, 'pi'), { recursive: true });
  await writeFile(join(root, 'pi', 'mcp-credentials.json'), '{}\n');
  await writeFile(join(root, 'notes.txt'), 'ok\n');

  for (const path of [join(root, 'mcp-servers.json'), join(root, 'pi', 'mcp-credentials.json')]) {
    assert.throws(() => guard.assertNotHardBlocked(path),
      (error: unknown) => error instanceof UserError && error.status === 403, `${path} 必须被硬禁`);
  }
  // Canonicalized target (what LocalFileCapability resolves before reading) is blocked too.
  const target = await guard.canonicalizeTarget(join(root, 'pi', 'mcp-credentials.json'));
  assert.throws(() => guard.assertNotHardBlocked(target.canonicalPath), /安全边界/);
  // A plain file in the same data directory is not blocked by this guard (grants decide access).
  assert.doesNotThrow(() => guard.assertNotHardBlocked(join(root, 'notes.txt')));
});

test('禁用服务后快照状态为 disabled 且不再暴露任何工具', async () => {
  const { store } = await scratch();
  const view = await store.upsert(stdioServer('Fixture'));
  await store.trust(view.id, mcpFingerprint({ transport: store.runtimeServer(view.id).transport, tools }), tools);
  await store.setEnabled(view.id, true);
  await store.setEnabled(view.id, false);
  assert.equal(store.snapshot().servers[0]!.status, 'disabled');
  assert.equal(store.snapshot().activeTools, 0);
  assert.deepEqual(store.trustedTools(), []);
  assert.equal(store.resolveProxyTool('mcp__fixture__read_echo'), null);
});
