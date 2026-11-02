import { z } from 'zod';

export const projectId = z.uuid().brand<'ProjectId'>();
export const runId = z.uuid().brand<'RunId'>();
export type ProjectId = z.infer<typeof projectId>;
export type RunId = z.infer<typeof runId>;

export const taskGroupId = z.uuid().brand<'TaskGroupId'>();
export const agentTaskId = z.uuid().brand<'AgentTaskId'>();
export type TaskGroupId = z.infer<typeof taskGroupId>;
export type AgentTaskId = z.infer<typeof agentTaskId>;

const taskTitle = z.string().trim().min(1).max(160);
const taskDescription = z.string().trim().max(4000);
const taskDependencies = z.array(agentTaskId).max(50);

export const taskGroupSchema = z.object({
  id: taskGroupId,
  projectId,
  title: taskTitle,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type TaskGroup = z.infer<typeof taskGroupSchema>;

export const agentTaskSchema = z.object({
  id: agentTaskId,
  projectId,
  groupId: taskGroupId,
  title: taskTitle,
  description: taskDescription,
  status: z.literal('pending'),
  dependsOn: taskDependencies,
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type AgentTask = z.infer<typeof agentTaskSchema>;
export type TaskGroupView = TaskGroup & { tasks: AgentTask[] };

export const messageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant', 'system']),
  text: z.string().max(100000),
  at: z.string(),
});
export type Message = z.infer<typeof messageSchema>;

export const runSchema = z.object({
  id: runId,
  projectId: projectId,
  kind: z.enum(['manager']),
  status: z.enum(['running', 'succeeded', 'failed', 'cancelled', 'interrupted']),
  startedAt: z.string(),
  finishedAt: z.string().nullable(),
  pid: z.number().nullable(),
  error: z.string().nullable(),
});
export type Run = z.infer<typeof runSchema>;

export const browserEventSchema = z.object({
  executionId: z.uuid(), workerId: z.uuid(), session: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/),
  phase: z.enum(['started', 'finished']),
  outcome: z.enum(['completed', 'failed', 'timed_out', 'cancelled', 'unavailable']).nullable(),
  screenshots: z.array(z.string().min(1).max(1000).refine(value =>
    !value.startsWith('/') && !value.startsWith('\\') && !/^[A-Za-z]:[\\/]/.test(value) && !value.split(/[\\/]/).includes('..'))).max(4),
  truncated: z.boolean(),
}).strict();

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
export const userRequestInputSchema = z.discriminatedUnion('kind', [singleRequestSchema, questionsRequestSchema]).superRefine((request, context) => {
  if (request.kind !== 'questions') return;
  for (const [index, question] of request.questions.entries()) {
    if (!question.options.length && !question.inputReason)
      context.addIssue({ code: 'custom', message: '可选择的决策请提供2–5个相关选项；只有确需用户提供、无法合理枚举的内容才可无选项，并在 inputReason 说明原因。', path: ['questions', index, 'inputReason'] });
  }
});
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
  plan: planSchema.optional(),
  interaction: interactionEventSchema.optional(),
}).strict();
export type AgentEvent = z.infer<typeof eventSchema>;
export type StoredEvent = AgentEvent & { id: number; projectId: string; runId: string | null; at: string };

export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
