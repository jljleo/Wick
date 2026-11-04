import { z } from 'zod';
import { projectId } from './domain.ts';
import type { PlanEvent, UserRequest } from './domain.ts';
import { piModelSelectionSchema } from './pi-contract.ts';
import type { PiModelSelection } from './pi-contract.ts';
import type { AgentMessage, AgentRecord, AgentStoredEvent, AgentTurn } from './agent-contract.ts';
import type { UsageTotals } from './usage-contract.ts';
export { usageTotalsSchema, usageEntrySchema } from './usage-contract.ts';
export type { UsageTotals, UsageEntry } from './usage-contract.ts';

export const skillIdSchema = z.enum(['browser-use', 'research', 'review', 'planning']);
export type SkillId = z.infer<typeof skillIdSchema>;
export const toolIdSchema = z.enum(['repository', 'browser', 'delegate']);
export type ToolId = z.infer<typeof toolIdSchema>;
export const agentDefinitionInputSchema = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.enum(['general', 'manager', 'specialist']),
  instructions: z.string().max(4000),
  model: piModelSelectionSchema.nullable(),
  toolIds: z.array(toolIdSchema).max(3).refine(ids => new Set(ids).size === ids.length),
  skillIds: z.array(skillIdSchema).max(4).refine(ids => new Set(ids).size === ids.length),
}).strict();
export const agentDefinitionSchema = agentDefinitionInputSchema.extend({
  id: z.uuid(), builtin: z.boolean(), archived: z.boolean(), createdAt: z.string(), updatedAt: z.string(),
}).strict();
export type AgentDefinitionInput = z.infer<typeof agentDefinitionInputSchema>;
export type AgentDefinition = z.infer<typeof agentDefinitionSchema>;
export const BUILTIN_AGENTS = {
  general: '10000000-0000-4000-8000-000000000001',
  manager: '10000000-0000-4000-8000-000000000002',
  research: '10000000-0000-4000-8000-000000000003',
  review: '10000000-0000-4000-8000-000000000004',
} as const;

export const taskRecordSchema = z.object({
  id: z.uuid(), projectId, title: z.string().trim().min(1).max(160),
  primarySessionId: z.uuid(), paused: z.boolean(), createdAt: z.string(), updatedAt: z.string(),
}).strict();
export type TaskRecord = z.infer<typeof taskRecordSchema>;
export const taskParticipantSchema = z.object({
  taskId: z.uuid(), sessionId: z.uuid(), definitionId: z.uuid(), definition: agentDefinitionSchema,
}).strict();
export type TaskParticipant = z.infer<typeof taskParticipantSchema>;
export type ParticipantView = {
  sessionId: string; definitionId: string; name: string; role: AgentDefinition['role'];
  model: PiModelSelection; skillIds: SkillId[]; toolIds: AgentDefinition['toolIds'];
  status: AgentRecord['status']; action: string; error: string | null;
};
export type PendingAction = { sessionId: string; agentName: string; request: UserRequest | null; plan: PlanEvent | null };
export type TaskMessage = AgentMessage & { sessionId: string; agentName: string; senderName: string | null };
export type TaskStatus = 'idle' | 'running' | 'waiting' | 'paused' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export type TaskSummary = TaskRecord & {
  status: TaskStatus; action: string; error: string | null; latestRun: AgentTurn | null;
  participants: ParticipantView[]; pending: PendingAction[]; usage: UsageTotals | null;
};
export type TaskDetail = {
  task: TaskSummary; messages: TaskMessage[]; events: AgentStoredEvent[]; runs: AgentTurn[];
};
export type WorkspaceProject = { id: string; name: string; path: string; createdAt: string; busy: boolean };
export type SkillSummary = { id: SkillId; name: string; description: string };
export type WorkspaceSnapshot = { projects: WorkspaceProject[]; tasks: TaskSummary[]; agents: AgentDefinition[]; skills: SkillSummary[]; busy: boolean };
export const usageFilterSchema = z.object({
  projectId: z.uuid().optional(), taskId: z.uuid().optional(), definitionId: z.uuid().optional(),
  provider: z.string().min(1).max(160).optional(), model: z.string().min(1).max(200).optional(),
  from: z.iso.datetime().optional(), to: z.iso.datetime().optional(),
  timeZone: z.string().min(1).max(100).refine(value => {
    try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; }
    catch { return false; }
  }, '无效的用量统计时区。').optional(),
}).strict().refine(value => !value.from || !value.to || Date.parse(value.from) <= Date.parse(value.to), '用量起始时间不得晚于结束时间。');
export type UsageFilter = z.infer<typeof usageFilterSchema>;
export type UsageSummary = {
  totals: UsageTotals; entries: number;
  byDay: Array<{ date: string; totals: UsageTotals }>;
  byTask: Array<{ taskId: string; projectId: string; title: string; available: boolean; totals: UsageTotals }>;
  byAgent: Array<{ definitionId: string; name: string; totals: UsageTotals }>;
  byModel: Array<{ provider: string; model: string; totals: UsageTotals }>;
};
