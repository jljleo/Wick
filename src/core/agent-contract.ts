import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { eventSchema, messageSchema, planSchema, userAnswerSchema, userRequestSchema } from '../storage/domain.ts';
import { piModelSelectionSchema, piExecutionSettingsSchema } from '../pi/pi-contract.ts';
import { modelFailureSchema } from '../pi/model-failure.ts';
import { cognitionActionSchema } from './cognition-contract.ts';
import { commitmentRecordSchema } from './proactivity-contract.ts';
import { taskOutcomeSnapshotSchema } from '../storage/workspace-contract.ts';
import type { AgentEvent } from '../storage/domain.ts';
import type { PiModelSelection } from '../pi/pi-contract.ts';

export const agentRoleSchema = z.enum(['home', 'task']);
export type AgentRole = z.infer<typeof agentRoleSchema>;
export const HOME_ORCHESTRATION_TOOL_IDS = [
  'dispatch_tasks', 'continue_task', 'list_tasks', 'inspect_task', 'manage_commitment',
] as const;

export const MAX_IMAGE_BYTES = 32 * 1024 * 1024;
export const MAX_IMAGE_BASE64_LENGTH = Math.ceil(MAX_IMAGE_BYTES / 3) * 4;
export const promptImageMimeSchema = z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export const promptImageSchema = z.object({
  data: z.string().min(1).max(MAX_IMAGE_BASE64_LENGTH),
  mimeType: promptImageMimeSchema,
}).strict().refine(image => Buffer.from(image.data, 'base64').length <= MAX_IMAGE_BYTES, {
  message: '单张图片超过 32 MiB 大小限制。',
});
export type PromptImage = z.infer<typeof promptImageSchema>;

export const agentRecordSchema = z.object({
  id: z.uuid(), title: z.string().trim().min(1).max(160), instructions: z.string().max(4000),
  model: piModelSelectionSchema,
  status: z.enum(['exited', 'starting', 'idle', 'running', 'stopping', 'failed', 'interrupted']),
  generation: z.number().int().nonnegative(), pid: z.number().int().positive().nullable(),
  sessionFile: z.string().nullable(), lastRunId: z.uuid().nullable(),
  action: z.string().max(500), error: z.string().max(1000).nullable(),
  exitReason: z.enum(['manual', 'idle', 'shutdown', 'crash']).nullable(),
  createdAt: z.string(), updatedAt: z.string(),
}).strict();
export type AgentRecord = z.infer<typeof agentRecordSchema>;
export type AgentView = Omit<AgentRecord, 'sessionFile' | 'instructions'>;
export function agentView(record: AgentRecord): AgentView {
  const { sessionFile: _sessionFile, instructions: _instructions, ...view } = record; return view;
}
export function newAgent(input: { title: string; model: PiModelSelection; instructions?: string }): AgentRecord {
  const at = new Date().toISOString();
  return agentRecordSchema.parse({ id: randomUUID(), title: input.title,
    instructions: input.instructions ?? '', model: input.model, status: 'exited', generation: 0,
    pid: null, sessionFile: null, lastRunId: null, action: '尚未启动', error: null, exitReason: null,
    createdAt: at, updatedAt: at });
}
export const agentTurnSchema = z.object({
  id: z.uuid(), agentId: z.uuid(), senderAgentId: z.uuid().nullable(), requestId: z.uuid().optional(),
  status: z.enum(['running', 'succeeded', 'failed', 'cancelled', 'interrupted']),
  imageIds: z.array(z.uuid()).optional(),
  fileContextIds: z.array(z.uuid()).max(20).optional(),
  text: z.string().min(1).max(20000), result: z.string().max(100000).nullable(),
  error: z.string().max(1000).nullable(), failure: modelFailureSchema.nullable().optional(),
  startedAt: z.string(), finishedAt: z.string().nullable(),
}).strict();
export type AgentTurn = z.infer<typeof agentTurnSchema>;
export const agentMessageSchema = messageSchema.extend({ senderAgentId: z.uuid().nullable(), runId: z.uuid().nullable() });
export type AgentMessage = z.infer<typeof agentMessageSchema>;
// 历史消息可能缺少后续新增的归属字段或带有已弃用字段：读取侧补默认值并忽略未知键。
export const storedAgentMessageSchema = agentMessageSchema.extend({
  senderAgentId: z.uuid().nullable().default(null), runId: z.uuid().nullable().default(null),
}).loose();
export const agentStoredEventSchema = eventSchema.extend({
  id: z.number().int(), agentId: z.uuid(), runId: z.uuid().nullable(), at: z.string(),
});
export type AgentStoredEvent = z.infer<typeof agentStoredEventSchema>;
export const peerActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('plan'), plan: planSchema }).strict(),
  z.object({ kind: z.literal('user_input'), request: userRequestSchema }).strict(),
  // Capability payloads are validated by their own adapter at the host boundary.
  z.object({ kind: z.literal('capability'), capability: z.string().min(1).max(80), action: z.unknown() }).strict(),
  z.object({ kind: z.literal('dispatch_tasks'), tasks: z.array(z.object({
    title: z.string().trim().min(1).max(160), prompt: z.string().trim().min(1).max(20000),
  }).strict()).min(1).max(8) }).strict(),
  z.object({ kind: z.literal('continue_task'), taskId: z.uuid(),
    prompt: z.string().trim().min(1).max(20000), summary: z.string().max(4000).optional() }).strict(),
  z.object({ kind: z.literal('list_tasks'), limit: z.number().int().min(1).max(20).optional(),
    includeArchived: z.boolean().optional() }).strict(),
  z.object({ kind: z.literal('inspect_task'), taskId: z.uuid() }).strict(),
  z.object({
    kind: z.literal('manage_commitment'),
    action: z.enum(['create', 'cancel']),
    /** `cancel`: one existing one-off Commitment. */
    commitmentId: z.uuid().optional(),
    /** `create`: one-off window; recurring requests are rejected before this parse. */
    summary: z.string().trim().min(1).max(240).optional(),
    condition: z.string().trim().min(1).max(2000).optional(),
    entityRefs: z.array(z.string().trim().min(1).max(200)).max(8).optional(),
    taskId: z.string().min(1).max(80).nullable().optional(),
    checkAt: z.iso.datetime().optional(),
    expiresAt: z.iso.datetime().optional(),
  }).strict(),
  z.object({ kind: z.literal('cognition'), command: cognitionActionSchema }).strict(),
]);
export type PeerAction = z.infer<typeof peerActionSchema>;
/** Linked one-off Commitment reference; Ticket 03 fills this from `commitments`. */
export const taskCommitmentRefSchema = z.object({
  commitmentId: z.uuid(), summary: z.string().max(400), status: z.string().min(1).max(40),
}).strict();
export type TaskCommitmentRef = z.infer<typeof taskCommitmentRefSchema>;
/** Linked active Offer reference; Ticket 03 fills this from `proactive_offers`. */
export const taskOfferRefSchema = z.object({
  offerId: z.uuid(), title: z.string().max(200), status: z.string().min(1).max(40),
}).strict();
export type TaskOfferRef = z.infer<typeof taskOfferRefSchema>;
export const peerResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('plan'), planId: z.uuid(), revision: z.number().int().min(1), accepted: z.boolean() }).strict(),
  z.object({ kind: z.literal('user_input'), requestId: z.uuid(), answer: userAnswerSchema }).strict(),
  z.object({ kind: z.literal('capability'), ok: z.boolean(), data: z.unknown().optional(),
    error: z.object({ code: z.string().max(100), message: z.string().max(1000) }).strict().optional() }).strict()
    .refine(value => value.ok ? !value.error : !!value.error && value.data === undefined),
  z.object({ kind: z.literal('dispatch_tasks'), tasks: z.array(z.object({
    taskId: z.uuid(), title: z.string().min(1).max(160), status: z.string().min(1).max(40),
  }).strict()).min(1).max(8) }).strict(),
  z.object({ kind: z.literal('continue_task'), taskId: z.uuid(), title: z.string().min(1).max(160),
    runId: z.uuid(), status: z.string().min(1).max(40) }).strict(),
  z.object({ kind: z.literal('list_tasks'), tasks: z.array(z.object({
    taskId: z.uuid(), title: z.string().min(1).max(160), status: z.string().min(1).max(40),
    updatedAt: z.string(), outcomeSummary: z.string().max(400), artifactCount: z.number().int().nonnegative(),
  }).strict()).max(20) }).strict(),
  z.object({
    kind: z.literal('inspect_task'),
    task: taskOutcomeSnapshotSchema,
    commitments: z.array(taskCommitmentRefSchema).max(20),
    offers: z.array(taskOfferRefSchema).max(20),
  }).strict(),
  z.object({
    kind: z.literal('manage_commitment'),
    action: z.enum(['create', 'cancel']),
    commitment: commitmentRecordSchema.nullable(),
  }).strict(),
  z.object({
    kind: z.literal('cognition'),
    ok: z.boolean(),
    message: z.string().max(400),
    itemId: z.uuid().optional(),
    version: z.number().int().min(1).optional(),
  }).strict(),
]);
export type PeerResult = z.infer<typeof peerResultSchema>;

export const agentMcpToolSchema = z.object({
  name: z.string().min(1).max(200),
  description: z.string().max(4000).default(''),
  parameters: z.record(z.string(), z.unknown()),
}).strict();
export type AgentMcpTool = z.infer<typeof agentMcpToolSchema>;

export const MAX_AGENT_MCP_TOOLS = 40;

export const agentOpenSchema = z.object({
  agentId: z.uuid(), cwd: z.string().min(1), directory: z.string().min(1),
  sessionDirectory: z.string().min(1), sessionFile: z.string().nullable(), instructions: z.string().max(4000),
  settings: piExecutionSettingsSchema, role: agentRoleSchema.default('task'),
  /** Reserved for dynamic Skill / MCP tool assembly; persisted snapshots stay the authority today. */
  skillIds: z.array(z.string().trim().min(1).max(100)).max(128).optional(),
  toolIds: z.array(z.string().trim().min(1).max(160)).min(1).max(128).optional(),
  /** Host-provided trusted MCP proxy tools; the worker never connects to a server itself. */
  mcpTools: z.array(agentMcpToolSchema).max(MAX_AGENT_MCP_TOOLS).optional(),
}).strict();
// role has a default, so callers may omit it; parsed values always carry it.
export type AgentOpen = Omit<z.infer<typeof agentOpenSchema>, 'role'> & { role?: AgentRole };
export interface AgentProcess {
  ready: Promise<{ pid: number; sessionFile: string }>;
  run(input: { id: string; text: string; contextPrompt?: string; runtimeContext?: string; images?: PromptImage[]; ephemeralImages?: boolean;
    maxTurns?: number; signal: AbortSignal; onEvent: (event: AgentEvent) => void;
    onPeerAction: (action: PeerAction) => Promise<PeerResult> }): Promise<{ text: string }>;
  close(): Promise<void>;
}
export interface AgentRuntime {
  openAgent(input: AgentOpen, onExit: (error: string | null) => void, onSpawn?: (pid: number) => void): AgentProcess;
}
