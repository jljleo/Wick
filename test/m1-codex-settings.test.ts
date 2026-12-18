import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createProactivityHostHarness, waitUntil } from './proactivity-host-harness.ts';

const environment = { version: '0.178.0', loggedIn: false, desktopInstalled: true };
const consentAcceptedAt = new Date().toISOString();
const enabled = { codex: { enabled: true, consentAcceptedAt }, developerToolOrder: ['codex', 'wick'] };

test('连接默认关闭，严格校验、受限落盘、撤销停止探测，损坏文件保留', async t => {
  let probes = 0;
  const h = await createProactivityHostHarness(() => ({
    async probeEnvironment() { probes++; return environment; },
  }));
  t.after(h.cleanup);
  const file = join(h.profile, 'data/external-agents.json');
  const update = 'externalAgentsUpdateSettings';
  assert.deepEqual(await h.value('externalAgentsGetState'), {
    codex: { enabled: false, consentAcceptedAt: null }, developerToolOrder: ['wick', 'codex'], environment: null,
  });
  assert.equal(probes, 0);
  for (const input of [{ ...enabled, key: 'x' }, { codex: { enabled: true } },
    { codex: { enabled: true, consentAcceptedAt, token: 'x' } }, { confirmedProjectPaths: ['/'] },
    ...[[], ['wick','wick'], ['codex'], ['other','wick']].map(developerToolOrder => ({ developerToolOrder }))]) {
    assert.partialDeepStrictEqual(await h.call(update, input), { ok: false, error: { code: 'WICK_400' } });
  }
  assert.deepEqual(await h.value(update, enabled), { ...enabled, environment });
  assert.equal((await stat(file)).mode & 0o777, 0o600);
  assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { ...enabled, confirmedProjectPaths: [] });
  await h.value(update, { codex: { enabled: false } });
  assert.partialDeepStrictEqual(await h.value('externalAgentsGetState'), { codex: { enabled: false, consentAcceptedAt } });
  assert.equal(probes, 1);
  await writeFile(file, '{');
  for (const response of [await h.call(update, enabled), await h.call('externalAgentsGetState')]) {
    assert.ok(!response.ok && response.error);
    assert.match(response.error.message, /开发工具设置/);
  }
  assert.equal(await readFile(file, 'utf8'), '{');
});

test('Main 新开发交办按顺位回退，点名不可用或撤销时不改派，已创建任务保留', async t => {
  let probes = 0;
  let loggedIn = false;
  const h = await createProactivityHostHarness(() => ({
    async probeEnvironment() { probes++; return { ...environment, loggedIn }; },
  }));
  t.after(h.cleanup);
  const lead = h.hostApp.app.lead!;
  lead.ensureHome();
  const receipts: unknown[] = [];
  h.setRunHandler(async request => {
    if (request.text.includes('交办测试')) {
      const dispatch = (developerTool?: 'auto' | 'codex') => request.onPeerAction({
        kind: 'dispatch_tasks', ...(developerTool ? { developerTool } : {}),
        tasks: [{ title: '后台任务', prompt: '执行' }],
      });
      receipts.push(await dispatch());
      await h.value('externalAgentsUpdateSettings', enabled);
      receipts.push(await dispatch('auto'), await dispatch('codex'));
      loggedIn = true;
      receipts.push(await dispatch('auto'));
      await h.value('externalAgentsUpdateSettings', { developerToolOrder: ['wick', 'codex'] });
      const before = probes;
      receipts.push(await dispatch('auto'));
      assert.equal(probes, before, '首选 Wick 时不调用外部 CLI');
      await h.value('externalAgentsUpdateSettings', { codex: { enabled: false } });
      receipts.push(await dispatch('codex'));
    }
    return { text: '完成' };
  });
  await lead.sendHomeMessage({ text: '交办测试' });
  await waitUntil(() => receipts.length === 6, '取得交办回执');
  assert.partialDeepStrictEqual(receipts[1], { notice: '首选 Codex 当前不可用，已按顺位改由 Wick 内置处理' });
  assert.match(JSON.stringify(receipts[2]), /未登录.*Wick 内置/);
  assert.partialDeepStrictEqual(receipts[3], { kind: 'developer_route', selected: 'codex' });
  assert.match(JSON.stringify(receipts[5]), /未连接/);
  assert.equal(lead.workspace().tasks.length, 3);
  for (const i of [0, 1, 4]) {
    const receipt = receipts[i] as { tasks: { taskId: string }[] };
    assert.equal(lead.getTask(receipt.tasks[0]!.taskId).task.title, '后台任务');
  }
});

test('撤销不等待旧探测，迟到的可用结果不能恢复连接', async t => {
  const started = Promise.withResolvers<void>();
  const pending = Promise.withResolvers<typeof environment>();
  const h = await createProactivityHostHarness(() => ({
    probeEnvironment() { started.resolve(); return pending.promise; },
  }));
  t.after(h.cleanup);
  const enabling = h.value('externalAgentsUpdateSettings', enabled);
  await started.promise;
  const revoked = await h.value('externalAgentsUpdateSettings', { codex: { enabled: false } });
  pending.resolve({ ...environment, loggedIn: true });
  assert.partialDeepStrictEqual(revoked, { codex: { enabled: false }, environment: null });
  assert.deepEqual(await enabling, revoked);
});
