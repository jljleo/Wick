import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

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
