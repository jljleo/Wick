import { createHash } from 'node:crypto';
import { z } from 'zod';
import { projectId } from './domain.ts';

export const goalId = z.uuid().brand<'GoalId'>();
export type GoalId = z.infer<typeof goalId>;
export type GoalIssue = {
  kind: 'invalid' | 'missing' | 'conflict' | 'unsupported';
  path: (string | number)[];
  message: string;
};

function inspectJson(value: unknown, path: (string | number)[], depth: number, issues: GoalIssue[], ancestors: WeakSet<object>): boolean {
  if (typeof value === 'object' && value !== null && ancestors.has(value)) {
    issues.push({ kind: 'invalid', path, message: '领域 JSON 不能包含循环引用。' }); return true;
  }
  if (depth > 16) { issues.push({ kind: 'invalid', path, message: '领域 JSON 嵌套深度不能超过 16。' }); return false; }
  if (typeof value === 'string') {
    if (value.length > 10_000) issues.push({ kind: 'invalid', path, message: '领域 JSON 字符串不能超过 10000 字符。' });
    return false;
  }
  if (value === null || typeof value !== 'object') return false;
  ancestors.add(value);
  let cyclic = false;
  if (Array.isArray(value)) {
    if (value.length > 1000) issues.push({ kind: 'invalid', path, message: '领域 JSON 数组不能超过 1000 项。' });
    for (const [index, item] of value.entries()) cyclic = inspectJson(item, [...path, index], depth + 1, issues, ancestors) || cyclic;
  } else {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
      issues.push({ kind: 'invalid', path, message: '领域输入只能包含普通 JSON 对象。' });
    } else {
      const entries = Object.entries(value);
      if (entries.length > 256) issues.push({ kind: 'invalid', path, message: '领域 JSON 对象不能超过 256 个属性。' });
      for (const [key, item] of entries) cyclic = inspectJson(item, [...path, key], depth + 1, issues, ancestors) || cyclic;
    }
  }
  ancestors.delete(value);
  return cyclic;
}
const jsonValueSchema = z.json().superRefine((value, context) => {
  const issues: GoalIssue[] = [];
  const cyclic = inspectJson(value, [], 0, issues, new WeakSet());
  const serialized = cyclic ? null : JSON.stringify(value);
  if (serialized !== null && serialized.length > 100_000) issues.push({ kind: 'invalid', path: [], message: '领域 JSON 序列化后不能超过 100000 字符。' });
  for (const issue of issues) context.addIssue({ code: 'custom', message: issue.message, path: issue.path });
});
const requiredText = (max: number) => z.string().max(max).refine(value => value.trim().length > 0, '内容不能为空。');
const attachmentSchema = z.object({
  name: requiredText(256), sha256: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.number().int().positive().max(1_099_511_627_776),
}).strict();
const budgetSchema = z.object({
  maxCandidates: z.number().int().positive().max(100_000),
  maxDurationMs: z.number().int().positive().max(86_400_000),
}).strict();
const pluginSchema = z.object({
  id: requiredText(128),
  version: requiredText(64),
}).strict().superRefine((plugin, context) => {
  if (plugin.version.trim().toLowerCase() === 'latest') context.addIssue({
    code: 'custom', path: ['version'], message: '插件版本必须精确，不能使用 latest。', params: { category: 'unsupported' },
  });
});
const goalContentSchema = z.object({
  intent: requiredText(20_000), plugin: pluginSchema,
  domainInput: jsonValueSchema, acceptanceConfig: jsonValueSchema,
  attachments: z.array(attachmentSchema).max(64), budget: budgetSchema,
}).strict();
export const goalDraftSchema = goalContentSchema.extend({
  schemaVersion: z.literal(1), goalId, projectId,
  baseVersion: z.number().int().min(0).max(1_000_000),
}).strict();
export const goalSpecSchema = z.object({
  schemaVersion: z.literal(1), goalId, projectId,
  version: z.number().int().positive().max(1_000_000),
  confirmedAt: z.iso.datetime().max(64), goalHash: z.string().regex(/^[0-9a-f]{64}$/),
  content: goalContentSchema,
}).strict();
export type GoalDraft = z.infer<typeof goalDraftSchema>;
export type GoalSpec = z.infer<typeof goalSpecSchema>;
export type GoalDomainValidation = { valid: true; domainInput: unknown; acceptanceConfig: unknown }
  | { valid: false; issues: GoalIssue[] };
export type GoalDomainValidator = (draft: GoalDraft) => GoalDomainValidation;
export type GoalConfirmationResult = { kind: 'confirmed' | 'unchanged'; spec: GoalSpec }
  | { kind: 'rejected'; issues: GoalIssue[] }
  | { kind: 'validator_error'; message: string };
const confirmCommandSchema = z.object({
  kind: z.literal('confirm_goal'), draft: goalDraftSchema,
  previous: goalSpecSchema.optional(), confirmedAt: z.iso.datetime().max(64),
}).strict();

function zodIssues(error: z.ZodError): GoalIssue[] {
  return error.issues.map(issue => {
    const category = issue.code === 'custom' ? issue.params?.category : undefined;
    const kind = category === 'unsupported' || category === 'conflict' || category === 'invalid' ? category
      : issue.code === 'invalid_type' && issue.input === undefined ? 'missing' : 'invalid';
    return { kind, path: issue.path.map(key => typeof key === 'number' ? key : String(key)), message: issue.message };
  });
}
function immutable<T>(value: T): T {
  const clone = structuredClone(value);
  const freeze = (item: unknown) => {
    if (typeof item !== 'object' || item === null || Object.isFrozen(item)) return;
    for (const nested of Object.values(item)) freeze(nested);
    Object.freeze(item);
  };
  freeze(clone);
  return clone;
}
function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  return `{${Object.entries(value).sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0)
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`;
}
function lockedHash(content: GoalSpec['content']) {
  return createHash('sha256').update(canonical({ schemaVersion: 1, ...content })).digest('hex');
}

export function confirmGoal(input: unknown, validator?: GoalDomainValidator): GoalConfirmationResult {
  const parsed = confirmCommandSchema.safeParse(input);
  if (!parsed.success) return { kind: 'rejected', issues: zodIssues(parsed.error) };
  if (!validator) return { kind: 'rejected', issues: [{ kind: 'missing', path: [], message: '缺少目标领域校验器，无法确认。' }] };
  const { draft, previous, confirmedAt } = parsed.data;
  if (!previous && draft.baseVersion !== 0) return { kind: 'rejected', issues: [{ kind: 'conflict', path: ['baseVersion'], message: '首次确认的基准版本必须为 0。' }] };
  if (previous && (draft.baseVersion !== previous.version || draft.goalId !== previous.goalId || draft.projectId !== previous.projectId)) {
    return { kind: 'rejected', issues: [{ kind: 'conflict', path: ['baseVersion'], message: '草稿基准与前一 Goal 或版本不匹配。' }] };
  }
  let domain: GoalDomainValidation;
  try { domain = validator(draft); }
  catch { return { kind: 'validator_error', message: '目标领域校验器执行失败。' }; }
  if (!domain.valid) return { kind: 'rejected', issues: domain.issues };
  const domainInput = jsonValueSchema.safeParse(domain.domainInput);
  const acceptanceConfig = jsonValueSchema.safeParse(domain.acceptanceConfig);
  if (!domainInput.success || !acceptanceConfig.success) {
    return { kind: 'rejected', issues: [
      ...(!domainInput.success ? zodIssues(domainInput.error).map(issue => ({ ...issue, path: ['domainInput', ...issue.path] })) : []),
      ...(!acceptanceConfig.success ? zodIssues(acceptanceConfig.error).map(issue => ({ ...issue, path: ['acceptanceConfig', ...issue.path] })) : []),
    ] };
  }
  const content: GoalSpec['content'] = {
    intent: draft.intent, plugin: draft.plugin,
    domainInput: domainInput.data, acceptanceConfig: acceptanceConfig.data,
    attachments: draft.attachments, budget: draft.budget,
  };
  const goalHash = lockedHash(content);
  if (previous?.goalHash === goalHash) return { kind: 'unchanged', spec: immutable(previous) };
  const version = previous ? previous.version + 1 : 1;
  if (version > 1_000_000) return { kind: 'rejected', issues: [{ kind: 'unsupported', path: ['baseVersion'], message: '目标版本已达到本片上限。' }] };
  return { kind: 'confirmed', spec: immutable({ schemaVersion: 1, goalId: draft.goalId, projectId: draft.projectId,
    version, confirmedAt, goalHash, content }) };
}
