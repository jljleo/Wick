import { mkdir, mkdtemp, readFile, rm, symlink, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCodexPort } from '../src/codex/codex-port.ts';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { IslandProjection } from '../src/electron/island-projector.ts';
import { createProactivityHostHarness, waitUntil } from './proactivity-host-harness.ts';

async function fixture(profile?: string, diff = true, dropOnFork = false) {
  let emit!: (event: unknown) => void;
  let drop!: () => void;
  const forks: unknown[] = [];
  const questions: Record<string, unknown>[] = [];
  const paths: string[] = [];
  let n = profile ? 1 : 0;
  const h = await createProactivityHostHarness(() => ({
    async probeEnvironment() { return { version: '0.179.0', loggedIn: true, desktopInstalled: true }; },
    async inspectProjectReadOnly(path: string) {
      paths.push(path);
      return diff ? { changedFiles: ['login.css'], interfaceUnchanged: true } : null;
    },
    connect(event, disconnected) {
      drop = disconnected;
      emit = event;
      return {
        async startSession() { return { thread: { id: 'parent' } }; },
        async sendTurn(params) {
          if (params.expectedTurnId) {
            if (JSON.stringify(params).includes('排队')) throw Object.assign(new Error(), { code: -32601 });
            return { turnId: params.expectedTurnId };
          }
          return { turn: { id: 'run'+ ++n } };
        },
        async request(method, params) {
          if (method === 'thread/fork') {
            forks.push(params);
            if (dropOnFork) drop();
            return { thread: { id: 'thread' } };
          }
          if (method === 'turn/start') {
            questions.push(params);
            return { turn: { id: 'answer' } };
          }
          return { thread: { id: 'parent', turns: [] } };
        },
        rejectRequest() {}, respondApproval() {}, async close() {},
      };
    },
  }), profile);
  if (!profile) await h.value('externalAgentsUpdateSettings', { codex: { enabled: true, consentAcceptedAt: new Date().toISOString() } });
  const sessions = h.hostApp.app.externalSessions;
  const session = async () => (await sessions.list())[0]!;
  const complete = async (id: string, text = '未改接口') => {
    emit({ method: 'turn/completed', params: { threadId: id === 'answer' ? 'thread' : 'parent', turn: { id, status: 'completed',
      items: [{ type: 'agentMessage', text, phase: 'final_answer' }] } } });
    await waitUntil(async () => (await session()).dispatches.some(d =>
      d.externalTurnId === id && d.receiptState === 'completed'), '目标轮次结束');
  };
  return { ...h, forks, lateAnswer: () => emit({ method: 'turn/completed', params: { threadId: 'thread', turn: {
      id: 'answer', status: 'completed', items: [{ type: 'agentMessage', text: '迟到' }],
    } } }), drop: () => drop(), connected: () => !!emit, questions, paths, sessions, session, complete,
    item: (item: unknown) => emit({ method: 'item/completed', params: { threadId: 'parent', turnId: 'run1', item } }),
    deliveries: async () => (await h.value('getCompanionState') as { projection: IslandProjection }).projection.groupedQueue.deliveries,
  };
}
const input = (userRawText: string) => ({ dispatchId: randomUUID(), homeRunId: randomUUID(), projectPath: '/demo', title: '登录', userRawText });

test('按目标轮核对命令、接口与生效补充，追问仅一次且回答不升级成事实', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('修好登录，别改接口'));
  await h.sessions.supplement({ ...input('确认移动端表现'), externalSessionId });
  h.item({ type: 'commandExecution', command: 'npm test', status: 'completed', exitCode: 0 });
  await h.complete('run1');
  assert.deepEqual(h.forks, [{ threadId: 'parent', lastTurnId: 'run1', ephemeral: true, excludeTurns: true, sandbox: 'read-only', approvalPolicy: 'never' }]);
  assert.deepEqual(await h.deliveries(), []);
  assert.equal((await h.session()).lastNotifiedTurnId, null);
  await h.sessions.acknowledge(externalSessionId, 'run1');
  await h.complete('answer', '移动端已验证');
  assert.equal((await h.deliveries()).length, 1);
  await h.complete('run1');
  const s = await h.session();
  assert.equal(s.lastVerifiedTurnId, 'run1');
  assert.deepEqual(h.paths, ['/demo']);
  assert.equal(h.questions.length, 1);
  assert.partialDeepStrictEqual(h.questions[0], { threadId: 'thread', approvalPolicy: 'never',
    sandboxPolicy: { type: 'readOnly', networkAccess: false } });
  assert.match(JSON.stringify(h.questions), /禁止.*命令/);
  const v = s.dispatches[0]!.verification!;
  assert.match(v.verifiedItems.join(), /测试通过.*npm test/);
  assert.match(v.verifiedItems.join(), /接口未改动.*git diff/);
  assert.match(v.unverifiedGaps.join(), /移动端验证记录/);
  assert.ok(v.reportedItems.includes('移动端已验证'));
  assert.equal(s.dispatches.filter(d => d.kind === 'evidence_followup').length, 1);
});

test('无差异证据不采信自报，已读跨重启不复活，下一轮独立提醒', async t => {
  const h = await fixture(undefined, false);
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('别改接口'));
  await h.complete('run1');
  await h.complete('answer');
  await h.complete('run1');
  const s = await h.session();
  assert.equal(s.lastNotifiedTurnId, 'run1');
  assert.deepEqual(s.dispatches[0]!.verification!.verifiedItems, []);
  assert.equal((await h.deliveries()).length, 1);
  const ack = { externalSessionId, turnId: 'run1' };
  assert.partialDeepStrictEqual(await h.call('externalSessionsAck', { ...ack, extra: true }), { ok: false });
  await h.value('externalSessionsAck', ack);
  assert.deepEqual(await h.deliveries(), []);
  await h.hostApp.shutdown();
  const r = await fixture(h.profile);
  t.after(r.cleanup);
  await waitUntil(() => r.connected(), "恢复连接");
  await r.complete('run1');
  assert.deepEqual(await r.deliveries(), []);
  assert.equal(r.questions.length, 0);
  assert.equal((await r.session()).dispatches.filter(d => d.kind === 'evidence_followup').length, 1);
  await r.sessions.supplement({ ...input('继续'), externalSessionId });
  await r.complete('run2');
  await r.complete('answer');
  await r.value('externalSessionsAck', ack);
  assert.equal((await r.session()).lastNotifiedTurnId, 'run2');
  assert.equal((await r.deliveries()).length, 1);
});

test('排队限制不进入本轮，Main 状态带回快照和下一轮提示', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('检查登录'));
  await h.sessions.supplement({ ...input('排队：不要改接口'), externalSessionId });
  await h.complete('run1');
  assert.deepEqual(h.paths, []);
  assert.deepEqual(h.questions, []);
  const lead = h.hostApp.app.lead!;
  lead.ensureHome();
  h.setRunHandler(async req => ({ text: JSON.stringify(await req.onPeerAction({ kind: 'external_session', externalAction: 'status', externalSessionId })) }));
  const result = await lead.sendHomeMessage({ text: '修好了吗' });
  assert.match(result.run.result!, /pendingNextTurnSupplements.*排队/);
  assert.match(result.run.result!, /reportedItems.*未改接口/);
});

test('真实只读端口拒绝越界和重定向，禁止可选写锁、外部 diff 与 fsmonitor', { skip: process.platform !== 'darwin' }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'wick-inspect-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (...args: string[]) => execFileSync('/usr/bin/git', args, { cwd: root });
  git('init', '-q');
  await writeFile(join(root, 'login.css'), 'a');
  await writeFile(join(root, 'api.ts'), 'a');
  git('add', '.');
  git('-c','user.name=fixture','-c','user.email=test@example.org','commit','-qm','base');
  await writeFile(join(root, 'login.css'), 'changed');
  git('config','diff.external','touch external');
  git('config','core.fsmonitor','touch fsmonitor');
  const index = await readFile(join(root, '.git/index'));
  const { LocalFileCapability } = await import('../src/local/local-file-capability.ts');
  const { LocalCapabilitiesPreferences } = await import('../src/local/local-preferences.ts');
  const dataDirectory = await realpath(await mkdtemp(join(tmpdir(), 'wick-grants-')));
  t.after(() => rm(dataDirectory, { recursive: true, force: true }));
  const local = new LocalFileCapability({ dataDirectory, preferences: new LocalCapabilitiesPreferences(dataDirectory) });
  t.after(() => local.shutdown());
  const inspect = createCodexPort(local).inspectProjectReadOnly!;
  await assert.rejects(inspect(root));
  const grant = (await local.addFolderGrant(root)).folderGrants[0]!;
  const artifact = join(dataDirectory, 'artifacts', 'task');
  await mkdir(join(artifact,'.git'), { recursive: true });
  await assert.rejects(inspect(artifact), /授权|范围/);
  await assert.rejects(inspect(join(root,'.env')), /凭据/);
  assert.deepEqual(await inspect(root), { changedFiles: ['login.css'], interfaceUnchanged: true });
  assert.deepEqual(await readFile(join(root, '.git/index')), index);
  for (const name of ['external','fsmonitor']) await assert.rejects(readFile(join(root, name)), { code: 'ENOENT' });
  await symlink('/tmp', join(root, 'escape'));
  await assert.rejects(inspect(root+'/../'+root.split('/').pop()));
  await assert.rejects(inspect(root+'/escape'));
  await writeFile(join(root, 'api.ts'), 'changed');
  assert.equal((await inspect(root))?.interfaceUnchanged, false);
  await writeFile(join(root,'.env'), 'secret');
  await assert.rejects(inspect(root), /凭据/);
  await local.revokeFolderGrant(grant.id);
  await assert.rejects(inspect(root), /授权/);
});

test('协议变更与工作区冲突时拒绝推断，失败命令和自报不等于测试通过，禁止追问时不发', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input('不要修改接口，确认测试通过，禁止追问'));
  h.item({ type: 'fileChange', status: 'completed', changes: [{ path: 'api.ts' }] });
  h.item({ type: 'commandExecution', status: 'completed', command: 'npm test', exitCode: 1 });
  await h.complete('run1', '所有测试通过');
  const v = (await h.session()).dispatches[0]!.verification!;
  assert.match(v.verifiedItems.join(), /api.ts/);
  assert.match(v.verifiedItems.join(), /退出码 1/);
  assert.doesNotMatch(v.verifiedItems.join(), /测试通过|接口未改动/);
  assert.match(v.unverifiedGaps.join(), /接口.*测试/);
  assert.deepEqual(h.questions, []);
});

test('明确移动端测试的成功退出只证明该命令，不能抹去其他原话限制', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input('确认移动端测试，禁止修改数据库'));
  h.item({ type: 'commandExecution', status: 'completed', command: 'npm run test:mobile', exitCode: 0 });
  await h.complete('run1');
  const v = (await h.session()).dispatches[0]!.verification!;
  assert.match(v.verifiedItems.join(), /移动端测试通过.*npm run test:mobile/);
  assert.doesNotMatch(v.unverifiedGaps.join(), /移动端验证记录/);
  assert.match(v.unverifiedGaps.join(), /禁止修改数据库/);
});

test('失败命令仅记录退出状态，凭据不进入核对简报', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input('确认测试'));
  h.item({ type: 'commandExecution', status: 'failed', command: 'npm test --password=demo-secret', exitCode: 2 });
  await h.complete('run1', 'API_KEY=demo-secret');
  const v = (await h.session()).dispatches[0]!.verification!;
  assert.match(v.verifiedItems.join(), /退出码 2/);
  assert.doesNotMatch(JSON.stringify(v), /demo-secret/);
});

test('无关命令不能证明新增登录与桌面端表现', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input('新增登录并验证桌面端表现'));
  h.item({ type: 'commandExecution', command: 'pwd', status: 'completed', exitCode: 0 });
  await h.complete('run1');
  assert.match((await h.session()).dispatches[0]!.verification!.unverifiedGaps.join(), /桌面端.*原始要求/);
});

test('追问断连后保留缺口并只提醒一次，重启不重发', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input('确认移动端'));
  await h.complete('run1');
  assert.deepEqual(await h.deliveries(), []);
  h.drop();
  assert.equal((await h.deliveries()).length, 1);
  await h.hostApp.shutdown();
  const r = await fixture(h.profile);
  t.after(r.cleanup);
  await waitUntil(() => r.connected(), '恢复');
  assert.equal((await r.deliveries()).length, 1);
  assert.deepEqual(r.questions, []);
});

test('创建只读分支时断连也收尾，不向原线程追问', async t => {
  const h = await fixture(undefined, true, true);
  t.after(h.cleanup);
  await h.sessions.start(input('确认移动端'));
  await h.complete('run1');
  assert.equal((await h.deliveries()).length, 1);
  assert.deepEqual(h.questions, []);
});

test('追问超时后仅保留原始证据，迟到回复不再提醒', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('确认移动端'));
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const done = h.complete('run1');
  for (let i = 0; i < 10000 && !h.questions.length; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(h.questions.length, 1);
  t.mock.timers.tick(60001);
  t.mock.timers.reset();
  await done;
  assert.equal((await h.deliveries()).length, 1);
  await h.sessions.acknowledge(externalSessionId, 'run1');
  h.lateAnswer();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal((await h.session()).dispatches.at(-1)?.receiptState, 'failed');
  assert.doesNotMatch(JSON.stringify(await h.session()), /迟到/);
  assert.deepEqual(await h.deliveries(), []);
});
