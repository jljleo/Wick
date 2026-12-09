import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmod, mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { Writable } from 'node:stream';
import { createStructuredLogger } from '../src/core/logging.ts';

test('结构化日志携带服务与事件，并脱敏凭证和用户文本', async () => {
  let output = '';
  const destination = new Writable({
    write(chunk, _encoding, callback) {
      output += String(chunk);
      callback();
    },
  });
  const logger = createStructuredLogger({ service: 'main', destination, level: 'info' });

  logger.child({ requestId: 'request-1', taskId: 'task-1' }).info('ipc.start', {
    channel: 'tasks:send',
    apiKey: 'secret-key',
    nested: { token: 'secret-token', deeper: { secret: 'deep-secret', list: [{ authorization: 'Bearer abc' }] } },
    text: '用户私有消息',
    code: 'GOALLEAD_409',
    url: 'https://auth.example/authorize?code=secret',
    message: 'request failed with Bearer tok123 and ?access_token=abc123',
    error: new Error('upstream sk-1234567890abcdef failed'),
    note: 'safe',
  });
  await new Promise(resolve => setImmediate(resolve));

  const line = JSON.parse(output.trim());
  assert.equal(line.service, 'main');
  assert.equal(line.event, 'ipc.start');
  assert.equal(line.requestId, 'request-1');
  assert.equal(line.taskId, 'task-1');
  assert.equal(line.channel, 'tasks:send');
  assert.equal(line.apiKey, '[REDACTED]');
  assert.equal(line.nested.token, '[REDACTED]');
  assert.equal(line.nested.deeper.secret, '[REDACTED]');
  assert.equal(line.nested.deeper.list[0].authorization, '[REDACTED]');
  assert.equal(line.text, '[REDACTED]');
  assert.equal(line.code, 'GOALLEAD_409');
  assert.equal(line.url, '[REDACTED]');
  assert.ok(!line.message.includes('tok123') && !line.message.includes('abc123'));
  assert.ok(!JSON.stringify(line.error).includes('sk-1234567890abcdef'));
  assert.equal(line.note, 'safe');
});

test('S02-13：文件日志以 0600 权限创建并脱敏深层错误内容', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'walla-log-'));
  const file = join(dir, 'nested', 'app.log');
  try {
    const logger = createStructuredLogger({ service: 'main', destination: file, level: 'info' });
    logger.error('auth.fail', { message: 'token=xyz999 failed', nested: { deep: { apiKey: 'secret' } } });
    await logger.flush();
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    const content = await readFile(file, 'utf8');
    assert.ok(!content.includes('xyz999'));
    assert.ok(!content.includes('secret'));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('④：已存在的 0644 日志在重新打开后收紧到 0600', async () => {
  const root = await mkdtemp(join(tmpdir(), 'goallead-log-mode-'));
  try {
    const file = join(root, 'nested', 'app.log');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, 'legacy entry\n', { mode: 0o644 });
    await chmod(file, 0o644);

    const logger = createStructuredLogger({ service: 'goallead', destination: file });
    logger.info('app.start');
    await logger.flush();

    assert.equal((await stat(file)).mode & 0o777, 0o600);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
