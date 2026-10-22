import { z } from 'zod';

export const projectId = z.uuid().brand<'ProjectId'>();
export const runId = z.uuid().brand<'RunId'>();
export type ProjectId = z.infer<typeof projectId>;
export type RunId = z.infer<typeof runId>;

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

export const eventSchema = z.object({
  kind: z.enum(['status', 'message', 'command', 'change', 'error']),
  text: z.string(),
  exitCode: z.number().nullable(),
});
export type AgentEvent = z.infer<typeof eventSchema>;
export type StoredEvent = AgentEvent & { id: number; projectId: string; runId: string | null; at: string };

export const managerResultSchema = z.object({ text: z.string().min(1).max(100000) });
export type ManagerResult = z.infer<typeof managerResultSchema>;

export type AgentRequest = {
  kind: 'manager';
  cwd: string;
  prompt: string;
  runDirectory: string;
  onEvent: (event: AgentEvent) => void;
  onSpawn: (pid: number) => void;
  signal: AbortSignal;
};
export interface Agent {
  run(request: AgentRequest): Promise<ManagerResult | null>;
}

export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
