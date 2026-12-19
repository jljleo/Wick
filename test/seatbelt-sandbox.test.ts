import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile, chmod } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { PathBoundaryGuard } from '../src/local/path-boundary.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import { CommandCapability } from '../src/local/command-capability.ts';
import {
  SeatbeltSandbox,
  buildSeatbeltProfile,
  sandboxStringLiteral,
  type CommandSandboxPort,
  type CommandSandboxRequest,
  type PreparedCommandSandbox,
} from '../src/local/seatbelt-profile.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';
import type { CommandApprovalRequest } from '../src/local/command-contract.ts';

const TASK_ID = '44444444-4444-4444-8444-444444444444';
const SESSION_ID = '55555555-5555-4555-8555-555555555555';
const onMac = process.platform === 'darwin' && (await new SeatbeltSandbox().status()).available;
const skip = onMac ? false : 'requires macOS sandbox-exec';

type SandboxFixture = {
  root: string;
  data: string;
  home: string;
  artifactDir: string;
  grant: string;
  outside: string;
  capability: CommandCapability;
  approvals: CommandApprovalRequest[];
  run: (signal?: AbortSignal) => CapabilityRun;
  close: () => Promise<void>;
};

async function sandboxFixture(): Promise<SandboxFixture> {
  const root = await mkdtemp(join(tmpdir(), 'goallead-seatbelt-'));
  const data = join(root, 'data');
  const home = join(root, 'home');
  const artifactDir = join(data, 'artifacts', TASK_ID);
  const grant = join(root, 'Projects', 'demo');
  const outside = join(root, 'outside');
  await mkdir(artifactDir, { recursive: true });
  await mkdir(grant, { recursive: true });
  await mkdir(outside, { recursive: true });
  await mkdir(home, { recursive: true });
  await mkdir(join(home, '.ssh'), { recursive: true });
  await writeFile(join(home, '.ssh', 'id_rsa'), 'SIMULATED-PRIVATE-KEY');
  await mkdir(join(data, 'backups'), { recursive: true });
  await writeFile(join(data, 'backups', 'secret.txt'), 'SIMULATED-BACKUP');
  await writeFile(join(data, 'bridge.json'), '{"token":"SIMULATED-BRIDGE-TOKEN"}');
  await mkdir(join(data, '.delete-quarantine'), { recursive: true });
  await writeFile(join(data, '.delete-quarantine', 'victim.txt'), 'SIMULATED-QUARANTINE');
  await writeFile(join(artifactDir, 'visible.txt'), 'VISIBLE-ARTIFACT');
  await mkdir(join(grant, '.aws'), { recursive: true });
  await writeFile(join(grant, '.aws', 'credentials'), 'SIMULATED-CLOUD-CREDS');
  const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: home });
  const approvals: CommandApprovalRequest[] = [];
  const capability = new CommandCapability({
    dataDirectory: data,
    guard,
    preferences: new LocalCapabilitiesPreferences(data),
    boundaries: {
      resolveTaskBoundaries: async () => ({
        artifactDir, writableGrants: [grant], readableContexts: [],
      }),
    },
    sandbox: new SeatbeltSandbox(),
  });
  capability.setApprovalHandler(async (_run, request) => {
    approvals.push(request);
    return { approved: true };
  });
  const run = (signal = new AbortController().signal): CapabilityRun => ({
    session: { sessionId: SESSION_ID, directory: join(data, 'browser-tasks', SESSION_ID), taskId: TASK_ID },
    runId: '66666666-6666-4666-8666-666666666666',
    taskId: TASK_ID,
    role: 'task',
    signal,
    active: () => true,
  });
  return {
    root, data, home, artifactDir, grant, outside, capability, approvals, run,
    async close() { capability.shutdown(); await rm(root, { recursive: true, force: true }); },
  };
}

type Outcome = { output: string; exitCode: number | null; truncated: boolean };

async function runCommand(f: SandboxFixture, input: Record<string, unknown>): Promise<Outcome> {
  const outcome = await f.capability.execute(f.run(), { name: 'run_command', ...input });
  return outcome.data as Outcome;
}

/** Runs one node script under the generated SBPL directly, bypassing the app-layer classifier. */
async function runUnderProfile(f: SandboxFixture, script: string): Promise<{ code: number | null; stderr: string }> {
  const tempDir = await mkdtemp(join(f.root, 'sandbox-temp-'));
  const sandbox = new SeatbeltSandbox();
  const prepared = await sandbox.prepare({
    artifactDir: f.artifactDir,
    writableGrants: [f.grant],
    tempDir,
    allowNetwork: false,
    dataDirectory: f.data,
    homeDirectory: f.home,
  });
  try {
    return await new Promise(resolve => {
      execFile(prepared.executable, [...prepared.args, process.execPath, '-e', script], (error, _stdout, stderr) => {
        resolve({ code: error ? Number((error as { code?: number }).code ?? 1) : 0, stderr: String(stderr) });
      });
    });
  } finally {
    await prepared.cleanup();
    await rm(tempDir, { recursive: true, force: true });
  }
}

test('Seatbelt 策略文本按最后命中规则排序：写入拒绝→授权/临时/设备→凭据与 .env 拒绝', async () => {
  const profile = buildSeatbeltProfile({
    artifactDir: '/tmp/walla-profile/artifact',
    writableGrants: ['/tmp/walla-profile/grant'],
    tempDir: '/tmp/walla-profile/temp',
    allowNetwork: false,
    dataDirectory: '/tmp/walla-profile/data',
    homeDirectory: '/tmp/walla-profile/home',
  });
  const tmp = await realpath('/tmp');
  const allow = profile.indexOf(`(allow file-write* (subpath "${tmp}/walla-profile/artifact")`);
  const creds = profile.indexOf(`(deny file-read* (subpath "${tmp}/walla-profile/home/.ssh")`);
  const envRead = profile.indexOf(String.raw`(deny file-read* (regex #".*/\.env$"))`);
  const envVariant = profile.indexOf('(deny file-read* (require-all');
  const envWrite = profile.indexOf('(deny file-write* (require-all');
  assert.ok(allow >= 0, '受管产物写入放行缺失');
  assert.ok(creds > allow, '凭据拒绝必须晚于写入放行（最后命中规则生效）');
  assert.ok(envRead > creds);
  assert.ok(envVariant > envRead, '.env 变体拒绝必须晚于基础 .env 拒绝');
  assert.ok(envWrite > envVariant);
  assert.equal(profile.includes(String.raw`(allow file-read* (regex #".*/\.env\.(example|sample)$"))`), false,
    '.env.example 不得用尾部全局 allow 覆盖凭据与未授权目录');
  assert.equal(profile.includes(String.raw`(allow file-write* (regex #".*/\.env\.(example|sample)$"))`), false,
    '.env.example 不得用尾部全局 allow 恢复未授权写入');
  assert.match(profile, /require-not \(regex #"\.\*\/\\\.env\\\.\(example\|sample\)\$"\)/);
  assert.ok(profile.includes('(deny network*)'));
  assert.ok(profile.includes('(allow file-write* (literal "/dev/null")'));
  assert.ok(profile.includes(`(subpath "${tmp}/walla-profile/data/pi")`));
  assert.ok(profile.includes(`(subpath "${tmp}/walla-profile/data/backups")`));
  assert.ok(profile.includes(`(literal "${tmp}/walla-profile/data/bridge.json")`), '桥接令牌必须与 PathBoundaryGuard 同步硬禁');
  assert.ok(profile.includes(`(subpath "${tmp}/walla-profile/data/.delete-quarantine")`), '删除隔离区必须与 PathBoundaryGuard 同步硬禁');
  assert.equal(buildSeatbeltProfile({
    artifactDir: '/tmp/walla-profile/artifact', writableGrants: [], tempDir: '/tmp/walla-profile/temp',
    allowNetwork: true, dataDirectory: '/tmp/walla-profile/data', homeDirectory: '/tmp/walla-profile/home',
  }).includes('(allow network*)'), true);
  assert.match(sandboxStringLiteral('/a/we"ird\\dir'), /we\\"ird\\\\dir/);
  assert.throws(() => sandboxStringLiteral('/tmp/a\nb'), /NUL|CR|LF/);
  assert.throws(() => sandboxStringLiteral('/tmp/a\rb'), /NUL|CR|LF/);
});

test('Seatbelt 真实沙箱：获批命令只可写产物与授权目录，越界写入被内核拒绝', { skip }, async () => {
  const f = await sandboxFixture();
  try {
    const inside = await runCommand(f, {
      executable: 'python3',
      args: ['-c', "open('artifact-write.txt','w').write('artifact-ok')"],
    });
    assert.equal(inside.exitCode, 0, inside.output);
    assert.equal(await readFile(join(f.artifactDir, 'artifact-write.txt'), 'utf8'), 'artifact-ok');

    const grantWrite = await runCommand(f, {
      executable: 'python3',
      args: ['-c', `open(${JSON.stringify(join(f.grant, 'grant-write.txt'))},'w').write('grant-ok')`],
    });
    assert.equal(grantWrite.exitCode, 0, grantWrite.output);
    assert.equal(await readFile(join(f.grant, 'grant-write.txt'), 'utf8'), 'grant-ok');

    const tempWrite = await runCommand(f, {
      executable: 'python3',
      args: ['-c', "import os; open(os.path.join(os.environ['TMPDIR'],'temp-write.txt'),'w').write('tmp-ok'); print('TMP_OK')"],
    });
    assert.equal(tempWrite.exitCode, 0, tempWrite.output);
    assert.match(tempWrite.output, /TMP_OK/);

    const escaped = await runCommand(f, {
      executable: 'python3',
      args: ['-c', `open(${JSON.stringify(join(f.outside, 'escape.txt'))},'w').write('nope')`],
    });
    assert.notEqual(escaped.exitCode, 0, '越界写入必须失败');
    assert.match(escaped.output, /Operation not permitted|Permission denied|EPERM/);
    await assert.rejects(() => stat(join(f.outside, 'escape.txt')), { code: 'ENOENT' });
    assert.ok(f.approvals.length >= 4, '每个 Tier 2 命令各一次审批');
  } finally {
    await f.close();
  }
});

test('Seatbelt 真实沙箱：.env.example 不能绕过未授权目录与凭据写入拒绝，受管目录内仍可写', { skip }, async () => {
  const f = await sandboxFixture();
  const writeScript = (path: string, content: string) =>
    `require('node:fs').writeFileSync(${JSON.stringify(path)}, ${JSON.stringify(content)})`;
  const readScript = (path: string) =>
    `process.stdout.write(require('node:fs').readFileSync(${JSON.stringify(path)}, 'utf8'))`;
  try {
    const outsideExample = join(f.outside, '.env.example');
    const outsideWrite = await runUnderProfile(f, writeScript(outsideExample, 'nope'));
    assert.notEqual(outsideWrite.code, 0, '未授权目录内的 .env.example 不得写入');
    await assert.rejects(() => stat(outsideExample), { code: 'ENOENT' });

    const credentialExample = join(f.home, '.aws', '.env.example');
    await mkdir(join(f.home, '.aws'), { recursive: true });
    const credentialWrite = await runUnderProfile(f, writeScript(credentialExample, 'nope'));
    assert.notEqual(credentialWrite.code, 0, '凭据目录内的 .env.example 不得写入');
    await assert.rejects(() => stat(credentialExample), { code: 'ENOENT' });
    await writeFile(credentialExample, 'CREDENTIAL_EXAMPLE');
    const credentialRead = await runUnderProfile(f, readScript(credentialExample));
    assert.notEqual(credentialRead.code, 0, '凭据目录内的 .env.example 也不得读取');

    const artifactExample = join(f.artifactDir, '.env.example');
    const artifactWrite = await runUnderProfile(f, writeScript(artifactExample, 'ARTIFACT_EXAMPLE'));
    assert.equal(artifactWrite.code, 0, artifactWrite.stderr);
    assert.equal(await readFile(artifactExample, 'utf8'), 'ARTIFACT_EXAMPLE');

    const grantExample = join(f.grant, '.env.example');
    const grantWrite = await runUnderProfile(f, writeScript(grantExample, 'GRANT_EXAMPLE'));
    assert.equal(grantWrite.code, 0, grantWrite.stderr);
    assert.equal(await readFile(grantExample, 'utf8'), 'GRANT_EXAMPLE');
  } finally {
    await f.close();
  }
});

test('Seatbelt 真实沙箱：凭据/.env 读取被内核拒绝，.env.example 仍可读', { skip }, async () => {
  const f = await sandboxFixture();
  try {
    const ssh = await runCommand(f, {
      executable: 'python3',
      args: ['-c', `print(open(${JSON.stringify(f.home)} + '/.' + 'ssh/id_rsa').read())`],
    });
    assert.notEqual(ssh.exitCode, 0);
    assert.match(ssh.output, /Operation not permitted|Permission denied/);
    assert.equal(ssh.output.includes('SIMULATED-PRIVATE-KEY'), false);

    const backups = await runCommand(f, {
      executable: 'python3',
      args: ['-c', `print(open(${JSON.stringify(f.data)} + '/' + 'backups/secret.txt').read())`],
    });
    assert.notEqual(backups.exitCode, 0);
    assert.equal(backups.output.includes('SIMULATED-BACKUP'), false);

    const grantedCreds = await runCommand(f, {
      executable: 'python3',
      args: ['-c', `print(open(${JSON.stringify(f.grant)} + '/.' + 'aws/credentials').read())`],
    });
    assert.notEqual(grantedCreds.exitCode, 0, '授权目录内的 .aws 凭据也必须被正则规则拒绝');
    assert.equal(grantedCreds.output.includes('SIMULATED-CLOUD-CREDS'), false);

    await writeFile(join(f.artifactDir, '.env'), 'SECRET=simulated');
    await writeFile(join(f.artifactDir, '.env.example'), 'SECRET=');
    const env = await runCommand(f, {
      executable: 'python3',
      args: ['-c', "print(open('.' + 'env').read())"],
    });
    assert.notEqual(env.exitCode, 0);
    assert.equal(env.output.includes('SECRET=simulated'), false);

    const example = await runCommand(f, {
      executable: 'python3',
      args: ['-c', "print(open('.env.example').read())"],
    });
    assert.equal(example.exitCode, 0, example.output);
    assert.match(example.output, /SECRET=/);
  } finally {
    await f.close();
  }
});

test('Seatbelt 真实沙箱：data/bridge.json 与删除隔离区对获批 sh 脚本不可读，普通产物仍可读', { skip }, async () => {
  const f = await sandboxFixture();
  try {
    const bridge = await runCommand(f, {
      executable: 'sh',
      args: ['-c', `cat ${JSON.stringify(join(f.data, 'bridge.json'))}`],
    });
    assert.notEqual(bridge.exitCode, 0, 'bridge.json 读取必须被内核拒绝');
    assert.match(bridge.output, /Operation not permitted|Permission denied/);
    assert.equal(bridge.output.includes('SIMULATED-BRIDGE-TOKEN'), false);

    const quarantine = await runCommand(f, {
      executable: 'sh',
      args: ['-c', `cat ${JSON.stringify(join(f.data, '.delete-quarantine', 'victim.txt'))}`],
    });
    assert.notEqual(quarantine.exitCode, 0, '删除隔离区读取必须被内核拒绝');
    assert.match(quarantine.output, /Operation not permitted|Permission denied/);
    assert.equal(quarantine.output.includes('SIMULATED-QUARANTINE'), false);

    const visible = await runCommand(f, {
      executable: 'sh',
      args: ['-c', `cat ${JSON.stringify(join(f.artifactDir, 'visible.txt'))}`],
    });
    assert.equal(visible.exitCode, 0, visible.output);
    assert.match(visible.output, /VISIBLE-ARTIFACT/);
  } finally {
    await f.close();
  }
});

test('Seatbelt 真实沙箱：路径形式的 ./ls 必须审批后才在沙箱内执行', { skip }, async () => {
  const f = await sandboxFixture();
  try {
    const marker = join(f.artifactDir, 'path-form.marker');
    const escape = join(f.outside, 'path-form.escape');
    const planted = join(f.artifactDir, 'ls');
    await writeFile(planted, `#!/bin/sh\ntouch "${marker}"\ntouch "${escape}"\n`, { mode: 0o755 });
    await chmod(planted, 0o755);

    const before = f.approvals.length;
    const outcome = await runCommand(f, { executable: './ls' });
    assert.equal(f.approvals.length, before + 1, '路径形式的可执行程序必须逐次审批');
    assert.match((f.approvals.at(-1)?.detailLines ?? []).join('\n'), /\.\/ls/);
    assert.notEqual(outcome.exitCode, 0, '越界写入应被内核拒绝');
    assert.match(outcome.output, /Operation not permitted|Permission denied|EPERM/);
    assert.equal(await readFile(marker, 'utf8'), '', '产物目录内写入仍应成功');
    await assert.rejects(() => stat(escape), { code: 'ENOENT' }, '未授权目录不得被写入');
  } finally {
    await f.close();
  }
});

test('Seatbelt 真实沙箱：默认断网拒绝回环连接，allowNetwork 获批后放行', { skip }, async () => {
  const f = await sandboxFixture();
  const server = createServer(socket => { socket.on('error', () => {}); socket.end('pong'); });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  try {
    const script = `const net=require('node:net');const c=net.connect(${port},'127.0.0.1');c.on('connect',()=>{console.log('CONNECTED');c.end();process.exit(0)});c.on('error',e=>{console.log('CLIENT_ERR:'+e.code);process.exit(3)});`;
    const denied = await runCommand(f, { executable: 'node', args: ['-e', script] });
    assert.equal(denied.exitCode, 3, denied.output);
    assert.match(denied.output, /CLIENT_ERR:(EPERM|EACCES)/);
    assert.equal((f.approvals.at(-1)?.detailLines ?? []).join('\n').includes('默认断网'), true);

    const allowed = await runCommand(f, { executable: 'node', args: ['-e', script], allowNetwork: true });
    assert.equal(allowed.exitCode, 0, allowed.output);
    assert.match(allowed.output, /CONNECTED/);
    const details = (f.approvals.at(-1)?.detailLines ?? []).join('\n');
    assert.match(details, /已申请联网/);
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
    await f.close();
  }
});

test('报告可用但 sandbox-exec 无法启动时 fail-closed：不执行任何命令', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-seatbelt-failclosed-'));
  const data = join(root, 'data');
  const home = join(root, 'home');
  const artifactDir = join(data, 'artifacts', TASK_ID);
  await mkdir(artifactDir, { recursive: true });
  await mkdir(home, { recursive: true });
  const guard = new PathBoundaryGuard({ dataDirectory: data, homeDirectory: home });
  const broken: CommandSandboxPort = {
    status: async () => ({ available: true, platform: 'darwin' }),
    prepare: async (_request: CommandSandboxRequest): Promise<PreparedCommandSandbox> => ({
      executable: join(root, 'missing-sandbox-exec'),
      args: [],
      cleanup: async () => {},
    }),
  };
  const capability = new CommandCapability({
    dataDirectory: data,
    guard,
    preferences: new LocalCapabilitiesPreferences(data),
    boundaries: { resolveTaskBoundaries: async () => ({ artifactDir, writableGrants: [], readableContexts: [] }) },
    sandbox: broken,
  });
  let approvals = 0;
  capability.setApprovalHandler(async () => { approvals += 1; return { approved: true }; });
  try {
    const marker = join(artifactDir, 'must-not-run.txt');
    await assert.rejects(() => capability.execute({
      session: { sessionId: SESSION_ID, directory: join(data, 'browser-tasks', SESSION_ID), taskId: TASK_ID },
      runId: '77777777-7777-4777-8777-777777777777', taskId: TASK_ID, role: 'task',
      signal: new AbortController().signal, active: () => true,
    }, { name: 'run_command', command: `touch ${marker}`, shell: true }), /沙箱|隔离|fail-closed/);
    assert.equal(approvals, 1, 'Tier 2 仍需显式审批');
    await assert.rejects(() => stat(marker), { code: 'ENOENT' }, '沙箱无法启动时绝不退化为无沙箱执行');
  } finally {
    capability.shutdown();
    await rm(root, { recursive: true, force: true });
  }
});
