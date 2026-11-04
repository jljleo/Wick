import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { sessionProcessIds } from '../scripts/browser-processes.ts';

test('进程归属排除外部共享进程，保留本次 runtime 内的崩溃报告器', () => {
  const rows = [
    { pid: 10, parent: 1, command: '/tmp/run/.runtime/agents/demo/browser/profiles/acceptance' },
    { pid: 20, parent: 10, command: '/tmp/run/.runtime/agents/demo/browser/browser' },
    { pid: 30, parent: 20, command: '/Users/x/Library/Application Support/Microsoft/EdgeUpdater/EdgeUpdater --wake-all' },
    { pid: 40, parent: 20, command: '/tmp/run/.runtime/agents/demo/browser/crashpad_handler --database=/tmp' },
    { pid: 45, parent: 20, command: '/Users/x/Library/Application Support/BraveSoftware/crashpad_handler --database=/tmp' },
    { pid: 50, parent: 1, command: '/usr/bin/unrelated' },
    { pid: 60, parent: 50, command: '/usr/bin/also-unrelated' },
  ];
  assert.deepEqual(sessionProcessIds(rows, '/tmp/run/.runtime', 99).sort((a, b) => a - b), [10, 20, 40, 99]);
});

test('人工验收演示保留真实截图、会话继续证据和待人工验收状态', { timeout: 120_000 }, async () => {
  const { stdout } = await promisify(execFile)(process.execPath, ['scripts/browser-acceptance.ts', '--auto'], {
    cwd: process.cwd(), timeout: 110_000,
  });
  const directory = /^ARTIFACTS=(.+)$/m.exec(stdout)?.[1];
  assert.ok(directory);
  assert.ok(directory.startsWith(join(process.cwd(), 'work', 'browser-acceptance', 'run-')));
  try {
    const report = await readFile(join(directory, 'report.md'), 'utf8');
    assert.match(report, /人工验收：待验收/);
    assert.match(report, /自动自检：通过/);
    assert.match(report, /changed/);
    assert.match(report, /continued/);
    assert.match(report, /cancelled/);
    assert.match(report, /unavailable/);
    assert.match(report, /所有记录的测试 PID 已退出/);
    for (const image of ['01-input.png', '02-continue.png', '03-resume.png']) {
      assert.equal((await readFile(join(directory, image))).subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
    }
    await assert.rejects(stat(join(directory, '.runtime')), { code: 'ENOENT' });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
