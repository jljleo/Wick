import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkProcessProfile, parseProcessTable } from '../scripts/profile-preflight.mjs';

test('profile preflight accepts every Electron helper using the isolated profile', () => {
  const rows = parseProcessTable([
    '100 1 /tmp/Wick.app/Contents/MacOS/Wick',
    '101 100 /tmp/Wick.app/Contents/Frameworks/Wick Helper.app/Contents/MacOS/Wick Helper --type=gpu-process --user-data-dir=/tmp/profile',
    '102 100 /tmp/Wick.app/Contents/Frameworks/Wick Helper.app/Contents/MacOS/Wick Helper --type=utility --user-data-dir=/tmp/profile',
    '103 100 /tmp/Wick.app/Contents/Resources/native/wick-helper',
  ].join('\n'));

  const report = checkProcessProfile({
    rows,
    rootPid: 100,
    appBundle: '/tmp/Wick.app',
    userData: '/tmp/profile',
    forbiddenProfiles: ['/Users/wangli/Library/Application Support/Wick'],
  });

  assert.equal(report.ok, true);
  assert.deepEqual(report.userDataDirs, ['/tmp/profile']);
  assert.deepEqual(report.violations, []);
});

test('profile preflight rejects a helper that falls back to the host Wick profile', () => {
  const rows = parseProcessTable([
    '100 1 /tmp/Wick.app/Contents/MacOS/Wick',
    '101 100 /tmp/Wick.app/Contents/Frameworks/Wick Helper.app/Contents/MacOS/Wick Helper --type=gpu-process --user-data-dir=/Users/wangli/Library/Application Support/Wick',
  ].join('\n'));

  const report = checkProcessProfile({
    rows,
    rootPid: 100,
    appBundle: '/tmp/Wick.app',
    userData: '/tmp/profile',
    forbiddenProfiles: ['/Users/wangli/Library/Application Support/Wick'],
  });

  assert.equal(report.ok, false);
  assert.match(report.violations[0], /未使用隔离 profile|host profile/i);
});

test('profile preflight rejects when 0 Electron helper child processes are present and handles cyclic pids', () => {
  const rows = parseProcessTable([
    '100 100 /tmp/Wick.app/Contents/MacOS/Wick',
  ].join('\n'));
  const report = checkProcessProfile({
    rows,
    rootPid: 100,
    appBundle: '/tmp/Wick.app',
    userData: '/tmp/profile',
  });
  assert.equal(report.ok, false);
  assert.match(report.violations.join('\n'), /Electron 子进程/);
});

test('profile preflight parses --user-data-dir followed by single-dash flags cleanly', () => {
  const rows = parseProcessTable([
    '100 1 /tmp/Wick.app/Contents/MacOS/Wick',
    '101 100 /tmp/Wick.app/Contents/Frameworks/Wick Helper.app/Contents/MacOS/Wick Helper --type=renderer --user-data-dir=/tmp/profile -psn_0_1234',
  ].join('\n'));
  const report = checkProcessProfile({
    rows,
    rootPid: 100,
    appBundle: '/tmp/Wick.app',
    userData: '/tmp/profile',
  });
  assert.equal(report.ok, true, JSON.stringify(report));
  assert.deepEqual(report.userDataDirs, ['/tmp/profile']);
});

test('acceptance-preflight fails closed when target Wick.app is not running', () => {
  const root = mkdtempSync(join(tmpdir(), 'wick-preflight-test-'));
  try {
    const appBundle = join(root, 'FakeWick.app');
    const profile = join(root, 'profile');
    mkdirSync(join(appBundle, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(appBundle, 'Contents', 'MacOS', 'FakeWick'), '');
    mkdirSync(join(profile, 'data'), { recursive: true });
    let stdout = '';
    let exitCode = 0;
    try {
      stdout = execFileSync(process.execPath, [
        join(process.cwd(), 'scripts/acceptance-preflight.mjs'),
        '--profile', profile,
        '--app', appBundle,
      ], { encoding: 'utf8' });
    } catch (error) {
      exitCode = error.status ?? 1;
      stdout = error.stdout?.toString?.() ?? '';
    }
    assert.notEqual(exitCode, 0, '目标应用未运行时不得假通过');
    const report = JSON.parse(stdout);
    assert.equal(report.ok, false);
    assert.equal(report.running, false);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('acceptance-preflight rejects non-integer and non-positive --pid values', () => {
  const root = mkdtempSync(join(tmpdir(), 'wick-preflight-pid-'));
  try {
    const appBundle = join(root, 'FakeWick.app');
    const profile = join(root, 'profile');
    mkdirSync(join(appBundle, 'Contents', 'MacOS'), { recursive: true });
    writeFileSync(join(appBundle, 'Contents', 'MacOS', 'FakeWick'), '');
    mkdirSync(join(profile, 'data'), { recursive: true });
    for (const pid of ['abc', '0', '-5']) {
      let stdout = '';
      let exitCode = 0;
      try {
        stdout = execFileSync(process.execPath, [
          join(process.cwd(), 'scripts/acceptance-preflight.mjs'),
          '--profile', profile,
          '--app', appBundle,
          `--pid=${pid}`,
        ], { encoding: 'utf8' });
      } catch (error) {
        exitCode = error.status ?? 1;
        stdout = error.stdout?.toString?.() ?? '';
      }
      assert.notEqual(exitCode, 0, `--pid=${pid} 必须导致预检失败`);
      const report = JSON.parse(stdout);
      assert.equal(report.ok, false);
      assert.match(report.violations.join('\n'), /--pid/, `--pid=${pid} 必须报告无效 PID 违规`);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
