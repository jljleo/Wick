import { z } from 'zod';
import type { ApprovalEvent, DispatchReceipt, PlanEvent, UserRequest } from './domain.ts';
import { piModelSelectionSchema } from '../pi/pi-contract.ts';
import type { PiModelSelection } from '../pi/pi-contract.ts';
import { LOCAL_FILE_READ_TOOL_IDS, LOCAL_FILE_WRITE_TOOL_IDS } from '../local/local-contract.ts';
import { RUN_COMMAND_TOOL_ID } from '../local/command-contract.ts';
import type { AgentMessage, AgentRecord, AgentStoredEvent, AgentTurn } from './agent-contract.ts';
import type { ModelFailure } from '../pi/model-failure.ts';

export const usageTotalsSchema = z.object({
  input: z.number().finite().nonnegative(), output: z.number().finite().nonnegative(),
  cacheRead: z.number().finite().nonnegative(), cacheWrite: z.number().finite().nonnegative(),
  totalTokens: z.number().finite().nonnegative(),
}).strict();
export type UsageTotals = z.infer<typeof usageTotalsSchema>;
export const usageEntrySchema = usageTotalsSchema.extend({
  entryId: z.string().min(1).max(160), timestamp: z.iso.datetime(), provider: z.string().min(1).max(160),
  model: z.string().min(1).max(200),
}).strict();
export type UsageEntry = z.infer<typeof usageEntrySchema>;

export const usageOwnerSnapshotSchema = z.object({
  taskId: z.string().trim().min(1).max(160),
  taskTitle: z.string().trim().min(1).max(160),
  agentName: z.string().trim().min(1).max(160),
}).strict();
export type UsageOwnerSnapshot = z.infer<typeof usageOwnerSnapshotSchema>;

export const BUILTIN_SKILL_IDS = ['browser-use', 'research', 'review', 'planning'] as const;
/** Skill identifiers are dynamic once Stage B discovers SKILL.md directories; built-ins stay protected. */
export const skillIdSchema = z.string().trim().min(1).max(100);
export type SkillId = z.infer<typeof skillIdSchema>;
export const WEB_FETCH_TOOL_ID = 'web_fetch';
export const COGNITION_TOOL_ID = 'manage_memory';
export const BROWSER_TOOL_IDS = [
  'list_tabs', 'open_tab', 'focus_tab', 'navigate', 'observe',
  'click', 'fill', 'press', 'scroll', 'wait_for',
] as const;
export const BROWSER_AGENT_TOOL_IDS = [
  ...BROWSER_TOOL_IDS, 'submit_plan', 'request_user_input', 'load_skill',
] as const;
export const DESKTOP_TOOL_IDS = [
  'desktop_observe', 'desktop_open', 'desktop_ax_action', 'desktop_click', 'desktop_type', 'desktop_scroll',
] as const;
export const HOME_AGENT_TOOL_IDS = [
  WEB_FETCH_TOOL_ID, COGNITION_TOOL_ID, ...BROWSER_TOOL_IDS, ...DESKTOP_TOOL_IDS, ...LOCAL_FILE_READ_TOOL_IDS,
  'dispatch_tasks', 'continue_task', 'list_tasks', 'inspect_task', 'manage_commitment',
  'submit_plan', 'request_user_input',
] as const;
export const TASK_AGENT_TOOL_IDS = [
  WEB_FETCH_TOOL_ID,
  ...LOCAL_FILE_READ_TOOL_IDS, ...LOCAL_FILE_WRITE_TOOL_IDS,
  'submit_plan', 'request_user_input', 'load_skill', RUN_COMMAND_TOOL_ID,
] as const;
/** Static defaults stay enumerated above; persisted snapshots may also carry dynamic `mcp__<server>__<tool>` ids. */
export const toolIdSchema = z.string().trim().min(1).max(160);
export type ToolId = z.infer<typeof toolIdSchema>;
export const WICK_AGENT_NAME = 'Wick';
export const WALLA_AGENT_NAME = 'WALLA';
export const LEGACY_BRAND_AGENT_NAME = 'GoalLead';
export const HOME_TASK_TITLE = 'Wick · 专属对话';
export const HOME_AGENT_INSTRUCTIONS = '与用户当面处理当前桌面与日常浏览器操作、澄清目标与轻量资料需求（不创建后台任务），并把耗时、成批或脱离用户当前桌面的工作派发给后台任务。';
export const TASK_AGENT_INSTRUCTIONS = '作为 Wick 后台任务执行体，脱离用户当前桌面与日常浏览器，按宿主授予的后台能力（web_fetch、受管产物与授权文件夹本地文件、受控命令、已信任 MCP 扩展与技能）独立推进当前目标，遵循最小必要操作与安全边界：需要用户确认、选择、补充信息或涉及敏感/不可逆操作前创建结构化人工请求；方案有实质变化时先确认，也不委派其他 Agent。';
export const BROWSER_AGENT_NAME = 'Browser Agent';
export const BROWSER_AGENT_INSTRUCTIONS = '通过宿主提供的固定原子浏览器工具操作用户已连接的日常浏览器标签页，完成当前网页任务。先用 list_tabs 查看已连接浏览器与标签，再用 observe 获取页面最新 ref 并执行最小必要操作；不执行任意脚本，不关闭用户浏览器或标签页。需要用户确认、选择、补充信息或敏感/不可逆操作前创建结构化人工请求；方案有实质变化时先确认，也不委派其他 Agent。';
export const TASK_SKILL_IDS = BUILTIN_SKILL_IDS;
export const BROWSER_AGENT_SKILL_IDS = TASK_SKILL_IDS;

export function interventionPrompt(text: string) {
  return `用户已暂停并介入当前任务。请结合现有行动痕迹、当前上下文与以下输入判断：简单、可逆且无敏感副作用的调整可直接继续；复杂或敏感路线先用 submit_plan 与用户讨论，确认前不得执行新的外部动作。介入内容：\n${text}`;
}

export const browserAgentSnapshotSchema = z.object({
  name: z.enum([WICK_AGENT_NAME, WALLA_AGENT_NAME, LEGACY_BRAND_AGENT_NAME, BROWSER_AGENT_NAME]),
  instructions: z.string().trim().min(1).max(4000),
  model: piModelSelectionSchema,
  toolIds: z.array(toolIdSchema).min(1).max(128),
  skillIds: z.array(skillIdSchema).max(128),
}).strict().transform(value => {
  // Strict write, loose read: legacy Browser Agent snapshots always normalize to the fixed set.
  // Wick snapshots keep their dynamic ids (including `mcp__<server>__<tool>`) untouched.
  const toolIds = value.name === BROWSER_AGENT_NAME
    ? [...BROWSER_AGENT_TOOL_IDS] as ToolId[]
    : value.toolIds;
  return { ...value, toolIds };
});

export const taskTitleSchema = z.string().trim().min(1).max(160);
export const taskRecordSchema = z.object({
  id: z.uuid(), title: taskTitleSchema,
  primarySessionId: z.uuid(), paused: z.boolean(), archivedAt: z.iso.datetime().nullable(), createdAt: z.string(), updatedAt: z.string(),
  browserOutcomeReviewedRunId: z.uuid().nullable().default(null),
  home: z.boolean().default(false),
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
export type PendingAction = { sessionId: string; interventionKey?: string; runId?: string | null; agentName: string; request: UserRequest | null; plan: PlanEvent | null;
  /** Original event timestamp used to order recovered interventions; absent only in legacy host fixtures. */
  occurredAt?: string;
  approval?: ApprovalEvent | null };
export type TaskMessage = AgentMessage & { sessionId: string; agentName: string; senderName: string | null };
export const taskStatusSchema = z.enum([
  'idle', 'running', 'waiting', 'paused', 'succeeded', 'failed', 'cancelled', 'interrupted',
]);
export type TaskStatus = z.infer<typeof taskStatusSchema>;
export type TaskSummary = TaskRecord & {
  status: TaskStatus; action: string; error: string | null; failure: ModelFailure | null;
  latestRun: AgentTurn | null; reviewInterventionKey?: string; browserOutcomeUncertain: boolean;
  participants: ParticipantView[]; pending: PendingAction[]; usage: UsageTotals | null;
};
/** One delivered file, screenshot or report reference; `relativePath` stays task-relative when managed. */
export const taskArtifactRefSchema = z.object({
  sessionId: z.uuid(), runId: z.uuid().nullable(),
  kind: z.enum(['file', 'screenshot', 'report']),
  name: z.string().min(1).max(200),
  relativePath: z.string().min(1).max(1000).nullable(),
  at: z.string().min(1).max(100),
}).strict();
export type TaskArtifactRef = z.infer<typeof taskArtifactRefSchema>;
export const TASK_OUTCOME_SUMMARY_MAX_CHARS = 400;
export const TASK_OUTCOME_MAX_ARTIFACTS = 12;
const artifactSummarySchema = z.object({
  artifactCount: z.number().int().nonnegative(),
  artifacts: z.array(taskArtifactRefSchema).max(TASK_OUTCOME_MAX_ARTIFACTS),
}).strict();
const runStatusSchema = z.enum(['running', 'succeeded', 'failed', 'cancelled', 'interrupted']);
/** Read-only answer to "what happened in this Task?"; shared by Home and ProactivityModule. */
export const taskOutcomeSnapshotSchema = z.object({
  taskId: z.uuid(),
  title: z.string().min(1).max(160),
  status: taskStatusSchema,
  archived: z.boolean(),
  updatedAt: z.string().min(1).max(100),
  latestRunId: z.uuid().nullable(),
  latestRunStatus: runStatusSchema.nullable(),
  outcomeSummary: z.string().max(TASK_OUTCOME_SUMMARY_MAX_CHARS),
  pendingReason: z.string().max(TASK_OUTCOME_SUMMARY_MAX_CHARS).nullable(),
  browserOutcomeUncertain: z.boolean(),
  /** Recent session history, independent of the selected Run. */
  ...artifactSummarySchema.shape,
  runEvidence: artifactSummarySchema.extend({
    sessionId: z.uuid(), runId: z.uuid(), status: runStatusSchema, hasFileWrites: z.boolean(),
  }).strict().nullable(),
}).strict();
export type TaskOutcomeSnapshot = z.infer<typeof taskOutcomeSnapshotSchema>;
export type TaskDetail = {
  task: TaskSummary;
  /** Oldest-first (chronological). */
  messages: TaskMessage[];
  /** Oldest-first (chronological). */
  events: AgentStoredEvent[];
  /** Newest-first (`ORDER BY rowid DESC`): use `runs[0]` for the latest run, never `runs.at(-1)`. */
  runs: AgentTurn[];
  messageCursor: number;
};
export type HomeTaskRef = {
  dispatchId: string; eventId: number; at: string; kind: 'spawned' | 'continued' | 'reassigned';
  tasks: Array<{ taskId: string; title: string; status: TaskStatus | 'deleted'; archived: boolean; outcome?: DispatchReceipt['outcome'] | 'unknown' }>;
  canReassign: boolean; targetTaskId?: string; targetRunId?: string; supersededByTaskId?: string;
};
export type HomeDetail = {
  home: TaskSummary;
  /** Oldest-first (chronological). */
  messages: TaskMessage[];
  /** Oldest-first (chronological). */
  events: AgentStoredEvent[];
  /** Newest-first (`ORDER BY rowid DESC`): use `runs[0]` for the latest run, never `runs.at(-1)`. */
  runs: AgentTurn[];
  taskRefs: HomeTaskRef[]; messageCursor: number;
};
export type TaskSubmission = 'applied' | 'not-applied' | 'ambiguous';
export type TaskSubmissionCheck = {
  taskId: string; sessionId: string; requestId: string; kind: 'message' | 'intervention';
  text: string; stagedImageIds?: string[]; stagedFileContextIds?: string[]; messageBaseline: number;
};
export type SkillSummary = { id: SkillId; name: string; description: string };
export type WorkspaceSnapshot = {
  tasks: TaskSummary[]; home: TaskSummary | null; skills: SkillSummary[];
};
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
