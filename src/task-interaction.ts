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
      description: '需要用户确认、选择或补充信息时必须调用，普通聊天提问不能代替待办。用 kind="questions" 按任务生成1–3个缺失问题，以选择为主；选项只给实质答案，不生成通用“其他/自定义”兜底项，界面统一提供末项填写入口。来源范围、交付方式等可选择的决策必须给2–5个相关预设答案；每题一份答案，用户选一项或在最后的其他中自行填写。预设答案为单选，不得声称可多选；多个要求可写在其他答案中。仅用户特有的主题、路径等无法合理枚举的值可无选项，必须填写 inputReason；不能把所有问题默认做成文本框，不能虚构业务选项。不重复询问已知信息；推荐须说明理由、不预选。单一确需自由输入的问题也可用 kind="input"，单项选择可用 choice，不用 input 规避选择要求。授权必须用 confirmation 明确请求同意或拒绝。工具等待实际回答后继续当前任务。',
      parameters: Type.Object({
        kind: Type.Union([Type.Literal('confirmation'), Type.Literal('choice'), Type.Literal('input'), Type.Literal('questions')]),
        prompt: Type.String({ minLength: 1, maxLength: 4000 }),
        options: Type.Optional(Type.Array(optionParameters, { maxItems: 8 })),
        questions: Type.Optional(Type.Array(Type.Object({ id: Type.String({ minLength: 1, maxLength: 80 }),
          prompt: Type.String({ minLength: 1, maxLength: 500 }), description: Type.Optional(Type.String({ maxLength: 1000 })),
          required: Type.Boolean(), placeholder: Type.Optional(Type.String({ maxLength: 300 })),
          inputReason: Type.Optional(Type.String({ minLength: 1, maxLength: 300, description: '无选项时必填：为什么此题只能由用户自由填写，无法合理枚举？可供选择的决策应提供相关选项。' })),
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
