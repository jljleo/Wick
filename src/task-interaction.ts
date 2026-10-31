import { randomUUID } from 'node:crypto';
import { defineTool } from '@earendil-works/pi-coding-agent';
import { Type } from 'typebox';
import { z } from 'zod';
import { peerResultSchema, peerActionSchema } from './agent-contract.ts';
import type { PeerAction, PeerResult } from './agent-contract.ts';
import { UserError } from './domain.ts';
import type { AgentEvent } from './domain.ts';
import { userRequestInputSchema } from './domain.ts';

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
          planId = randomUUID(); revision = 1;
        } else {
          if (!planId) throw new UserError('请先提交 initial 方案，再提交修订。');
          revision += 1;
        }
        const plan = { ...input, planId, revision, phase: 'proposed' as const };
        emit({ kind: input.change === 'material' ? 'status' : 'change',
          text: input.change === 'initial' ? `初始方案：${input.summary}` : `方案修订 ${revision}：${input.summary}`,
          exitCode: null, plan });
        return execute({ kind: 'plan', plan }, signal);
      },
    }),
    defineTool({
      name: 'request_user_input', label: '请求用户处理',
      description: '需要用户确认、选择或补充信息时必须调用，普通聊天提问不能代替待办。优先用 kind="questions" 按任务生成1–3个缺失的关键问题，每题提供相关选项且允许自由补充，不重复询问已知信息；推荐项必须说明理由，不预先替用户作答。单项自由文本可用 kind="input"，单项选择可用 choice；授权必须用 confirmation 明确请求同意或拒绝。工具等待用户回答后继续当前任务。',
      parameters: Type.Object({
        kind: Type.Union([Type.Literal('confirmation'), Type.Literal('choice'), Type.Literal('input'), Type.Literal('questions')]),
        prompt: Type.String({ minLength: 1, maxLength: 4000 }),
        options: Type.Optional(Type.Array(optionParameters, { maxItems: 8 })),
        questions: Type.Optional(Type.Array(Type.Object({ id: Type.String({ minLength: 1, maxLength: 80 }),
          prompt: Type.String({ minLength: 1, maxLength: 500 }), description: Type.Optional(Type.String({ maxLength: 1000 })),
          required: Type.Boolean(), placeholder: Type.Optional(Type.String({ maxLength: 300 })),
          options: Type.Optional(Type.Array(optionParameters, { maxItems: 5 })),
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
