import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';

const path = z.string().regex(/^\/[^\x00-\x1f\x7f]*$/);
const permissions = z.strictObject({
  network: z.strictObject({ enabled: z.boolean().nullish() }).nullish(),
  fileSystem: z.strictObject({
    read: z.array(path).nullish(), write: z.array(path).nullish(),
    entries: z.array(z.strictObject({
      access: z.enum(['read','write']),
      path: z.strictObject({ type: z.literal('path'), path }),
    })).nullish(),
    globScanMaxDepth: z.number().int().positive().nullish(),
  }).nullish(),
});

export function describePermissions(value: unknown) {
  const profile = permissions.safeParse(value).data;
  if (!profile) return;
  const fs = profile.fileSystem;
  const items = [
    ...(profile.network?.enabled ? ['允许网络访问'] : []),
    ...(fs?.read ?? []).map(p => '读取 '+p),
    ...(fs?.write ?? []).map(p => '写入 '+p),
    ...(fs?.entries ?? []).map(e => (e.access === 'read' ? '读取 ' : '写入 ')+e.path.path),
  ];
  if (items.length) return { summary: [...new Set(items)].join('\n'), profile };
}

const question = z.object({
  id: z.string().min(1), question: z.string().trim().min(1),
  isSecret: z.literal(false).optional(), isOther: z.boolean().optional(),
  options: z.array(z.object({ label: z.string().trim().min(1), description: z.string() })).nullish(),
});
export const questionsSchema = z.array(question).nonempty().refine(qs => new Set(qs.map(q => q.id)).size === qs.length);
export type CodexQuestion = z.infer<typeof question>;

const changes = z.array(z.object({
  path, kind: z.object({ type: z.enum(['add','update','delete']), move_path: path.nullish() }),
})).nonempty();
export function describeChanges(value: unknown) {
  return changes.safeParse(value).data?.map(({ path, kind }) =>
    ({ add:'新增', update:'修改', delete:'删除' })[kind.type]+' '+path+(kind.move_path ? ' → '+kind.move_path : '')).join('\n');
}

// Only answer confirmation forms. Never infer free text, credentials or persistent consent.
const confirmation = z.object({
  type: z.literal('object'),
  properties: z.record(z.string(), z.object({
    type: z.literal('string'), enum: z.array(z.string()),
  })).default({}),
  required: z.array(z.string()).default([]),
});

export function confirmationOptions(schema: unknown, allowPersistent = true) {
  const form = confirmation.safeParse(schema).data;
  if (!form) return;
  const fields = Object.entries(form.properties);
  if (!fields.length && !form.required.length) return { accept:{action:'accept',content:{}} };
  if (fields.length !== 1) return;
  const [key, field] = fields[0]!;
  if (!/^(decision|approval|persist|scope|permission)$/i.test(key) || form.required.some(k => k !== key)) return;
  const once = field.enum.find(value => /^(once|allow_once|accept_once|approve_once|this_time)$/i.test(value));
  if (!once) return;
  const response = (value: string) => ({action:'accept', content:{[key]:value}});
  const session = field.enum.find(v => /^(allow_|approve_|accept_)?session$/i.test(v));
  const always = field.enum.find(v => /^(allow_|approve_|accept_)?always$/i.test(v));
  return {
    accept:response(once),
    session:session ? {detail:'由 MCP 服务在本次会话内处理此授权。', result:response(session)} : undefined,
    persistent:allowPersistent && always ? {detail:'由 MCP 服务保存此授权，会话结束后仍可能生效。',result:response(always)} : undefined,
  };
}

export type Grant = { detail:string; result:unknown };

export function sessionGrant(result:unknown): Grant {
  return {detail:'本次 Codex 会话内，匹配的操作可免确认。Wick 释放会话后失效。', result};
}

export function commandGrants(params: {
  availableDecisions?:unknown; proposedExecpolicyAmendment?:unknown; proposedNetworkPolicyAmendments?:unknown;
  networkApprovalContext?:{host:string} | null; kind?:string; additionalPermissions?:unknown;
}) {
  if (params.kind === 'writeStdin' || params.additionalPermissions != null) return {};
  const choices = params.availableDecisions;
  const offered = (decision: unknown) => choices == null ||
    (Array.isArray(choices) && choices.some(c => isDeepStrictEqual(c,decision)));
  const session = offered('acceptForSession') ? sessionGrant({decision:'acceptForSession'}) : undefined;
  const host = params.networkApprovalContext?.host;
  if (host !== undefined) {
    const allow = {host,action:'allow'};
    const decision = {applyNetworkPolicyAmendment:{network_policy_amendment:allow}};
    if (host.trim() && Array.isArray(params.proposedNetworkPolicyAmendments) &&
        params.proposedNetworkPolicyAmendments.some(rule => isDeepStrictEqual(rule,allow)) && offered(decision)) {
      return {session,persistent:{detail:'Codex 将保存网络规则，允许访问主机 '+JSON.stringify(host),result:{decision}}};
    }
  } else {
    const prefix = z.array(z.string().min(1)).nonempty().safeParse(params.proposedExecpolicyAmendment).data;
    const decision = {acceptWithExecpolicyAmendment:{execpolicy_amendment:prefix}};
    if (prefix && offered(decision)) {
      return {session,persistent:{detail:'Codex 将保存命令前缀 '+JSON.stringify(prefix)+'，后续参数不同也可能匹配。',result:{decision}}};
    }
  }
  return {session};
}
