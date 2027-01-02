import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { cacheModels } from '../pi/accounts.ts';
import { createRuntime } from '../pi/sdk.ts';
import { homeFixture } from './home-host-fixture.mjs';
import { until } from './home-fixtures.mjs';

test('successful steering survives real model changes, a cancelled execution, two compactions and a day boundary', async t => {
  const f = await homeFixture(t);
  const home = f.store.home;
  await f.quit();
  const path = join(f.root, 'pi/connections/openai.json');
  const runtime = await createRuntime(f.root);
  const catalog = cacheModels(runtime.getModels('openai').filter(m => ['gpt-5.4', 'gpt-4.1'].includes(m.id)));
  await runtime.dispose();
  const small = catalog.find(m => m.id === 'gpt-4.1');
  small.contextWindow = 6000;
  small.maxTokens = 1500;
  const entry = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...entry, catalog }));
  t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
  await f.start();
  const summaries = [], generations = [];
  f.service.observe = body => {
    const text = JSON.stringify(body.input);
    if (text.includes('context summarization assistant')) {
      summaries.push(text);
      f.service.text = ['最初讨论选品', 'H1 选蓝色，预算待定', 'H2 原先选蓝色，预算待定', '延续讨论'][summaries.length - 1];
    } else {
      generations.push(text);
      f.service.text = generations.length === 1 ? 'CANDIDATE_红色' : generations.length === 2 ? 'FINAL_蓝色' : '继续回答';
    }
  };
  const ask = async text => {
    const before = f.published.length;
    f.send(text);
    await until(() => !f.app.state().running);
    assert.equal(f.published.length, before + 1, JSON.stringify(f.rows().at(-1)?.error));
  };
  const restart = async () => { await f.quit(); await f.start(); assert.equal(f.store.home, home); };
  f.service.hold = 'inference';
  f.send('我需要选择一款产品。' + '甲'.repeat(2450));
  await until(() => f.service.release);
  f.send('偏好蓝色，预算待定');
  f.service.hold = undefined;
  f.service.release();
  await until(() => f.published.length);
  assert.equal(f.published[0].text, 'FINAL_蓝色');
  t.mock.timers.tick(86_400_000);
  await restart();
  assert.equal(generations.length, 2);
  await ask('跨天继续' + '续'.repeat(1250));
  assert.equal(summaries.length, 0);
  assert.match(generations.at(-1), /CANDIDATE_红色.*偏好蓝色.*FINAL_蓝色/);
  f.service.hold = 'inference';
  f.service.release = undefined;
  f.send('CANCELLED_紫色');
  await until(() => f.service.release);
  await f.models.run(1, { type: 'select', selection: { providerId: 'openai', modelId: 'gpt-4.1' } });
  assert.equal(f.service.calls.at(-1).model, 'gpt-5.4');
  f.app.stop(f.app.state().running);
  f.service.hold = undefined;
  f.service.release();
  await restart();
  await ask('请带上前面讨论的选择。' + '乙'.repeat(1450));
  assert.equal(summaries.length, 2);
  assert.match(summaries[0], /<conversation>.*\[Assistant\]: CANDIDATE_红色/);
  assert.match(summaries[1], /# Conversation.*偏好蓝色.*\[Assistant\]: FINAL_蓝色/);
  assert.match(generations.at(-1), /H1 选蓝色.*跨天继续.*请带上/);
  await restart();
  await ask('核对细节' + '核'.repeat(1250));
  await ask('改为绿色。' + '丙'.repeat(2200));
  assert.equal(summaries.length, 4);
  assert.match(summaries[2], /跨天继续.*<previous-summary>.*H1 选蓝色/);
  assert.match(summaries[3], /# Conversation.*请带上/);
  await restart();
  await ask('还有什么问题？');
  const final = generations.at(-1);
  assert.equal(final.match(/H2/g).length, 1);
  assert.match(final, /H2 原先选蓝色.*延续讨论.*核对细节.*改为绿色.*还有什么问题/);
  assert.doesNotMatch(final, /H1|甲甲甲|乙乙乙|CANDIDATE/);
  assert.match(generations[4], /CANCELLED_紫色.*本轮执行已停止/);
  assert.match(summaries[2], /CANCELLED_紫色.*本轮执行已停止/);
  assert.ok(f.service.calls.slice(4).every(call => call.model === 'gpt-4.1' && call.maxOutput === 1500));
  assert.doesNotMatch(JSON.stringify(f.rows()), /CANDIDATE/);
  assert.equal(f.rows().find(m => m.text === 'CANCELLED_紫色').status, 'stopped');
  const db = new DatabaseSync(join(f.root, 'home.sqlite'), { readOnly: true });
  try {
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM usage_records WHERE kind='handoff'").get().n, summaries.length);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
  } finally { db.close(); }
});
