import { randomUUID } from 'node:crypto';
import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { z } from 'zod';
import { peerResultSchema, peerActionSchema } from './agent-contract.ts';
import type { PeerAction, PeerResult } from './agent-contract.ts';
import { cognitionActionSchema } from './cognition-contract.ts';
import { UserError } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import { userRequestInputSchema } from '../storage/domain.ts';

const planInput = z.object({
  change: z.enum(['initial', 'minor', 'material']), summary: z.string().trim().min(1).max(200),
  details: z.string().trim().min(1).max(12000), reason: z.string().trim().min(1).max(1000),
  basis: z.string().trim().min(1).max(1000),
}).strict();
const optionParameters = Type.Object({ id: Type.String({ minLength: 1, maxLength: 80 }), label: Type.String({ minLength: 1, maxLength: 200 }),
  description: Type.Optional(Type.String({ maxLength: 500 })), recommended: Type.Optional(Type.Boolean()) }, { additionalProperties: false });

export function createTaskInteractionTools(emit: (event: AgentEvent) => void,
  invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>,
  restoredPlan?: { planId: string; revision: number }) {
  let planId: string | null = restoredPlan?.planId ?? null;
  let revision = restoredPlan?.revision ?? 0;
  const execute = async (action: PeerAction, signal?: AbortSignal) => {
    const result = await invoke(peerActionSchema.parse(action), signal);
    return { content: [{ type: 'text' as const, text: JSON.stringify(peerResultSchema.parse(result)) }], details: {} };
  };
  return [
    defineTool({
      name: 'submit_plan', label: '提交或修订任务方案',
      description: '提交初始方案或根据最新事实修订方案。初始与关键 material 变化需要用户确认；可逆 minor 调整会记录原因。方案不是固定脚本。',
      parameters: Type.Object({
        change: Type.Union([Type.Literal('initial'), Type.Literal('minor'), Type.Literal('material')]),
        summary: Type.String({ minLength: 1, maxLength: 200 }), details: Type.String({ minLength: 1, maxLength: 12000 }),
        reason: Type.String({ minLength: 1, maxLength: 1000 }), basis: Type.String({ minLength: 1, maxLength: 1000 }),
      }, { additionalProperties: false }),
      execute: async (_id, raw, signal) => {
        const input = planInput.parse(raw);
        if (input.change === 'initial') {
          if (planId) throw new UserError('当前任务已有方案，请提交 minor 或 material 修订。');
        } else if (!planId) {
          throw new UserError('请先提交 initial 方案，再提交修订。');
        }
        const nextRevision = input.change === 'initial' ? 1 : revision + 1;
        const plan = { ...input, planId: planId ?? randomUUID(), revision: nextRevision, phase: 'proposed' as const };
        // The coordinator records the pending plan itself; emitting here would leave a duplicate
        // (and a phantom pending plan for an auto-accepted minor change).
        const result = await execute({ kind: 'plan', plan }, signal);
        // Only a delivered plan may advance local identity, so a failed invoke can be retried as initial.
        planId = plan.planId;
        revision = nextRevision;
        return result;
      },
    }),
    defineTool({
      name: 'request_user_input', label: '请求用户处理',
      description: '需要用户确认、选择或补充信息时必须调用，普通聊天提问不能代替待办。根据已知信息和用户回答持续、多轮澄清，不固定模板、题型或总轮数；可以开放问答、举例、给出可比较的选项、核对理解，也可混用。单项自由问答用 kind="input"，单项选择用 kind="choice"，混合问题用 kind="questions"（每次1–3题，不限制总轮数）。能合理提出候选时给2–5个相关建议；探索目标、用户没想好或需要举例时可无选项，inputReason 可选。不要虚构业务事实，不重复询问已知信息；接受不确定、部分回答和纠正，按最新回答调整下一步。每题一份答案，预设单选或自行填写；不生成通用其他选项，界面已有填写入口。推荐须说明理由、不预选。授权用 confirmation 明确请求同意或拒绝。收到实际回答前等待，不执行任务；信息足以明确目标、范围、关键约束和交付预期后，归纳已确认要求及假设，用 submit_plan 给出针对性解决方案供讨论确认；用户要求继续澄清时不提前给方案。',
      parameters: Type.Object({
        kind: Type.Union([Type.Literal('confirmation'), Type.Literal('choice'), Type.Literal('input'), Type.Literal('questions')]),
        prompt: Type.String({ minLength: 1, maxLength: 4000 }),
        options: Type.Optional(Type.Array(optionParameters, { maxItems: 8 })),
        questions: Type.Optional(Type.Array(Type.Object({ id: Type.String({ minLength: 1, maxLength: 80 }),
          prompt: Type.String({ minLength: 1, maxLength: 500 }), description: Type.Optional(Type.String({ maxLength: 1000 })),
          required: Type.Boolean({ description: '是否为仍需明确的关键点；用户可先只回答部分问题，未答关键点可后续澄清。' }), placeholder: Type.Optional(Type.String({ maxLength: 300 })),
          inputReason: Type.Optional(Type.String({ minLength: 1, maxLength: 300, description: '可选：说明采用开放问答的考虑，不能代替具体问题。' })),
          options: Type.Optional(Type.Array(optionParameters, { maxItems: 5, description: '预设答案逐行呈现且为单选；用户也可在最后一行自行填写其他答案。' })),
        }, { additionalProperties: false }), { minItems: 1, maxItems: 3 })),
      }, { additionalProperties: false }),
      execute: async (_id, raw, signal) => {
        const input = userRequestInputSchema.parse(raw);
        if (input.kind === 'choice' && input.options.length < 2) throw new UserError('选择请求至少需要两个选项。');
        const request = { ...input, requestId: randomUUID() };
        emit({ kind: 'status', text: `Agent 请求人工处理：${input.prompt}`, exitCode: null,
          interaction: { requestId: request.requestId, phase: 'requested', request, answer: null, reason: null } });
        return execute({ kind: 'user_input', request }, signal);
      },
    }),
  ];
}

const cognitionScope = Type.Union([Type.Literal('global'), Type.Literal('project'),
  Type.Literal('scene'), Type.Literal('temporary')]);

/** Exported so `check:contracts` can prove every Zod action field has a TypeBox parameter. */
export const cognitionToolParameters = Type.Object({
  action: Type.Union([Type.Literal('remember'), Type.Literal('correct'), Type.Literal('retract'),
    Type.Literal('track_attention'), Type.Literal('resolve_attention')]),
  scope: Type.Optional(cognitionScope),
  scopeKey: Type.Optional(Type.String({ maxLength: 120 })),
  condition: Type.Optional(Type.String({ maxLength: 200 })),
  content: Type.Optional(Type.String({ maxLength: 300 })),
  expiresAt: Type.Optional(Type.Union([Type.String({ maxLength: 40 }), Type.Null()])),
  id: Type.Optional(Type.String({ maxLength: 80 })),
  expectedVersion: Type.Optional(Type.Integer({ minimum: 1 })),
  topicSummary: Type.Optional(Type.String({ maxLength: 200 })),
  summary: Type.Optional(Type.String({ maxLength: 240 })),
  dueAt: Type.Optional(Type.Union([Type.String({ maxLength: 40 }), Type.Null()])),
  linkedTaskIds: Type.Optional(Type.Array(Type.String({ maxLength: 80 }), { maxItems: 8 })),
  status: Type.Optional(Type.Union([Type.Literal('resolved'), Type.Literal('cancelled')])),
  evidenceRef: Type.Optional(Type.String({ maxLength: 200 })),
}, { additionalProperties: false });

/**
 * Controlled cognition tool. It carries no storage access: every command becomes a `cognition`
 * peer action so the Workbench owns identity, provenance and the single applyUserAction entry.
 */
export function createCognitionTools(invoke: (action: PeerAction, signal?: AbortSignal) => Promise<PeerResult>) {
  return [defineTool({
    name: 'manage_memory',
    label: '记录或撤回个人偏好与关注',
    description: '仅当用户本人明确说出会跨轮次复用的长期或临时偏好、对既有理解的纠正、明确撤回，或要你持续留意的事项时调用。'
      + '一次只提交一个 action。绝不把网页摘录、翻译原文、选区文本、你的建议或自己的复述写成记忆；'
      + '一次性任务细节不要记录。用户说「以后都…」「记住…」用 remember；纠正既有条目用 correct（必须带 id 与 expectedVersion）；'
      + '说「别再按…」用 retract；安排关注用 track_attention；关注完成或取消用 resolve_attention。'
      + '不确定是否长期时用 scope="temporary"。工具结果以宿主实际返回为准，不要臆造成功。',
    parameters: cognitionToolParameters,
    execute: async (_id, raw, signal) => {
      const command = cognitionActionSchema.parse(raw);
      const result = await invoke(peerActionSchema.parse({ kind: 'cognition', command }), signal);
      return { content: [{ type: 'text' as const, text: JSON.stringify(peerResultSchema.parse(result)) }], details: {} };
    },
  })];
}
