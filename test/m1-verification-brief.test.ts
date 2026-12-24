import { mkdir, mkdtemp, readFile, rm, symlink, writeFile, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createCodexPort } from '../src/codex/codex-port.ts';
import { externalReply, type ExternalResult } from '../src/pi/external-reply.ts';
import { peerResultSchema } from '../src/core/agent-contract.ts';
import { collectEvidence, verifyTurn } from '../src/codex/codex-verifier.ts';

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import type { IslandProjection } from '../src/electron/island-projector.ts';
import { createHostHarness, waitUntil } from './host-harness.ts';

async function fixture(profile?: string, diff = true, dropOnFork = false) {
  let emit!: (event: unknown) => void;
  let drop!: () => void;
  const forks: unknown[] = [];
  const questions: Record<string, unknown>[] = [];
  const paths: string[] = [];
  let n = profile ? 1 : 0;
  const h = await createHostHarness(() => ({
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
  return { ...h, forks, fail: (id: string, status: 'failed' | 'interrupted') =>
    emit({ method: 'turn/completed', params: { threadId: 'parent', turn: { id, status } } }),
    lateAnswer: () => emit({ method: 'turn/completed', params: { threadId: 'thread', turn: {
      id: 'answer', status: 'completed', items: [{ type: 'agentMessage', text: '迟到' }],
    } } }), drop: () => drop(), connected: () => !!emit, questions, paths, sessions, session, complete,
    item: (item: unknown) => emit({ method: 'item/completed', params: { threadId: 'parent', turnId: 'run1', item } }),
    deliveries: async () => (await h.value('getCompanionState') as { projection: IslandProjection }).projection.groupedQueue.deliveries,
  };
}
const input = (userRawText: string) => ({ dispatchId: randomUUID(), homeRunId: randomUUID(), projectPath: '/demo', title: '登录', userRawText });

const command = (command: string, exitCode = 0, id?: string) => ({ type: 'commandExecution', status: 'completed', command, exitCode, id });
const change = { type: 'fileChange', status: 'completed', changes: [{ path: 'page.ts' }] };
const verify = (requirements: string[], items: unknown[] = []) => verifyTurn(
  { async probeEnvironment() { throw new Error(); } }, '/demo', items, requirements.map((userRawText, i) => ({
    ...input(userRawText), externalSessionId: 'session', kind: i ? 'supplement' : 'initial',
    createdAt: '', externalTurnId: 'run1', deliveryMode: i ? 'appended_current_turn' : 'started', receiptState: 'running',
  })), 'run1');

test('最后一次测试、后续变更和协议重播决定证据是否有效，不用文字去重', async () => {
  const failed = command('npm test', 1);
  const passed = command('npm test', 0, 'ok');
  for (const items of [[failed, passed, failed], [passed, change], [passed, failed, passed]]) {
    const v = await verify(['确认测试'], items);
    assert.doesNotMatch(v.verifiedItems.join(), /测试通过/);
    assert.match(v.unverifiedGaps.join(), /测试通过记录/);
  }
  const repeated = collectEvidence([failed, passed, failed, passed]);
  assert.equal(repeated.verifiedItems.length, 3);
  assert.match(repeated.verifiedItems.at(-1)!, /退出码 1/);
  const v = await verify(['请确认测试通过。'], [failed, passed, change, command('npm test', 0, 'rerun')]);
  assert.deepEqual(v.unverifiedGaps, []);
  assert.equal(v.verifiedItems.filter(f => f.startsWith('测试通过')).length, 1);
});

test('专项测试只证明各自范围，不能覆盖常规测试、失败命令或用户尚未验收的功能', async () => {
  const mobile = command('npm run test:mobile');
  const unit = command('npm run test:unit');
  const specific = await verify(['确认单元测试'], [unit]);
  assert.deepEqual(specific.unverifiedGaps, []);
  assert.match(specific.verifiedItems.join(), /单元测试通过/);
  for (const only of [unit, mobile]) {
    assert.match((await verify(['确认测试'], [only])).unverifiedGaps.join(), /测试通过记录/);
  }
  assert.match((await verify(['确认单元测试'], [unit, command('npm run test:unit', 1)])).unverifiedGaps.join(), /单元测试通过记录/);
  const custom = await verify(['确认移动端测试'], [mobile, command('npm test')]);
  assert.deepEqual(custom.unverifiedGaps, ['原始要求是否达成']);
  assert.match(custom.verifiedItems[0]!, /^命令记录.*test:mobile/);
  assert.match((await verify(['修好登录按钮并确认测试'], [command('npm test')])).unverifiedGaps.join(), /原始要求/);
});

test('回复说明常规测试的范围，旧版专项记录不升级为效果证明', async () => {
  const verification = await verify(['确认登录效果'], [command('npm test')]);
  verification.verifiedItems.push('移动端测试通过（协议）· npm run test:mobile · 退出码 0');
  const answer = externalReply({ kind: 'external_status', notice: '', sessions: [{
    externalSessionId: randomUUID(), title: '登录', projectPath: '/demo', lastVerifiedTurnId: 'run1', verification,
    latestReceipt: { receiptState: 'completed', deliveryMode: 'started' }, lastKnownStatus: 'completed',
  }] }, '移动端测过了吗？')!;
  assert.match(answer, /常规测试通过/);
  assert.match(answer, /实际效果还需验证/);
  assert.doesNotMatch(answer, /移动端测试通过|test:mobile/);
});

test('以最后一次明确要求为准，免测、取消和重新要求验证不混淆', async () => {
  for (const lines of [['不需要验证桌面端，只修复按钮'], ['测试桌面端', '改一下，桌面端这次不用测'], ['不必跑桌面端测试']]) {
    assert.doesNotMatch((await verify(lines)).unverifiedGaps.join(), /桌面端验证记录|测试通过记录/);
  }
  assert.match((await verify(['桌面端不用测', '还是要测试桌面端'])).unverifiedGaps.join(), /桌面端验证/);
  assert.match((await verify(['不要漏掉桌面端测试'])).unverifiedGaps.join(), /桌面端验证/);
});

test('无标点口述不同范围的免测时，只取消对应范围，不抹掉其他必测要求', async () => {
  for (const text of ['跑单元测试不用测试桌面端', '不用测桌面端但要跑单元测试', '跑单元测试桌面端不用测', '桌面端不用测跑单元测试', '不用测桌面端跑单元测试']) {
    const result = await verify([text]);
    assert.match(result.unverifiedGaps.join(), /单元测试通过记录/, text);
    assert.doesNotMatch(result.unverifiedGaps.join(), /桌面端验证记录/, text);
  }
});

for (const status of ['failed', 'interrupted'] as const) {
  test('旧轮未读保留，卡片优先显示新一轮' + status, async t => {
    const h = await fixture();
    t.after(h.cleanup);
    const { externalSessionId } = await h.sessions.start(input('不要改接口'));
    await h.complete('run1');
    await h.sessions.supplement({ ...input('重新确认按钮'), externalSessionId });
    h.fail('run2', status);
    await waitUntil(async () => (await h.session()).lastKnownStatus === status);
    const [card] = await h.deliveries();
    assert.equal(card?.status, status);
    assert.match(card!.title, status === 'failed' ? /失败.*较早/ : /中断.*较早/);
    assert.equal(card!.external?.turnId, 'run1');
    assert.equal(card!.external?.verification.read, false);
    await h.sessions.acknowledge(externalSessionId, 'run1');
    assert.deepEqual(await h.deliveries(), []);
  });

  test('已读简报后新一轮' + status + '，显示执行终态，不能只剩上轮成功简报或提供重投', async t => {
    const h = await fixture();
    t.after(h.cleanup);
    const { externalSessionId } = await h.sessions.start(input('不要改接口'));
    await h.complete('run1');
    await h.sessions.acknowledge(externalSessionId, 'run1');
    assert.equal(h.sessions.deliveries().length, 1);
    await h.sessions.supplement({ ...input('重新确认按钮'), externalSessionId });
    h.fail('run2', status);
    await waitUntil(async () => (await h.session()).lastKnownStatus === status);
    assert.deepEqual(h.sessions.deliveries(), []);
    assert.partialDeepStrictEqual(h.sessions.receipts(), [{ executionFailure: status, userRawText: '重新确认按钮' }]);
  });
}

test('混合指令中的免测或禁追问只管对应操作，不能把修复任务直接标为核对完成', async () => {
  for (const text of ['修复登录按钮不用测试', '修好按钮不要追问', '别再向 Codex 追问并保留接口', '不必跑单元测试但要修好桌面按钮']) {
    const v = await verify([text], [{ type: 'agentMessage', text: '已完成' }]);
    assert.deepEqual(v.verifiedItems, []);
    assert.match(v.unverifiedGaps.join(), /原始要求/, text);
  }
  for (const text of ['不要追问', '请不要再问执行者了', '桌面端这次不用测', '不必跑单元测试']) {
    assert.deepEqual((await verify([text])).unverifiedGaps, [], text);
  }
});

test('只在有接口不变限制时读取授权工作区，追问禁令覆盖口语变体', async t => {
  for (const text of ['解释一下接口的用途，别再向 Codex 追问', '请不要提交，不要再问执行者了', '修好按钮，无需再追问']) {
    const h = await fixture();
    t.after(h.cleanup);
    await h.sessions.start(input(text));
    await h.complete('run1');
    assert.deepEqual(h.paths, []);
    assert.deepEqual(h.questions, []);
    const gaps = (await h.session()).dispatches[0]!.verification!.unverifiedGaps;
    assert.doesNotMatch(gaps.join(), /接口是否保持不变|追问|执行者/);
    if (text.includes('不要提交')) assert.match(gaps.join(), /不要提交/);
  }
});

test('仅核实后端接口约束与测试时，语气词和标点不产生多余的付费追问', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input('请确认测试。不要修改后端接口！'));
  h.item(command('npm test'));
  await h.complete('run1');
  assert.deepEqual(h.paths, ['/demo']);
  assert.deepEqual((await h.session()).dispatches[0]!.verification!.unverifiedGaps, []);
  assert.deepEqual(h.questions, []);
});

test('真实 Codex shell 记录只采信已成功退出的单条测试命令，保留原始命令', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input('确认测试'));
  const command = "/bin/zsh -c 'npm test'";
  for (const exitCode of [1, 0]) h.item({ type: 'commandExecution', command, status: 'completed', exitCode });
  await h.complete('run1');
  const v = (await h.session()).dispatches[0]!.verification!;
  assert.deepEqual(v.verifiedItems, [
    '命令记录（协议）· ' + command + ' · 退出码 1',
    '测试通过（协议）· ' + command + ' · 退出码 0',
  ]);
  assert.deepEqual(v.unverifiedGaps, []);
  assert.deepEqual(h.forks, []);
});

test('只拆一层可信 shell 外壳，不能从命令片段、复合命令或失败状态推断测试通过', () => {
  const fact = (command: string, status = 'completed') =>
    collectEvidence([{ type: 'commandExecution', command, status, exitCode: 0 }]).verifiedItems[0]!;
  assert.match(fact('/bin/bash -lc "npm run test:mobile"'), /^命令记录/);
  assert.match(fact("/bin/sh -c 'node --test'"), /^测试通过/);
  assert.match(fact("/bin/zsh -c 'npm test'", 'failed'), /^命令记录/);
  for (const command of ["/tmp/zsh -c 'npm test'", "/bin/zsh -c 'npm test || true'",
    "/bin/zsh -c 'echo npm test'", "/bin/zsh -c 'npm test' && true", '/bin/zsh -c npm test',
    "/bin/zsh -c 'npm test; echo done'", "/bin/zsh -c 'npm test\""]) {
    assert.match(fact(command), /^命令记录/, command);
  }
});

test('外部原轮已结束但补查未到时，入口和进度问答仅报告正在核对，保留本轮补充归属', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('检查登录页'));
  await h.sessions.supplement({ ...input('不要改接口'), externalSessionId });
  await h.complete('run1', '全部测过了');
  const lead = h.hostApp.app.lead!;
  lead.ensureHome();
  h.setRunHandler(async req => ({ text: JSON.stringify(await req.onPeerAction({
    kind: 'external_session', externalAction: 'status', externalSessionId,
  })) }));
  const answer = await lead.sendHomeMessage({ text: '现在进度如何' });
  const status = peerResultSchema.parse(JSON.parse(answer.run.result!));
  assert.equal(status.kind, 'external_status');
  assert.equal(status.sessions[0]?.verification, undefined);
  assert.equal(status.sessions[0]?.latestReceipt?.receiptState, 'completed');
  assert.equal(status.sessions[0]?.latestReceipt?.deliveryMode, 'appended_current_turn');
  assert.equal(externalReply(status, '进度呢'), 'Codex 本轮已结束。Wick 正在核对证据，结果尚未核实。');
  const receipts = h.sessions.receipts();
  assert.equal(receipts.length, 1);
  assert.partialDeepStrictEqual(receipts[0], { receiptState: 'completed', checkingEvidence: true,
    userRawText: '检查登录页', externalSessionId });
  assert.doesNotMatch(JSON.stringify(receipts), /只读|全部测过了|禁止修改/);
  assert.deepEqual(await h.deliveries(), []);
  await h.complete('answer', '没有记录');
  assert.deepEqual(h.sessions.receipts(), []);
  assert.equal((await h.deliveries()).length, 1);
});

test('按目标轮核对命令、接口与生效补充，追问仅一次且回答不升级成事实', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('修好登录，别改接口'));
  await h.sessions.supplement({ ...input('确认键盘操作'), externalSessionId });
  h.item({ type: 'commandExecution', command: 'npm test', status: 'completed', exitCode: 0 });
  await h.complete('run1');
  assert.deepEqual(h.forks, [{ threadId: 'parent', lastTurnId: 'run1', ephemeral: true, excludeTurns: true, sandbox: 'read-only', approvalPolicy: 'never' }]);
  assert.deepEqual(await h.deliveries(), []);
  assert.equal((await h.session()).lastNotifiedTurnId, null);
  await h.sessions.acknowledge(externalSessionId, 'run1');
  await h.complete('answer', '键盘操作已验证');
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
  assert.match(v.unverifiedGaps.join(), /原始要求是否达成/);
  assert.ok(v.reportedItems.includes('键盘操作已验证'));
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
  await h.value('setCompanionSurface', { action: 'open_drawer', tab: 'tasks' });
  const drawer = (await h.value('getCompanionState') as { projection: IslandProjection }).projection;
  assert.equal(drawer.pendingCount, 0);
  assert.equal(drawer.recentExternalDelivery?.external?.turnId, 'run1');
  assert.equal(drawer.recentExternalDelivery?.external?.verification.read, true);
  assert.equal(drawer.recentExternalDelivery?.external?.canOpenNative, true);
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
  const [state] = JSON.parse(result.run.result!).sessions;
  assert.equal(state.lastKnownStatus, 'running');
  assert.equal(state.verification, undefined);
  assert.equal(state.previousVerification.reportedItems[0], '未改接口');
});

test('新一轮已开工或停止跟进后，旧轮的补查不占用实况', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('检查登录页'));
  await h.complete('run1');
  assert.equal(h.sessions.receipts()[0]?.checkingEvidence, true);
  await h.sessions.supplement({ ...input('重新检查'), externalSessionId });
  const current = h.sessions.receipts();
  assert.equal(current.length, 1);
  assert.equal(current[0]?.userRawText, '重新检查');
  assert.equal(current[0]?.receiptState, 'running');
  assert.equal(current[0]?.checkingEvidence, undefined);
  await h.sessions.setFollow(externalSessionId, 'stopped');
  assert.deepEqual(h.sessions.receipts(), []);
});

test('下一轮已开始时不能用上一轮结果回答当前进度', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('确认测试'));
  h.item({ type: 'commandExecution', status: 'completed', command: 'npm test', exitCode: 0 });
  await h.complete('run1', '上一轮完成了');
  await h.sessions.supplement({ ...input('重新检查'), externalSessionId });
  const lead = h.hostApp.app.lead!;
  lead.ensureHome();
  h.setRunHandler(async req => ({ text: JSON.stringify(await req.onPeerAction({ kind: 'external_session', externalAction: 'status' })) }));
  const result = await lead.sendHomeMessage({ text: '修好了吗' });
  assert.match(result.run.result!, /running/);
  assert.doesNotMatch(result.run.result!, /测试通过|上一轮完成了/);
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

test('自定义测试命令的成功退出只证明该命令，不能抹去其他原话限制', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  await h.sessions.start(input('确认移动端测试，禁止修改数据库'));
  h.item({ type: 'commandExecution', status: 'completed', command: 'npm run test:mobile', exitCode: 0 });
  await h.complete('run1');
  const v = (await h.session()).dispatches[0]!.verification!;
  assert.match(v.verifiedItems.join(), /命令记录.*npm run test:mobile/);
  assert.deepEqual(v.unverifiedGaps, ['禁止修改数据库', '测试通过记录', '原始要求是否达成']);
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
  await h.sessions.start(input('确认键盘操作'));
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
  await h.sessions.start(input('确认键盘操作'));
  await h.complete('run1');
  assert.equal((await h.deliveries()).length, 1);
  assert.deepEqual(h.questions, []);
});

test('追问超时后仅保留原始证据，迟到回复不再提醒', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('确认键盘操作'));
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
test('向 Wick 交办时直接说回执，区分收到、执行、排队和投递未确认', () => {
  type Dispatch = Extract<ExternalResult, { kind: 'external_dispatch' }>;
  const reply = (receiptState: Dispatch['receiptState'], deliveryMode: Dispatch['deliveryMode'], notice = '') => {
    const text = externalReply({ kind: 'external_dispatch', executor: 'Codex',
      receiptState, deliveryMode, dispatchId: 'hidden', externalSessionId: 'secret-session',
      userRawText: '私密内容', projectPath: '/private', notice: 'Codex 交办回执 · ' + notice + ' · hidden' }, '帮我修一下')!;
    assert.doesNotMatch(text, /交办回执| · |hidden|private|私密内容|secret-session/);
    return text;
  };
  assert.match(reply('running', 'started'), /Codex.*开始/);
  assert.match(reply('accepted', 'started'), /Codex.*收到/);
  assert.doesNotMatch(reply('accepted', 'started'), /开始|完成/);
  assert.match(reply('running', 'appended_current_turn'), /本轮.*收到.*尚未核实/);
  assert.match(reply('running', 'appended_current_turn', '本轮已收到补充，仍在等待确认'), /等待确认/);
  assert.match(reply('queued', 'queued_next_turn'), /下一轮.*本轮/);
  assert.match(reply('unknown', 'started'), /投递未确认.*重发/);
  assert.match(reply('failed', 'started'), /投递失败/);
  assert.match(reply('completed', 'started'), /结束.*未核实/);
});

test('正在核对证据时，卡片补充不能提前结束追问或把追问当作原任务', async t => {
  const h = await fixture();
  t.after(h.cleanup);
  const { externalSessionId } = await h.sessions.start(input('确认键盘操作'));
  await h.complete('run1');
  const { dispatches } = await h.session();
  assert.equal(dispatches[0]!.verification?.pendingFollowup, true);
  for (const d of dispatches) {
    const result = await h.call('externalSessionsContinue', { externalSessionId, sourceDispatchId: d.dispatchId, action: 'message', text: '再检查' });
    assert.partialDeepStrictEqual(result, { error: { code: 'WICK_409' } });
  }
  assert.deepEqual((await h.session()).dispatches, dispatches);
  await h.complete('answer');
  assert.equal((await h.session()).lastVerifiedTurnId, 'run1');
});
