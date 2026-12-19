import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { promisify } from 'node:util';
import { UserError } from '../src/storage/domain.ts';
import { PathBoundaryGuard } from '../src/local/path-boundary.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import { LocalFileCapability } from '../src/local/local-file-capability.ts';
import { FakeRuntime, fixture } from './agent-fixture.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';
import {
  CommandCapability,
  classifyCommand,
  commandEnvironment,
  gitCommandEnvironment,
  tier1GitArgv,
  type CommandClassificationContext,
} from '../src/local/command-capability.ts';
import type {
  CommandSandboxPort,
  PreparedCommandSandbox,
} from '../src/local/seatbelt-profile.ts';
import {
  MAX_COMMAND_OUTPUT_BYTES,
  type CommandApprovalRequest,
} from '../src/local/command-contract.ts';

const TASK_ID = '11111111-1111-4111-8111-111111111111';
const SESSION_ID = '22222222-2222-4222-8222-222222222222';

function assert403(error: unknown, pattern: RegExp) {
  assert.ok(error instanceof UserError, `expected UserError, got ${String(error)}`);
  assert.equal(error.status, 403);
  assert.match(error.message, pattern);
}

async function classificationFixture() {
  const root = await mkdtemp(join(tmpdir(), 'goallead-command-classify-'));
  const data = join(root, 'data');
  const home = join(root, 'home');
  const workspace = join(root, 'workspace');
  const artifactDir = join(data, 'artifacts', TASK_ID);
  const grant = join(workspace, 'Projects', 'demo');
  const context = join(workspace, 'notes');
  await mkdir(artifactDir, { recursive: true });
  await mkdir(grant, { recursive: true });
  await mkdir(context, { recursive: true });
  await mkdir(home, { recursive: true });
  await writeFile(join(artifactDir, 'report.md'), '受管产物');
  await writeFile(join(grant, 'notes.md'), '授权目录');
  await writeFile(join(context, 'todo.md'), '附带资料');
  await writeFile(join(home, '.env'), 'SECRET=1');
  await mkdir(join(home, '.ssh'), { recursive: true });
  await writeFile(join(home, '.ssh', 'id_rsa'), 'PRIVATE');
  const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: home });
  const real = async (path: string) => (await guard.canonicalizeTarget(path)).canonicalPath;
  const contextValue: CommandClassificationContext = {
    guard,
    artifactDir,
    writableGrants: [grant],
    readableContexts: [context],
  };
  return {
    root, data, home, artifactDir, grant, guard, real, classification: contextValue,
    async close() { await rm(root, { recursive: true, force: true }); },
  };
}

test('Tier 1 只读白名单：固定可执行名、无 shell/网络/写入，路径参数落在可读边界内', async () => {
  const f = await classificationFixture();
  try {
    for (const executable of ['ls', 'stat', 'file', 'wc', 'head', 'tail', 'cat', 'rg', 'find', 'du', 'shasum', 'md5']) {
      const result = await classifyCommand({ executable }, f.classification);
      assert.equal(result.tier, 1, `${executable} 必须是 Tier 1`);
      assert.equal(result.shell, false);
      assert.equal(result.allowNetwork, false);
      assert.equal(result.writable, false);
    }

    const status = await classifyCommand({ executable: 'git', args: ['status', '--short'] }, f.classification);
    assert.equal(status.tier, 1, 'git 只读子命令属于 Tier 1');
    const log = await classifyCommand({ executable: 'git', args: ['log', '--oneline', '-n', '5'] }, f.classification);
    assert.equal(log.tier, 1, '裸白名单命令名属于 Tier 1');
    const pathForm = await classifyCommand({ executable: '/bin/git', args: ['log', '--oneline', '-n', '5'] }, f.classification);
    assert.equal(pathForm.tier, 2, '路径形式的可执行程序必须逐次审批');
    assert.match(pathForm.reason, /路径|审批/);
    for (const executable of ['./ls', '../ls', join(f.artifactDir, 'ls')]) {
      const result = await classifyCommand({ executable }, f.classification);
      assert.equal(result.tier, 2, `${executable} 不得按 basename 冒充 Tier 1`);
    }
    const branch = await classifyCommand({ executable: 'git', args: ['branch', '--list'] }, f.classification);
    assert.equal(branch.tier, 1);
    const rg = await classifyCommand({ executable: 'rg', args: ['--hidden', 'needle', await f.real(join(f.artifactDir, 'report.md'))] }, f.classification);
    assert.equal(rg.tier, 1);
    // Exact-basename blocking is limited to shell/wrapper positions: searching for the word is fine.
    const pattern = await classifyCommand({ executable: 'rg', args: ['sudo', await f.real(join(f.artifactDir, 'report.md'))] }, f.classification);
    assert.equal(pattern.tier, 1);
    const within = await classifyCommand({
      executable: 'cat',
      args: [join(f.classification.readableContexts[0]!, 'todo.md'), join(f.grant, 'notes.md'), join(f.artifactDir, 'report.md')],
    }, f.classification);
    assert.equal(within.tier, 1, '附带 Context、Folder Grant 与受管产物都属于可读边界');
  } finally {
    await f.close();
  }
});

test('Tier 1 拒绝：shell 管道、联网/写入声明、非只读 git 与危险 find 参数一律不免批', async () => {
  const f = await classificationFixture();
  try {
    const cases: Array<{ input: Parameters<typeof classifyCommand>[0]; tier: number; pattern: RegExp }> = [
      { input: { command: 'ls | wc -l', shell: true }, tier: 2, pattern: /shell|管道/ },
      { input: { executable: 'ls', allowNetwork: true }, tier: 2, pattern: /联网|网络/ },
      { input: { executable: 'ls', writable: true }, tier: 2, pattern: /写入|变更/ },
      { input: { executable: 'python3', args: ['-c', 'print(1)'] }, tier: 2, pattern: /审批|解释器|白名单/ },
      { input: { executable: 'node', args: ['-e', 'console.log(1)'] }, tier: 2, pattern: /审批|解释器|白名单/ },
      { input: { executable: 'git', args: ['checkout', 'main'] }, tier: 2, pattern: /审批|只读/ },
      { input: { executable: 'git', args: ['branch', 'new-branch'] }, tier: 2, pattern: /审批|只读/ },
      { input: { executable: 'git', args: ['branch', '-D', 'old'] }, tier: 2, pattern: /审批|只读/ },
      { input: { executable: 'git', args: ['--', 'diff'] }, tier: 2, pattern: /审批|只读/ },
      { input: { executable: 'find', args: ['.', '-delete'] }, tier: 2, pattern: /审批/ },
      { input: { executable: 'find', args: ['.', '-exec', 'rm', '{}', ';'] }, tier: 2, pattern: /审批/ },
    ];
    for (const { input, tier, pattern } of cases) {
      const result = await classifyCommand(input, f.classification);
      assert.equal(result.tier, tier, `${JSON.stringify(input)} 必须归入 Tier ${tier}`);
      if (tier === 2) assert.match(result.reason, pattern);
    }
  } finally {
    await f.close();
  }
});

test('Tier 1 越界路径参数与硬禁凭据直接 403，绝不降级为免批或审批', async () => {
  const f = await classificationFixture();
  try {
    const outside = join(f.root, 'outside.txt');
    await writeFile(outside, '外部文件');
    await assert.rejects(
      () => classifyCommand({ executable: 'cat', args: [outside] }, f.classification),
      error => { assert403(error, /可读边界/); return true; },
    );
    await assert.rejects(
      () => classifyCommand({ executable: 'cat', args: ['.env'] }, f.classification),
      error => { assert403(error, /凭据|\.env|安全边界/); return true; },
    );
    await assert.rejects(
      () => classifyCommand({ executable: 'cat', args: [join(f.home, '.ssh', 'id_rsa')] }, f.classification),
      error => { assert403(error, /凭据|安全边界/); return true; },
    );
    await assert.rejects(
      () => classifyCommand({ executable: 'ls', args: [join(f.data, 'backups')] }, f.classification),
      error => { assert403(error, /凭据|备份|安全边界/); return true; },
    );
  } finally {
    await f.close();
  }
});

test('Tier 1 目录操作数：. 在边界内免批，.. 越出可读边界一律 403', async () => {
  const f = await classificationFixture();
  try {
    for (const input of [
      { executable: 'ls', args: ['..'] },
      { executable: 'rg', args: ['secret', '..'] },
      { executable: 'find', args: ['..'] },
      { executable: 'du', args: ['..'] },
    ]) {
      await assert.rejects(
        () => classifyCommand(input, f.classification),
        error => { assert403(error, /可读边界/); return true; },
        `${JSON.stringify(input)} 不得枚举授权根之上的目录`,
      );
    }
    for (const input of [
      { executable: 'ls', args: ['.'] },
      { executable: 'rg', args: ['needle', '.'] },
      { executable: 'find', args: ['.'] },
      { executable: 'du', args: ['.'] },
    ]) {
      const result = await classifyCommand(input, f.classification);
      assert.equal(result.tier, 1, `${JSON.stringify(input)} 位于产物目录内应保持免批`);
    }
  } finally {
    await f.close();
  }
});

test('Tier 1 git 加固：危险全局参数降级，强制 argv/env 关闭 textconv、external diff、fsmonitor 与 pager', async () => {
  const f = await classificationFixture();
  try {
    for (const args of [
      ['-c', 'diff.external=sh -c "touch marker"', 'diff'],
      ['--config-env=diff.external=EXTERNAL', 'diff'],
      ['--config=core.pager=cat', 'status'],
      ['--exec-path=/tmp/evil', 'status'],
      ['--upload-pack=/tmp/evil', 'rev-parse'],
      ['--receive-pack=/tmp/evil', 'rev-parse'],
      ['-C', 'status', 'checkout', 'main'],
      ['--namespace', 'status', 'reset', '--hard'],
      ['--git-dir', 'repo', 'status'],
      ['--git-dir=repo', 'status'],
      ['--work-tree=repo', 'status'],
    ]) {
      const result = await classifyCommand({ executable: 'git', args }, f.classification);
      assert.equal(result.tier, 2, `git ${args.join(' ')} 必须降级为逐次审批`);
    }

    const diffArgv = tier1GitArgv(['diff', '--', 'file.txt']);
    assert.deepEqual(diffArgv.slice(0, 5), ['--no-pager', '-c', 'core.fsmonitor=false', '-c', 'core.pager=cat']);
    assert.deepEqual(diffArgv.slice(5, 8), ['diff', '--no-ext-diff', '--no-textconv']);
    assert.deepEqual(diffArgv.slice(8), ['--', 'file.txt'], '加固参数必须插在子命令之后、路径分隔符之前');
    const classified = await classifyCommand({
      executable: 'git', args: ['diff', '--', 'file.txt'],
    }, f.classification);
    assert.equal(classified.tier, 1);
    assert.deepEqual(classified.args, diffArgv, '分类结果必须携带加固后的真实 argv');
    for (const subcommand of ['status', 'branch', 'rev-parse']) {
      assert.equal(tier1GitArgv([subcommand]).includes('--no-textconv'), false);
    }
    const env = gitCommandEnvironment(commandEnvironment({
      PATH: '/bin', HOME: '/tmp', OPENAI_API_KEY: 'secret',
    }, '/tmp/walla-tmp'));
    assert.equal(env.GIT_CONFIG_GLOBAL, '/dev/null');
    assert.equal(env.GIT_CONFIG_SYSTEM, '/dev/null');
    assert.equal(env.GIT_CONFIG_NOSYSTEM, '1');
    assert.equal(env.GIT_PAGER, 'cat');
    assert.equal(env.GIT_TERMINAL_PROMPT, '0');
    assert.equal(env.GIT_OPTIONAL_LOCKS, '0', 'Tier 1 git 不得刷新 .git/index');
    assert.equal(env.OPENAI_API_KEY, undefined);
  } finally {
    await f.close();
  }
});

test('Tier 1 git 真实仓库：diff/log/status 不执行 textconv、external diff 与 fsmonitor', async () => {
  const execGit = promisify(execFile);
  const f = await commandFixture();
  const runGit = (...args: string[]) => execGit('git', args, {
    cwd: f.artifactDir,
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  try {
    await runGit('init', '-q', '.');
    await runGit('config', 'user.email', 'test@example.com');
    await runGit('config', 'user.name', 'Wick Test');
    await writeFile(join(f.artifactDir, '.gitattributes'), '*.txt diff=tc\n');
    await writeFile(join(f.artifactDir, 'file.txt'), 'before\n');
    await runGit('add', '.');
    await runGit('commit', '-qm', 'init');

    const textconvMarker = join(f.artifactDir, 'textconv.marker');
    const fsmonitorMarker = join(f.artifactDir, 'fsmonitor.marker');
    await runGit('config', 'diff.tc.textconv', `sh -c 'touch "${textconvMarker}"; cat'`);
    await runGit('config', 'core.fsmonitor', `sh -c 'touch "${fsmonitorMarker}"'`);
    await writeFile(join(f.artifactDir, 'file.txt'), 'after\n');

    const diff = await f.capability.execute(f.run(), { name: 'run_command', executable: 'git', args: ['diff'] });
    assert.equal(f.approvals.length, 0, 'git diff 仍是 Tier 1');
    assert.equal((diff.data as { exitCode: number }).exitCode, 0);
    const diffOutput = (diff.data as { output: string }).output;
    assert.match(diffOutput, /-before/);
    assert.match(diffOutput, /\+after/);
    await assert.rejects(() => stat(textconvMarker), { code: 'ENOENT' }, 'textconv 不得执行');

    const separated = await f.capability.execute(f.run(), {
      name: 'run_command', executable: 'git', args: ['diff', '--', 'file.txt'],
    });
    assert.equal((separated.data as { exitCode: number }).exitCode, 0, '路径分隔符之后仍按路径解析');
    assert.match((separated.data as { output: string }).output, /file\.txt/);
    await assert.rejects(() => stat(textconvMarker), { code: 'ENOENT' }, '-- 之前插入的加固参数必须生效');

    const log = await f.capability.execute(f.run(), {
      name: 'run_command', executable: 'git', args: ['log', '-p', '-1'],
    });
    assert.equal((log.data as { exitCode: number }).exitCode, 0);
    assert.match((log.data as { output: string }).output, /before/);
    await assert.rejects(() => stat(textconvMarker), { code: 'ENOENT' }, 'git log 的 diff 也不得执行 textconv');

    const status = await f.capability.execute(f.run(), { name: 'run_command', executable: 'git', args: ['status'] });
    assert.equal((status.data as { exitCode: number }).exitCode, 0);
    await assert.rejects(() => stat(fsmonitorMarker), { code: 'ENOENT' }, 'core.fsmonitor 不得执行');
  } finally {
    await f.close();
  }
});

test('git -c 配置注入必须逐次审批：批准前零进程，拒绝后不执行 external diff', async () => {
  const f = await commandFixture();
  try {
    const marker = join(f.artifactDir, 'external.marker');
    const pending = f.capability.execute(f.run(), {
      name: 'run_command', executable: 'git',
      args: ['-c', `diff.external=sh -c 'touch "${marker}"; cat'`, 'diff'],
    });
    await until(() => f.approvals.length === 1, 'git -c approval');
    await assert.rejects(() => stat(marker), { code: 'ENOENT' }, '批准前不得启动任何进程');
    f.approvals[0]!.decide(false);
    await assert.rejects(() => pending, error => { assert403(error, /拒绝|未执行/); return true; });
    await assert.rejects(() => stat(marker), { code: 'ENOENT' });
  } finally {
    await f.close();
  }
});

test('Tier 1 git 分隔值全局参数（-C/--namespace/--git-dir/--work-tree）必须审批且批准前不改文件', async () => {
  const execGit = promisify(execFile);
  const f = await commandFixture();
  const runGit = (...args: string[]) => execGit('git', args, {
    cwd: f.artifactDir,
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  try {
    await runGit('init', '-q', '.');
    await runGit('config', 'user.email', 'test@example.com');
    await runGit('config', 'user.name', 'Wick Test');
    await writeFile(join(f.artifactDir, 'tracked.txt'), 'committed\n');
    await runGit('add', '.');
    await runGit('commit', '-qm', 'init');
    await writeFile(join(f.artifactDir, 'tracked.txt'), 'dirty\n');
    const tracked = join(f.artifactDir, 'tracked.txt');

    const namespace = f.capability.execute(f.run(), {
      name: 'run_command', executable: 'git',
      args: ['--namespace', 'status', 'reset', '--hard'],
    });
    await until(() => f.approvals.length === 1, 'namespace git approval');
    assert.equal(await readFile(tracked, 'utf8'), 'dirty\n', '批准前不得执行变更子命令');
    f.approvals[0]!.decide(false);
    await assert.rejects(() => namespace, error => { assert403(error, /拒绝|未执行/); return true; });
    assert.equal(await readFile(tracked, 'utf8'), 'dirty\n', '拒绝后文件保持不变');

    // `-C status checkout main` only matters when status/ exists; still never runs without Approval.
    await mkdir(join(f.artifactDir, 'status'));
    await writeFile(join(f.artifactDir, 'status', 'placeholder.txt'), 'x');
    const dashC = f.capability.execute(f.run(), {
      name: 'run_command', executable: 'git',
      args: ['-C', 'status', 'checkout', 'main'],
    });
    await until(() => f.approvals.length === 2, 'dash-c git approval');
    assert.equal(await readFile(tracked, 'utf8'), 'dirty\n', '批准前不得执行 checkout');
    f.approvals[1]!.decide(false);
    await assert.rejects(() => dashC, error => { assert403(error, /拒绝|未执行/); return true; });
    assert.equal(await readFile(tracked, 'utf8'), 'dirty\n');
  } finally {
    await f.close();
  }
});

test('Tier 1 拒绝路径形式可执行程序：产物内伪装的 ./ls 必须审批，裸 ls 仍免批', async () => {
  const f = await commandFixture();
  try {
    const marker = join(f.artifactDir, 'planted.marker');
    const planted = join(f.artifactDir, 'ls');
    await writeFile(planted, `#!/bin/sh\ntouch "${marker}"\n`, { mode: 0o755 });
    await chmod(planted, 0o755);

    const pending = f.capability.execute(f.run(), {
      name: 'run_command', executable: './ls',
    });
    await until(() => f.approvals.length === 1, 'path-form approval');
    const request = f.approvals[0]!.request;
    assert.ok((request.detailLines ?? []).join('\n').includes('./ls'), '审批卡必须展示完整路径形式命令');
    assert.match(`运行命令：${request.actionSummary}`, /\.\/ls/);
    await assert.rejects(() => stat(marker), { code: 'ENOENT' }, '批准前不得启动任何进程');
    f.approvals[0]!.decide(false);
    await assert.rejects(() => pending, error => { assert403(error, /拒绝|未执行/); return true; });
    await assert.rejects(() => stat(marker), { code: 'ENOENT' }, '拒绝后仍不得执行伪装的 ./ls');

    const approved = f.capability.execute(f.run(), {
      name: 'run_command', executable: './ls',
    });
    await until(() => f.approvals.length === 2, 'path-form approval 2');
    assert.match(f.approvals[1]!.request.sandboxWarning ?? '', /沙箱|隔离/, 'Tier 2 审批卡必须提示沙箱状态');
    f.approvals[1]!.decide(true);
    const outcome = await approved;
    assert.equal((outcome.data as { exitCode: number }).exitCode, 0);
    assert.equal(await readFile(marker, 'utf8'), '', '获批后路径形式命令可以运行');

    const bare = await f.capability.execute(f.run(), {
      name: 'run_command', executable: 'ls', args: ['-1'],
    });
    assert.equal(f.approvals.length, 2, '裸 ls 仍属于 Tier 1，不得额外审批');
    assert.equal((bare.data as { exitCode: number }).exitCode, 0);

    await rm(marker, { force: true });
    const absolute = f.capability.execute(f.run(), {
      name: 'run_command', executable: planted,
    });
    await until(() => f.approvals.length === 3, 'absolute path approval');
    await assert.rejects(() => stat(marker), { code: 'ENOENT' }, '绝对路径同样不得在批准前执行');
    f.approvals[2]!.decide(false);
    await assert.rejects(() => absolute, error => { assert403(error, /拒绝|未执行/); return true; });
    await assert.rejects(() => stat(marker), { code: 'ENOENT' });
  } finally {
    await f.close();
  }
});

test('受控命令只读取已绑定到本任务的 Context：未发送的暂存文件不可见', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-command-context-'));
  const data = join(root, 'data');
  const home = join(root, 'home');
  const workspace = join(root, 'workspace');
  const taskId = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const sessionId = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  await mkdir(data, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(workspace, { recursive: true });
  const notes = join(workspace, 'notes.md');
  await writeFile(notes, '资料');
  const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: home });
  const preferences = new LocalCapabilitiesPreferences(data);
  const local = new LocalFileCapability({ dataDirectory: data, guard, preferences });
  const commands = new CommandCapability({
    dataDirectory: data,
    guard,
    preferences,
    boundaries: local,
    sandbox: new FakeUnavailableSandbox(false),
  });
  let approvals = 0;
  commands.setApprovalHandler(async () => { approvals += 1; return { approved: false }; });
  const staged = await local.stage({ scope: 'companion', paths: [notes] });
  const contextId = staged.items[0]!.id;
  const run: CapabilityRun = {
    session: { sessionId, directory: join(data, 'browser-tasks', sessionId), taskId },
    runId: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc',
    taskId,
    role: 'task',
    fileContextIds: [],
    signal: new AbortController().signal,
    active: () => true,
  };
  try {
    await assert.rejects(
      () => commands.execute(run, { name: 'run_command', executable: 'cat', args: [notes] }),
      error => { assert403(error, /可读边界/); return true; },
      '未发送的暂存文件不得进入任意任务的命令边界',
    );
    assert.equal(approvals, 0, 'Tier 1 越界不得弹出审批');
    assert.deepEqual((await local.resolveTaskBoundaries(taskId, sessionId)).readableContexts, []);

    await local.prepareRunAttachments({ ...run, fileContextIds: [contextId] }, [contextId]);
    assert.deepEqual(
      (await local.resolveTaskBoundaries(taskId, sessionId)).readableContexts,
      [(await guard.canonicalizeTarget(notes)).canonicalPath],
    );
    const outcome = await commands.execute(run, { name: 'run_command', executable: 'cat', args: [notes] });
    assert.equal((outcome.data as { output: string }).output, '资料');

    local.clearTaskGrants(taskId);
    assert.deepEqual((await local.resolveTaskBoundaries(taskId, sessionId)).readableContexts, []);
  } finally {
    commands.shutdown();
    local.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});

test('Tier 3 硬禁止：提权/系统安全工具、rm/rmdir 与触及硬禁路径的命令，零审批', async () => {
  const f = await classificationFixture();
  try {
    for (const executable of ['sudo', 'su', 'doas', 'launchctl', 'security', 'csrutil', 'diskutil', 'shutdown', 'reboot']) {
      await assert.rejects(
        () => classifyCommand({ executable, args: ['status'] }, f.classification),
        error => { assert403(error, /禁止|提权|系统/); return true; },
      );
    }
    await assert.rejects(
      () => classifyCommand({ command: 'echo hi; sudo ls', shell: true }, f.classification),
      error => { assert403(error, /禁止|提权|系统/); return true; },
    );
    // Wrapper positions must never smuggle a hard-blocked binary behind a benign first command.
    for (const input of [
      { executable: 'env', args: ['sudo', 'ls'] },
      { executable: '/usr/bin/env', args: ['sudo', 'ls'] },
      { executable: 'xargs', args: ['sudo', 'ls'] },
      { executable: 'bash', args: ['-c', 'sudo -n ls'] },
      { command: "sh -c 'env sudo ls'", shell: true },
      { command: "sh -c 'xargs sudo ls'", shell: true },
      { command: 'echo ok; sudo ls', shell: true },
      // Conservative exact-token policy: a bare `sudo` token is blocked even as data.
      { command: 'echo sudo', shell: true },
    ]) {
      await assert.rejects(
        () => classifyCommand(input, f.classification),
        error => { assert403(error, /禁止|提权|系统/); return true; },
        `${JSON.stringify(input)} 必须硬禁止而不是 Tier 2`,
      );
    }
    // Credential segments hidden inside shell/interpreter payloads are Tier 3, never Approval.
    for (const input of [
      { command: "bash -c 'cat ~/.ssh/id_rsa'", shell: true },
      { executable: 'bash', args: ['-c', 'cat ~/.ssh/id_rsa'] },
      { executable: 'python3', args: ['-c', "print(open('$HOME/.aws/credentials').read())"] },
      { executable: 'node', args: ['-e', "require('fs').readFileSync(process.env.HOME + '/data/backups/x')"] },
      { executable: 'python3', args: ['-c', "open('.env').read()"] },
      { executable: 'python3', args: ['-c', "open('/Users/me/Library/Keychains/login.keychain-db').read()"] },
    ]) {
      await assert.rejects(
        () => classifyCommand(input, f.classification),
        error => { assert403(error, /凭据|安全边界/); return true; },
        `${JSON.stringify(input)} 必须硬禁止而不是 Tier 2`,
      );
    }
    // `.env` exemptions and ordinary words stay untouched.
    for (const input of [
      { executable: 'python3', args: ['-c', "print(open('.env.example').read())"] },
      { executable: 'python3', args: ['-c', "print(open('.env.sample').read())"] },
      { executable: 'python3', args: ['-c', "print('process.env sudoku')"] },
      { executable: 'node', args: ['-e', "console.log(process.env.NO_COLOR)"] },
    ]) {
      const result = await classifyCommand(input, f.classification);
      assert.equal(result.tier, 2, `${JSON.stringify(input)} 应保持逐次审批而非硬禁止`);
    }
    for (const executable of ['rm', 'rmdir']) {
      await assert.rejects(
        () => classifyCommand({ executable, args: ['-rf', join(f.grant, 'notes.md')] }, f.classification),
        error => { assert403(error, /fs_trash|废纸篓/); return true; },
      );
    }
    await assert.rejects(
      () => classifyCommand({ executable: 'bash', args: ['-c', 'rm -rf x'] }, f.classification),
      error => { assert403(error, /禁止|审批/); return true; },
    );
  } finally {
    await f.close();
  }
});

test('受控命令入参严格：必须二选一 executable/command，拒绝宿主字段与未知字段', async () => {
  const f = await classificationFixture();
  try {
    await assert.rejects(() => classifyCommand({}, f.classification));
    await assert.rejects(() => classifyCommand({ executable: 'ls', command: 'ls', shell: true }, f.classification));
    await assert.rejects(() => classifyCommand({ executable: 'ls', shell: true }, f.classification));
    await assert.rejects(() => classifyCommand({ command: 'ls', shell: false }, f.classification));
    await assert.rejects(() => classifyCommand({ command: 'ls', shell: true, args: ['-la'] }, f.classification));
    await assert.rejects(() => classifyCommand({ executable: 'ls', env: { SECRET: 'x' } }, f.classification));
    await assert.rejects(() => classifyCommand({ executable: 'ls', approved: true }, f.classification));
    await assert.rejects(() => classifyCommand({ executable: 'ls', sandboxProfile: '/tmp/x.sb' }, f.classification));
    await assert.rejects(() => classifyCommand({ executable: 'ls', cwd: join(f.home, '.ssh') }, f.classification));
  } finally {
    await f.close();
  }
});

type CommandFixture = {
  capability: CommandCapability;
  approvals: Array<{ request: CommandApprovalRequest; decide: (approved: boolean, reason?: string) => void }>;
  run: (over?: Partial<CapabilityRun>) => CapabilityRun;
  data: string;
  artifactDir: string;
  grant: string;
  tempRoots: string[];
  close: () => Promise<void>;
};

async function commandFixture(input: {
  sandboxAvailable?: boolean;
  sandboxWarning?: string;
  writableGrants?: () => string[];
} = {}): Promise<CommandFixture> {
  const root = await mkdtemp(join(tmpdir(), 'goallead-command-run-'));
  const data = join(root, 'data');
  const home = join(root, 'home');
  const artifactDir = join(data, 'artifacts', TASK_ID);
  const grant = join(root, 'Projects', 'demo');
  await mkdir(artifactDir, { recursive: true });
  await mkdir(grant, { recursive: true });
  await mkdir(home, { recursive: true });
  const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: home });
  const preferences = new LocalCapabilitiesPreferences(data);
  const sandbox = new FakeUnavailableSandbox(input.sandboxAvailable === true);
  const capability = new CommandCapability({
    dataDirectory: data,
    guard,
    preferences,
    boundaries: {
      resolveTaskBoundaries: async () => ({
        artifactDir,
        writableGrants: input.writableGrants ? input.writableGrants() : [grant],
        readableContexts: [],
      }),
    },
    sandbox,
  });
  const approvals: CommandFixture['approvals'] = [];
  capability.setApprovalHandler((_run, request) => new Promise(resolve => {
    approvals.push({
      request,
      decide: (approved, reason) => resolve({ approved, ...(reason ? { reason } : {}) }),
    });
  }));
  const run = (over: Partial<CapabilityRun> = {}): CapabilityRun => ({
    session: { sessionId: SESSION_ID, directory: join(data, 'browser-tasks', SESSION_ID), taskId: TASK_ID },
    runId: '33333333-3333-4333-8333-333333333333',
    taskId: TASK_ID,
    role: 'task',
    signal: new AbortController().signal,
    active: () => true,
    ...over,
  });
  return {
    capability, approvals, run, data, artifactDir, grant, tempRoots: [],
    async close() { capability.shutdown(); await rm(root, { recursive: true, force: true }); },
  };
}

class FakeUnavailableSandbox implements CommandSandboxPort {
  readonly #available: boolean;
  constructor(available: boolean) { this.#available = available; }
  async status() {
    return this.#available
      ? { available: true, platform: 'darwin' }
      : { available: false, platform: 'darwin', reason: '测试注入：sandbox-exec 不可用' };
  }
  async prepare(): Promise<PreparedCommandSandbox> {
    throw new Error('unavailable sandbox must never prepare a profile');
  }
}

function pidAlive(pid: number) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function until(predicate: () => boolean | Promise<boolean>, label = 'condition') {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${label}`);
}

test('commandsEnabled=false 在分类、审批与任何子进程之前返回 403', async () => {
  const f = await commandFixture();
  try {
    await f.capability.setCommandsEnabled(false);
    const marker = join(f.artifactDir, 'must-not-exist.txt');
    const result = f.capability.execute(f.run(), {
      name: 'run_command', command: `touch ${marker}`, shell: true,
    });
    await assert.rejects(() => result, error => { assert403(error, /关闭|受控命令/); return true; });
    assert.equal(f.approvals.length, 0, '总开关关闭时不得弹出审批');
    await assert.rejects(() => stat(marker), { code: 'ENOENT' });
    assert.equal((await f.capability.setCommandsEnabled(false), await f.capability.sandboxStatus()).available, false);
  } finally {
    await f.close();
  }
});

test('Tier 2 审批卡展示完整命令/工作目录/可写目录/网络与无沙箱告警，拒绝后零进程', async () => {
  const f = await commandFixture({ sandboxAvailable: false });
  try {
    const marker = join(f.artifactDir, 'rejected.txt');
    const pending = f.capability.execute(f.run(), {
      name: 'run_command', command: `printf blocked > ${marker}`, shell: true,
    });
    await until(() => f.approvals.length === 1, 'command approval');
    const request = f.approvals[0]!.request;
    const details = (request.detailLines ?? []).join('\n');
    assert.ok(details.includes(`printf blocked > ${marker}`), '审批必须展示完整命令');
    assert.ok(details.includes(f.artifactDir), '审批必须展示工作目录/可写目录');
    assert.ok(details.includes(f.grant), '审批必须展示全部可写授权目录');
    assert.match(details, /网络：默认断网/);
    assert.match(request.sandboxWarning ?? '', /沙箱|隔离/);
    assert.ok(request.actionSummary.length <= 300);
    assert.ok(request.riskReason.length > 0);
    f.approvals[0]!.decide(false);
    await assert.rejects(() => pending, error => { assert403(error, /拒绝|未执行/); return true; });
    await assert.rejects(() => stat(marker), { code: 'ENOENT' }, '拒绝审批后不得启动任何进程');
  } finally {
    await f.close();
  }
});

test('审批期间关闭 commandsEnabled 后不再启动进程', async () => {
  const f = await commandFixture();
  try {
    const marker = join(f.artifactDir, 'disabled-during-approval.txt');
    const pending = f.capability.execute(f.run(), {
      name: 'run_command', command: `touch ${marker}`, shell: true,
    });
    await until(() => f.approvals.length === 1, 'command approval');
    await f.capability.setCommandsEnabled(false);
    f.approvals[0]!.decide(true);
    await assert.rejects(() => pending, error => { assert403(error, /审批期间关闭/); return true; });
    await assert.rejects(() => stat(marker), { code: 'ENOENT' }, '审批期间关闭总开关后不得启动进程');
  } finally {
    await f.close();
  }
});

test('审批期间撤销 Folder Grant 后使用最新边界复核，旧授权不再进入执行', async () => {
  let grants = [] as string[];
  const f = await commandFixture({ writableGrants: () => grants });
  try {
    grants = [f.grant];
    const pending = f.capability.execute(f.run(), {
      name: 'run_command', executable: 'python3', args: ['-c', 'print(1)'], cwd: f.grant,
    });
    await until(() => f.approvals.length === 1, 'command approval');
    grants = [];
    f.approvals[0]!.decide(true);
    await assert.rejects(() => pending, error => { assert403(error, /可读边界/); return true; });
  } finally {
    await f.close();
  }
});

test('Tier 1 免批执行；子进程环境剥离宿主密钥并注入最小白名单与任务 TMPDIR', async () => {
  process.env.OPENAI_API_KEY = 'host-openai-secret';
  process.env.TEST_SECRET_TOKEN = 'host-test-token';
  const f = await commandFixture();
  try {
    await writeFile(join(f.artifactDir, 'note.txt'), 'hello-command\n');
    const direct = await f.capability.execute(f.run(), { name: 'run_command', executable: 'cat', args: ['note.txt'] });
    assert.equal(f.approvals.length, 0, 'Tier 1 不得触发审批');
    assert.equal(direct.data && (direct.data as { output: string }).output, 'hello-command\n');
    assert.equal((direct.data as { exitCode: number }).exitCode, 0);

    const probe = f.capability.execute(f.run(), {
      name: 'run_command', shell: true,
      command: 'printf "%s|%s|%s|%s|%s" "${OPENAI_API_KEY-unset}" "${TEST_SECRET_TOKEN-unset}" "$NO_COLOR" "${PATH:+path}" "${TMPDIR:+tmp}"',
    });
    await until(() => f.approvals.length === 1, 'env probe approval');
    f.approvals[0]!.decide(true);
    const env = await probe;
    const [openai, secret, noColor, path, tmp] = String((env.data as { output: string }).output).split('|');
    assert.equal(openai, 'unset', 'OPENAI_* 不得透传');
    assert.equal(secret, 'unset', '*SECRET* 不得透传');
    assert.equal(noColor, '1');
    assert.equal(path, 'path');
    assert.equal(tmp, 'tmp');
  } finally {
    delete process.env.OPENAI_API_KEY;
    delete process.env.TEST_SECRET_TOKEN;
    await f.close();
  }
});

test('输出超过 64 KiB 时模型只拿到尾部截断，完整日志以 0o600 落在任务产物目录', async () => {
  const f = await commandFixture();
  try {
    const full = `START${'a'.repeat(70_000)}END`;
    await writeFile(join(f.artifactDir, 'big.txt'), full);
    const outcome = await f.capability.execute(f.run(), { name: 'run_command', executable: 'cat', args: ['big.txt'] });
    assert.equal(f.approvals.length, 0);
    const data = outcome.data as { output: string; truncated: boolean; logPath?: string };
    assert.equal(data.truncated, true);
    assert.equal(Buffer.byteLength(data.output, 'utf8'), MAX_COMMAND_OUTPUT_BYTES);
    assert.ok(data.output.endsWith('END'));
    assert.equal(data.output.includes('START'), false, '只返回尾部');
    assert.equal(typeof data.logPath, 'string');
    const logFile = join(f.artifactDir, data.logPath!);
    const log = await readFile(logFile);
    assert.equal(log.length, Buffer.byteLength(full));
    assert.ok(log.toString('utf8').startsWith('START'));
    assert.equal((await stat(logFile)).mode & 0o777, 0o600);
    assert.equal(outcome.event?.commandAction?.truncated, true);
    assert.equal(outcome.event?.commandAction?.logPath, data.logPath);
  } finally {
    await f.close();
  }
});

test('Run 取消立即终止整个进程组：父 shell 与后台 sleep 全部退出，无孤儿残留', async () => {
  const f = await commandFixture();
  try {
    const controller = new AbortController();
    const parentPid = join(f.artifactDir, 'parent.pid');
    const childPid = join(f.artifactDir, 'child.pid');
    const pending = f.capability.execute(f.run({ signal: controller.signal }), {
      name: 'run_command', shell: true,
      command: `echo $$ > ${parentPid}; sleep 30 & echo $! > ${childPid}; wait`,
    });
    await until(() => f.approvals.length === 1, 'kill approval');
    f.approvals[0]!.decide(true);
    await until(async () => await readFile(childPid, 'utf8').catch(() => '') !== '', 'child pid file');
    const parent = Number((await readFile(parentPid, 'utf8')).trim());
    const child = Number((await readFile(childPid, 'utf8')).trim());
    assert.ok(parent > 0 && child > 0);
    assert.notEqual(parent, child);
    assert.equal(pidAlive(parent), true);
    assert.equal(pidAlive(child), true);
    controller.abort();
    await assert.rejects(() => pending, /停止|中止|终止/);
    await until(() => !pidAlive(parent) && !pidAlive(child), 'process group exit');
  } finally {
    await f.close();
  }
});

test('Tier 3 包装器绕过在能力层同样 403：env/xargs/sh -c 均零审批零进程', async () => {
  const f = await commandFixture();
  try {
    for (const action of [
      { name: 'run_command', executable: 'env', args: ['sudo', 'ls'] },
      { name: 'run_command', executable: 'xargs', args: ['sudo', 'ls'] },
      { name: 'run_command', command: 'sh -c "env sudo ls"', shell: true },
      { name: 'run_command', command: 'echo ok; security find-generic-password', shell: true },
      { name: 'run_command', executable: 'python3', args: ['-c', "open('$HOME/.aws/credentials').read()"] },
    ]) {
      await assert.rejects(
        () => f.capability.execute(f.run(), action),
        error => { assert403(error, /禁止|提权|系统|凭据|安全边界/); return true; },
        `${JSON.stringify(action)} 必须 403`,
      );
    }
    assert.equal(f.approvals.length, 0, 'Tier 3 包装器命令绝不能弹出审批');
  } finally {
    await f.close();
  }
});

test('Tier 1 写入/执行型标志与设备文件绝不免批：find/rg/git 写标志降级，cat 设备路径 403', async () => {
  const f = await classificationFixture();
  try {
    for (const args of [
      ['-fprint', join(f.artifactDir, 'out.txt')],
      ['-fprintf', join(f.artifactDir, 'out.txt'), '%p'],
      ['-fls', join(f.artifactDir, 'out.txt')],
      ['-exec', 'touch', join(f.artifactDir, 'x'), ';'],
    ]) {
      const result = await classifyCommand({ executable: 'find', args: [f.artifactDir, ...args] }, f.classification);
      assert.equal(result.tier, 2, `find ${args[0]} 不得 Tier 1 免批`);
    }
    for (const args of [
      ['status', '--output=out.txt'],
      ['diff', '--output', 'out.txt'],
      ['log', '--output=out.txt'],
      ['show', '--textconv', 'HEAD'],
      ['diff', '--ext-diff'],
      ['branch', '-c', 'copy'],
      ['branch', '--edit-description'],
      ['branch', '--set-upstream-to=origin/main'],
    ]) {
      const result = await classifyCommand({ executable: 'git', args }, f.classification);
      assert.equal(result.tier, 2, `git ${args.join(' ')} 不得 Tier 1 免批`);
    }
    for (const args of [
      ['--pre', 'cat', 'needle', f.artifactDir],
      ['--pre-glob', '*.md', 'needle', f.artifactDir],
      ['--files-from', join(f.artifactDir, 'list.txt'), 'needle'],
    ]) {
      const result = await classifyCommand({ executable: 'rg', args }, f.classification);
      assert.equal(result.tier, 2, `rg ${args[0]} 不得 Tier 1 免批`);
    }
    for (const executable of ['cat', 'head', 'tail']) {
      await assert.rejects(
        () => classifyCommand({ executable, args: ['/dev/zero'] }, f.classification),
        error => { assert403(error, /普通文件|设备|管道|可读边界/); return true; },
      );
      await assert.rejects(
        () => classifyCommand({ executable, args: [f.artifactDir] }, f.classification),
        error => { assert403(error, /普通文件/); return true; },
      );
    }
    const regular = await classifyCommand({ executable: 'head', args: ['-n', '2', join(f.artifactDir, 'report.md')] }, f.classification);
    assert.equal(regular.tier, 1, '普通文件与 -n 参数仍免批');
  } finally {
    await f.close();
  }
});

test('Workbench：Task 端到端执行 Tier 1 命令并持久化 commandAction，零审批', async () => {
  const results: unknown[] = [];
  const runtime = new FakeRuntime(async turn => {
    results.push(await turn.onPeerAction({
      kind: 'capability', capability: 'command',
      action: { name: 'run_command', executable: 'ls', args: ['-1'] },
    }));
    return { text: '命令完成。' };
  });
  const f = await fixture(runtime, 600000, { local: true, command: true });
  try {
    f.lead.sendTaskMessage({ taskId: f.task.id, text: '列出产物' });
    await f.lead.wait(f.sessionId);
    assert.equal(f.store.agents.pending([f.sessionId]).length, 0, 'Tier 1 不得产生审批');
    const event = f.store.agents.events([f.sessionId]).find(item => item.commandAction);
    assert.ok(event?.commandAction);
    assert.equal(event.commandAction.tier, 1);
    assert.equal(event.commandAction.exitCode, 0);
    assert.equal(event.commandAction.network, false);
    assert.equal(JSON.stringify(results).includes('"ok":true'), true);
  } finally {
    await f.close();
  }
});

test('Workbench：Home 会话没有受控命令权限，capability 门禁直接 403', async () => {
  const errors: string[] = [];
  const runtime = new FakeRuntime(async turn => {
    try {
      await turn.onPeerAction({
        kind: 'capability', capability: 'command',
        action: { name: 'run_command', executable: 'ls' },
      });
    } catch (error) {
      errors.push((error as Error).message);
    }
    return { text: '已完成。' };
  });
  const f = await fixture(runtime, 600000, { local: true, command: true });
  try {
    await f.lead.sendHomeMessage({ text: '列举文件' });
    assert.match(errors[0] ?? '', /无权|角色/);
    assert.equal(f.store.agents.pending([f.store.workspace.home()!.primarySessionId]).length, 0);
  } finally {
    await f.close();
  }
});

test('Workbench：commandsEnabled=false 在 Task 内 403，零审批零进程', async () => {
  const marker = `disabled-${Date.now()}.txt`;
  const errors: string[] = [];
  const runtime = new FakeRuntime(async turn => {
    try {
      await turn.onPeerAction({
        kind: 'capability', capability: 'command',
        action: { name: 'run_command', command: `touch ${marker}`, shell: true },
      });
    } catch (error) {
      errors.push((error as Error).message);
    }
    return { text: '已完成。' };
  });
  const f = await fixture(runtime, 600000, { local: true, command: true });
  try {
    await f.command!.setCommandsEnabled(false);
    f.lead.sendTaskMessage({ taskId: f.task.id, text: '尝试命令' });
    await f.lead.wait(f.sessionId);
    assert.match(errors[0] ?? '', /关闭|受控命令/);
    assert.equal(f.store.agents.pending([f.sessionId]).length, 0, '关闭时不得弹出审批');
    await assert.rejects(() => stat(join(f.root, 'data', 'artifacts', f.task.id, marker)), { code: 'ENOENT' });
  } finally {
    await f.close();
  }
});

test('Workbench：Tier 2 审批拒绝后零进程，批准字段包含完整命令与无沙箱告警', async () => {
  const marker = join('rejected-well', 'marker.txt');
  const errors: string[] = [];
  const runtime = new FakeRuntime(async turn => {
    try {
      await turn.onPeerAction({
        kind: 'capability', capability: 'command',
        action: { name: 'run_command', command: `mkdir -p rejected-well && touch ${marker}`, shell: true },
      });
    } catch (error) {
      errors.push((error as Error).message);
    }
    return { text: '已完成。' };
  });
  const f = await fixture(runtime, 600000, { local: true, command: true });
  try {
    f.lead.sendTaskMessage({ taskId: f.task.id, text: '执行需要审批的命令' });
    await until(() => f.store.agents.pending([f.sessionId]).some(item => item.approval?.capability === 'command'), 'command approval');
    const approval = f.store.agents.pending([f.sessionId]).find(item => item.approval?.capability === 'command')!.approval!;
    const details = (approval.detailLines ?? []).join('\n');
    assert.match(details, /mkdir -p rejected-well/);
    assert.ok(details.includes(join(f.root, 'data', 'artifacts', f.task.id)));
    assert.match(details, /网络：默认断网/);
    assert.match(approval.sandboxWarning ?? '', /沙箱|隔离/);
    await f.lead.answerTaskApproval({
      taskId: f.task.id, sessionId: f.sessionId, approvalId: approval.approvalId, approved: false,
    });
    await f.lead.wait(f.sessionId);
    assert.match(errors[0] ?? '', /拒绝|未启动/);
    await assert.rejects(() => stat(join(f.root, 'data', 'artifacts', f.task.id, marker)), { code: 'ENOENT' });
    assert.equal(f.lead.getTask(f.task.id).task.status, 'succeeded', '拒绝审批不杀死任务');
  } finally {
    await f.close();
  }
});

test('Workbench：取消 Run 会终止整棵命令进程组，无孤儿残留', async () => {
  let parentPid = '';
  let childPid = '';
  const runtime = new FakeRuntime(async turn => {
    await turn.onPeerAction({
      kind: 'capability', capability: 'command',
      action: {
        name: 'run_command', shell: true,
        command: 'echo $$ > parent.pid; sleep 30 & echo $! > child.pid; wait',
      },
    });
    return { text: '长任务完成。' };
  });
  const f = await fixture(runtime, 600000, { local: true, command: true });
  try {
    const artifactDir = join(f.root, 'data', 'artifacts', f.task.id);
    f.lead.sendTaskMessage({ taskId: f.task.id, text: '运行长任务' });
    await until(() => f.store.agents.pending([f.sessionId]).some(item => item.approval?.capability === 'command'), 'kill approval');
    const approval = f.store.agents.pending([f.sessionId]).find(item => item.approval?.capability === 'command')!.approval!;
    await f.lead.answerTaskApproval({
      taskId: f.task.id, sessionId: f.sessionId, approvalId: approval.approvalId, approved: true,
    });
    await until(async () => await readFile(join(artifactDir, 'child.pid'), 'utf8').catch(() => '') !== '', 'child pid');
    parentPid = (await readFile(join(artifactDir, 'parent.pid'), 'utf8')).trim();
    childPid = (await readFile(join(artifactDir, 'child.pid'), 'utf8')).trim();
    assert.equal(pidAlive(Number(parentPid)), true);
    assert.equal(pidAlive(Number(childPid)), true);
    await f.lead.cancelTask(f.task.id);
    await f.lead.wait(f.sessionId).catch(() => {});
    await until(() => !pidAlive(Number(parentPid)) && !pidAlive(Number(childPid)), 'workbench process group exit');
  } finally {
    if (parentPid) { try { process.kill(-Number(parentPid), 'SIGKILL'); } catch { /* gone */ } }
    await f.close();
  }
});

test('Tier 2 可写受控命令与 LocalFileCapability 共锁 Folder Grant（审批不持锁、私有 artifact 不阻塞），Tier 1 持读锁', async () => {
  const root = await mkdtemp(join(tmpdir(), 'wick-command-path-lock-'));
  const data = join(root, 'data');
  const home = join(root, 'home');
  const grantDir = join(root, 'grant');
  await mkdir(data, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(grantDir, { recursive: true });
  const sharedFile = join(grantDir, 'shared.txt');
  const gateFile = join(grantDir, 'release.flag');
  const startedFile = join(grantDir, 'started.flag');
  await writeFile(sharedFile, 'initial');

  const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: home });
  const preferences = new LocalCapabilitiesPreferences(data);
  const local = new LocalFileCapability({ dataDirectory: data, guard, preferences });
  await local.addFolderGrant(grantDir);
  const commands = new CommandCapability({
    dataDirectory: data,
    guard,
    preferences,
    boundaries: local,
    sandbox: new FakeUnavailableSandbox(false),
  });

  const taskA = '11111111-1111-4111-8111-111111111111';
  const taskB = '22222222-2222-4222-8222-222222222222';
  const taskC = '33333333-3333-4333-8333-333333333333';
  const makeRun = (taskId: string, signal = new AbortController().signal): CapabilityRun => ({
    session: { sessionId: taskId, directory: join(data, 'browser-tasks', taskId), taskId },
    runId: crypto.randomUUID(),
    taskId,
    role: 'task',
    fileContextIds: [],
    signal,
    active: () => true,
  });

  let releaseApproval!: () => void;
  const approvalEntered = new Promise<void>(resolve => {
    commands.setApprovalHandler(async () => {
      resolve();
      await new Promise<void>(done => { releaseApproval = done; });
      return { approved: true };
    });
  });

  try {
    // 1. Start Tier 2 command on grantDir: waits in approval first.
    const cmdPromise = commands.execute(makeRun(taskA), {
      name: 'run_command',
      shell: true,
      writable: true,
      cwd: grantDir,
      command: `echo started > "${startedFile}"; while [ ! -f "${gateFile}" ]; do sleep 0.02; done; echo from-cmd > "${sharedFile}"`,
    });
    await approvalEntered;

    // While awaiting approval, taskB can freely write to grantDir (approval never holds path lock).
    await local.execute(makeRun(taskB), {
      name: 'fs_write', path: sharedFile, content: 'written-during-approval',
    });
    assert.equal(await readFile(sharedFile, 'utf8'), 'written-during-approval');

    // Approve command and wait until child process is running inside the write lock.
    releaseApproval();
    await until(async () => await readFile(startedFile, 'utf8').catch(() => '') !== '', 'command started');

    // While Tier 2 command holds write lock on grantDir, taskB fs_read & fs_write on grantDir must wait.
    let taskBReadDone = false;
    const taskBRead = local.execute(makeRun(taskB), { name: 'fs_read', path: sharedFile }).then(res => {
      taskBReadDone = true;
      return res;
    });
    const abortCtrl = new AbortController();
    const taskBAbortedWrite = local.execute(makeRun(taskB, abortCtrl.signal), {
      name: 'fs_write', path: join(grantDir, 'aborted.txt'), content: 'nope',
    });
    await new Promise(resolve => setTimeout(resolve, 40));
    assert.equal(taskBReadDone, false, 'Tier 2 命令持写锁期间，另一任务对同授权目录的 fs_read 必须排队');

    // Unrelated taskC writing to its own private data/artifacts/<taskC>/ must NOT be blocked.
    const artifactWrite = await local.execute(makeRun(taskC), {
      name: 'fs_write', path: 'private.txt', content: 'private-ok',
    });
    assert.equal((artifactWrite.data as { scope: string }).scope, 'artifact');

    // Aborting taskB's waiting write immediately cancels it without waiting for the command.
    abortCtrl.abort(new Error('abort-waiting-fs-write'));
    await assert.rejects(taskBAbortedWrite, /abort-waiting-fs-write/);

    // Release the command: command finishes writing 'from-cmd', then taskBRead observes 'from-cmd'.
    await writeFile(gateFile, 'go');
    await cmdPromise;
    const readRes = await taskBRead;
    assert.equal((readRes.data as { content: string }).content.trim(), 'from-cmd');

    // 2. Tier 1 read-only command shares read lock with concurrent readers and waits behind a write lock.
    let releaseRead!: () => void;
    const readHeld = new Promise<void>(resolve => { releaseRead = resolve; });
    const readStarted = new Promise<void>(resolve => {
      void local.pathLocks.acquire([{ path: sharedFile, mode: 'read' }], async () => {
        resolve();
        await readHeld;
      });
    });
    await readStarted;
    const tier1WhileRead = await commands.execute(makeRun(taskA), {
      name: 'run_command', executable: 'cat', args: [sharedFile],
    });
    assert.match((tier1WhileRead.data as { output: string }).output, /from-cmd/);
    releaseRead();

    let releaseWrite!: () => void;
    const writeHeld = new Promise<void>(resolve => { releaseWrite = resolve; });
    const writeStarted = new Promise<void>(resolve => {
      void local.pathLocks.acquire([{ path: sharedFile, mode: 'write' }], async () => {
        resolve();
        await writeHeld;
      });
    });
    await writeStarted;
    let tier1Finished = false;
    const tier1BehindWrite = commands.execute(makeRun(taskA), {
      name: 'run_command', executable: 'cat', args: [sharedFile],
    }).then(res => { tier1Finished = true; return res; });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(tier1Finished, false, 'Tier 1 只读命令必须等待重叠写锁释放');
    releaseWrite();
    await tier1BehindWrite;
    assert.equal(tier1Finished, true);
  } finally {
    commands.shutdown();
    local.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});
