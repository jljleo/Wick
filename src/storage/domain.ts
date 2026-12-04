import { z } from 'zod';
import { usageEntrySchema } from './workspace-contract.ts';
import type { ModelFailure } from '../pi/model-failure.ts';

export const taskTitleSchema = z.string().trim().min(1).max(160);

export const messageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant', 'system']),
  text: z.string().max(100000),
  at: z.string(),
});
export type Message = z.infer<typeof messageSchema>;

export const browserEventSchema = z.object({
  executionId: z.uuid(), workerId: z.uuid(), session: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
  phase: z.enum(['started', 'finished']),
  outcome: z.enum(['completed', 'failed', 'timed_out', 'cancelled', 'unavailable']).nullable(),
  screenshots: z.array(z.string().min(1).max(1000).refine(value =>
    !value.startsWith('/') && !value.startsWith('\\') && !/^[A-Za-z]:[\\/]/.test(value) && !value.split(/[\\/]/).includes('..'))).max(4),
  truncated: z.boolean(),
}).strict().superRefine((event, context) => {
  if (event.phase === 'started' && (event.outcome !== null || event.screenshots.length)) {
    context.addIssue({ code: 'custom', message: '开始事件不能包含结果或截图。' });
  }
  if (event.phase === 'finished' && event.outcome === null) {
    context.addIssue({ code: 'custom', message: '完成事件必须包含结果。' });
  }
});

export const planSchema = z.object({
  planId: z.uuid(), revision: z.number().int().min(1), change: z.enum(['initial', 'minor', 'material']),
  summary: z.string().trim().min(1).max(200), details: z.string().trim().min(1).max(12000),
  reason: z.string().trim().min(1).max(1000), basis: z.string().trim().min(1).max(1000),
  phase: z.enum(['proposed', 'accepted', 'rejected']),
}).strict();
export type PlanEvent = z.infer<typeof planSchema>;
export const userRequestOptionSchema = z.object({ id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(200), description: z.string().max(500).optional(), recommended: z.boolean().optional() }).strict();
const questionSchema = z.object({ id: z.string().trim().min(1).max(80), prompt: z.string().trim().min(1).max(500),
  description: z.string().max(1000).optional(), required: z.boolean(), placeholder: z.string().max(300).optional(),
  inputReason: z.string().trim().min(1).max(300).optional(),
  options: z.array(userRequestOptionSchema).max(5).default([]),
}).strict().superRefine((question, context) => {
  if (question.options.length === 1 || new Set(question.options.map(option => option.id)).size !== question.options.length)
    context.addIssue({ code: 'custom', message: '每题选项应为空或包含至少两个不同选项。', path: ['options'] });
  if (question.options.filter(option => option.recommended).length > 1 || question.options.some(option => option.recommended && !option.description?.trim()))
    context.addIssue({ code: 'custom', message: '每题最多一个推荐项，且需要说明推荐理由。', path: ['options'] });
});
const requestBase = z.object({ prompt: z.string().trim().min(1).max(4000), options: z.array(userRequestOptionSchema).max(8).default([]) }).strict();
const singleRequestSchema = requestBase.extend({ kind: z.enum(['confirmation', 'choice', 'input']) });
const questionsRequestSchema = requestBase.extend({ kind: z.literal('questions'), questions: z.array(questionSchema).min(1).max(3) })
  .superRefine((request, context) => {
    if (new Set(request.questions.map(question => question.id)).size !== request.questions.length)
      context.addIssue({ code: 'custom', message: '问题身份不能重复。', path: ['questions'] });
    if (request.options.length) context.addIssue({ code: 'custom', message: '动态问题的选项应放在对应问题中。', path: ['options'] });
  });
export const userRequestInputSchema = z.discriminatedUnion('kind', [singleRequestSchema, questionsRequestSchema]);
export const userRequestSchema = z.discriminatedUnion('kind', [singleRequestSchema.extend({ requestId: z.uuid() }),
  questionsRequestSchema.safeExtend({ requestId: z.uuid() })]);
export type UserRequest = z.infer<typeof userRequestSchema>;
export const userAnswerSchema = z.object({ confirmed: z.boolean().optional(), optionId: z.string().max(80).optional(),
  text: z.string().max(4000).optional(), answers: z.array(z.object({ questionId: z.string().trim().min(1).max(80),
    optionId: z.string().trim().min(1).max(80).optional(), text: z.string().max(4000).optional() }).strict()).max(3).optional() }).strict();
export type UserAnswer = z.infer<typeof userAnswerSchema>;
export const interactionEventSchema = z.object({ requestId: z.uuid(), phase: z.enum(['requested', 'answered', 'cancelled']),
  request: userRequestSchema, answer: userAnswerSchema.nullable(), reason: z.string().max(1000).nullable() }).strict();
export type InteractionEvent = z.infer<typeof interactionEventSchema>;

export const eventSchema = z.object({
  kind: z.enum(['status', 'message', 'command', 'change', 'error']),
  text: z.string(),
  exitCode: z.number().nullable(),
  browser: browserEventSchema.optional(),
  browserAction: z.object({
    name: z.enum(['list_tabs', 'open_tab', 'focus_tab', 'navigate', 'observe', 'click', 'fill', 'press', 'scroll', 'wait_for']),
    browserId: z.string().min(1).max(120).optional(), tabId: z.number().int().positive().optional(),
    openedTabId: z.number().int().positive().optional(),
    outcome: z.enum(['completed', 'failed']), code: z.string().max(100).optional(),
    summary: z.string().max(1000), x: z.number().finite().optional(), y: z.number().finite().optional(),
    screenshot: z.string().min(1).max(1000).refine(value =>
      !value.startsWith('/') && !value.startsWith('\\') && !/^[A-Za-z]:[\\/]/.test(value) && !value.split(/[\\/]/).includes('..')).optional(),
  }).strict().optional(),
  plan: planSchema.optional(),
  interaction: interactionEventSchema.optional(),
  usage: usageEntrySchema.optional(),
  usageHistorical: z.literal(true).optional(),
}).strict();
export type AgentEvent = z.infer<typeof eventSchema>;

export class UserError extends Error {
  status: number;
  failure: ModelFailure | null;
  constructor(message: string, status = 400, failure: ModelFailure | null = null) {
    super(message);
    this.status = status;
    this.failure = failure;
  }
}
