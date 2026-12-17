import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { z } from 'zod';
import { Store } from '../src/storage/store.ts';
import { cognitionSettingsSchema, type CognitionSettings } from '../src/core/cognition-settings.ts';
import {
  cognitionActionSchema, dreamerOutputSchema, topicFingerprint,
  type ClockPort, type CognitionUsage, type ModelInferencePort, type SystemPowerPort,
  type SystemPowerSnapshot,
} from '../src/core/cognition-contract.ts';
import { createCognitionModule, type CognitionModuleDeps } from '../src/core/cognition-module.ts';

const SESSION = '11111111-1111-4111-8111-111111111111';
const OTHER_SESSION = '22222222-2222-4222-8222-222222222222';
const modelSelection = { provider: 'fixture', model: 'cognition', thinkingLevel: 'medium' as const };

const codePoints = (text: string) => [...text].length;

class FakeClock implements ClockPort {
  #time: number;
  constructor(iso: string) { this.#time = new Date(iso).getTime(); }
  now() { return new Date(this.#time); }
  advance(ms: number) { this.#time += ms; }
}

class FakePower implements SystemPowerPort {
  snapshotValue: SystemPowerSnapshot = {
    idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: false,
  };
  snapshot() { return this.snapshotValue; }
  onInterrupt() { return () => {}; }
}

type ModelCall = Parameters<ModelInferencePort['completeJson']>[0];
class FakeModel implements ModelInferencePort {
  calls: ModelCall[] = [];
  handler: (input: ModelCall) => Promise<{ rawText: string; usage?: CognitionUsage }> =
    async () => ({ rawText: JSON.stringify({ memories: [], summary: '' }) });
  completeJson(input: ModelCall) {
    this.calls.push(input);
    return this.handler(input);
  }
}

function setup(overrides: Partial<CognitionSettings> = {}) {
  const store = new Store(':memory:');
  const clock = new FakeClock('2026-12-13T08:00:00.000Z');
  const power = new FakePower();
  const model = new FakeModel();
  let settings = cognitionSettingsSchema.parse({ version: 1, ...overrides });
  const deps: CognitionModuleDeps = {
    store, clock, power, model, settings: () => settings,
  };
  return {
    store, clock, power, model, deps,
    module: createCognitionModule(deps),
    restart: () => createCognitionModule(deps),
    update(patch: Partial<CognitionSettings>) {
      settings = cognitionSettingsSchema.parse({ ...settings, ...patch });
    },
    close() { store.close(); },
  };
}

function converse(store: Store, exchanges: ReadonlyArray<readonly [string, string]>): string {
  const { session } = store.workspace.createTask({ title: '认知回放', model: modelSelection });
  for (const [user, assistant] of exchanges) {
    const run = store.agents.startTurn(session.id, user, null);
    store.agents.finishTurn(session.id, run.id, 'succeeded', assistant, null);
  }
  return session.id;
}

const dreamJson = (memories: unknown[], summary = '') => JSON.stringify({ memories, summary });

test('A02-1 认知内核零 Electron/Renderer 导入且契约拒绝未知键', async () => {
  for (const file of ['cognition-contract.ts', 'cognition-module.ts', 'cognition-settings.ts']) {
    const source = await readFile(new URL(`../src/core/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /from ['"](?:electron|\.\.\/electron\/|\.\.\/renderer\/)/, file);
  }
  assert.throws(() => cognitionActionSchema.parse({
    action: 'remember', scope: 'global', content: '额外字段', unknownKey: true,
  }), /unrecognized|unknown/i);
  assert.throws(() => dreamerOutputSchema.parse({ proactiveCandidates: [] }), /unrecognized|unknown/i);
  assert.throws(() => dreamerOutputSchema.parse({ memories: [], extra: 1 }), /unrecognized|unknown/i);
  assert.throws(() => dreamerOutputSchema.parse({ memories: [{ action: 'add', content: 'x', extra: 1 }] }),
    /unrecognized|unknown/i);
});

test('A02-2 buildTurnContext 按临时 > 明确 > 推测排序并严守码点预算', async () => {
  const f = setup();
  try {
    f.module.applyUserAction({ action: 'remember', scope: 'temporary', content: '这次对话用英文', evidenceRef: 'panel:1' });
    f.module.applyUserAction({ action: 'remember', scope: 'project', scopeKey: 'Wick', condition: '汇报进展',
      content: '先给结论再给三条细节' });
    f.module.applyUserAction({ action: 'remember', scope: 'global', content: '不要用叹号' });
    converse(f.store, [['以后讲技术原理时多举个例子', '好的']]);
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '讲技术原理', content: '解释原理时给一个具体例子' },
    ]) });
    const report = await f.module.consolidate(new AbortController().signal);
    assert.equal(report.status, 'committed');
    assert.doesNotMatch(f.model.calls[0]!.systemPrompt, /proactiveCandidates/);
    assert.equal(report.addedInferred, 1);

    const full = f.module.buildTurnContext({ sessionId: SESSION, scopeHint: { projectKey: 'Wick' } });
    assert.ok(full.runtimeContextText);
    const lines = full.runtimeContextText.split('\n');
    assert.equal(lines[0], '[长期认知]');
    assert.equal(lines[1], '- [临时] 这次对话用英文');
    assert.match(full.runtimeContextText, /- \[汇报进展\] 先给结论再给三条细节/);
    assert.match(full.runtimeContextText, /- \[全局\] 不要用叹号/);
    assert.match(full.runtimeContextText, /- \[讲技术原理·推测\] 解释原理时给一个具体例子/);
    const project = full.runtimeContextText.indexOf('汇报进展');
    const global = full.runtimeContextText.indexOf('不要用叹号');
    const inferred = full.runtimeContextText.indexOf('解释原理时给一个具体例子');
    assert.ok(project < global && global < inferred);
    assert.equal(full.appliedItemIds.length, 4);

    const noHint = f.module.buildTurnContext({ sessionId: SESSION });
    assert.match(noHint.runtimeContextText ?? '', /- \[汇报进展\] 先给结论再给三条细节/,
      '没有项目提示时项目/场景偏好仍须生效，不能成为死数据');
    const otherHint = f.module.buildTurnContext({ sessionId: SESSION, scopeHint: { projectKey: 'Other' } });
    assert.doesNotMatch(otherHint.runtimeContextText ?? '', /先给结论再给三条细节/);
    assert.match(otherHint.runtimeContextText ?? '', /不要用叹号/);

    const tight = f.module.buildTurnContext({
      sessionId: SESSION, scopeHint: { projectKey: 'Wick' },
      maxCodePoints: codePoints(lines[0] ?? '') + 1 + codePoints(lines[1] ?? ''),
    });
    assert.equal(tight.runtimeContextText, `${lines[0]}\n${lines[1]}`);
    assert.equal(tight.appliedItemIds.length, 1);
    const none = f.module.buildTurnContext({ sessionId: SESSION, maxCodePoints: 10 });
    assert.deepEqual(none, { runtimeContextText: null, appliedItemIds: [] });

    f.update({ enabled: false });
    assert.deepEqual(f.module.buildTurnContext({ sessionId: SESSION }),
      { runtimeContextText: null, appliedItemIds: [] });
  } finally { f.close(); }
});

test('A02-3 会话级 L1 撤回声明在预算内注入、重启保留且不泄漏到其他会话', async () => {
  const f = setup();
  try {
    const remembered = f.module.applyUserAction({ action: 'remember', scope: 'global', condition: '汇报进展',
      content: '汇报要短' });
    assert.equal(remembered.ok, true);
    const retracted = f.module.applyUserAction({
      action: 'retract', id: remembered.ok ? remembered.itemId : undefined,
      expectedVersion: 1, topicSummary: '汇报偏好', sessionId: SESSION,
    });
    assert.equal(retracted.ok, true);
    const context = f.module.buildTurnContext({ sessionId: SESSION });
    assert.match(context.runtimeContextText ?? '', /\[已撤销偏好，勿沿用历史对话中的旧习惯\] 汇报偏好/);
    assert.doesNotMatch(context.runtimeContextText ?? '', /汇报要短/);
    assert.equal(f.module.buildTurnContext({ sessionId: OTHER_SESSION }).runtimeContextText, null);
    assert.match(f.restart().buildTurnContext({ sessionId: SESSION }).runtimeContextText ?? '', /已撤销偏好/);
    f.clock.advance(8 * 24 * 60 * 60 * 1000);
    assert.equal(f.module.buildTurnContext({ sessionId: SESSION }).runtimeContextText, null);
  } finally { f.close(); }
});

test('A02-4 applyUserAction 统一写入、CAS 冲突、幂等与撤回防复生', async () => {
  const f = setup();
  try {
    const created = f.module.applyUserAction({ action: 'remember', scope: 'global', condition: '汇报进展',
      content: '先给结论', evidenceRef: 'panel:1' });
    assert.equal(created.ok, true);
    assert.equal(created.ok && created.version, 1);
    const again = f.module.applyUserAction({ action: 'remember', scope: 'global', condition: '汇报进展',
      content: '先给结论', evidenceRef: 'panel:1' });
    assert.equal(again.ok && again.itemId, created.ok ? created.itemId : undefined);
    assert.equal(f.module.inspect().preferences.length, 1);
    const id = created.ok ? created.itemId : '';
    const stale = f.module.applyUserAction({ action: 'correct', id: id ?? '',
      expectedVersion: 9, content: '陈旧改写' });
    assert.deepEqual(stale.ok ? null : stale.code, 'version_conflict');
    const corrected = f.module.applyUserAction({ action: 'correct', id: id ?? '', expectedVersion: 1,
      content: '先给结论再给三条细节', evidenceRef: 'panel:2' });
    assert.equal(corrected.ok, true);
    assert.equal(corrected.ok && corrected.version, 2);
    const preference = f.module.inspect().preferences[0];
    assert.equal(preference?.content, '先给结论再给三条细节');
    assert.equal(preference?.origin, 'explicit');

    const attention = f.module.applyUserAction({ action: 'track_attention', summary: '周五前交阶段 A',
      linkedTaskIds: [], evidenceRef: 'panel:3' });
    assert.equal(attention.ok, true);
    const duplicateAttention = f.module.applyUserAction({ action: 'track_attention', summary: '周五前交阶段 A' });
    assert.equal(duplicateAttention.ok && duplicateAttention.itemId, attention.ok ? attention.itemId : undefined);
    const staleResolve = f.module.applyUserAction({ action: 'resolve_attention',
      id: attention.ok ? attention.itemId ?? '' : '', expectedVersion: 9, status: 'resolved' });
    assert.equal(staleResolve.ok ? null : staleResolve.code, 'version_conflict');
    const resolved = f.module.applyUserAction({ action: 'resolve_attention',
      id: attention.ok ? attention.itemId ?? '' : '', expectedVersion: 1, status: 'resolved' });
    assert.equal(resolved.ok, true);
    assert.deepEqual(f.module.inspect().attentions, []);

    const wrongVersion = f.module.applyUserAction({ action: 'retract', id: id ?? '',
      expectedVersion: 1, topicSummary: '汇报偏好', sessionId: SESSION });
    assert.equal(wrongVersion.ok ? null : wrongVersion.code, 'version_conflict');
    const retired = f.module.applyUserAction({ action: 'retract', id: id ?? '',
      expectedVersion: 2, topicSummary: '汇报偏好', sessionId: SESSION });
    assert.equal(retired.ok, true);
    assert.deepEqual(f.module.inspect().preferences, []);
    const resurrect = f.module.applyUserAction({ action: 'remember', scope: 'global', condition: '汇报进展',
      content: '先给结论再给三条细节' });
    assert.equal(resurrect.ok, true, '用户显式重加同主题应覆盖自己的 L1 撤回');
    assert.equal(f.module.inspect().preferences.some(item => item.content === '先给结论再给三条细节'), true);

    const topicRetire = f.module.applyUserAction({ action: 'retract', topicSummary: '从未记住的主题' });
    assert.equal(topicRetire.ok, true);
    assert.equal(f.module.applyUserAction({ action: 'remember', scope: 'global', content: '从未记住的主题' })
      .ok, true);
    assert.throws(() => f.module.applyUserAction({
      action: 'remember', scope: 'global', content: '额外字段', unknownKey: true,
    } as never), /unrecognized|unknown/i);
  } finally { f.close(); }
});

test('A02-5 无增量 0 模型调用，电池与每日上限门禁各返回对应 skipped_*', async () => {
  const f = setup({ maxDreamsPerDay: 1, allowOnBattery: false });
  try {
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'skipped_no_delta');
    assert.equal(f.model.calls.length, 0);

    f.power.snapshotValue = { idleSeconds: 900, idleState: 'idle', onBattery: true, suspended: false };
    converse(f.store, [['以后汇报先给结论', '明白']]);
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'skipped_power');
    assert.equal(f.model.calls.length, 0);
    f.update({ allowOnBattery: true });
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'committed');
    assert.equal(f.model.calls.length, 1);

    converse(f.store, [['补充一点，讲原理时多举例', '好的']]);
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'skipped_daily_cap');
    assert.equal(f.model.calls.length, 1);

    assert.equal((await f.module.consolidate(new AbortController().signal, { manual: true })).status, 'committed');
    assert.equal(f.model.calls.length, 2);

    f.power.snapshotValue = { idleSeconds: 900, idleState: 'idle', onBattery: false, suspended: true };
    converse(f.store, [['再记一条：别用叹号', '好']]);
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'skipped_power');
    assert.equal(f.model.calls.length, 2);
  } finally { f.close(); }
});

test('A02-6 Dreamer 只处理增量、产出带条件推测并可收窄，水位线阻止重复消费', async () => {
  const f = setup();
  try {
    converse(f.store, [
      ['以后讲技术原理时多给我例子', '可以'],
      ['汇报进度先说结论', '收到'],
    ]);
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '讲技术原理', content: '解释原理时给一个具体例子' },
    ]) });
    const report = await f.module.consolidate(new AbortController().signal);
    assert.equal(report.status, 'committed');
    assert.equal(report.processedTurns, 4);
    assert.equal(report.addedInferred, 1);
    const inferred = f.module.inspect().preferences[0];
    assert.equal(inferred?.origin, 'inferred');
    assert.equal(inferred?.condition, '讲技术原理');
    assert.equal(inferred?.scope, 'global');
    assert.ok((inferred?.evidenceRefs.length ?? 0) > 0);
    assert.equal(f.module.inspect().lastDreamReport?.status, 'committed');
    const prompt = f.model.calls[0]?.userPrompt ?? '';
    assert.match(prompt, /用户: 以后讲技术原理时多给我例子/);
    assert.match(prompt, /【新增对话】/);

    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'skipped_no_delta');
    assert.equal(f.model.calls.length, 1);

    converse(f.store, [['等等，只在讲算法时举例，讲硬件不用', '记住了']]);
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'narrow', id: inferred?.id ?? '', expectedVersion: inferred?.version ?? 1,
        condition: '讲算法原理', content: '解释算法原理时给一个具体例子' },
    ]) });
    const narrowed = await f.module.consolidate(new AbortController().signal);
    assert.equal(narrowed.status, 'committed');
    assert.equal(narrowed.narrowedCount, 1);
    const updated = f.module.inspect().preferences[0];
    assert.equal(updated?.condition, '讲算法原理');
    assert.equal(updated?.content, '解释算法原理时给一个具体例子');
    assert.equal(updated?.version, 2);
  } finally { f.close(); }
});

test('A02-6 墓碑候选强制丢弃，explicit 条目绝不覆写，广化候选不产生重复', async () => {
  const f = setup();
  try {
    const explicit = f.module.applyUserAction({ action: 'remember', scope: 'global', condition: '汇报进展',
      content: '先给结论再给细节' });
    f.module.applyUserAction({ action: 'retract', id: explicit.ok ? explicit.itemId ?? '' : '',
      expectedVersion: 1, topicSummary: '汇报偏好', sessionId: SESSION });
    converse(f.store, [['以后别在汇报里绕圈子', '好']]);
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '汇报进展', content: '先给结论再给细节' },
    ]) });
    const discarded = await f.module.consolidate(new AbortController().signal);
    assert.equal(discarded.status, 'committed');
    assert.equal(discarded.discardedByTombstone, 1);
    assert.equal(discarded.addedInferred, 0);
    assert.deepEqual(f.module.inspect().preferences, []);

    const explicitAgain = f.module.applyUserAction({ action: 'remember', scope: 'global', condition: '汇报进展',
      content: '汇报先给结论' });
    assert.equal(explicitAgain.ok, true);
    converse(f.store, [['汇报还是先说结论吧', '好']]);
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'narrow', id: explicitAgain.ok ? explicitAgain.itemId ?? '' : '',
        expectedVersion: explicitAgain.ok ? explicitAgain.version ?? 1 : 1,
        condition: '汇报进展', content: '被模型改写的汇报偏好' },
      { action: 'add', scope: 'global', condition: '汇报进展', content: '汇报先给结论' },
    ]) });
    const protectedReport = await f.module.consolidate(new AbortController().signal);
    assert.equal(protectedReport.status, 'discarded_conflict');
    const preference = f.module.inspect().preferences[0];
    assert.equal(preference?.content, '汇报先给结论');
    assert.equal(preference?.origin, 'explicit');
    assert.equal(preference?.version, 1);
  } finally { f.close(); }
});

test('A02-6 整理途中用户改写同条目时旧草稿被丢弃且用户内容保留', async () => {
  const f = setup();
  try {
    converse(f.store, [['讲技术原理时多举例', '好']]);
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '讲技术原理', content: '解释原理时给例子' },
    ]) });
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'committed');
    const inferred = f.module.inspect().preferences[0];
    assert.ok(inferred);

    converse(f.store, [['还是只在讲算法时举例吧', '明白']]);
    let release: ((value: { rawText: string }) => void) | undefined;
    f.model.handler = () => new Promise(resolve => { release = resolve; });
    const running = f.module.consolidate(new AbortController().signal);
    while (!release) await new Promise(resolve => setTimeout(resolve, 0));
    const userEdit = f.module.applyUserAction({ action: 'correct', id: inferred.id,
      expectedVersion: inferred.version, content: '只在讲算法时举例', evidenceRef: 'panel:9' });
    assert.equal(userEdit.ok, true);
    release({ rawText: dreamJson([
      { action: 'narrow', id: inferred.id, expectedVersion: inferred.version,
        condition: '讲技术原理', content: '解释原理时给例子' },
    ]) });
    const report = await running;
    assert.equal(report.status, 'discarded_conflict');
    const preference = f.module.inspect().preferences[0];
    assert.equal(preference?.content, '只在讲算法时举例');
    assert.equal(preference?.origin, 'explicit');
  } finally { f.close(); }
});

test('A02-6 推理中断返回 aborted 且零脏写，下一次整理仍能消费同一批增量', async () => {
  const f = setup();
  try {
    converse(f.store, [['以后回复简短一点', '好的']]);
    let started = false;
    f.model.handler = input => new Promise((_, reject) => {
      started = true;
      input.signal.addEventListener('abort', () => reject(new Error('aborted')));
    });
    const controller = new AbortController();
    const running = f.module.consolidate(controller.signal);
    while (!started) await new Promise(resolve => setTimeout(resolve, 0));
    controller.abort();
    const aborted = await running;
    assert.equal(aborted.status, 'aborted');
    assert.deepEqual(f.module.inspect().preferences, []);
    assert.equal(f.module.inspect().lastDreamReport?.status, 'aborted');

    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '日常回复', content: '回复简短一点' },
    ]) });
    const retried = await f.module.consolidate(new AbortController().signal);
    assert.equal(retried.status, 'committed');
    assert.equal(retried.processedTurns, 2);
    assert.equal(f.module.inspect().preferences.length, 1);
  } finally { f.close(); }
});

test('A02-6 模型输出损坏记为 failed 且不动水位线，空结果提交不产生条目', async () => {
  const f = setup();
  try {
    converse(f.store, [['以后用中文回复', '好']]);
    f.model.handler = async () => ({ rawText: '这不是 JSON' });
    const failed = await f.module.consolidate(new AbortController().signal);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error ?? '', /Dreamer 输出无法解析/);
    assert.deepEqual(f.module.inspect().preferences, []);
    f.model.handler = async () => ({ rawText: dreamJson([]) });
    const empty = await f.module.consolidate(new AbortController().signal);
    assert.equal(empty.status, 'committed');
    assert.equal(empty.processedTurns, 2);
    assert.equal(empty.addedInferred, 0);
    assert.deepEqual(f.module.inspect().preferences, []);
  } finally { f.close(); }
});

test('A02-7 inspect 投影同时携带明确/推测偏好、活跃关注与最近整理报告', async () => {
  const f = setup();
  try {
    f.module.applyUserAction({ action: 'remember', scope: 'scene', scopeKey: '收件箱',
      condition: '处理邮件', content: '先给未读摘要', evidenceRef: 'panel:1' });
    f.module.applyUserAction({ action: 'track_attention', summary: '留意周四的发布窗口',
      dueAt: '2026-12-18T00:00:00.000Z', evidenceRef: 'panel:2' });
    converse(f.store, [['看长文时先给目录', '记住']]);
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '长文阅读', content: '先给目录再展开' },
    ]) });
    await f.module.consolidate(new AbortController().signal);
    const snapshot = f.module.inspect();
    assert.deepEqual(snapshot.preferences.map(item => item.origin).sort(), ['explicit', 'inferred']);
    assert.deepEqual(snapshot.preferences.find(item => item.origin === 'explicit')?.evidenceRefs, ['panel:1']);
    assert.equal(snapshot.attentions[0]?.summary, '留意周四的发布窗口');
    assert.equal(snapshot.lastDreamReport?.status, 'committed');
    assert.equal(snapshot.lastDreamReport?.addedInferred, 1);
  } finally { f.close(); }
});

test('A02-5 Dreamer 提示词在高量推测与墓碑下仍不越过控制面 32000 字符上限', async () => {
  const f = setup();
  try {
    const nowIso = '2026-12-13T08:00:00.000Z';
    for (let index = 0; index < 60; index += 1) {
      f.store.cognition.upsertMemory({
        id: `inferred-${index}`, scope: 'global', condition: `场景 ${index}`,
        content: `推测偏好 ${index}：${'细'.repeat(240)}`, origin: 'inferred',
        evidenceRefs: [`message:${index}`], nowIso,
      });
    }
    for (let index = 0; index < 40; index += 1) {
      f.store.cognition.addTombstone({
        id: `tombstone-${index}`, topicFingerprint: `topic:retracted-${index}`,
        summary: `已撤回主题 ${index}：${'退'.repeat(240)}`, evidenceCutoffId: `cut-${index}`,
        sessionId: null, retractedAt: nowIso,
      });
    }
    converse(f.store, Array.from({ length: 60 }, (_, index) => [
      `第 ${index} 轮用户消息：${'问'.repeat(180)}`,
      `第 ${index} 轮助手回复：${'答'.repeat(180)}`,
    ] as const));
    f.model.handler = async () => ({ rawText: dreamJson([]) });
    const report = await f.module.consolidate(new AbortController().signal);
    assert.equal(report.status, 'committed');
    const prompt = f.model.calls[0];
    assert.ok(prompt);
    assert.ok(prompt.userPrompt.length <= 32000, `userPrompt=${prompt.userPrompt.length}`);
    assert.ok(prompt.systemPrompt.length <= 8000, `systemPrompt=${prompt.systemPrompt.length}`);
  } finally { f.close(); }
});

test('关闭个人认知后所有写入入口被拒绝，读取投影仍可用', () => {
  const f = setup();
  try {
    f.update({ enabled: false });
    const remembered = f.module.applyUserAction({ action: 'remember', scope: 'global', content: '不应写入' });
    assert.equal(remembered.ok, false);
    assert.equal(!remembered.ok && remembered.code, 'disabled');
    const attention = f.module.applyUserAction({ action: 'track_attention', summary: '不应写入' });
    assert.equal(!attention.ok && attention.code, 'disabled');
    assert.deepEqual(f.module.inspect().preferences, []);
    assert.deepEqual(f.module.inspect().attentions, []);
  } finally { f.close(); }
});

test('300 字符长偏好可撤回，墓碑指纹不超过 200 字符', () => {
  const f = setup();
  try {
    const content = '偏'.repeat(300);
    const created = f.module.applyUserAction({ action: 'remember', scope: 'global', content });
    assert.equal(created.ok, true);
    const retracted = f.module.applyUserAction({
      action: 'retract', id: created.ok ? created.itemId ?? '' : '', expectedVersion: 1,
      topicSummary: '长偏好', sessionId: SESSION,
    });
    assert.equal(retracted.ok, true, '长内容撤回不得因指纹长度超过 schema 上限而失败');
    assert.deepEqual(f.module.inspect().preferences, []);
    const fingerprint = topicFingerprint(content);
    assert.ok(fingerprint.length <= 200);
    assert.ok(f.store.cognition.findTombstone(fingerprint));
  } finally { f.close(); }
});

test('索引墓碑校验不受 100 条展示上限影响，显式重加会清除同指纹墓碑', async () => {
  const f = setup();
  try {
    const content = '旧偏好：汇报先给结论';
    const created = f.module.applyUserAction({ action: 'remember', scope: 'global', content });
    f.module.applyUserAction({ action: 'retract', id: created.ok ? created.itemId ?? '' : '',
      expectedVersion: 1, topicSummary: '旧偏好', sessionId: SESSION });
    const nowIso = '2026-12-13T09:00:00.000Z';
    for (let index = 0; index < 130; index += 1) {
      f.store.cognition.addTombstone({
        id: `tombstone-${index}`, topicFingerprint: `topic:retired-${index}`,
        summary: `已撤回主题 ${index}`, evidenceCutoffId: `cut-${index}`,
        sessionId: null, retractedAt: nowIso,
      });
    }
    converse(f.store, [['以后汇报还是先给结论吧', '好']]);
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '汇报进展', content },
    ]) });
    const report = await f.module.consolidate(new AbortController().signal);
    assert.equal(report.discardedByTombstone, 1, '第 100 条之后的旧墓碑仍必须阻止 Dreamer 复活');
    assert.equal(f.module.inspect().preferences.length, 0);

    const reAdded = f.module.applyUserAction({ action: 'remember', scope: 'global', content });
    assert.equal(reAdded.ok, true);
    assert.equal(f.store.cognition.findTombstone(topicFingerprint(content)), null,
      '用户显式重加应清除同指纹墓碑，避免永久死锁');
    assert.equal(f.module.inspect().preferences.length, 1);
  } finally { f.close(); }
});

test('Dreamer 失败计入当日尝试上限，避免每 60 秒反复调用模型', async () => {
  const f = setup({ maxDreamsPerDay: 1 });
  try {
    converse(f.store, [['以后汇报先给结论', '好']]);
    f.model.handler = async () => { throw new Error('provider down'); };
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'failed');
    assert.equal(f.model.calls.length, 1);
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'skipped_daily_cap');
    assert.equal(f.model.calls.length, 1);
    assert.equal((await f.module.consolidate(new AbortController().signal, { manual: true })).status, 'failed');
    assert.equal(f.model.calls.length, 2, '手动触发仍允许用户主动重试');
  } finally { f.close(); }
});

test('手动整理不消耗自动每日额度', async () => {
  const f = setup({ maxDreamsPerDay: 2 });
  try {
    f.model.handler = async () => ({ rawText: dreamJson([]) });
    converse(f.store, [['第一段', '好']]);
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'committed');
    converse(f.store, [['第二段', '好']]);
    assert.equal((await f.module.consolidate(new AbortController().signal, { manual: true })).status, 'committed');
    converse(f.store, [['第三段', '好']]);
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'committed');
    converse(f.store, [['第四段', '好']]);
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'skipped_daily_cap');
    assert.equal(f.model.calls.length, 3);
  } finally { f.close(); }
});

test('Dreamer 按消息顺序分批消费，水位只推进到实际送入模型的消息', async () => {
  const f = setup({ maxDreamsPerDay: 6 });
  try {
    converse(f.store, Array.from({ length: 100 }, (_, index) => [
      `用户问题 ${index}`, `助手回答 ${index}`,
    ] as const));
    f.model.handler = async () => ({ rawText: dreamJson([]) });
    const first = await f.module.consolidate(new AbortController().signal);
    assert.equal(first.processedTurns, 80);
    const second = await f.module.consolidate(new AbortController().signal);
    assert.equal(second.processedTurns, 80);
    const third = await f.module.consolidate(new AbortController().signal);
    assert.equal(third.processedTurns, 40);
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'skipped_no_delta');
  } finally { f.close(); }
});

test('删除任务导致 rowid 回退后，新消息不会被旧水位吞掉', async () => {
  const f = setup();
  try {
    const { task, session } = f.store.workspace.createTask({ title: '将被删除', model: modelSelection });
    let run = f.store.agents.startTurn(session.id, '旧消息', null);
    f.store.agents.finishTurn(session.id, run.id, 'succeeded', '旧回复', null);
    f.model.handler = async () => ({ rawText: dreamJson([]) });
    assert.equal((await f.module.consolidate(new AbortController().signal)).processedTurns, 2);
    f.store.workspace.deleteTask(task.id);
    const next = f.store.workspace.createTask({ title: '新任务', model: modelSelection });
    run = f.store.agents.startTurn(next.session.id, '新消息', null);
    f.store.agents.finishTurn(next.session.id, run.id, 'succeeded', '新回复', null);
    const report = await f.module.consolidate(new AbortController().signal);
    assert.equal(report.processedTurns, 2, '任务删除后 rowid 复用不得让新消息落入旧水位之下');
  } finally { f.close(); }
});

test('跳过态不覆盖最近一次有效整理报告', async () => {
  const f = setup();
  try {
    converse(f.store, [['记住：汇报先给结论', '好']]);
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '汇报进展', content: '先给结论' },
    ]) });
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'committed');
    const last = f.module.inspect().lastDreamReport;
    assert.equal(last?.status, 'committed');
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'skipped_no_delta');
    assert.equal(f.module.inspect().lastDreamReport?.status, 'committed');
  } finally { f.close(); }
});

test('推理途中关闭认知后在途 Dreamer 不提交，重新开启后仍能消费同一批增量', async () => {
  const f = setup();
  try {
    converse(f.store, [['以后汇报先给结论', '好']]);
    let release: ((value: { rawText: string }) => void) | undefined;
    f.model.handler = () => new Promise(resolve => { release = resolve; });
    const running = f.module.consolidate(new AbortController().signal);
    while (!release) await new Promise(resolve => setTimeout(resolve, 0));
    f.update({ enabled: false });
    release({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '汇报进展', content: '先给结论' },
    ]) });
    const report = await running;
    assert.equal(report.status, 'skipped_disabled');
    assert.deepEqual(f.module.inspect().preferences, []);

    f.update({ enabled: true });
    f.model.handler = async () => ({ rawText: dreamJson([
      { action: 'add', scope: 'global', condition: '汇报进展', content: '先给结论' },
    ]) });
    const retry = await f.module.consolidate(new AbortController().signal);
    assert.equal(retry.status, 'committed');
    assert.equal(retry.processedTurns, 2);
    assert.equal(f.module.inspect().preferences.length, 1);
  } finally { f.close(); }
});

test('跨天提交重置昨日失败额度与当日计数', async () => {
  const f = setup({ maxDreamsPerDay: 2 });
  try {
    converse(f.store, [['第一段', '好']]);
    f.model.handler = async () => { throw new Error('provider down'); };
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'failed');
    converse(f.store, [['第二段', '好']]);
    let release: ((value: { rawText: string }) => void) | undefined;
    f.model.handler = () => new Promise(resolve => { release = resolve; });
    const running = f.module.consolidate(new AbortController().signal);
    while (!release) await new Promise(resolve => setTimeout(resolve, 0));
    f.clock.advance(24 * 60 * 60 * 1000);
    release({ rawText: dreamJson([]) });
    assert.equal((await running).status, 'committed');
    const meta = f.store.cognition.getMeta('dreamer', z.object({
      day: z.string(), dreamsToday: z.number().int(), failedAttemptsToday: z.number().int(),
    }).loose());
    assert.equal(meta?.failedAttemptsToday, 0, '跨天提交不得携带昨日失败额度');
    assert.equal(meta?.dreamsToday, 1);
  } finally { f.close(); }
});

test('跨天失败重置昨日成功计数', async () => {
  const f = setup({ maxDreamsPerDay: 2 });
  try {
    converse(f.store, [['第一段', '好']]);
    f.model.handler = async () => ({ rawText: dreamJson([]) });
    assert.equal((await f.module.consolidate(new AbortController().signal)).status, 'committed');
    converse(f.store, [['第二段', '好']]);
    let rejectModel: ((error: Error) => void) | undefined;
    f.model.handler = () => new Promise((_resolve, reject) => { rejectModel = reject; });
    const running = f.module.consolidate(new AbortController().signal);
    while (!rejectModel) await new Promise(resolve => setTimeout(resolve, 0));
    f.clock.advance(24 * 60 * 60 * 1000);
    rejectModel(new Error('provider down'));
    assert.equal((await running).status, 'failed');
    const meta = f.store.cognition.getMeta('dreamer', z.object({
      day: z.string(), dreamsToday: z.number().int(), failedAttemptsToday: z.number().int(),
    }).loose());
    assert.equal(meta?.dreamsToday, 0, '跨天失败不得携带昨日成功次数');
    assert.equal(meta?.failedAttemptsToday, 1);
  } finally { f.close(); }
});
