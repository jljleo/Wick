import { test } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { confirmGoal, goalId as goalIdSchema } from '../src/goal-contract.ts';
import type { GoalDomainValidator, GoalDraft, GoalSpec } from '../src/goal-contract.ts';
import { projectId as projectIdSchema } from '../src/domain.ts';

const goalId = goalIdSchema.parse('aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa');
const projectId = projectIdSchema.parse('bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb');
const confirmedAt = '2026-10-28T12:00:00.000Z';
const draft = (): GoalDraft => ({
  schemaVersion: 1,
  goalId,
  projectId,
  baseVersion: 0,
  intent: '验证加法结果',
  plugin: { id: 'synthetic-arithmetic', version: '1.0.0' },
  domainInput: { expression: '1 + 1' },
  acceptanceConfig: { expected: 2 },
  attachments: [{ name: 'example.txt', sha256: 'a'.repeat(64), bytes: 12 }],
  budget: { maxCandidates: 10, maxDurationMs: 60_000 },
});
const domainValidator: GoalDomainValidator = value => {
  const domain = z.object({ expression: z.string().min(1) }).passthrough().safeParse(value.domainInput);
  const acceptance = z.object({ expected: z.number().int() }).passthrough().safeParse(value.acceptanceConfig);
  if (!domain.success || !acceptance.success) return { valid: false, issues: [{ kind: 'invalid', path: ['domainInput'], message: '合成领域输入无效。' }] };
  if (domain.data.expression === 'conflict') return { valid: false, issues: [{ kind: 'conflict', path: ['acceptanceConfig', 'expected'], message: '合成领域冲突。' }] };
  return { valid: true, domainInput: domain.data, acceptanceConfig: acceptance.data };
};
const command = (value: unknown = draft()) => ({ kind: 'confirm_goal', draft: value, confirmedAt });

test('边界：合法草稿仅在显式确认命令后形成版本 1', () => {
  const result = confirmGoal(command(), domainValidator);
  assert.equal(result.kind, 'confirmed');
  if (result.kind !== 'confirmed') return;
  assert.equal(result.spec.schemaVersion, 1);
  assert.equal(result.spec.goalId, goalId);
  assert.equal(result.spec.projectId, projectId);
  assert.equal(result.spec.version, 1);
  assert.equal(result.spec.confirmedAt, confirmedAt);
  assert.match(result.spec.goalHash, /^[0-9a-f]{64}$/);
  assert.deepEqual(result.spec.content.domainInput, { expression: '1 + 1' });
  assert.equal('verified' in result.spec, false);
  assert.equal('challenged' in result.spec, false);
});

test('边界：缺少确认命令或 confirmed:true 均不能授权', () => {
  const wrongCommand = confirmGoal({ ...command(), kind: 'save_draft' }, domainValidator);
  assert.equal(wrongCommand.kind, 'rejected');
  const selfConfirmed = confirmGoal(command({ ...draft(), confirmed: true }), domainValidator);
  assert.equal(selfConfirmed.kind, 'rejected');
});

test('边界：缺失字段、未知字段、空意图和非法附件/预算均拒绝', () => {
  const cases: unknown[] = [
    { ...draft(), intent: '   ' },
    { ...draft(), unknown: true },
    { ...draft(), budget: { maxCandidates: 0, maxDurationMs: 1000 } },
    { ...draft(), budget: { maxCandidates: 2, maxDurationMs: Number.POSITIVE_INFINITY } },
    { ...draft(), attachments: [{ name: 'bad', sha256: 'A'.repeat(64), bytes: 1 }] },
    { ...draft(), attachments: [{ name: 'bad', sha256: 'a'.repeat(63), bytes: 1 }] },
    { ...draft(), domainInput: new Date(0) },
    { ...draft(), acceptanceConfig: { expected: Number.NaN } },
  ];
  const missing: Record<string, unknown> = { ...draft() };
  delete missing.intent;
  cases.push(missing);
  for (const value of cases) {
    const result = confirmGoal(command(value), domainValidator);
    assert.equal(result.kind, 'rejected', JSON.stringify(value));
    if (result.kind === 'rejected') assert.ok(result.issues.length > 0);
  }
});

test('领域校验：没有校验器时明确拒绝且不产生锁定版本', () => {
  const result = confirmGoal(command());
  assert.deepEqual(result, {
    kind: 'rejected',
    issues: [{ kind: 'missing', path: [], message: '缺少目标领域校验器，无法确认。' }],
  });
});

test('领域校验：正常冲突保留稳定类别和字段路径', () => {
  const value = { ...draft(), domainInput: { expression: 'conflict' } };
  const result = confirmGoal(command(value), domainValidator);
  assert.deepEqual(result, {
    kind: 'rejected',
    issues: [{ kind: 'conflict', path: ['acceptanceConfig', 'expected'], message: '合成领域冲突。' }],
  });
});

test('领域校验：校验器异常与普通不通过分别返回', () => {
  const result = confirmGoal(command(), () => { throw new Error('synthetic validator failure'); });
  assert.deepEqual(result, { kind: 'validator_error', message: '目标领域校验器执行失败。' });
});

function confirmed(value = draft(), previous?: GoalSpec, at = confirmedAt): GoalSpec {
  const result = confirmGoal({ ...command(value), ...(previous ? { previous } : {}), confirmedAt: at }, domainValidator);
  assert.ok(result.kind === 'confirmed' || result.kind === 'unchanged', JSON.stringify(result));
  if (result.kind !== 'confirmed' && result.kind !== 'unchanged') throw new Error('unreachable');
  return result.spec;
}

test('版本：相同内容重复确认返回未改变的前一版本', () => {
  const first = confirmed();
  const repeated = confirmed({ ...draft(), baseVersion: 1 }, first, '2026-10-29T12:00:00.000Z');
  assert.deepEqual(repeated, first);
  assert.equal(repeated.version, 1);
  assert.equal(repeated.confirmedAt, confirmedAt);
});

test('版本：每类实质内容改变都产生 n+1 和不同哈希', () => {
  const first = confirmed();
  const changes: [string, (value: GoalDraft) => GoalDraft][] = [
    ['意图', value => ({ ...value, intent: '验证另一个结果' })],
    ['插件 ID', value => ({ ...value, plugin: { ...value.plugin, id: 'other-plugin' } })],
    ['插件版本', value => ({ ...value, plugin: { ...value.plugin, version: '1.0.1' } })],
    ['领域输入', value => ({ ...value, domainInput: { expression: '2 + 2' } })],
    ['验收配置', value => ({ ...value, acceptanceConfig: { expected: 3 } })],
    ['附件内容', value => ({ ...value, attachments: [{ ...value.attachments[0]!, sha256: 'b'.repeat(64) }] })],
    ['预算', value => ({ ...value, budget: { ...value.budget, maxCandidates: 11 } })],
  ];
  for (const [name, change] of changes) {
    const next = confirmed({ ...change(draft()), baseVersion: 1 }, first);
    assert.equal(next.version, 2, name);
    assert.notEqual(next.goalHash, first.goalHash, name);
    assert.deepEqual(first.version, 1, `${name}不得改写前一版本`);
  }
});

test('BUG-0074：前一 Goal 内容必须匹配其哈希，不能按旧哈希返回 unchanged', () => {
  const first = confirmed();
  const altered = structuredClone(first);
  altered.content.intent = '被篡改的验收意图';
  const result = confirmGoal({ ...command({ ...draft(), baseVersion: 1 }), previous: altered }, domainValidator);
  assert.equal(result.kind, 'rejected');
  if (result.kind === 'rejected') {
    assert.equal(result.issues[0]?.kind, 'conflict');
    assert.deepEqual(result.issues[0]?.path, ['previous', 'goalHash']);
  }
});

test('基准：过期版本、不同 Goal 或不同 Project 均拒绝', () => {
  const first = confirmed();
  for (const value of [
    { ...draft(), baseVersion: 0 },
    { ...draft(), baseVersion: 1, goalId: goalIdSchema.parse('cccccccc-cccc-4ccc-8ccc-cccccccccccc') },
    { ...draft(), baseVersion: 1, projectId: projectIdSchema.parse('dddddddd-dddd-4ddd-8ddd-dddddddddddd') },
  ]) {
    const result = confirmGoal({ ...command(value), previous: first }, domainValidator);
    assert.equal(result.kind, 'rejected');
    if (result.kind === 'rejected') assert.equal(result.issues[0]?.kind, 'conflict');
  }
  assert.equal(first.version, 1);
});

test('哈希：对象构造顺序不影响内容身份，数组顺序保留', () => {
  const left = draft();
  left.domainInput = { expression: '1 + 1', metadata: { alpha: 1, beta: 2 } };
  const right = draft();
  right.domainInput = { metadata: { beta: 2, alpha: 1 }, expression: '1 + 1' };
  assert.equal(confirmed(left).goalHash, confirmed(right).goalHash);

  const attachments = [
    { name: 'a.txt', sha256: 'a'.repeat(64), bytes: 1 },
    { name: 'b.txt', sha256: 'b'.repeat(64), bytes: 2 },
  ];
  const forward = confirmed({ ...draft(), attachments }).goalHash;
  const reversed = confirmed({ ...draft(), attachments: [...attachments].reverse() }).goalHash;
  assert.notEqual(forward, reversed);
});

test('哈希：GoalId、Project 和确认时间是独立记录元数据', () => {
  const first = confirmed();
  const other = confirmed({ ...draft(),
    goalId: goalIdSchema.parse('cccccccc-cccc-4ccc-8ccc-cccccccccccc'),
    projectId: projectIdSchema.parse('dddddddd-dddd-4ddd-8ddd-dddddddddddd'),
  }, undefined, '2030-01-01T00:00:00.000Z');
  assert.equal(other.goalHash, first.goalHash);
  assert.notEqual(other.goalId, first.goalId);
  assert.notEqual(other.projectId, first.projectId);
  assert.notEqual(other.confirmedAt, first.confirmedAt);
});

test('哈希：固定规范化文本匹配独立预期摘要', () => {
  const first = confirmed();
  assert.equal(first.goalHash, 'c1dd7b36e914baff5d4916edcd5f33389f877e392c9c64cf06c3bd380ca8fe0c');
});

test('不可变性：修改原草稿和嵌套输入不影响已确认快照', () => {
  const domainInput = { expression: '1 + 1', metadata: { nested: { score: 1 } } };
  const value = { ...draft(), domainInput };
  const spec = confirmed(value);
  value.intent = '被后续编辑的意图';
  domainInput.metadata.nested.score = 99;
  value.attachments[0]!.bytes = 999;
  value.budget.maxCandidates = 999;
  assert.equal(spec.content.intent, '验证加法结果');
  assert.deepEqual(spec.content.domainInput, { expression: '1 + 1', metadata: { nested: { score: 1 } } });
  assert.equal(spec.content.attachments[0]?.bytes, 12);
  assert.equal(spec.content.budget.maxCandidates, 10);
});

test('不可变性：输出及其所有嵌套对象在运行时冻结', () => {
  const spec = confirmed();
  assert.equal(Object.isFrozen(spec), true);
  assert.equal(Object.isFrozen(spec.content), true);
  assert.equal(Object.isFrozen(spec.content.plugin), true);
  assert.equal(Object.isFrozen(spec.content.attachments[0]), true);
  assert.equal(Object.isFrozen(spec.content.budget), true);
  assert.throws(() => { spec.content.budget.maxCandidates = 99; }, TypeError);
  assert.throws(() => { spec.content.attachments.push(...spec.content.attachments); }, TypeError);
  assert.equal(spec.content.budget.maxCandidates, 10);
  assert.equal(spec.content.attachments.length, 1);
});

test('不可变性：领域校验器返回对象也与快照脱离引用', () => {
  const domainInput = { expression: '1 + 1', nested: { value: 1 } };
  const acceptanceConfig = { expected: 2, nested: { required: true } };
  const result = confirmGoal(command(), () => ({ valid: true, domainInput, acceptanceConfig }));
  assert.equal(result.kind, 'confirmed');
  domainInput.nested.value = 99;
  acceptanceConfig.nested.required = false;
  if (result.kind !== 'confirmed') return;
  assert.deepEqual(result.spec.content.domainInput, { expression: '1 + 1', nested: { value: 1 } });
  assert.deepEqual(result.spec.content.acceptanceConfig, { expected: 2, nested: { required: true } });
});

test('边界：缺失字段和浮动插件版本使用不同问题类别', () => {
  const missing: Record<string, unknown> = { ...draft() };
  delete missing.intent;
  const missingResult = confirmGoal(command(missing), domainValidator);
  assert.equal(missingResult.kind, 'rejected');
  if (missingResult.kind === 'rejected') assert.equal(missingResult.issues[0]?.kind, 'missing');

  const latestResult = confirmGoal(command({ ...draft(), plugin: { id: 'p', version: 'latest' } }), domainValidator);
  assert.equal(latestResult.kind, 'rejected');
  if (latestResult.kind === 'rejected') assert.equal(latestResult.issues[0]?.kind, 'unsupported');
});

test('BUG-0076：插件版本只接受精确 semver，拒绝范围、通配符和移动别名', () => {
  for (const version of ['^1.0.0', '~1.0.0', '1.x', '*', 'next', 'latest', 'v1.0.0', '=1.0.0', '1.0', '1.0.0 || 2.0.0']) {
    const result = confirmGoal(command({ ...draft(), plugin: { id: 'p', version } }), domainValidator);
    assert.equal(result.kind, 'rejected', version);
    if (result.kind === 'rejected') {
      assert.equal(result.issues[0]?.kind, 'unsupported', version);
      assert.deepEqual(result.issues[0]?.path, ['draft', 'plugin', 'version'], version);
    }
  }
  for (const version of ['0.0.0', '1.2.3', '1.2.3-beta.1', '1.2.3+build.7']) {
    assert.equal(confirmGoal(command({ ...draft(), plugin: { id: 'p', version } }), domainValidator).kind, 'confirmed', version);
  }
});

test('BUG-0079：问题类别依据原始输入路径区分缺失与非法值', () => {
  const wrongIntent = confirmGoal(command({ ...draft(), intent: 42 }), domainValidator);
  assert.equal(wrongIntent.kind, 'rejected');
  if (wrongIntent.kind === 'rejected') {
    assert.equal(wrongIntent.issues[0]?.kind, 'invalid');
    assert.deepEqual(wrongIntent.issues[0]?.path, ['draft', 'intent']);
  }

  const missingInput: Record<string, unknown> = { ...draft() };
  delete missingInput.domainInput;
  const missing = confirmGoal(command(missingInput), domainValidator);
  assert.equal(missing.kind, 'rejected');
  if (missing.kind === 'rejected') {
    assert.equal(missing.issues[0]?.kind, 'missing');
    assert.deepEqual(missing.issues[0]?.path, ['draft', 'domainInput']);
  }

  const nested = confirmGoal(command({ ...draft(), budget: { maxCandidates: '10', maxDurationMs: 1000 } }), domainValidator);
  assert.equal(nested.kind, 'rejected');
  if (nested.kind === 'rejected') {
    assert.equal(nested.issues[0]?.kind, 'invalid');
    assert.deepEqual(nested.issues[0]?.path, ['draft', 'budget', 'maxCandidates']);
  }
});

test('边界：具体大小、嵌套和 JSON 运行时对象上限均执行', () => {
  const deep: Record<string, unknown> = {}; let cursor = deep;
  for (let index = 0; index < 17; index++) { const next: Record<string, unknown> = {}; cursor.next = next; cursor = next; }
  const manyKeys = Object.fromEntries(Array.from({ length: 257 }, (_, index) => [`key${index}`, index]));
  const values: unknown[] = [
    { ...draft(), intent: 'x'.repeat(20_001) },
    { ...draft(), attachments: Array.from({ length: 65 }, (_, index) => ({ name: String(index), sha256: 'a'.repeat(64), bytes: 1 })) },
    { ...draft(), domainInput: 'x'.repeat(10_001) },
    { ...draft(), domainInput: new Array(1001).fill(0) },
    { ...draft(), domainInput: manyKeys },
    { ...draft(), domainInput: deep },
    { ...draft(), domainInput: new Map([['key', 'value']]) },
    { ...draft(), domainInput: new Set(['value']) },
    { ...draft(), domainInput: () => true },
    { ...draft(), domainInput: 1n },
    { ...draft(), confirmedAt: 'not-a-time' },
  ];
  for (const value of values) {
    const result = confirmGoal(command(value), domainValidator);
    assert.equal(result.kind, 'rejected');
  }
});

test('边界：草稿循环 JSON 返回 invalid 而不是抛出异常', () => {
  const cyclic: Record<string, unknown> = { expression: '1 + 1' };
  cyclic.self = cyclic;
  const result = confirmGoal(command({ ...draft(), domainInput: cyclic }), domainValidator);
  assert.equal(result.kind, 'rejected');
  if (result.kind === 'rejected') assert.ok(result.issues.some(issue => issue.kind === 'invalid'));
});

test('边界：领域校验器循环输出返回 invalid 而不是抛出异常', () => {
  const cyclic: Record<string, unknown> = { expression: '1 + 1' };
  cyclic.self = cyclic;
  const result = confirmGoal(command(), () => ({ valid: true, domainInput: cyclic, acceptanceConfig: { expected: 2 } }));
  assert.equal(result.kind, 'rejected');
  if (result.kind === 'rejected') assert.ok(result.issues.some(issue => issue.kind === 'invalid'));
});

test('BUG-0069：超深原始 JSON 与浅层循环都在递归解析前结构化拒绝', () => {
  const deep = JSON.parse(`${'{"next":'.repeat(3000)}0${'}'.repeat(3000)}`);
  const deepResult = confirmGoal(command({ ...draft(), domainInput: deep }), domainValidator);
  assert.equal(deepResult.kind, 'rejected');
  if (deepResult.kind === 'rejected') assert.ok(deepResult.issues.some(issue => issue.kind === 'invalid'));

  const cyclic: Record<string, unknown> = { expression: '1 + 1' };
  let cursor = cyclic;
  for (let index = 0; index < 10; index++) { const next: Record<string, unknown> = {}; cursor.next = next; cursor = next; }
  cursor.self = cyclic;
  const cyclicResult = confirmGoal(command({ ...draft(), domainInput: cyclic }), domainValidator);
  assert.equal(cyclicResult.kind, 'rejected');
  if (cyclicResult.kind === 'rejected') assert.ok(cyclicResult.issues.some(issue => issue.kind === 'invalid'));

  const outputResult = confirmGoal(command(), () => ({ valid: true, domainInput: deep, acceptanceConfig: { expected: 2 } }));
  assert.equal(outputResult.kind, 'rejected');
});

test('BUG-0077：JSON 自带的 __proto__ 键在解析前拒绝，不会静默消失', () => {
  const domainInput = JSON.parse('{"expression":"1 + 1","__proto__":{"required":true}}');
  const result = confirmGoal(command({ ...draft(), domainInput }), domainValidator);
  assert.equal(result.kind, 'rejected');
  if (result.kind === 'rejected') {
    assert.ok(result.issues.some(issue => issue.kind === 'invalid' && issue.path.includes('__proto__')));
  }
});

test('边界：共享但非循环的对象引用仍可作为 JSON 内容确认', () => {
  const shared = { score: 1 };
  const domainInput = { expression: '1 + 1', first: shared, second: shared };
  const result = confirmGoal(command(), () => ({ valid: true, domainInput, acceptanceConfig: { expected: 2 } }));
  assert.equal(result.kind, 'confirmed');
});

test('结论：确认只锁定标准，不附带候选评估状态', () => {
  const result = confirmGoal(command(), domainValidator);
  assert.equal(result.kind, 'confirmed');
  assert.equal('candidate' in result, false);
  assert.equal('evaluation' in result, false);
  if (result.kind === 'confirmed') {
    assert.equal('verified' in result.spec.content, false);
    assert.equal('challenged' in result.spec.content, false);
  }
});
