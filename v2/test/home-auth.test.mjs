import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { cacheModels } from '../pi/accounts.ts';
import { createRuntime } from '../pi/sdk.ts';
import { homeFixture } from './home-host-fixture.mjs';
import { until } from './home-fixtures.mjs';

async function expired(t) {
  const f = await homeFixture(t);
  await f.quit();
  const path = join(f.root, 'pi/connections/openai.json');
  const runtime = await createRuntime(f.root);
  const catalog = cacheModels(runtime.getModels('openai').filter(m => m.id === 'gpt-5.4'));
  await runtime.dispose();
  const credential = { type: 'oauth', access: 'fixture-access', refresh: 'fixture-refresh', expires: 1, clientId: 'fixture-client' };
  await writeFile(path, JSON.stringify({ version: randomUUID(), catalog, credential }));
  await f.start();
  f.service.hold = 'token';
  f.send('过期授权测试');
  await until(() => f.service.release);
  assert.equal(f.service.calls.at(-1).rotation, true);
  f.service.hold = undefined;
  return { f, stored: async () => JSON.parse(await readFile(path, 'utf8')) };
}

for (const operation of ['stop', 'disconnect', 'replace', 'proceed']) {
  test('Home on actual Pi refresh: ' + operation + ' during renewal', async t => {
    const { f, stored } = await expired(t);
    const run = cmd => f.models.run(1, cmd);
    const runId = f.app.state().running;
    let complete;
    if (operation === 'stop') f.app.stop(runId);
    if (operation === 'disconnect') complete = run({ type: 'disconnect', providerId: 'openai', confirm: true });
    if (operation === 'replace') {
      await run({ type: 'start', method: 'api_key', providerId: 'openai' });
      await until(() => f.models.snapshot().auth?.step.kind === 'secret');
      const { operationId, step } = f.models.snapshot().auth;
      await run({ type: 'answer', providerId: 'openai', operationId, stepId: step.id, value: f.service.key });
      await new Promise(resolve => setImmediate(resolve));
      complete = until(() => !f.models.snapshot().auth && !f.models.snapshot().refreshing.length);
    }
    f.service.release();
    await complete;
    await until(() => !f.app.state().running);
    await f.app.ready();
    assert.equal(f.service.count('inference'), Number(operation === 'proceed'));
    assert.equal(f.published.length, Number(operation === 'proceed'));
    assert.equal(f.app.state().blocked, null);
    if (operation !== 'proceed') {
      assert.equal(f.rows()[0].status, operation === 'stop' ? 'stopped' : 'failed');
    } else {
      assert.equal(f.service.calls.at(-1).authMatched, true);
      assert.equal(f.service.calls.at(-1).maxOutput, undefined);
    }
    assert.deepEqual(await f.app.shutdown(), { storageFailure: false });
    assert.deepEqual(await f.models.shutdown(), { storageFailure: false });
    const saved = await stored();
    if (operation === 'disconnect') assert.equal(saved, null);
    else if (operation === 'replace') assert.deepEqual(saved.credential, { type: 'api_key', key: f.service.key });
    else assert.equal(saved.credential.access, f.service.expected);
    await f.start();
    assert.equal(f.models.snapshot().status, operation === 'disconnect' ? 'setup' : 'ready');
    assert.equal(f.service.count('token'), 1);
    assert.equal(f.service.count('inference'), Number(operation === 'proceed'));
    assert.equal(f.app.state().blocked, null);
  });
}

test('ChatGPT without a wire cap cannot publish a response that exceeds the reserved output', async t => {
  const { f } = await expired(t);
  f.service.usage = { input_tokens: 42, output_tokens: 4097, total_tokens: 4139 };
  f.service.release();
  await until(() => !f.app.state().running);
  assert.equal(f.service.calls.at(-1).maxOutput, undefined);
  assert.equal(f.rows()[0].status, 'failed');
  assert.equal(f.rows()[0].error, 'truncated');
  assert.equal(f.published.length, 0);
  assert.equal(f.service.count('inference'), 1);
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(join(f.root, 'home.sqlite'), { readOnly: true });
  try {
    const rows = db.prepare('SELECT usage FROM usage_records').all();
    assert.equal(rows.length, 1);
    assert.equal(JSON.parse(rows[0].usage).output, 4097);
  } finally { db.close(); }
});

test('ChatGPT output with only a final item and no usage is also subject to the local cap', async t => {
  const { f } = await expired(t);
  f.service.fault.inference = 'done-without-delta';
  f.service.text = '长'.repeat(4097);
  f.service.release();
  await until(() => !f.app.state().running);
  assert.equal(f.rows()[0].error, 'truncated');
  assert.equal(f.service.count('inference'), 1);
  assert.equal(f.published.length, 0);
});

test('ChatGPT uses the standard prompt and Wick cancels an over-budget stream without a terminal event', async t => {
  const { f } = await expired(t);
  f.service.fault.inference = 'unfinished-long-stream';
  f.service.text = '长'.repeat(4097);
  f.service.release();
  await until(() => !f.app.state().running);
  assert.equal(f.service.calls.at(-1).cancelled, true);
  assert.equal(f.service.calls.at(-1).drained, undefined);
  assert.equal(f.service.calls.at(-1).maxOutput, undefined);
  assert.doesNotMatch(JSON.stringify(f.payloads[0]), /输出预算/);
  assert.equal(f.rows()[0].error, 'truncated');
  assert.equal(f.service.count('inference'), 1);
  assert.equal(f.published.length, 0);
});
