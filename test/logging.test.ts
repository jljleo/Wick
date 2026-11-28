import { test } from 'node:test';
import assert from 'node:assert/strict';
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
    nested: { token: 'secret-token' },
    text: '用户私有消息',
    code: 'GOALLEAD_409',
    url: 'https://auth.example/authorize?code=secret',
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
  assert.equal(line.text, '[REDACTED]');
  assert.equal(line.code, 'GOALLEAD_409');
  assert.equal(line.url, '[REDACTED]');
  assert.equal(line.note, 'safe');
});
