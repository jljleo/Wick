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
  label: z.string().trim().min(1).max(200), description: z.string().max(500).optional() }).strict();
export const userRequestSchema = z.object({ requestId: z.uuid(), kind: z.enum(['confirmation', 'choice', 'input']),
  prompt: z.string().trim().min(1).max(4000), options: z.array(userRequestOptionSchema).max(8) }).strict();
export type UserRequest = z.infer<typeof userRequestSchema>;
export const userAnswerSchema = z.object({ confirmed: z.boolean().optional(), optionId: z.string().max(80).optional(),
  text: z.string().max(4000).optional() }).strict();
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
