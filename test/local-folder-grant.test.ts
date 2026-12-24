import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { UserError } from '../src/storage/domain.ts';
import { PathBoundaryGuard } from '../src/local/path-boundary.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import { MAX_AUTO_BACKUP_BYTES } from '../src/local/local-contract.ts';
import { LocalFileCapability } from '../src/local/local-file-capability.ts';
import type {
  LocalFileApprovalDecision,
  LocalFileApprovalRequest,
} from '../src/local/local-contract.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';

const TASK_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_ID = '22222222-2222-4222-8222-222222222222';

type ApprovalCall = {
  request: LocalFileApprovalRequest;
  run: CapabilityRun;
  decide: (decision: LocalFileApprovalDecision) => void;
};

async function grantFixture() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-folder-grant-'));
  const data = join(root, 'data');
  const home = join(root, 'home');
  const workspace = join(root, 'workspace');
  const projects = join(workspace, 'Projects', 'demo');
  await mkdir(data, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(projects, { recursive: true });
  const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: home });
  const preferences = new LocalCapabilitiesPreferences(data);
  const trashed: string[] = [];
  const approvals: ApprovalCall[] = [];
  const capability = new LocalFileCapability({
    dataDirectory: data,
    guard,
    preferences,
    trashItem: async path => { trashed.push(path); },
  });
  capability.setApprovalHandler((run, request) => new Promise(resolve => {
    approvals.push({ run, request, decide: resolve });
  }));
  const run = (over: Partial<CapabilityRun> = {}): CapabilityRun => ({
    session: { sessionId: SESSION_ID, directory: join(data, 'browser-tasks', SESSION_ID), taskId: TASK_ID },
    runId: '33333333-3333-4333-8333-333333333333',
    taskId: TASK_ID,
    role: 'task',
    fileContextIds: [],
    signal: new AbortController().signal,
    active: () => true,
    ...over,
  });
  const real = async (path: string) => (await guard.canonicalizeTarget(path)).canonicalPath;
  return {
    root, data, home, workspace, projects, guard, preferences, capability, trashed, approvals, run, real,
    async write(path: string, content: string) {
      await mkdir(join(path, '..'), { recursive: true });
      await writeFile(path, content);
    },
    async close() {
      capability.shutdown();
      await rm(root, { recursive: true, force: true });
    },
  };
}

function assertStatus(error: unknown, status: number) {
  assert.ok(error instanceof UserError, `expected UserError, got ${String(error)}`);
  assert.equal(error.status, status);
}

async function until(predicate: () => boolean, label = 'condition') {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${label}`);
}

/** Hand-writes `data/local-capabilities.json`, simulating a user-edited config. */
async function writeStoredGrants(f: Awaited<ReturnType<typeof grantFixture>>, paths: string[]) {
  await writeFile(join(f.data, 'local-capabilities.json'), `${JSON.stringify({
    version: 1,
    folderGrants: paths.map(path => ({ id: crypto.randomUUID(), path, addedAt: new Date().toISOString() })),
    commandsEnabled: true,
    externalSkillDirs: [],
    disabledSkillIds: [],
  }, null, 2)}\n`);
}

test('长期 Folder Grant 拒绝过宽根目录，接受子目录并在撤销后消失', async () => {
  const f = await grantFixture();
  try {
    for (const raw of ['/', '/Users', '/System', '/Library', '/Applications', f.home, f.data]) {
      await assert.rejects(() => f.capability.addFolderGrant(raw), error => {
        assertStatus(error, 400);
        return true;
      }, `expected ${raw} to be rejected`);
    }
    assert.equal(f.approvals.length, 0, '过宽目录直接 400，绝不弹审批');

    const state = await f.capability.addFolderGrant(f.projects);
    assert.equal(state.folderGrants.length, 1);
    assert.equal(state.folderGrants[0]!.path, await f.real(f.projects));
    assert.equal(state.artifactRoot, join(f.data, 'artifacts'));
    const persisted = JSON.parse(await readFile(join(f.data, 'local-capabilities.json'), 'utf8')) as {
      folderGrants: Array<{ id: string; path: string }>;
    };
    assert.equal(persisted.folderGrants.length, 1);

    await assert.rejects(() => f.capability.addFolderGrant(f.projects), error => {
      assertStatus(error, 409);
      return true;
    });
    const revoked = await f.capability.revokeFolderGrant(state.folderGrants[0]!.id);
    assert.deepEqual(revoked.folderGrants, []);
    await assert.rejects(() => f.capability.revokeFolderGrant(state.folderGrants[0]!.id), error => {
      assertStatus(error, 404);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('运行期 Folder Grant 审批默认仅本次任务：批准后免批写入，任务结束即失效', async () => {
  const f = await grantFixture();
  try {
    const target = join(f.projects, 'notes.md');
    const pending = f.capability.execute(f.run(), { name: 'fs_write', path: target, content: '第一版' });
    await until(() => f.approvals.length === 1, 'folder grant approval');
    const approval = f.approvals[0]!;
    assert.deepEqual(approval.request.grantScopeOptions, ['task', 'persistent']);
    assert.match(approval.request.actionSummary, /demo/);
    assert.equal(approval.request.targetApp.length > 0, true);
    assert.equal(approval.request.riskReason.length > 0, true);
    assert.ok(approval.request.detailLines?.some(line => line.includes(target)));
    approval.decide({ approved: true, grantScope: 'task' });
    const written = await pending;
    assert.equal(written.error, undefined);
    assert.equal(await readFile(target, 'utf8'), '第一版');
    const stateAfterTaskGrant = await f.capability.getState();
    assert.equal(stateAfterTaskGrant.folderGrants.length, 0, '仅本次任务授权绝不能落盘');

    const second = await f.capability.execute(f.run(), { name: 'fs_write', path: target, content: '第二版' });
    assert.equal(second.error, undefined);
    assert.equal(f.approvals.length, 1, '任务内后续写入免批');

    f.capability.clearTaskGrants(TASK_ID);
    const third = f.capability.execute(f.run(), { name: 'fs_write', path: target, content: '第三版' });
    await until(() => f.approvals.length === 2, 'second folder grant approval');
    assert.equal(f.approvals.length, 2, '任务授权清除后重新要求审批');
    f.approvals[1]!.decide({ approved: false });
    await assert.rejects(() => third, error => {
      assertStatus(error, 403);
      return true;
    });
    assert.equal(await readFile(target, 'utf8'), '第二版', '拒绝后不修改文件');
  } finally {
    await f.close();
  }
});

test('后台首次列出项目绝对目录走一次真实审批，读写和命令边界复用本任务授权', async t => {
  const f = await grantFixture();
  t.after(f.close);
  const css = join(f.projects, 'login.css');
  await writeFile(css, 'button { pointer-events:none }');
  const run = f.run();
  const list = { name: 'fs_list', path: f.projects };
  const calls: LocalFileApprovalRequest[] = [];
  f.capability.setApprovalHandler(async (_, request) => {
    calls.push(request);
    return { approved: calls.length === 1, grantScope: 'task' };
  });
  const listed = await f.capability.execute(run, list);
  assert.match(JSON.stringify(listed.data), /login.css/);
  assert.match(calls[0]!.actionSummary, /读写.*demo/);
  assert.deepEqual(calls[0]!.grantScopeOptions, ['task', 'persistent']);
  assert.match(JSON.stringify((await f.capability.execute(run, { name: 'fs_read', path: css })).data), /pointer-events/);
  await f.capability.execute(run, { name: 'fs_edit', path: css, oldText: 'pointer-events:none', newText: '' });
  assert.equal(await readFile(css, 'utf8'), 'button {  }');
  assert.equal(calls.length, 1);
  assert.deepEqual((await f.capability.resolveTaskBoundaries(TASK_ID, SESSION_ID)).writableGrants, [await f.real(f.projects)]);
  assert.deepEqual((await f.capability.getState()).folderGrants, []);
  await assert.rejects(f.capability.execute(f.run({ taskId: crypto.randomUUID() }), list), /拒绝/);
  f.capability.clearTaskGrants(TASK_ID);
  await assert.rejects(f.capability.execute(run, list), /拒绝/);
  assert.deepEqual((await f.capability.resolveTaskBoundaries(TASK_ID, SESSION_ID)).writableGrants, []);
});

test('列目录审批不扩大 Home、单文件或禁止目录权限，等待期间目录被替换时失效', async t => {
  const f = await grantFixture();
  t.after(f.close);
  const file = join(f.projects, 'login.css');
  await writeFile(file, 'original');
  const list = (path: string) => ({ name: 'fs_list', path });
  await assert.rejects(f.capability.execute(f.run({ role: 'home' }), list(f.projects)), /边界/);
  for (const path of [file, f.home, f.data, join(f.projects, '.env'), join(f.projects, 'missing')]) {
    await assert.rejects(f.capability.execute(f.run(), list(path)), UserError);
  }
  assert.equal(f.approvals.length, 0);
  const pending = f.capability.execute(f.run(), list(f.projects));
  await until(() => f.approvals.length === 1);
  await rm(f.projects, { recursive: true });
  await symlink(f.home, f.projects);
  f.approvals[0]!.decide({ approved: true, grantScope: 'persistent' });
  await assert.rejects(pending, /目录已变化/);
  assert.deepEqual((await f.capability.getState()).folderGrants, []);
});

test('生效 Folder Grant 可被 Task 读取/列目录/搜索，硬禁 .env 仍 403，Home 不可读', async () => {
  const f = await grantFixture();
  try {
    const target = join(f.projects, 'readable.md');
    await writeFile(target, '第一行\n授权内容\n');
    const env = join(f.projects, '.env');
    await writeFile(env, 'SUPER_SECRET=value\n');
    const envExample = join(f.projects, '.env.example');
    await writeFile(envExample, 'EXAMPLE_MARKER=\n');
    const pending = f.capability.execute(f.run(), { name: 'fs_write', path: target, content: '第一版\n授权内容\n' });
    await until(() => f.approvals.length === 1, 'folder grant approval');
    f.approvals[0]!.decide({ approved: true, grantScope: 'task' });
    await pending;

    const run = f.run();
    const read = await f.capability.execute(run, { name: 'fs_read', path: target });
    assert.equal((read.data as { kind: string }).kind, 'text');
    assert.match((read.data as { content: string }).content, /授权内容/);

    const realTarget = await f.real(target);
    const listed = await f.capability.execute(run, { name: 'fs_list', path: join(f.projects) });
    const entries = (listed.data as { entries: Array<{ path: string }> }).entries;
    assert.ok(entries.some(entry => entry.path === realTarget));
    assert.equal(entries.some(entry => entry.path.endsWith('/.env')), false, 'fs_list 不得暴露 .env');
    assert.ok(entries.some(entry => entry.path.endsWith('/.env.example')), '.env.example 仍应可见');

    const searched = await f.capability.execute(run, { name: 'fs_search', path: join(f.projects), query: '授权内容' });
    const matches = (searched.data as { matches: Array<{ path: string }> }).matches;
    assert.ok(matches.some(match => match.path === realTarget));

    const secret = await f.capability.execute(run, {
      name: 'fs_search', path: join(f.projects), query: 'SUPER_SECRET',
    });
    assert.deepEqual((secret.data as { matches: unknown[] }).matches, [], '递归搜索不得读取 .env');
    const example = await f.capability.execute(run, {
      name: 'fs_search', path: join(f.projects), query: 'EXAMPLE_MARKER',
    });
    const realExample = await f.real(envExample);
    assert.ok((example.data as { matches: Array<{ path: string }> }).matches
      .some(match => match.path === realExample));
    const exampleRead = await f.capability.execute(run, { name: 'fs_read', path: envExample });
    assert.match((exampleRead.data as { content: string }).content, /EXAMPLE_MARKER/);

    const edited = await f.capability.execute(run, {
      name: 'fs_edit', path: target, oldText: '第一版', newText: '第二版',
    });
    assert.equal(edited.error, undefined);
    assert.equal(await readFile(target, 'utf8'), '第二版\n授权内容\n');

    await writeFile(env, 'SECRET=1');
    for (const action of [
      { name: 'fs_read', path: env },
      { name: 'fs_list', path: join(f.projects, '.env') },
      { name: 'fs_search', path: join(f.projects, '.env'), query: 'SECRET' },
    ]) {
      await assert.rejects(() => f.capability.execute(run, action), error => {
        assertStatus(error, 403);
        return true;
      }, `授权目录内的 .env 必须硬禁：${action.name}`);
    }

    await assert.rejects(() => f.capability.execute(
      f.run({ role: 'home', fileContextIds: [] }),
      { name: 'fs_read', path: target },
    ), error => {
      assertStatus(error, 403);
      return true;
    }, 'Home 读取仍只限显式附带的 Context');
  } finally {
    await f.close();
  }
});

test('运行期 Folder Grant 批准长期授权后写入配置并跨实例生效', async () => {
  const f = await grantFixture();
  try {
    const target = join(f.projects, 'plan.txt');
    const pending = f.capability.execute(f.run(), { name: 'fs_write', path: target, content: '长期' });
    await until(() => f.approvals.length === 1, 'persistent grant approval');
    f.approvals[0]!.decide({ approved: true, grantScope: 'persistent' });
    await pending;
    const stored = JSON.parse(await readFile(join(f.data, 'local-capabilities.json'), 'utf8')) as {
      folderGrants: Array<{ path: string }>;
    };
    assert.deepEqual(stored.folderGrants.map(grant => grant.path), [await f.real(f.projects)]);

    const restarted = new LocalFileCapability({
      dataDirectory: f.data,
      guard: f.guard,
      preferences: new LocalCapabilitiesPreferences(f.data),
    });
    const restartedApprovals: LocalFileApprovalRequest[] = [];
    restarted.setApprovalHandler((_run, request) => {
      restartedApprovals.push(request);
      return Promise.resolve({ approved: false });
    });
    try {
      const outcome = await restarted.execute(f.run(), { name: 'fs_write', path: target, content: '重启后' });
      assert.equal(outcome.error, undefined);
      assert.equal(restartedApprovals.length, 0, '长期授权跨重启免批');
      assert.equal(await readFile(target, 'utf8'), '重启后');
    } finally {
      restarted.shutdown();
    }
  } finally {
    await f.close();
  }
});

test('授权子目录后 .env 与指向 ~/.ssh 的符号链接仍被 403 硬阻断', async () => {
  const f = await grantFixture();
  try {
    await f.capability.addFolderGrant(f.projects);
    await mkdir(join(f.home, '.ssh'), { recursive: true });
    await writeFile(join(f.home, '.ssh', 'id_rsa'), 'secret');
    const env = join(f.projects, '.env');
    await writeFile(env, 'SECRET=1');
    const link = join(f.projects, 'innocent.txt');
    await symlink(join(f.home, '.ssh', 'id_rsa'), link);

    for (const target of [env, link]) {
      await assert.rejects(() => f.capability.execute(f.run(), {
        name: 'fs_write', path: target, content: 'x',
      }), error => {
        assertStatus(error, 403);
        return true;
      }, `expected ${target} to stay blocked`);
    }
    assert.equal(f.approvals.length, 0, '硬禁路径直接 403，不进入授权审批');
  } finally {
    await f.close();
  }
});

test('Folder Grant 内首次覆写只备份一份原始副本，一键恢复回到第一版且 backups 对模型 403', async () => {
  const f = await grantFixture();
  try {
    await f.capability.addFolderGrant(f.projects);
    const target = join(f.projects, 'report.md');
    await writeFile(target, '原始版本');

    for (const content of ['第二次', '第三次', '第四次']) {
      const outcome = await f.capability.execute(f.run(), { name: 'fs_write', path: target, content });
      assert.equal(outcome.error, undefined);
      assert.equal(f.approvals.length, 0, '已授权目录内覆写免批');
    }
    assert.equal(await readFile(target, 'utf8'), '第四次');

    const backupRoot = join(f.data, 'backups', TASK_ID);
    const entries = await readdir(backupRoot);
    const originals = entries.filter(name => name.endsWith('.orig'));
    const metadata = entries.filter(name => name.endsWith('.json'));
    assert.equal(originals.length, 1, '同一路径只保留第一份原始副本');
    assert.equal(metadata.length, 1);
    assert.equal(await readFile(join(backupRoot, originals[0]!), 'utf8'), '原始版本');
    const record = JSON.parse(await readFile(join(backupRoot, metadata[0]!), 'utf8')) as {
      backupId: string; canonicalPath: string; sizeBytes: number; createdAt: string;
    };
    assert.equal(record.canonicalPath, await f.real(target));
    assert.equal(record.sizeBytes, Buffer.byteLength('原始版本', 'utf8'));

    const restored = await f.capability.restoreBackup(TASK_ID, record.backupId);
    assert.equal(restored.path, await f.real(target));
    assert.equal(await readFile(target, 'utf8'), '原始版本');
    const afterRestore = JSON.parse(await readFile(join(backupRoot, metadata[0]!), 'utf8')) as { restoredAt?: string };
    assert.ok(afterRestore.restoredAt);

    await assert.rejects(() => f.capability.execute(f.run(), {
      name: 'fs_read', path: join(backupRoot, originals[0]!),
    }), error => {
      assertStatus(error, 403);
      return true;
    });
    await assert.rejects(() => f.capability.execute(f.run(), {
      name: 'fs_write', path: join(backupRoot, 'inject.txt'), content: 'x',
    }), error => {
      assertStatus(error, 403);
      return true;
    });
  } finally {
    await f.close();
  }
});

test('fs_move 透传改前快照 backupId，并可从移动事件一键恢复原文件', async () => {
  const f = await grantFixture();
  try {
    await f.capability.addFolderGrant(f.projects);
    const from = join(f.projects, 'report.md');
    const to = join(f.projects, 'report-moved.md');
    await f.write(from, '原始版本');

    const moved = await f.capability.execute(f.run(), { name: 'fs_move', from, to });
    assert.equal(moved.error, undefined);
    const backupId = moved.event?.localFileAction?.backupId;
    assert.ok(backupId, '移动授权文件必须保留改前快照标识');
    assert.equal((moved.data as { backupId?: string }).backupId, backupId);
    assert.equal(moved.event?.localFileAction?.action, 'move');
    assert.equal(await readFile(to, 'utf8'), '原始版本');

    const restored = await f.capability.restoreBackup(TASK_ID, backupId);
    assert.equal(restored.path, await f.real(from));
    assert.equal(await readFile(from, 'utf8'), '原始版本');
    assert.equal(await readFile(to, 'utf8'), '原始版本', '恢复原位置不得破坏已移动文件');
  } finally {
    await f.close();
  }
});

test('超过 50 MiB 的覆写降级为逐次审批，拒绝后原文件字节不变', async () => {
  const f = await grantFixture();
  try {
    await f.capability.addFolderGrant(f.projects);
    const big = join(f.projects, 'huge.bin');
    const original = Buffer.alloc(MAX_AUTO_BACKUP_BYTES + 1, 7);
    await writeFile(big, original);

    const pending = f.capability.execute(f.run(), { name: 'fs_write', path: big, content: 'replacement' });
    await until(() => f.approvals.length === 1, 'large overwrite approval');
    assert.equal(f.approvals.length, 1, '超过阈值必须逐次审批');
    const request = f.approvals[0]!.request;
    assert.equal(request.grantScopeOptions, undefined, '逐次审批不提供长期授权');
    assert.ok(request.detailLines?.some(line => line.includes('50 MiB')));
    assert.ok(request.detailLines?.some(line => line.includes('无法自动备份')));
    f.approvals[0]!.decide({ approved: false });
    await assert.rejects(() => pending, error => {
      assertStatus(error, 403);
      return true;
    });
    assert.deepEqual(await readFile(big), original);
    await assert.rejects(() => stat(join(f.data, 'backups', TASK_ID)), { code: 'ENOENT' });

    const approved = f.capability.execute(f.run(), { name: 'fs_write', path: big, content: 'replacement' });
    await until(() => f.approvals.length === 2, 'second large overwrite approval');
    assert.equal(f.approvals.length, 2);
    f.approvals[1]!.decide({ approved: true });
    await approved;
    assert.equal(await readFile(big, 'utf8'), 'replacement');
  } finally {
    await f.close();
  }
});

test('fs_trash 始终逐次审批并经注入的 trashItem 移入废纸篓，从不硬删除', async () => {
  const f = await grantFixture();
  try {
    await f.capability.addFolderGrant(f.projects);
    const doomed = join(f.projects, 'old.txt');
    await writeFile(doomed, '待删除');

    const pending = f.capability.execute(f.run(), { name: 'fs_trash', path: doomed });
    await until(() => f.approvals.length === 1, 'trash approval');
    assert.equal(f.approvals.length, 1);
    assert.equal(f.approvals[0]!.request.grantScopeOptions, undefined);
    assert.ok(f.approvals[0]!.request.riskReason.length > 0);
    f.approvals[0]!.decide({ approved: true });
    const outcome = await pending;
    assert.equal(outcome.error, undefined);
    assert.deepEqual(f.trashed, [await f.real(doomed)]);
    assert.equal(await readFile(doomed, 'utf8'), '待删除', '能力本身绝不 rm/unlink');
    assert.equal(outcome.event?.localFileAction?.action, 'trash');

    await writeFile(doomed, '仍然在');
    const rejected = f.capability.execute(f.run(), { name: 'fs_trash', path: doomed });
    await until(() => f.approvals.length === 2, 'second trash approval');
    f.approvals[1]!.decide({ approved: false });
    await assert.rejects(() => rejected, error => {
      assertStatus(error, 403);
      return true;
    });
    assert.equal(await readFile(doomed, 'utf8'), '仍然在');
    assert.equal(f.trashed.length, 1);

    const outside = join(f.workspace, 'outside.txt');
    await writeFile(outside, 'x');
    await assert.rejects(() => f.capability.execute(f.run(), { name: 'fs_trash', path: outside }), error => {
      assertStatus(error, 403);
      return true;
    });
    assert.equal(f.approvals.length, 2, '边界外删除直接 403，不弹审批');
  } finally {
    await f.close();
  }
});

test('fs_trash 在审批期间撤销 Folder Grant 后重新校验并拒绝删除', async () => {
  const f = await grantFixture();
  try {
    const state = await f.capability.addFolderGrant(f.projects);
    const grantedRoot = await f.real(f.projects);
    const grantId = state.folderGrants.find(grant => grant.path === grantedRoot)?.id;
    assert.ok(grantId);
    const doomed = join(f.projects, 'revoked.txt');
    await f.write(doomed, '保留');

    const pending = f.capability.execute(f.run(), { name: 'fs_trash', path: doomed });
    await until(() => f.approvals.length === 1, 'trash approval');
    await f.capability.revokeFolderGrant(grantId!);
    f.approvals[0]!.decide({ approved: true });
    await assert.rejects(() => pending, error => {
      assertStatus(error, 403);
      return true;
    });
    assert.deepEqual(f.trashed, []);
    assert.equal(await readFile(doomed, 'utf8'), '保留');
  } finally {
    await f.close();
  }
});

test('withPathWriteLock 按规范化路径串行执行，抛错时释放锁', async () => {
  const f = await grantFixture();
  try {
    const order: string[] = [];
    let release!: () => void;
    let notifyFirstStarted!: () => void;
    const firstStarted = new Promise<void>(resolve => { notifyFirstStarted = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const first = f.capability.withPathWriteLock('/tmp/lock-target', async () => {
      order.push('first-start');
      notifyFirstStarted();
      await gate;
      order.push('first-end');
    });
    await firstStarted;
    const second = f.capability.withPathWriteLock('/tmp/lock-target', async () => {
      order.push('second');
    });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(order, ['first-start']);
    release();
    await Promise.all([first, second]);
    assert.deepEqual(order, ['first-start', 'first-end', 'second']);

    await assert.rejects(() => f.capability.withPathWriteLock('/tmp/lock-target', async () => {
      throw new UserError('boom', 400);
    }), /boom/);
    await f.capability.withPathWriteLock('/tmp/lock-target', async () => { order.push('after-throw'); });
    assert.equal(order.at(-1), 'after-throw');
  } finally {
    await f.close();
  }
});

test('resolveTaskBoundaries 返回规范化 artifact 目录、生效授权与仅绑定到本任务的 Context', async () => {
  const f = await grantFixture();
  try {
    await f.capability.addFolderGrant(f.projects);
    const extra = join(f.workspace, 'extra');
    await mkdir(extra, { recursive: true });
    const granted = f.capability.execute(f.run(), {
      name: 'fs_write', path: join(extra, 'x.txt'), content: 'x',
    });
    await until(() => f.approvals.length === 1, 'task grant approval');
    f.approvals[0]!.decide({ approved: true, grantScope: 'task' });
    await granted;
    const notes = join(f.workspace, 'notes.md');
    await writeFile(notes, '资料');
    // Companion/workbench draft: staged but not yet sent to any Task.
    const staged = await f.capability.stage({ scope: 'companion', paths: [notes] });
    const contextId = staged.items[0]!.id;
    const prepared = await f.capability.prepareRunAttachments(
      f.run({ fileContextIds: [contextId] }),
      [contextId],
    );
    assert.ok(prepared?.consumedIds.includes(contextId));

    const boundaries = await f.capability.resolveTaskBoundaries(TASK_ID, SESSION_ID);
    assert.equal(boundaries.artifactDir, await f.real(join(f.data, 'artifacts', TASK_ID)));
    assert.deepEqual(new Set(boundaries.writableGrants), new Set([
      await f.real(f.projects), await f.real(join(f.workspace, 'extra')),
    ]));
    assert.deepEqual(boundaries.readableContexts, [await f.real(notes)]);
    assert.equal(staged.items.length, 1);

    f.capability.clearTaskGrants(TASK_ID);
    assert.deepEqual(
      (await f.capability.resolveTaskBoundaries(TASK_ID, SESSION_ID)).readableContexts,
      [],
      '任务结束后绑定的 Context 必须一并清除',
    );
  } finally {
    await f.close();
  }
});

test('未发送的暂存 Context 不会泄入任意任务的命令边界，绑定后才可读', async () => {
  const f = await grantFixture();
  try {
    const notes = join(f.workspace, 'draft-notes.md');
    await writeFile(notes, '未发送');
    const staged = await f.capability.stage({ scope: 'companion', paths: [notes] });
    const contextId = staged.items[0]!.id;

    assert.deepEqual(
      (await f.capability.resolveTaskBoundaries(TASK_ID, SESSION_ID)).readableContexts,
      [],
      '仅暂存未发送的文件不得成为任务可读边界',
    );
    const otherTask = '99999999-9999-4999-8999-999999999999';
    await f.capability.prepareRunAttachments(f.run({ taskId: otherTask, fileContextIds: [contextId] }), [contextId]);
    assert.deepEqual(
      (await f.capability.resolveTaskBoundaries(TASK_ID, SESSION_ID)).readableContexts,
      [],
      '绑定只属于收到该 Context 的任务',
    );
    assert.deepEqual(
      (await f.capability.resolveTaskBoundaries(otherTask, SESSION_ID)).readableContexts,
      [await f.real(notes)],
    );
    await assert.rejects(() => f.capability.execute(f.run(), { name: 'fs_read', path: notes }), error => {
      assertStatus(error, 403);
      return true;
    }, 'Task 文件读取仍要求本轮显式附带该 Context');
  } finally {
    await f.close();
  }
});

test('运行期申请过宽目录（主目录 / 系统目录 / data）直接 400 或硬禁 403，绝不弹审批', async () => {
  const f = await grantFixture();
  try {
    const grants = [
      join(f.home, 'new.txt'),
      join(f.data, 'escape.txt'),
    ];
    for (const target of grants) {
      await assert.rejects(() => f.capability.execute(f.run(), {
        name: 'fs_write', path: target, content: 'x',
      }), error => {
        assertStatus(error, 400);
        return true;
      }, `expected ${target} to be rejected as a grant root`);
    }
    const systemRoots = process.platform === 'darwin'
      ? [['/System/Library', 403], ['/Library', 403], ['/Applications', 400]] as const
      : [['/etc', 403], ['/etc/ssl', 403], ['/usr', 400]] as const;
    for (const [base, status] of systemRoots) {
      const target = join(base, 'walla-test.txt');
      await assert.rejects(() => f.capability.execute(f.run(), {
        name: 'fs_write', path: target, content: 'x',
      }), error => {
        assertStatus(error, status);
        return true;
      }, `expected ${target} to be rejected with ${status}`);
    }
    assert.equal(f.approvals.length, 0, '过宽或硬禁目录绝不产生审批卡');
  } finally {
    await f.close();
  }
});

test('受管产物内的 fs_trash 同样逐次审批并记录 artifact 作用域事件', async () => {
  const f = await grantFixture();
  try {
    const taskId = TASK_ID;
    const artifactRoot = join(f.data, 'artifacts', taskId);
    await mkdir(artifactRoot, { recursive: true });
    const doomed = join(artifactRoot, 'draft.md');
    await writeFile(doomed, '草稿');

    const pending = f.capability.execute(f.run(), { name: 'fs_trash', path: doomed });
    await until(() => f.approvals.length === 1, 'artifact trash approval');
    f.approvals[0]!.decide({ approved: true });
    const outcome = await pending;
    assert.equal(outcome.error, undefined);
    assert.deepEqual(f.trashed, [await f.real(doomed)]);
    assert.equal(outcome.event?.localFileAction?.action, 'trash');
    assert.equal(outcome.event?.localFileAction?.scope, 'artifact');
    assert.equal(outcome.event?.localFileAction?.path, 'draft.md');
    assert.equal(await readFile(doomed, 'utf8'), '草稿', 'trashItem 注入前能力绝不 unlink');
  } finally {
    await f.close();
  }
});

test('手工改写的持久授权不能把 home / / / data / .ssh 变成可写边界，合法子目录仍生效', async () => {
  const f = await grantFixture();
  try {
    const granted = join(f.workspace, 'granted');
    await mkdir(granted, { recursive: true });
    await f.capability.addFolderGrant(granted);
    await mkdir(join(f.home, '.ssh'), { recursive: true });
    await writeFile(join(f.home, '.ssh', 'id_rsa'), 'secret');
    await mkdir(join(f.home, 'notes'), { recursive: true });
    await writeFile(join(f.home, 'notes', 'kept.txt'), 'kept');
    const sneaky = join(f.workspace, 'sneaky');
    await symlink(join(f.home, '.ssh'), sneaky);
    await writeStoredGrants(f, [f.home, '/', f.data, join(f.home, '.ssh'), sneaky, granted]);

    // Over-broad roots must never short-circuit into an unapproved write.
    for (const target of [join(f.home, 'injected.txt'), join(f.data, 'injected.txt'), '/walla-ticket-03-injected.txt']) {
      await assert.rejects(() => f.capability.execute(f.run(), {
        name: 'fs_write', path: target, content: 'x',
      }), error => {
        assertStatus(error, 400);
        return true;
      }, `expected ${target} to stay outside the writable boundary`);
    }
    // Credential roots stay hard-blocked, whether read directly or via a grant-shaped symlink.
    for (const target of [join(f.home, '.ssh', 'injected.txt'), join(sneaky, 'injected.txt')]) {
      await assert.rejects(() => f.capability.execute(f.run(), {
        name: 'fs_write', path: target, content: 'x',
      }), error => {
        assertStatus(error, 403);
        return true;
      }, `expected ${target} to stay hard-blocked`);
    }
    assert.equal(await readFile(join(f.home, '.ssh', 'id_rsa'), 'utf8'), 'secret');

    await writeFile(join(f.home, 'trash-me.txt'), 'keep me');
    await assert.rejects(() => f.capability.execute(f.run(), {
      name: 'fs_trash', path: join(f.home, 'trash-me.txt'),
    }), error => {
      assertStatus(error, 403);
      return true;
    });
    assert.equal(await readFile(join(f.home, 'trash-me.txt'), 'utf8'), 'keep me');

    await assert.rejects(() => f.capability.assertRevealable({ path: join(f.home, 'notes', 'kept.txt') }), error => {
      assertStatus(error, 403);
      return true;
    });
    await assert.rejects(() => f.capability.assertRevealable({
      taskId: TASK_ID, path: join(f.home, 'notes', 'kept.txt'),
    }), error => {
      assertStatus(error, 403);
      return true;
    });

    const backupId = '0123456789abcdef0123456789abcdef';
    const backupRoot = join(f.data, 'backups', TASK_ID);
    await mkdir(backupRoot, { recursive: true });
    await writeFile(join(backupRoot, `${backupId}.orig`), 'original');
    await writeFile(join(backupRoot, `${backupId}.json`), JSON.stringify({
      backupId, canonicalPath: await f.real(join(f.home, 'notes', 'kept.txt')),
      sizeBytes: Buffer.byteLength('kept', 'utf8'), createdAt: new Date().toISOString(),
    }));
    await assert.rejects(() => f.capability.restoreBackup(TASK_ID, backupId), error => {
      assertStatus(error, 403);
      return true;
    });
    assert.equal(await readFile(join(f.home, 'notes', 'kept.txt'), 'utf8'), 'kept');
    assert.equal(await readFile(join(backupRoot, `${backupId}.json`), 'utf8').then(raw => JSON.parse(raw).restoredAt ?? null), null);

    const boundaries = await f.capability.resolveTaskBoundaries(TASK_ID, SESSION_ID);
    assert.deepEqual(boundaries.writableGrants, [await f.real(granted)]);
    assert.equal(f.approvals.length, 0, '失效的持久授权绝不触发审批或放宽边界');

    const allowed = await f.capability.execute(f.run(), {
      name: 'fs_write', path: join(granted, 'ok.txt'), content: 'ok',
    });
    assert.equal(allowed.error, undefined);
    assert.equal(await readFile(join(granted, 'ok.txt'), 'utf8'), 'ok');
    assert.equal(
      await f.capability.assertRevealable({ path: join(granted, 'ok.txt') }),
      await f.real(join(granted, 'ok.txt')),
    );
    assert.equal(f.approvals.length, 0, '合法子目录写入/定位仍免批');
  } finally {
    await f.close();
  }
});

test('授权目录后来被替换为指向 ~/.ssh 的符号链接后立即从写入与恢复边界中失效', async () => {
  const f = await grantFixture();
  try {
    const swapped = join(f.workspace, 'swapped');
    await mkdir(swapped, { recursive: true });
    await f.capability.addFolderGrant(swapped);
    await mkdir(join(f.home, '.ssh'), { recursive: true });
    await writeFile(join(f.home, '.ssh', 'id_rsa'), 'secret');

    await rm(swapped, { recursive: true, force: true });
    await symlink(join(f.home, '.ssh'), swapped);

    const boundaries = await f.capability.resolveTaskBoundaries(TASK_ID, SESSION_ID);
    assert.deepEqual(boundaries.writableGrants, [], '符号链接替换后的授权不得进入可写边界');
    for (const target of [join(swapped, 'id_rsa'), join(swapped, 'injected.txt')]) {
      await assert.rejects(() => f.capability.execute(f.run(), {
        name: 'fs_write', path: target, content: 'x',
      }), error => {
        assertStatus(error, 403);
        return true;
      });
      await assert.rejects(() => f.capability.assertRevealable({ path: target }), error => {
        assertStatus(error, 403);
        return true;
      });
    }
    await assert.rejects(() => f.capability.execute(f.run(), {
      name: 'fs_trash', path: join(swapped, 'id_rsa'),
    }), error => {
      assertStatus(error, 403);
      return true;
    });

    const backupId = 'fedcba9876543210fedcba9876543210';
    const backupRoot = join(f.data, 'backups', TASK_ID);
    await mkdir(backupRoot, { recursive: true });
    await writeFile(join(backupRoot, `${backupId}.orig`), 'restored');
    await writeFile(join(backupRoot, `${backupId}.json`), JSON.stringify({
      backupId, canonicalPath: await f.real(join(f.home, '.ssh', 'id_rsa')),
      sizeBytes: Buffer.byteLength('secret', 'utf8'), createdAt: new Date().toISOString(),
    }));
    await assert.rejects(() => f.capability.restoreBackup(TASK_ID, backupId), error => {
      assertStatus(error, 403);
      return true;
    });
    assert.equal(await readFile(join(f.home, '.ssh', 'id_rsa'), 'utf8'), 'secret');
    assert.equal(f.approvals.length, 0, '失效授权不得静默放行或弹审批');
  } finally {
    await f.close();
  }
});

test('缺少审批处理器或 trashItem 时能力失败关闭而不是静默放行', async () => {
  const f = await grantFixture();
  try {
    await f.capability.addFolderGrant(f.projects);
    const bare = new LocalFileCapability({
      dataDirectory: f.data,
      guard: f.guard,
      preferences: new LocalCapabilitiesPreferences(f.data),
    });
    try {
      const ungranted = join(f.workspace, 'ungranted');
      await mkdir(ungranted, { recursive: true });
      await assert.rejects(() => bare.execute(f.run(), {
        name: 'fs_write', path: join(ungranted, 'blocked.txt'), content: 'x',
      }), error => {
        assertStatus(error, 503);
        return true;
      });
      const artifactFile = join(f.data, 'artifacts', TASK_ID, 'blocked.txt');
      await mkdir(join(f.data, 'artifacts', TASK_ID), { recursive: true });
      await writeFile(artifactFile, 'x');
      await assert.rejects(() => bare.execute(f.run(), {
        name: 'fs_trash', path: artifactFile,
      }), error => {
        assertStatus(error, 503);
        return true;
      });
    } finally {
      bare.shutdown();
    }
  } finally {
    await f.close();
  }
});
