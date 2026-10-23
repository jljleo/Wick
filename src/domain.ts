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

export const taskMutationSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('create_group'), title: taskTitle }).strict(),
  z.object({ kind: z.literal('update_group'), groupId: taskGroupId, title: taskTitle }).strict(),
  z.object({
    kind: z.literal('create_task'), groupId: taskGroupId, title: taskTitle,
    description: taskDescription.default(''), dependsOn: taskDependencies.default([]),
  }).strict(),
  z.object({
    kind: z.literal('update_task'), taskId: agentTaskId,
    title: taskTitle.optional(), description: taskDescription.optional(), dependsOn: taskDependencies.optional(),
  }).strict(),
]);
export type TaskMutation = z.infer<typeof taskMutationSchema>;

const taskGroupToolValueSchema = taskGroupSchema.omit({ projectId: true });
const agentTaskToolValueSchema = agentTaskSchema.omit({ projectId: true });
export const taskMutationResultSchema = z.discriminatedUnion('entity', [
  z.object({ entity: z.literal('group'), value: taskGroupToolValueSchema }).strict(),
  z.object({ entity: z.literal('task'), value: agentTaskToolValueSchema }).strict(),
]);
export type TaskMutationResult = z.infer<typeof taskMutationResultSchema>;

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
  onTaskMutation: (mutation: TaskMutation) => Promise<TaskMutationResult> | TaskMutationResult;
  signal: AbortSignal;
};
export interface Agent {
  run(request: AgentRequest): Promise<ManagerResult | null>;
}

export class UserError extends Error {
  status: number;
  constructor(message: string, status = 400) { super(message); this.status = status; }
}
