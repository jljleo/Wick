import { z } from 'zod';
import { taskTitleSchema, usageEntrySchema } from './workspace-contract.ts';
import { desktopActionSchema } from '../desktop/desktop-contract.ts';
import { fileContextEventSchema, localFileActionSchema } from '../local/local-contract.ts';
import { commandActionSchema } from '../local/command-contract.ts';
import type { ModelFailure } from '../pi/model-failure.ts';

export { taskTitleSchema };

export const messageSchema = z.object({
  id: z.uuid(),
  role: z.enum(['user', 'assistant', 'system']),
  text: z.string().max(100000),
  at: z.string(),
}).strict();
export type Message = z.infer<typeof messageSchema>;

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

export const grantScopeSchema = z.enum(['task', 'persistent']);
export type GrantScope = z.infer<typeof grantScopeSchema>;

/** One approval gate shared by every risky capability; the latest phase for an id wins. */
export const approvalEventSchema = z.object({
  approvalId: z.string().min(1).max(120),
  phase: z.enum(['requested', 'approved', 'rejected', 'cancelled']),
  capability: z.string().min(1).max(60),
  actionSummary: z.string().min(1).max(300),
  targetApp: z.string().min(1).max(120),
  targetElement: z.string().min(1).max(200).optional(),
  riskReason: z.string().min(1).max(300),
  reason: z.string().min(1).max(300).optional(),
  /** Structured rows (command, working directory, MCP arguments…) rendered by both approval cards. */
  detailLines: z.array(z.string().max(300)).max(12).optional(),
  /** Explicit degradation notice, e.g. no OS sandbox available; highlighted by both approval cards. */
  sandboxWarning: z.string().max(300).optional(),
  /** Folder Grant approvals only: which scopes the user may choose from. */
  grantScopeOptions: z.array(grantScopeSchema).min(1).max(2)
    .refine(value => new Set(value).size === value.length, '授权范围不能重复。').optional(),
  /** Terminal record of the scope an approved Folder Grant was granted with. */
  grantedScope: grantScopeSchema.optional(),
}).strict();
export type ApprovalEvent = z.infer<typeof approvalEventSchema>;

export const screenAttachmentEventItemSchema = z.object({
  id: z.uuid(),
  source: z.enum(['screen', 'window', 'paste', 'drop', 'picker']),
  label: z.string().min(1).max(200),
  mimeType: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']),
  path: z.string().min(1).max(1000).refine(value =>
    !value.startsWith('/') && !value.startsWith('\\') && !/^[A-Za-z]:[\\/]/.test(value)
      && !value.split(/[\\/]/).includes('..')).nullable(),
  ephemeral: z.boolean(),
}).strict();
export type ScreenAttachmentEventItem = z.infer<typeof screenAttachmentEventItemSchema>;

export const EVENT_TEXT_MAX_CHARS = 16000;

export const dispatchOutcomeSchema = z.enum(['accepted', 'failed', 'unknown']);
const dispatchReceiptSchema = z.object({
  dispatchId: z.uuid(), taskId: z.uuid(), sessionId: z.uuid(),
  runId: z.uuid().nullable(), outcome: z.enum(['accepted', 'failed']),
}).strict().refine(value => value.outcome !== 'accepted' || value.runId !== null);
export type DispatchReceipt = z.infer<typeof dispatchReceiptSchema>;

export const taskDispatchEventSchema = z.object({
  dispatchId: z.uuid(),
  kind: z.enum(['spawned', 'continued', 'reassigned']),
  taskIds: z.array(z.uuid()).min(1).max(8),
  sourceText: z.string().min(1).max(20000).optional(),
  sourceImageIds: z.array(z.uuid()).optional(),
  sourceFileContextIds: z.array(z.uuid()).max(20).optional(),
  targetTaskId: z.uuid().optional(),
  targetRunId: z.uuid().optional(),
  supersededByTaskId: z.uuid().optional(),
  supersedesDispatchId: z.uuid().optional(),
}).strict();
export type TaskDispatchEvent = z.infer<typeof taskDispatchEventSchema>;

export const mcpActionSchema = z.object({
  serverId: z.string().min(1).max(120),
  serverName: z.string().min(1).max(120),
  toolName: z.string().min(1).max(200),
  outcome: z.enum(['completed', 'failed', 'denied']),
  summary: z.string().max(1000),
}).strict();
export type McpActionEvent = z.infer<typeof mcpActionSchema>;

export const eventSchema = z.object({
  kind: z.enum(['status', 'message', 'command', 'change', 'error']),
  text: z.string().max(EVENT_TEXT_MAX_CHARS),
  exitCode: z.number().nullable(),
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
  approval: approvalEventSchema.optional(),
  usage: usageEntrySchema.optional(),
  usageHistorical: z.literal(true).optional(),
  screenAttachments: z.array(screenAttachmentEventItemSchema).min(1).optional(),
  fileContext: fileContextEventSchema.optional(),
  localFileAction: localFileActionSchema.optional(),
  commandAction: commandActionSchema.optional(),
  taskDispatch: taskDispatchEventSchema.optional(),
  dispatchReceipt: dispatchReceiptSchema.optional(),
  desktopAction: desktopActionSchema.optional(),
  mcpAction: mcpActionSchema.optional(),
}).strict();
export type AgentEvent = z.infer<typeof eventSchema>;

export class UserError extends Error {
  status: number;
  failure: ModelFailure | null;
  partialText?: string;
  constructor(message: string, status = 400, failure: ModelFailure | null = null, options: { partialText?: string } = {}) {
    super(message);
    this.status = status;
    this.failure = failure;
    if (options.partialText !== undefined) this.partialText = options.partialText;
  }
}
