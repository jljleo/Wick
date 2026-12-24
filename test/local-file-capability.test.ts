import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { UserError } from '../src/storage/domain.ts';
import { PathBoundaryGuard } from '../src/local/path-boundary.ts';
import { PathPrefixLockManager } from '../src/local/path-lock.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import { DEFAULT_LOCAL_CAPABILITIES_SETTINGS } from '../src/local/local-contract.ts';
import { LocalFileCapability } from '../src/local/local-file-capability.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';
import type { AgentStoredEvent } from '../src/core/agent-contract.ts';

async function scratch() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-local-files-'));
  const data = join(root, 'data');
  const home = join(root, 'home');
  const workspace = join(root, 'workspace');
  await mkdir(data, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(workspace, { recursive: true });
  await mkdir(join(data, 'artifacts'), { recursive: true });
  return {
    root,
    data,
    home,
    workspace,
    guard: new PathBoundaryGuard({ dataDirectory: data, homeDirectory: home }),
    async close() { await rm(root, { recursive: true, force: true }); },
  };
}

function assertBlocked(error: unknown, status = 403) {
  assert.ok(error instanceof UserError, `expected UserError, got ${String(error)}`);
  assert.equal(error.status, status);
}

test('PathBoundaryGuard 拒绝凭据与 .env 的直接路径，放行 .env.example 与 .env.sample', async () => {
  const f = await scratch();
  try {
    await mkdir(join(f.home, '.ssh'), { recursive: true });
    await writeFile(join(f.home, '.ssh', 'id_rsa'), 'secret');
    await mkdir(join(f.data, 'pi'), { recursive: true });
    await writeFile(join(f.data, 'pi', 'auth.json'), '{}');
    await mkdir(join(f.data, 'backups', 'task-1'), { recursive: true });
    await writeFile(join(f.data, 'mcp-servers.json'), '{}');
    for (const raw of [
      join(f.home, '.ssh', 'id_rsa'),
      join(f.data, 'pi', 'auth.json'),
      join(f.data, 'mcp-servers.json'),
      join(f.data, 'backups', 'task-1'),
      join(f.workspace, '.env'),
      join(f.workspace, '.env.local'),
    ]) {
      const canonical = await f.guard.canonicalizeTarget(raw);
      assert.throws(() => f.guard.assertNotHardBlocked(canonical.canonicalPath), error => {
        assertBlocked(error);
        return true;
      }, `expected ${raw} to be hard-blocked`);
    }
    for (const name of ['.env.example', '.env.sample']) {
      const file = join(f.workspace, name);
      await writeFile(file, 'KEY=example');
      const canonical = await f.guard.canonicalizeTarget(file);
      assert.doesNotThrow(() => f.guard.assertNotHardBlocked(canonical.canonicalPath));
    }
  } finally {
    await f.close();
  }
});

test('PathBoundaryGuard 对符号链接逃逸目标执行 realpath 后仍判为硬禁', async () => {
  const f = await scratch();
  try {
    await mkdir(join(f.home, '.ssh'), { recursive: true });
    await writeFile(join(f.home, '.ssh', 'id_rsa'), 'secret');
    const escape = join(f.workspace, 'innocent.txt');
    await symlink(join(f.home, '.ssh', 'id_rsa'), escape);
    const canonical = await f.guard.canonicalizeTarget(escape);
    assert.equal(canonical.canonicalPath, join(await realpathOrSelf(join(f.home, '.ssh')), 'id_rsa'));
    assert.throws(() => f.guard.assertNotHardBlocked(canonical.canonicalPath), error => {
      assertBlocked(error);
      return true;
    });

    const dirEscape = join(f.workspace, 'visible-dir');
    await symlink(join(f.home, '.ssh'), dirEscape);
    const dir = await f.guard.canonicalizeTarget(dirEscape);
    assert.throws(() => f.guard.assertNotHardBlocked(dir.canonicalPath), error => {
      assertBlocked(error);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('PathBoundaryGuard 规范化最近存在祖先并拒绝 .. 越出可读根', async () => {
  const f = await scratch();
  try {
    await mkdir(join(f.workspace, 'nested'));
    const missing = join(f.workspace, 'nested', 'new-file.txt');
    const canonical = await f.guard.canonicalizeTarget(missing);
    assert.equal(canonical.exists, false);
    assert.equal(canonical.canonicalPath, join(await realpathOrSelf(join(f.workspace, 'nested')), 'new-file.txt'));
    assert.equal(f.guard.isWithinRoot(canonical.canonicalPath, await f.guard.canonicalizeTarget(f.workspace).then(item => item.canonicalPath)), true);

    const escaped = join(f.workspace, 'nested', '..', '..', 'outside.txt');
    const outside = await f.guard.canonicalizeTarget(escaped);
    assert.equal(f.guard.isWithinRoot(outside.canonicalPath, f.workspace), false);
    assert.equal(outside.exists, false);
  } finally {
    await f.close();
  }
});

test('PathBoundaryGuard 拒绝过宽授权根并允许普通子目录', async () => {
  const f = await scratch();
  try {
    const real = async (path: string) => (await f.guard.canonicalizeTarget(path)).canonicalPath;
    for (const raw of ['/', '/Users', '/System', '/Library', '/Applications', f.home, f.data]) {
      assert.throws(() => f.guard.assertGrantableRoot(raw), error => {
        assertBlocked(error, 400);
        return true;
      }, `expected ${raw} to be rejected as a grant root`);
    }
    const nested = await real(join(f.workspace, 'nested'));
    assert.doesNotThrow(() => f.guard.assertGrantableRoot(nested));
  } finally {
    await f.close();
  }
});

test('LocalCapabilitiesPreferences 原子写入 0o600，损坏文件保留并报错', async () => {
  const f = await scratch();
  try {
    const preferences = new LocalCapabilitiesPreferences(f.data);
    assert.deepEqual(await preferences.load(), DEFAULT_LOCAL_CAPABILITIES_SETTINGS);
    const saved = await preferences.set({
      folderGrants: [{ id: crypto.randomUUID(), path: join(f.workspace, 'docs'), addedAt: new Date().toISOString() }],
    });
    assert.equal(saved.folderGrants.length, 1);
    assert.equal(saved.commandsEnabled, true);
    const file = join(f.data, 'local-capabilities.json');
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const loaded = JSON.parse(await readFile(file, 'utf8')) as { version: number };
    assert.equal(loaded.version, 1);

    await writeFile(file, '{ broken json');
    await assert.rejects(() => preferences.load(), error => {
      assertBlocked(error, 500);
      return true;
    });
    assert.equal(await readFile(file, 'utf8'), '{ broken json');
    await assert.rejects(() => preferences.set({ commandsEnabled: false }), error => {
      assertBlocked(error, 500);
      return true;
    });
    assert.equal(await readFile(file, 'utf8'), '{ broken json');
  } finally {
    await f.close();
  }
});

async function realpathOrSelf(path: string) {
  const { realpath } = await import('node:fs/promises');
  return realpath(path);
}


async function localFixture() {
  const f = await scratch();
  const capability = new LocalFileCapability({
    dataDirectory: f.data,
    guard: f.guard,
    preferences: new LocalCapabilitiesPreferences(f.data),
  });
  let runIndex = 0;
  const run = (over: Partial<CapabilityRun> = {}): CapabilityRun => {
    runIndex += 1;
    const taskId = over.taskId ?? '11111111-1111-4111-8111-111111111111';
    const sessionId = over.session?.sessionId ?? `22222222-2222-4222-8222-${String(runIndex).padStart(12, '0')}`;
    return {
      session: { sessionId, directory: join(f.data, 'browser-tasks', sessionId), taskId },
      runId: `33333333-3333-4333-8333-${String(runIndex).padStart(12, '0')}`,
      taskId,
      role: 'task',
      fileContextIds: [],
      signal: new AbortController().signal,
      active: () => true,
      ...over,
    };
  };
  return { ...f, capability, run, async close() { capability.shutdown(); await f.close(); } };
}

test('LocalFileCapability 暂存只读 Context：超过 20 项 400，硬禁与缺失路径进入 rejected', async () => {
  const f = await localFixture();
  try {
    const notes = join(f.workspace, 'notes.md');
    await writeFile(notes, '# 笔记\n内容');
    const docs = join(f.workspace, 'docs');
    await mkdir(docs);
    await writeFile(join(docs, 'a.txt'), 'A');
    await mkdir(join(f.home, '.ssh'), { recursive: true });
    await writeFile(join(f.home, '.ssh', 'id_rsa'), 'secret');

    const staged = await f.capability.stage({
      scope: 'companion',
      paths: [notes, docs, join(f.home, '.ssh', 'id_rsa'), join(f.workspace, 'missing.txt')],
    });
    assert.equal(staged.items.length, 2);
    assert.deepEqual(staged.items.map(item => item.kind).sort(), ['directory', 'file']);
    assert.equal(staged.rejected.length, 2);
    assert.ok(staged.rejected.some(item => item.path.endsWith('id_rsa')));
    assert.ok(staged.rejected.some(item => item.path.endsWith('missing.txt')));
    for (const item of staged.items) assert.equal('path' in item, false, 'canonical paths must stay host-side');

    await assert.rejects(() => f.capability.stage({
      scope: 'companion', paths: Array.from({ length: 21 }, (_, index) => join(f.workspace, `f-${index}.txt`)),
    }), error => {
      assertBlocked(error, 400);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('选择图片只保留图片暂存，链接、处理失败和途中替换的文件不留下只读引用', async () => {
  const f = await localFixture();
  try {
    const paths = ['a.png', 'b.JPG', 'c.jpeg', 'd.gif', 'e.webp', 'fail.png', 'linked.png', 'changed.png']
      .map(name => join(f.workspace, name));
    for (const path of paths) await writeFile(path, 'fixture');
    const linked = paths[6]!;
    const changed = paths[7]!;
    await rm(linked);
    const targetPath = join(f.workspace, 'target.png');
    await writeFile(targetPath, 'not selected');
    await symlink(targetPath, linked);
    const canonicalize = f.guard.canonicalizeTarget.bind(f.guard);
    f.guard.canonicalizeTarget = async raw => {
      const target = await canonicalize(raw);
      if (raw === changed) {
        await rm(changed);
        await symlink(paths[0]!, changed);
      }
      return target;
    };
    const received: string[] = [];
    const result = await f.capability.pick({ scope: 'workbench', mode: 'file' }, async () => paths, async (label, bytes) => {
      received.push(label);
      if (label === 'fail.png') throw new UserError('图片暂存失败。');
      return { id: crypto.randomUUID(), label, source: 'picker', mimeType: 'image/png',
        byteLength: bytes.length, previewDataUrl: 'data:image/png;base64,AA==' };
    });
    assert.deepEqual(received, ['a.png', 'b.JPG', 'c.jpeg', 'd.gif', 'e.webp', 'fail.png']);
    assert.equal(result.images?.length, 5);
    assert.deepEqual(result.rejected.map(item => item.path), paths.slice(5));
    assert.deepEqual(f.capability.listStaged(), []);
  } finally {
    await f.close();
  }
});

test('Home 只能只读读取本轮显式附带 Context，越界读取与任何写入都返回 403', async () => {
  const f = await localFixture();
  try {
    const notes = join(f.workspace, 'notes.md');
    await writeFile(notes, '第一行\n第二行\n');
    const secret = join(f.workspace, 'secret.txt');
    await writeFile(secret, '不应读取');
    const staged = await f.capability.stage({ scope: 'companion', paths: [notes] });
    const id = staged.items[0]!.id;
    const run = f.run({ role: 'home', fileContextIds: [id] });

    const listed = await f.capability.execute(run, { name: 'fs_list' });
    assert.equal(listed.error, undefined);
    const entries = (listed.data as { entries: Array<{ path: string; kind: string }> }).entries;
    assert.equal(entries.length, 1);
    assert.equal(entries[0]!.path, await realpathOrSelf(notes));
    assert.equal(entries[0]!.kind, 'file');
    assert.match(f.capability.formatContextPrompt({ fileContextIds: [id] }) ?? '', /notes\.md/);

    const read = await f.capability.execute(run, { name: 'fs_read', path: entries[0]!.path });
    assert.equal((read.data as { kind: string }).kind, 'text');
    assert.match((read.data as { content: string }).content, /第一行/);

    await assert.rejects(() => f.capability.execute(run, { name: 'fs_read', path: secret }), error => {
      assertBlocked(error, 403);
      return true;
    });
    await assert.rejects(() => f.capability.execute(run, {
      name: 'fs_write', path: join(f.workspace, 'new.txt'), content: 'x',
    }), error => {
      assertBlocked(error, 403);
      return true;
    });
    await assert.rejects(() => f.capability.execute(f.run({ role: 'home' }), {
      name: 'fs_read', path: notes,
    }), error => {
      assertBlocked(error, 403);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('附带 Context 目录内的 .env 不会被 fs_search/fs_list 递归泄露，.env.example 仍可读', async () => {
  const f = await localFixture();
  try {
    const contextDir = join(f.workspace, 'ctx');
    await mkdir(contextDir, { recursive: true });
    const env = join(contextDir, '.env');
    await writeFile(env, 'SUPER_SECRET=value\n');
    const envExample = join(contextDir, '.env.example');
    await writeFile(envExample, 'EXAMPLE_MARKER=\n');
    await writeFile(join(contextDir, 'notes.md'), 'needle in notes\n');
    const staged = await f.capability.stage({ scope: 'companion', paths: [contextDir] });
    const id = staged.items[0]!.id;
    const run = f.run({ role: 'task', fileContextIds: [id] });

    const secret = await f.capability.execute(run, { name: 'fs_search', query: 'SUPER_SECRET' });
    assert.deepEqual((secret.data as { matches: unknown[] }).matches, [], '递归搜索不得读取 .env');
    const normal = await f.capability.execute(run, { name: 'fs_search', query: 'needle' });
    assert.ok((normal.data as { matches: Array<{ path: string }> }).matches
      .some(match => match.path.endsWith('/notes.md')));
    const example = await f.capability.execute(run, { name: 'fs_search', query: 'EXAMPLE_MARKER' });
    assert.ok((example.data as { matches: Array<{ path: string }> }).matches
      .some(match => match.path.endsWith('/.env.example')));

    const listed = await f.capability.execute(run, { name: 'fs_list', path: contextDir });
    const entries = (listed.data as { entries: Array<{ path: string }> }).entries;
    assert.equal(entries.some(entry => entry.path.endsWith('/.env')), false, 'fs_list 不得暴露 .env');
    assert.ok(entries.some(entry => entry.path.endsWith('/.env.example')));

    const exampleRead = await f.capability.execute(run, { name: 'fs_read', path: envExample });
    assert.match((exampleRead.data as { content: string }).content, /EXAMPLE_MARKER/);
    await assert.rejects(() => f.capability.execute(run, { name: 'fs_read', path: env }), error => {
      assertBlocked(error, 403);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('Task 在 data/artifacts/<taskId> 内读写移动，越界与符号链接逃逸返回 403', async () => {
  const f = await localFixture();
  try {
    const taskId = '44444444-4444-4444-8444-444444444444';
    const run = f.run({ role: 'task', taskId, session: { sessionId: '55555555-5555-4555-8555-555555555555', directory: f.workspace, taskId } });
    const written = await f.capability.execute(run, { name: 'fs_write', path: '报告.md', content: '# 报告\n正文' });
    const artifactRoot = join(f.data, 'artifacts', taskId);
    const file = join(artifactRoot, '报告.md');
    assert.equal(await readFile(file, 'utf8'), '# 报告\n正文');
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.equal(written.event?.localFileAction?.path, '报告.md');
    assert.equal(written.event?.localFileAction?.action, 'write');

    const edited = await f.capability.execute(run, { name: 'fs_edit', path: '报告.md', oldText: '正文', newText: '新正文' });
    assert.equal(edited.error, undefined);
    assert.equal(await readFile(file, 'utf8'), '# 报告\n新正文');
    await f.capability.execute(run, { name: 'fs_move', from: '报告.md', to: '归档/报告.md' });
    assert.equal(await readFile(join(artifactRoot, '归档/报告.md'), 'utf8'), '# 报告\n新正文');

    const realArtifactRoot = await realpathOrSelf(artifactRoot);
    const listed = await f.capability.execute(run, { name: 'fs_list', depth: 2 });
    const entries = (listed.data as { entries: Array<{ path: string; kind: string }> }).entries;
    assert.ok(entries.some(entry => entry.path === join(realArtifactRoot, '归档/报告.md')));

    const searched = await f.capability.execute(run, { name: 'fs_search', query: '新正文' });
    assert.equal((searched.data as { matches: unknown[] }).matches.length, 1);

    await assert.rejects(() => f.capability.execute(run, { name: 'fs_write', path: '../escape.txt', content: 'x' }), error => {
      assertBlocked(error, 403);
      return true;
    });
    const outside = join(f.workspace, 'outside.txt');
    await writeFile(outside, 'outside');
    await symlink(outside, join(artifactRoot, 'link.txt'));
    await assert.rejects(() => f.capability.execute(run, { name: 'fs_read', path: 'link.txt' }), error => {
      assertBlocked(error, 403);
      return true;
    });
    await assert.rejects(() => f.capability.execute(run, {
      name: 'fs_read', path: join(f.workspace, 'outside.txt'),
    }), error => {
      assertBlocked(error, 403);
      return true;
    });
    await assert.rejects(() => f.capability.execute(run, { name: 'fs_write', path: 'x.txt', content: 'x', taskId }), error => {
      assert.ok(error instanceof Error);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('fs_read 以 256 KiB / 500 行分页，二进制返回元信息', async () => {
  const f = await localFixture();
  try {
    const taskId = '66666666-6666-4666-8666-666666666666';
    const run = f.run({ role: 'task', taskId, session: { sessionId: '77777777-7777-4777-8777-777777777777', directory: f.workspace, taskId } });
    const longLines = Array.from({ length: 620 }, (_, index) => `line-${index + 1}`).join('\n');
    await f.capability.execute(run, { name: 'fs_write', path: 'long.txt', content: longLines });
    const first = await f.capability.execute(run, { name: 'fs_read', path: 'long.txt' });
    const firstData = first.data as { content: string; truncatedLines: boolean; lines: number };
    assert.equal(firstData.lines, 500);
    assert.equal(firstData.truncatedLines, true);
    assert.ok(firstData.content.startsWith('line-1\n'));
    assert.ok(firstData.content.endsWith('line-500'));
    const second = await f.capability.execute(run, { name: 'fs_read', path: 'long.txt', offsetLine: 501 });
    const secondData = second.data as { content: string; lines: number };
    assert.equal(secondData.lines, 120);
    assert.ok(secondData.content.startsWith('line-501'));

    await f.capability.execute(run, { name: 'fs_write', path: 'big.txt', content: 'a'.repeat(300 * 1024) });
    const big = await f.capability.execute(run, { name: 'fs_read', path: 'big.txt' });
    const bigData = big.data as { content: string; truncatedBytes: boolean; totalBytes: number };
    assert.equal(Buffer.byteLength(bigData.content, 'utf8'), 256 * 1024);
    assert.equal(bigData.truncatedBytes, true);
    assert.equal(bigData.totalBytes, 300 * 1024);

    const binary = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0x01, 0x02]);
    await writeFile(join(f.data, 'artifacts', taskId, 'file.pdf'), binary);
    const readBinary = await f.capability.execute(run, { name: 'fs_read', path: 'file.pdf' });
    const meta = readBinary.data as { kind: string; sizeBytes: number; mimeGuess: string | null; summary: string };
    assert.equal(meta.kind, 'binary');
    assert.equal(meta.sizeBytes, binary.length);
    assert.equal(meta.mimeGuess, 'application/pdf');
    assert.match(meta.summary, /二进制/);
  } finally {
    await f.close();
  }
});

test('受管产物写入无需审批也不生成覆写备份，事件标记 artifact 作用域', async () => {
  const f = await localFixture();
  try {
    const taskId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
    const run = f.run({ role: 'task', taskId });
    const first = await f.capability.execute(run, { name: 'fs_write', path: 'notes.md', content: 'v1' });
    const second = await f.capability.execute(run, { name: 'fs_write', path: 'notes.md', content: 'v2' });
    assert.equal(first.event?.localFileAction?.scope, 'artifact');
    assert.equal(second.event?.localFileAction?.path, 'notes.md');
    assert.equal(second.event?.localFileAction?.backupId, undefined);
    assert.equal(await readFile(join(f.data, 'artifacts', taskId, 'notes.md'), 'utf8'), 'v2');
    await assert.rejects(() => stat(join(f.data, 'backups', taskId)), { code: 'ENOENT' });

    const boundaries = await f.capability.resolveTaskBoundaries(taskId, run.session.sessionId);
    assert.equal(boundaries.artifactDir, await realpathOrSelf(join(f.data, 'artifacts', taskId)));
    assert.deepEqual(boundaries.writableGrants, []);
  } finally {
    await f.close();
  }
});

test('assertRevealable 把任务相对产物路径解析到任务目录并拒绝 ../ 越界', async () => {
  const f = await localFixture();
  try {
    const taskId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const run = f.run({ role: 'task', taskId });
    await f.capability.execute(run, { name: 'fs_write', path: 'out/report.md', content: 'ok' });
    const artifactRoot = await realpathOrSelf(join(f.data, 'artifacts', taskId));
    assert.equal(await f.capability.assertRevealable({ taskId, path: 'out/report.md' }),
      join(artifactRoot, 'out', 'report.md'));
    await assert.rejects(() => f.capability.assertRevealable({ taskId, path: '../escape.md' }), error => {
      assertBlocked(error, 403);
      return true;
    });
    await assert.rejects(() => f.capability.assertRevealable({ taskId, path: 'out/../../escape.md' }), error => {
      assertBlocked(error, 403);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('resolveArtifactPath 仅解析本任务事件登记的受管产物', async () => {
  const f = await localFixture();
  try {
    const taskId = '88888888-8888-4888-8888-888888888888';
    const sessionId = '99999999-9999-4999-8999-999999999999';
    const run = f.run({ role: 'task', taskId, session: { sessionId, directory: f.workspace, taskId } });
    const written = await f.capability.execute(run, { name: 'fs_write', path: 'out/report.md', content: 'ok' });
    assert.ok(written.event);
    const stored: AgentStoredEvent = {
      id: 1, agentId: sessionId, runId: run.runId, at: new Date().toISOString(),
      ...written.event,
    } as AgentStoredEvent;
    const resolved = await f.capability.resolveArtifactPath({
      session: { sessionId, directory: f.workspace, taskId }, event: stored, path: 'out/report.md',
    });
    assert.equal(resolved, join(await realpathOrSelf(join(f.data, 'artifacts', taskId)), 'out/report.md'));
    await assert.rejects(() => f.capability.resolveArtifactPath({
      session: { sessionId, directory: f.workspace, taskId }, event: stored, path: '../escape.md',
    }), error => {
      assertBlocked(error, 403);
      return true;
    });
    await assert.rejects(() => f.capability.resolveArtifactPath({
      session: { sessionId, directory: f.workspace }, event: stored, path: 'out/report.md',
    }), error => {
      assertBlocked(error, 403);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('LocalFileCapability 共享路径前缀读写锁：读并发、写与祖先目录互斥、可中止且审批不持锁', async () => {
  const f = await scratch();
  const pathLocks = new PathPrefixLockManager();
  const trashed: string[] = [];
  const capability = new LocalFileCapability({
    dataDirectory: f.data,
    guard: f.guard,
    preferences: new LocalCapabilitiesPreferences(f.data),
    pathLocks,
    trashItem: async path => { trashed.push(path); await rm(path); },
  });
  const taskA = '11111111-1111-4111-8111-111111111111';
  const taskB = '22222222-2222-4222-8222-222222222222';
  const makeRun = (taskId: string, signal = new AbortController().signal): CapabilityRun => ({
    session: { sessionId: taskId, directory: join(f.data, 'browser-tasks', taskId), taskId },
    runId: crypto.randomUUID(),
    taskId,
    role: 'task',
    fileContextIds: [],
    signal,
    active: () => true,
  });
  try {
    const grantFoo = join(f.workspace, 'foo');
    const grantFoobar = join(f.workspace, 'foobar');
    await mkdir(grantFoo, { recursive: true });
    await mkdir(grantFoobar, { recursive: true });
    const fileA = join(grantFoo, 'a.txt');
    const fileB = join(grantFoo, 'b.txt');
    const siblingFile = join(grantFoobar, 's.txt');
    await writeFile(fileA, 'alpha');
    await writeFile(fileB, 'beta');
    await writeFile(siblingFile, 'sibling');
    await capability.addFolderGrant(grantFoo);
    await capability.addFolderGrant(grantFoobar);

    // 1. Active read lock on grantFoo allows concurrent fs_read / fs_list / fs_search from two Tasks.
    let releaseRead!: () => void;
    const readHeld = new Promise<void>(resolve => { releaseRead = resolve; });
    const readEntered = new Promise<void>(resolve => {
      void pathLocks.acquire([{ path: grantFoo, mode: 'read' }], async () => {
        resolve();
        await readHeld;
      });
    });
    await readEntered;
    const [rRead, rList, rSearch] = await Promise.all([
      capability.execute(makeRun(taskA), { name: 'fs_read', path: fileA }),
      capability.execute(makeRun(taskB), { name: 'fs_list', path: grantFoo }),
      capability.execute(makeRun(taskA), { name: 'fs_search', path: grantFoo, query: 'alpha' }),
    ]);
    assert.equal((rRead.data as { content: string }).content, 'alpha');
    assert.ok((rList.data as { entries: unknown[] }).entries.length >= 2);
    assert.equal((rSearch.data as { matches: unknown[] }).matches.length, 1);
    releaseRead();

    // 2. Active write lock on ancestor grantFoo blocks child fs_read and fs_write, honors AbortSignal,
    //    and never blocks sibling prefix grantFoobar.
    let releaseWrite!: () => void;
    const writeHeld = new Promise<void>(resolve => { releaseWrite = resolve; });
    const writeEntered = new Promise<void>(resolve => {
      void pathLocks.acquire([{ path: grantFoo, mode: 'write' }], async () => {
        resolve();
        await writeHeld;
      });
    });
    await writeEntered;

    let childReadDone = false;
    const blockedRead = capability.execute(makeRun(taskA), { name: 'fs_read', path: fileA }).then(res => {
      childReadDone = true;
      return res;
    });
    const abortCtrl = new AbortController();
    const abortedWrite = capability.execute(makeRun(taskB, abortCtrl.signal), {
      name: 'fs_write', path: fileB, content: 'never-written',
    });
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(childReadDone, false, '祖先目录写锁期间子文件读必须排队等待');

    // Sibling prefix must succeed immediately while grantFoo write lock is held.
    const siblingWrite = await capability.execute(makeRun(taskB), {
      name: 'fs_write', path: siblingFile, content: 'sibling-updated',
    });
    assert.equal((siblingWrite.data as { bytes: number }).bytes, Buffer.byteLength('sibling-updated'));

    abortCtrl.abort(new Error('cancel-waiting-write'));
    await assert.rejects(abortedWrite, /cancel-waiting-write/);

    releaseWrite();
    const readAfterRelease = await blockedRead;
    assert.equal((readAfterRelease.data as { content: string }).content, 'alpha');
    assert.equal(await readFile(fileB, 'utf8'), 'beta');

    // 3. Bidirectional concurrent fs_move (A->C and C->A via existing/target swap) never deadlocks.
    const moveTarget1 = join(grantFoo, 'moved-1.txt');
    const moveTarget2 = join(grantFoo, 'moved-2.txt');
    await writeFile(moveTarget1, 'one');
    const moveResults = await Promise.allSettled([
      capability.execute(makeRun(taskA), { name: 'fs_move', from: moveTarget1, to: moveTarget2 }),
      capability.execute(makeRun(taskB), { name: 'fs_move', from: moveTarget2, to: moveTarget1 }),
    ]);
    assert.equal(moveResults.length, 2);

    // 4. fs_trash approval wait must NOT hold any path lock.
    let releaseApproval!: () => void;
    const approvalStarted = new Promise<void>(resolve => {
      capability.setApprovalHandler(async () => {
        resolve();
        await new Promise<void>(done => { releaseApproval = done; });
        return { approved: true };
      });
    });
    const trashPromise = capability.execute(makeRun(taskA), { name: 'fs_trash', path: fileA });
    await approvalStarted;
    // While taskA waits for user approval on fileA, taskB can write fileA without blocking.
    const duringApproval = await capability.execute(makeRun(taskB), {
      name: 'fs_write', path: fileA, content: 'edited-during-approval',
    });
    assert.equal((duringApproval.data as { bytes: number }).bytes, Buffer.byteLength('edited-during-approval'));
    releaseApproval();
    await trashPromise;
    assert.equal(trashed.length, 1);
  } finally {
    capability.shutdown();
    await f.close();
  }
});

