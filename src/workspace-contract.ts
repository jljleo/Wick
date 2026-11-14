import { z } from 'zod';
import type { PlanEvent, UserRequest } from './domain.ts';
import { piModelSelectionSchema } from './pi-contract.ts';
import type { PiModelSelection } from './pi-contract.ts';
import type { AgentMessage, AgentRecord, AgentStoredEvent, AgentTurn } from './agent-contract.ts';
import type { UsageTotals } from './usage-contract.ts';
import type { ModelFailure } from './model-failure.ts';
export { usageTotalsSchema, usageEntrySchema } from './usage-contract.ts';
export type { UsageTotals, UsageEntry } from './usage-contract.ts';

export const skillIdSchema = z.enum(['browser-use', 'research', 'review', 'planning']);
export type SkillId = z.infer<typeof skillIdSchema>;
export const toolIdSchema = z.enum(['browser_exec', 'submit_plan', 'request_user_input', 'load_skill']);
export type ToolId = z.infer<typeof toolIdSchema>;
export const BROWSER_AGENT_NAME = 'Browser Agent';
export const BROWSER_AGENT_INSTRUCTIONS = '在独立本地 Chromium 中完成当前网页任务。需要用户确认、选择或补充信息时创建结构化人工请求；方案有实质变化时先确认。只使用宿主提供的浏览器、方案、人工交互和技能读取工具；browser_exec 虽运行完整 Python，但只用于当前网页任务，不得读取凭证或无关宿主文件，也不委派其他 Agent。';
export const BROWSER_AGENT_TOOL_IDS = ['browser_exec', 'submit_plan', 'request_user_input', 'load_skill'] as const;
export const BROWSER_AGENT_SKILL_IDS = ['browser-use', 'research', 'review', 'planning'] as const;

export function browserInterventionPrompt(text: string) {
  return `用户已暂停并介入当前任务。请结合现有行动痕迹、页面状态与以下输入判断：简单、可逆且无敏感副作用的调整可直接继续；复杂或敏感路线先用 submit_plan 与用户讨论，确认前不得执行新的浏览器动作。介入内容：\n${text}`;
}

export const browserAgentSnapshotSchema = z.object({
  name: z.literal(BROWSER_AGENT_NAME),
  instructions: z.literal(BROWSER_AGENT_INSTRUCTIONS),
  model: piModelSelectionSchema,
  toolIds: z.tuple([
    z.literal('browser_exec'), z.literal('submit_plan'), z.literal('request_user_input'), z.literal('load_skill'),
  ]),
  skillIds: z.tuple([
    z.literal('browser-use'), z.literal('research'), z.literal('review'), z.literal('planning'),
  ]),
}).strict();
export type BrowserAgentSnapshot = z.infer<typeof browserAgentSnapshotSchema>;

export const taskRecordSchema = z.object({
  id: z.uuid(), title: z.string().trim().min(1).max(160),
  primarySessionId: z.uuid(), paused: z.boolean(), archivedAt: z.iso.datetime().nullable(), createdAt: z.string(), updatedAt: z.string(),
  browserOutcomeReviewedRunId: z.uuid().nullable().default(null),
}).strict();
export type TaskRecord = z.infer<typeof taskRecordSchema>;
export const taskParticipantSchema = z.object({
  taskId: z.uuid(), sessionId: z.uuid(), agent: browserAgentSnapshotSchema,
}).strict();
export type TaskParticipant = z.infer<typeof taskParticipantSchema>;
export type ParticipantView = {
  sessionId: string; name: string; model: PiModelSelection; skillIds: SkillId[]; toolIds: ToolId[];
  status: AgentRecord['status']; action: string; error: string | null;
};
export type PendingAction = { sessionId: string; agentName: string; request: UserRequest | null; plan: PlanEvent | null };
export type TaskMessage = AgentMessage & { sessionId: string; agentName: string; senderName: string | null };
export type TaskStatus = 'idle' | 'running' | 'waiting' | 'paused' | 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
export type TaskSummary = TaskRecord & {
  status: TaskStatus; action: string; error: string | null; failure: ModelFailure | null;
  latestRun: AgentTurn | null; browserOutcomeUncertain: boolean;
  participants: ParticipantView[]; pending: PendingAction[]; usage: UsageTotals | null;
};
export type TaskDetail = {
  task: TaskSummary; messages: TaskMessage[]; events: AgentStoredEvent[]; runs: AgentTurn[];
  messageCursor: number;
};
export type TaskSubmission = 'applied' | 'not-applied' | 'ambiguous';
export type TaskSubmissionCheck = {
  taskId: string; sessionId: string; requestId: string; kind: 'message' | 'intervention';
  text: string; messageBaseline: number;
};
export type SkillSummary = { id: SkillId; name: string; description: string };
export type WorkspaceSnapshot = { tasks: TaskSummary[]; skills: SkillSummary[]; busy: boolean };
export const usageFilterSchema = z.object({
  taskId: z.uuid().optional(),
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
  byTask: Array<{ taskId: string; title: string; available: boolean; totals: UsageTotals }>;
  byAgent: Array<{ sessionId: string; name: string; totals: UsageTotals }>;
  byModel: Array<{ provider: string; model: string; totals: UsageTotals }>;
};
