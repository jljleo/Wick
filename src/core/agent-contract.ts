import { z } from 'zod';
import { verificationSchema } from '../storage/external-session-contract.ts';
import { dispatchOutcomeSchema, planSchema, userAnswerSchema, userRequestSchema } from '../storage/domain.ts';
import { piExecutionSettingsSchema } from '../pi/pi-contract.ts';
import { cognitionActionSchema } from './cognition-contract.ts';
import { commitmentRecordSchema } from '../storage/proactivity-contract.ts';
import { taskOutcomeSnapshotSchema } from '../storage/workspace-contract.ts';
import type { AgentEvent } from '../storage/domain.ts';

export {
  agentRecordSchema, agentView, newAgent, agentTurnSchema, agentMessageSchema,
  storedAgentMessageSchema, agentStoredEventSchema,
  type AgentRecord, type AgentView, type AgentTurn, type AgentMessage, type AgentStoredEvent,
} from '../storage/agent-contract.ts';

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

export const dispatchKindSchema = z.enum(['general', 'development']);
export const externalActionInput = z.object({
  externalAction: z.enum(['status', 'open', 'supplement']), externalSessionId: z.uuid().optional(),
}).strict();
export const peerActionSchema = z.discriminatedUnion('kind', [
  externalActionInput.extend({ kind: z.literal('external_session') }),
  z.object({ kind: z.literal('plan'), plan: planSchema }).strict(),
  z.object({ kind: z.literal('user_input'), request: userRequestSchema }).strict(),
  // Capability payloads are validated by their own adapter at the host boundary.
  z.object({ kind: z.literal('capability'), capability: z.string().min(1).max(80), action: z.unknown() }).strict(),
  z.object({ kind: z.literal('dispatch_tasks'), taskKind: dispatchKindSchema, tasks: z.array(z.object({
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
/** Linked active Offer reference; Ticket 03 fills this from `proactive_offers`. */
export const taskOfferRefSchema = z.object({
  offerId: z.uuid(), title: z.string().max(200), status: z.string().min(1).max(40),
}).strict();
export const peerResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('plan'), planId: z.uuid(), revision: z.number().int().min(1), accepted: z.boolean() }).strict(),
  z.object({ kind: z.literal('user_input'), requestId: z.uuid(), answer: userAnswerSchema }).strict(),
  z.object({ kind: z.literal('capability'), ok: z.boolean(), data: z.unknown().optional(),
    error: z.object({ code: z.string().max(100), message: z.string().max(1000) }).strict().optional() }).strict()
    .refine(value => value.ok ? !value.error : !!value.error && value.data === undefined),
  z.object({ kind: z.literal('external_status'), notice: z.string(), sessions: z.array(z.object({
    externalSessionId: z.uuid(), title: z.string(), projectPath: z.string(),
    lastVerifiedTurnId: z.string().nullable(), verification: verificationSchema.optional(),
    previousVerification: verificationSchema.optional(),
    latestReceipt: z.object({
      checkingEvidence: z.literal(true).optional(),
      receiptState: z.enum(['queued','accepted','running','completed','failed','unknown']),
      deliveryMode: z.enum(['started','appended_current_turn','queued_next_turn']),
    }).strict().optional(),
    lastKnownStatus: z.enum(['idle','running','waiting_external','completed','failed','interrupted','unreachable']),
  }).strict()) }).strict(),
  z.object({ kind: z.literal('external_open'), result: z.union([
    z.object({ target: z.enum(['desktop','terminal']) }).strict(),
    z.object({ target: z.literal('manual_command'), command: z.string(), message: z.string(),
      projectPath: z.string(), externalThreadId: z.string() }).strict(),
  ]) }).strict(),
  z.object({ kind: z.literal('external_dispatch'), executor: z.literal('Codex'), projectPath: z.string(),
    userRawText: z.string(), dispatchId: z.uuid(), externalSessionId: z.uuid(),
    receiptState: z.enum(['queued','accepted','running','completed','failed','unknown']),
    deliveryMode: z.enum(['started','appended_current_turn','queued_next_turn']), notice: z.string() }).strict(),
  z.object({ kind: z.literal('developer_route'), selected: z.literal('codex').nullable(), notice: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('dispatch_tasks'), executor: z.literal('wick'), notice: z.string().optional(), tasks: z.array(z.object({
    taskId: z.uuid(), title: z.string().min(1).max(160), status: z.string().min(1).max(40),
    outcome: dispatchOutcomeSchema,
  }).strict()).min(1).max(8) }).strict(),
  z.object({ kind: z.literal('continue_task'), taskId: z.uuid(), title: z.string().min(1).max(160),
    runId: z.uuid(), status: z.string().min(1).max(40), outcome: dispatchOutcomeSchema }).strict(),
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
