import { z } from 'zod';

export const projectId = z.uuid().brand<'ProjectId'>();
export const taskId = z.uuid().brand<'TaskId'>();
export const runId = z.uuid().brand<'RunId'>();
export type ProjectId = z.infer<typeof projectId>;
export type TaskId = z.infer<typeof taskId>;
export type RunId = z.infer<typeof runId>;

export const evidenceSchema = z.object({
  path: z.string().min(1).max(1000),
  startLine: z.number().int().min(1),
  endLine: z.number().int().min(1),
  quote: z.string().min(1).max(12000),
  claim: z.string().min(1).max(4000),
}).strict();
export const planSchema = z.object({
  goal: z.string().min(1),
  scope: z.array(z.string().min(1)).min(1),
  steps: z.array(z.object({ title: z.string().min(1), detail: z.string() }).strict()).min(1),
  acceptance: z.array(z.string().min(1)).min(1),
  risks: z.array(z.string()),
}).strict();
export const resultSchema = z.object({
  kind: z.enum(['answer', 'clarification', 'plan', 'review']),
  title: z.string(),
  message: z.string(),
  questions: z.array(z.object({ question: z.string(), recommendation: z.string() }).strict()),
  plan: planSchema.nullable(),
  evidence: z.array(evidenceSchema),
  findings: z.array(z.object({
    severity: z.enum(['high', 'medium', 'low']), title: z.string(), detail: z.string(),
    path: z.string(), line: z.number().int().min(1),
  }).strict()),
  checks: z.array(z.object({
    criterion: z.string(), status: z.enum(['pass', 'fail', 'pending']), evidence: z.string(),
  }).strict()),
  diagram: z.object({
    nodes: z.array(z.object({ id: z.string(), label: z.string() }).strict()).max(24),
    edges: z.array(z.object({ from: z.string(), to: z.string(), label: z.string() }).strict()).max(48),
  }).strict(),
}).strict();
export type AgentResult = z.infer<typeof resultSchema>;
export type Plan = z.infer<typeof planSchema>;
export const verifiedEvidenceSchema = evidenceSchema.extend({
  verification: z.enum(['verified', 'unverified']), reason: z.string(), snapshot: z.string(),
});
export type Evidence = z.infer<typeof verifiedEvidenceSchema>;

const messageSchema = z.object({
  id: z.string(), sessionId: z.uuid().optional(), role: z.enum(['user', 'assistant', 'system']), text: z.string(),
  at: z.string(), result: resultSchema.nullable(), evidence: z.array(verifiedEvidenceSchema),
});
export const taskSchema = z.object({
  id: taskId, sessionId: z.uuid().optional(), workspaceId: z.uuid().optional(),
  binding: z.object({workspaceId:z.uuid(),repositoryId:z.uuid(),path:z.string(),branch:z.string(),head:z.string(),snapshot:z.string()}).nullable().optional(),
  version: z.uuid(), title: z.string(), plan: planSchema,
  snapshot: z.string(), createdAt: z.string(),
  status: z.enum(['proposed', 'coding', 'reviewing', 'needs_review', 'accepted', 'failed', 'interrupted', 'cancelled']),
  approvedAt: z.string().nullable(), repairs: z.number().int().min(0),
  diff: z.string(), review: resultSchema.nullable(), error: z.string().nullable(),
});
export type Task = z.infer<typeof taskSchema>;
export const runSchema = z.object({
  id: runId, sessionId: z.uuid().optional(), workspaceId: z.uuid().optional(),
  model: z.object({provider:z.string(),model:z.string(),thinkingLevel:z.string()}).optional(),
  intent: z.enum(['plan','ask']).optional(),
  binding: taskSchema.shape.binding,
  phase: z.enum(['analysis', 'coding', 'review']), taskId: taskId.nullable(),
  status: z.enum(['running', 'succeeded', 'failed', 'cancelled', 'interrupted']),
  startedAt: z.string(), finishedAt: z.string().nullable(), pid: z.number().nullable(),
  error: z.string().nullable(),
});
export type Run = z.infer<typeof runSchema>;
export const projectSchema = z.object({
  id: projectId, name: z.string(), path: z.string(), createdAt: z.string(),
  messages: z.array(messageSchema), tasks: z.array(taskSchema), runs: z.array(runSchema),
  memory: z.array(z.object({
    id: z.string(), originSessionId:z.uuid().optional(), claim: z.string(), evidence: z.array(verifiedEvidenceSchema),
    status: z.enum(['candidate', 'confirmed', 'stale']), snapshot: z.string(), createdAt: z.string(),
  })),
  documents: z.array(z.object({
    id: z.string(), name: z.string(), text: z.string(), hash: z.string(), createdAt: z.string(),
  })),
});
export type Project = z.infer<typeof projectSchema>;
export const eventSchema = z.object({
  kind: z.enum(['status', 'message', 'command', 'change', 'error']), text: z.string(),
  exitCode: z.number().nullable(),
});
export type AgentEvent = z.infer<typeof eventSchema>;
export type StoredEvent = AgentEvent & { id: number; projectId: string; runId: string; at: string };
export type AgentRequest = {
  cwd: string; prompt: string; runDirectory: string;
  model?: {provider:string;model:string;thinkingLevel:string}; onEvent: (event: AgentEvent) => void;
  onSpawn: (pid: number) => void; signal: AbortSignal;
} & ({ kind: 'analysis' | 'review' } | { kind: 'coding'; authorization: { taskId: TaskId; version: string } });
export interface Agent {
  run(request: AgentRequest): Promise<AgentResult | null>;
}
export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
export function requireIdle(project: Project) {
  if (project.runs.some(r => r.status === 'running')) throw new UserError('该项目正在执行任务，请等待完成或先停止。', 409);
  if (project.runs.some(r => r.status === 'interrupted' && r.pid !== null)) {
    throw new UserError('旧执行进程的停止状态尚未确认，暂时禁止启动新任务。', 409);
  }
}
