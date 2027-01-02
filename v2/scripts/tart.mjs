import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { access, constants, copyFile, mkdir, mkdtemp, readFile, rm, rmdir, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { guestCommand } from './tart-presets.mjs';
import { stageModel } from './tart-model.mjs';

const vm = 'wick-test';
const lock = join(homedir(), '.local/state/wick', vm + '.lock');
const run = promisify(execFile);
const controller = new AbortController();
const { signal } = controller;
const options = { signal, timeout: 30_000, killSignal: 'SIGKILL' };

async function findTart() {
  for (const dir of [...(process.env.PATH ?? '').split(':'), join(homedir(), '.local/bin')]) {
    const file = resolve(dir, 'tart');
    if (dir && await access(file, constants.X_OK).then(() => true, () => false)) return file;
  }
  throw Error('未找到 Tart，请检查 PATH 或 ~/.local/bin/tart');
}

async function acquire() {
  await mkdir(dirname(lock), { recursive: true });
  const deadline = Date.now() + 15 * 60_000;
  let waiting = false;
  for (;;) {
    signal.throwIfAborted();
    try {
      await mkdir(lock);
      return;
    } catch (error) {
      if (error.code !== 'EEXIST') throw error;
      if (!waiting) console.error('其他窗口验证正在使用 ' + vm + '，排队等待中');
      waiting = true;
      if (Date.now() >= deadline) throw Error('等待 Wick 测试锁超时 ' + lock);
      await delay(500, undefined, { signal });
    }
  }
}

const isPreview = preset => preset === 'preview' || preset === 'pi-preview' || preset === 'probe-home-preview';

async function stage(input, preset, nonce) {
  if (preset === 'local-model' || preset === 'local-home') {
    await stageModel(join(input, 'local-model'));
  }
  const extras = preset === 'clip' || preset === 'warning-clip' ? ['scripts/swift-module-map.mjs'] : [];
  const { stdout } = await run('git', ['ls-files', '-z', '--', 'v2/main', 'v2/core', 'v2/pi',
    'v2/scripts', 'v2/test/editor.cjs', 'v2/test/model-service.mjs', 'v2/test/home-fixtures.mjs',
    'v2/test/home-host-fixture.mjs'], options);
  await copyFile(process.execPath, join(input, 'node'));
  await run('tar', ['-cf', join(input, 'test.tar'), 'package.json', 'v2/package.json', 'v2/smoke.mjs',
    isPreview(preset) ? 'v2/dist' : 'v2/release/mac-arm64/Wick V2.app', ...extras, 'v2/node_modules', 'node_modules/electron',
    'node_modules/playwright', 'node_modules/playwright-core', 'node_modules/zod',
    ...new Set([...stdout.split('\0').filter(Boolean), 'v2/core/markdown.ts', 'v2/core/dictation.ts', 'v2/core/voice-shortcut.ts',
      'v2/main/voice-combo.ts', 'v2/main/voice-scenes.ts', 'v2/pi/voice-windows.ts'])], {
    ...options, timeout: 180_000, env: { ...process.env, COPYFILE_DISABLE: '1' },
  });
  await writeFile(join(input, nonce), '');
}

const source = '/Volumes/My Shared Files/WickInput';
const results = '/Volumes/My Shared Files/WickResults';

function guest(preset, nonce) {
  const packaged = !isPreview(preset);
  return `set -eu
input='${source}'
out='${results}'
test -f "$input/${nonce}"
work=$(mktemp -d /tmp/wick-test.XXXXXXXX)
trap 'rm -rf "$work"' EXIT
cd "$work"
cp "$input/node" node
chmod +x node
export PATH="$work:$PATH"
tar -xf "$input/test.tar"
if test -d "$input/local-model"; then
  mkdir -p work
  cp -R "$input/local-model" work/
fi
${packaged ? 'shasum -a 256 "v2/release/mac-arm64/Wick V2.app/Contents/Resources/app.asar" > "$out/app.asar.sha256"' : ''}
status=0
node ${guestCommand(preset, '"$out"').join(' ')} > "$out/stdout.json" 2> "$out/stderr.log" || status=$?
echo "$status" > "$out/exit-code.txt"
cat "$out/stdout.json"
cat "$out/stderr.log" >&2
exit "$status"`;
}

async function launch(tart, input, out, preset, nonce) {
  const child = spawn(tart, ['run', vm, '--no-graphics', '--no-audio', '--no-clipboard',
    '--no-usb-accessories', '--net-host', '--dir=WickInput:' + input + ':ro', '--dir=WickResults:' + out],
  { stdio: ['ignore', 2, 2] });
  const closed = new Promise(resolve => child.once('close', resolve));
  const failed = code => controller.abort(Error('Tart 启动或运行中断，退出码 ' + code));
  child.once('error', error => controller.abort(error));
  child.once('exit', failed);
  const exec = (script, timeout) => run(tart, ['exec', vm, '/bin/bash', '-c', script],
    { ...options, timeout, maxBuffer: 16 * 1024 * 1024 });
  try {
    const deadline = Date.now() + 120_000;
    for (;;) {
      try {
        await exec(`test -f '${source}/${nonce}' && test -w '${results}'`, 5_000);
        break;
      } catch (error) {
        signal.throwIfAborted();
        if (Date.now() >= deadline) throw Error('等待 Tart 客户机启动超时 ' + error.message);
        await delay(1000, undefined, { signal });
      }
    }
    const result = await exec(guest(preset, nonce), 600_000).catch(error => {
      signal.throwIfAborted();
      if (error.killed) throw Error('Tart 测试运行超时');
      if (typeof error.code !== 'number') throw error;
      return error;
    });
    let stdout = result.stdout;
    if (!result.code && (preset === 'preview' || preset === 'packaged') && stdout) {
      const report = JSON.parse(stdout);
      for (const [i, path] of report.shots.entries()) {
        if (!path.startsWith(results + '/') || dirname(path) !== results) throw Error('截图路径越界');
        const file = join(out, path.slice(results.length + 1));
        await access(file, constants.R_OK);
        report.shots[i] = file;
      }
      stdout = JSON.stringify(report, null, 2) + '\n';
      await writeFile(join(out, 'stdout.json'), stdout, {
        flag: constants.O_WRONLY | constants.O_TRUNC | constants.O_NOFOLLOW,
      });
    }
    process.stdout.write(stdout);
    process.stderr.write(result.stderr);
    if (result.code) {
      process.exitCode = result.code;
      return;
    }
    const status = await readFile(join(out, 'exit-code.txt'), { encoding: 'utf8', flag: constants.O_RDONLY | constants.O_NOFOLLOW });
    if (status.trim() !== '0') throw Error('虚拟机 exit-code.txt 与命令返回值不一致');
  } finally {
    child.off('exit', failed);
    child.kill('SIGINT');
    const force = setTimeout(() => child.kill('SIGKILL'), 30_000);
    await closed;
    clearTimeout(force);
  }
}

async function main([preset, output, ...extra]) {
  guestCommand(preset, 'out');
  if (extra.length || output === '') throw Error('用法 node v2/scripts/tart.mjs <preset> [fresh-output-dir]');
  const tart = await findTart();
  const nonce = randomUUID();
  const out = resolve(output ?? 'work/verify-evidence/tart-' + nonce);
  if (out.includes(':') || tmpdir().includes(':')) throw Error('Tart 共享路径不能含冒号');
  await acquire();
  try {
    const { stdout } = await run(tart, ['get', vm, '--format', 'json'], options);
    const { State } = JSON.parse(stdout);
    if (State !== 'stopped') throw Error(vm + ' 状态为 ' + State + '，仅可从 stopped 启动');
    await mkdir(dirname(out), { recursive: true });
    await mkdir(out, { mode: 0o700 });
    console.error('Wick 证据目录 ' + out);
    const input = await mkdtemp(join(tmpdir(), 'wick-tart-'));
    try {
      await stage(input, preset, nonce);
      signal.throwIfAborted();
      await launch(tart, input, out, preset, nonce);
    } finally {
      await rm(input, { recursive: true, force: true });
    }
  } finally {
    await rmdir(lock);
  }
}

for (const name of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(name, () => controller.abort(Error(name)));
}
try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error((signal.reason ?? error).message);
  process.exitCode = 1;
}
if (signal.aborted) process.exitCode = { SIGINT: 130, SIGTERM: 143, SIGHUP: 129 }[signal.reason.message] ?? 1;
