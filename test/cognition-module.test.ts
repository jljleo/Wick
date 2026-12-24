import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { Store } from '../src/storage/store.ts';
import { cognitionSettingsSchema, type CognitionSettings } from '../src/core/cognition-settings.ts';
import {
  cognitionActionSchema, topicFingerprint, type ClockPort,
} from '../src/core/cognition-contract.ts';
import { createCognitionModule, type CognitionModuleDeps } from '../src/core/cognition-module.ts';

const SESSION = '11111111-1111-4111-8111-111111111111';
const OTHER_SESSION = '22222222-2222-4222-8222-222222222222';
const codePoints = (text: string) => [...text].length;

class FakeClock implements ClockPort {
  #time: number;
  constructor(iso: string) { this.#time = new Date(iso).getTime(); }
  now() { return new Date(this.#time); }
  advance(ms: number) { this.#time += ms; }
}

function setup() {
  const store = new Store(':memory:');
  const clock = new FakeClock('2026-12-13T08:00:00.000Z');
  let settings = cognitionSettingsSchema.parse({ version: 1 });
  const deps: CognitionModuleDeps = {
    store, clock, settings: () => settings,
  };
  return {
    store, clock,
    module: createCognitionModule(deps),
    restart: () => createCognitionModule(deps),
    update(patch: Partial<CognitionSettings>) {
      settings = cognitionSettingsSchema.parse({ ...settings, ...patch });
    },
    close() { store.close(); },
  };
}

test('A02-1 认知内核零 Electron/Renderer 导入且契约拒绝未知键', async () => {
  for (const file of ['cognition-contract.ts', 'cognition-module.ts', 'cognition-settings.ts']) {
    const source = await readFile(new URL(`../src/core/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /from ['"](?:electron|\.\.\/electron\/|\.\.\/renderer\/)/, file);
  }
  assert.throws(() => cognitionActionSchema.parse({
    action: 'remember', scope: 'global', content: '额外字段', unknownKey: true,
  }), /unrecognized|unknown/i);
  for (const scope of ['temporary', 'project', 'scene']) {
    assert.throws(() => cognitionActionSchema.parse({ action: 'remember', scope, content: '旧范围' }));
  }
  assert.throws(() => cognitionActionSchema.parse({ action: 'track_attention', summary: '旧关注' }));
  assert.throws(() => cognitionActionSchema.parse({
    action: 'resolve_attention', id: SESSION, expectedVersion: 1, status: 'resolved',
  }));
});

test('A02-2 buildTurnContext 优先最近的全局偏好并严守码点预算', () => {
  const f = setup();
  try {
    f.module.applyUserAction({ action: 'remember', scope: 'global', content: '先给结论再给三条细节' });
    f.clock.advance(1);
    f.module.applyUserAction({ action: 'remember', scope: 'global', content: '不用😀' });
    const full = f.module.buildTurnContext({ sessionId: SESSION });
    assert.ok(full.runtimeContextText);
    const lines = full.runtimeContextText.split('\n');
    assert.deepEqual(lines, ['[个人偏好]', '- 不用😀', '- 先给结论再给三条细节']);
    assert.equal(full.appliedItemIds.length, 2);
    const tight = f.module.buildTurnContext({
      sessionId: SESSION,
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
    const remembered = f.module.applyUserAction({ action: 'remember', scope: 'global',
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
    const created = f.module.applyUserAction({ action: 'remember', scope: 'global',
      content: '先给结论', evidenceRef: 'panel:1' });
    assert.equal(created.ok, true);
    assert.equal(created.ok && created.version, 1);
    const again = f.module.applyUserAction({ action: 'remember', scope: 'global',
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

    const wrongVersion = f.module.applyUserAction({ action: 'retract', id: id ?? '',
      expectedVersion: 1, topicSummary: '汇报偏好', sessionId: SESSION });
    assert.equal(wrongVersion.ok ? null : wrongVersion.code, 'version_conflict');
    const retired = f.module.applyUserAction({ action: 'retract', id: id ?? '',
      expectedVersion: 2, topicSummary: '汇报偏好', sessionId: SESSION });
    assert.equal(retired.ok, true);
    assert.deepEqual(f.module.inspect().preferences, []);
    const resurrect = f.module.applyUserAction({ action: 'remember', scope: 'global',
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

test('关闭个人偏好后所有写入入口被拒绝，读取投影仍可用', () => {
  const f = setup();
  try {
    f.update({ enabled: false });
    const remembered = f.module.applyUserAction({ action: 'remember', scope: 'global', content: '不应写入' });
    assert.equal(remembered.ok, false);
    assert.equal(!remembered.ok && remembered.code, 'disabled');
    for (const command of [
      { action: 'correct', id: SESSION, expectedVersion: 1, content: '覆盖' },
      { action: 'retract', id: SESSION, expectedVersion: 1, topicSummary: '撤回' },
    ] as const) {
      const result = f.module.applyUserAction(command);
      assert.equal(!result.ok && result.code, 'disabled');
    }
    assert.deepEqual(f.module.inspect(), { preferences: [] });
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
    assert.equal(f.module.inspect().preferences.length, 0);

    const reAdded = f.module.applyUserAction({ action: 'remember', scope: 'global', content });
    assert.equal(reAdded.ok, true);
    assert.equal(f.store.cognition.findTombstone(topicFingerprint(content)), null,
      '用户显式重加应清除同指纹墓碑，避免永久死锁');
    assert.equal(f.module.inspect().preferences.length, 1);
  } finally { f.close(); }
});
