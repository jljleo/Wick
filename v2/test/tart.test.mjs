import assert from 'node:assert/strict';
import { execFile, execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const runner = fileURLToPath(new URL('../scripts/tart.mjs', import.meta.url));
const fake = `#!/bin/bash
set -eu
echo "$@" >> "$HOME/calls"
case "$1" in
  get) echo "{\\"State\\":\\"\${STATE:-stopped}\\"}" ;;
  run)
    if test -f "$HOME/busy"; then echo "VM already running" >&2; exit 1; fi
    trap 'echo stopped >> "$HOME/events"; exit 0' INT
    echo started >> "$HOME/events"
    for arg in "$@"; do
      case "$arg" in
        --dir=WickInput:*:ro) echo "$arg" | cut -d: -f2 > "$HOME/input" ;;
        --dir=WickResults:*) echo "$arg" | cut -d: -f2 > "$HOME/output" ;;
      esac
    done
    while :; do sleep 0.05; done ;;
  exec)
    test "$2 $3 $4" = "wick-test /bin/bash -c"
    if test -f "$HOME/hold"; then exit 1; fi
    if ! test -f "$HOME/booted"; then touch "$HOME/booted"; exit 1; fi
    if test -f "$HOME/empty"; then exit 0; fi
    input=$(cat "$HOME/input")
    output=$(cat "$HOME/output")
    script=$(echo "$5" | sed "s|/Volumes/My Shared Files/WickInput|$input|g;s|/Volumes/My Shared Files/WickResults|$output|g")
    shift 5
    exec /bin/bash -c "$script" "$@" ;;
  *) exit 65 ;;
esac`;

function fixture(t) {
  const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'wick-tart-test-')));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const read = path => readFileSync(join(cwd, path), 'utf8');
  const write = (path, data = '') => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), data, { mode: 0o755 });
  };
  const env = { HOME: cwd, TMPDIR: cwd, PATH: '/usr/bin:/bin' };
  const options = { cwd, env, encoding: 'utf8', timeout: 15_000 };
  const run = (...args) => spawnSync(process.execPath, [runner, ...args], options);
  return { cwd, read, write, options, run };
}

test('拒绝未知预设、缺失的 Tart、非 stopped 状态和已存在的输出目录', t => {
  const { read, write, run, options } = fixture(t);
  assert.match(run('unknown').stderr, /preview.*packaged/);
  assert.match(run('preview').stderr, /Tart|\.local\/bin\/tart/);
  write('.local/bin/tart', fake);
  write('old/keep', 'untouched');
  assert.notEqual(run('preview', 'old').status, 0);
  assert.equal(read('old/keep'), 'untouched');
  for (const state of ['running', 'suspended', 'unknown']) {
    options.env.STATE = state;
    const result = run('preview');
    assert.notEqual(result.status, 0);
    assert.ok(result.stderr.includes(state), result.stderr);
  }
  assert.doesNotMatch(read('calls'), /^(run|exec|stop) /m);
});

function project(t) {
  const f = fixture(t);
  const { write, options } = f;
  write('bin/tart', fake);
  options.env.PATH = f.cwd + '/bin:' + options.env.PATH;
  for (const path of ['package.json', 'v2/package.json', 'v2/dist/main/index.mjs',
    'v2/main/tracked.ts', 'v2/core/markdown.ts', 'v2/core/dictation.ts', 'v2/core/voice-shortcut.ts',
    'v2/main/voice-scenes.ts', 'v2/pi/voice-windows.ts', 'v2/node_modules/example/index.js',
    ...['electron', 'playwright', 'playwright-core', 'zod'].map(name => 'node_modules/' + name + '/index.js'),
    ...['editor.cjs', 'model-service.mjs', 'home-fixtures.mjs', 'home-host-fixture.mjs'].map(file => 'v2/test/' + file)])
    write(path, '{}');
  write('v2/release/mac-arm64/Wick V2.app/Contents/Resources/app.asar', 'abc');
  const guest = `
    import { existsSync, writeFileSync } from 'node:fs';
    import { relative, join } from 'node:path';
    const packaged = process.argv.includes('--packaged');
    if (['.env', 'v2/scripts/untracked.mjs', 'v2/test/private', packaged ? 'v2/dist' : 'v2/release']
      .some(existsSync) || !existsSync('v2/main/tracked.ts') || !existsSync('v2/core/markdown.ts') || !existsSync('v2/core/dictation.ts') ||
          !existsSync('v2/core/voice-shortcut.ts') || !existsSync('v2/main/voice-combo.ts') ||
          !existsSync('v2/main/voice-scenes.ts') || !existsSync('v2/pi/voice-windows.ts')) throw Error('wrong inputs');
    writeFileSync(join(process.argv.at(-1), 'shot.png'), 'shot');
    const data = { script: relative('.', process.argv[1]), packaged };
    if (!packaged) data.shots = ['/Volumes/My Shared Files/WickResults/shot.png'];
    console.log(JSON.stringify(data));
    console.error('guest log');
    process.exitCode = packaged ? 7 : 0;
  `;
  write('v2/smoke.mjs', guest);
  write('v2/scripts/home-journey.mjs', guest);
  write('v2/scripts/voice-journey.mjs', guest);
  execFileSync('git', ['init', '-q'], options);
  execFileSync('git', ['add', 'v2/main', 'v2/scripts'], options);
  write('v2/main/voice-combo.ts', '{}');
  for (const path of ['.env', 'v2/scripts/untracked.mjs', 'v2/test/private']) write(path);
  return f;
}

test('只读输入与独立输出，重试启动，保留 guest 的失败证据和状态码', t => {
  const { run, read, cwd } = project(t);
  const result = run('home', 'run 1');
  assert.equal(result.status, 7, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { script: 'v2/scripts/home-journey.mjs', packaged: true });
  assert.equal(read('run 1/stdout.json'), result.stdout);
  assert.match(read('run 1/stderr.log'), /guest log/);
  assert.match(result.stderr, /guest log/);
  assert.equal(read('run 1/exit-code.txt').trim(), '7');
  assert.match(read('run 1/app.asar.sha256'), /^ba7816bf8f01cfea414140de5dae2223/);
  assert.equal(read('run 1/shot.png'), 'shot');
  assert.equal(read('output').trim(), join(cwd, 'run 1'));
  assert.equal(existsSync(read('input').trim()), false);
  assert.match(read('calls'), /^run wick-test --no-graphics --no-audio --no-clipboard --no-usb-accessories --net-host --dir=WickInput:[^:]+:ro /m);
  assert.equal(read('events'), 'started\nstopped\n');
});

test('语音预览只传当前构建，语音打包回归仍使用独立包', t => {
  const { run, read, cwd } = project(t);
  for (const [name, packaged] of [['voice-preview', false], ['voice', true]]) {
    const result = run(name, name);
    assert.equal(result.status, packaged ? 7 : 0, result.stderr);
    const { script, packaged: actual } = JSON.parse(read(name + '/stdout.json'));
    assert.equal(script, 'v2/scripts/voice-journey.mjs');
    assert.equal(actual, packaged);
    assert.equal(existsSync(join(cwd, name, 'app.asar.sha256')), packaged);
  }
});

test('preview 默认使用唯一证据目录和已构建的 dist', t => {
  const { run, read, cwd } = project(t);
  const result = run('preview');
  assert.equal(result.status, 0, result.stderr);
  const [dir] = readdirSync(join(cwd, 'work/verify-evidence'));
  assert.match(dir, /^tart-/);
  const shot = join(cwd, 'work/verify-evidence', dir, 'shot.png');
  assert.deepEqual(JSON.parse(result.stdout), { script: 'v2/smoke.mjs', packaged: false, shots: [shot] });
  assert.deepEqual(JSON.parse(read('work/verify-evidence/' + dir + '/stdout.json')), JSON.parse(result.stdout));
  assert.equal(read('work/verify-evidence/' + dir + '/shot.png'), 'shot');
});

test('预检后 VM 被占用，run 失败时不按名字停机或执行测试', t => {
  const { run, write, read } = project(t);
  write('busy');
  const result = run('packaged');
  assert.equal(result.status, 1);
  assert.match(result.stderr, /VM already running/);
  assert.doesNotMatch(read('calls'), /^stop |^node /m);
});

test('不同工作区共用队列，取消时仅释放自己的进程、输入和锁', async t => {
  const { options, read, write, cwd, run } = project(t);
  write('hold');
  const start = (dir = cwd) => {
    const child = execFile(process.execPath, [runner, 'preview'], { ...options, cwd: dir });
    const done = new Promise(resolve => child.once('exit', resolve));
    t.after(() => child.kill());
    return { child, done };
  };
  const first = start();
  for (let i = 0; i < 240 && !existsSync(join(cwd, 'input')); i++) await delay(25);
  assert.ok(existsSync(join(cwd, 'input')));
  const second = start(join(cwd, 'v2'));
  await delay(180);
  second.child.kill('SIGTERM');
  assert.equal(await second.done, 143);
  assert.equal(read('events'), 'started\n');
  assert.equal(read('calls').match(/^get /gm).length, 1);
  first.child.kill('SIGINT');
  assert.equal(await first.done, 130);
  assert.equal(read('events'), 'started\nstopped\n');
  assert.equal(existsSync(read('input').trim()), false);
  rmSync(join(cwd, 'hold'));
  assert.equal(run('preview').status, 0);
});


test('传输提前结束时不能把空结果当成验证通过', t => {
  const { write, run, read } = project(t);
  write('empty');
  const result = run('preview');
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /exit-code.txt/);
  assert.equal(read('events'), 'started\nstopped\n');
});
