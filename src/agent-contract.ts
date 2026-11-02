import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { eventSchema, messageSchema, planSchema, projectId, userAnswerSchema, userRequestSchema } from './domain.ts';
import { piModelSelectionSchema, piExecutionSettingsSchema } from './pi-contract.ts';
import type { AgentEvent, ProjectId } from './domain.ts';
import type { PiModelSelection } from './pi-contract.ts';

export const agentRecordSchema = z.object({
  id: z.uuid(), projectId, title: z.string().trim().min(1).max(160), instructions: z.string().max(4000),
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
export function newAgent(input: { projectId: ProjectId; title: string; model: PiModelSelection; instructions?: string }): AgentRecord {
  const at = new Date().toISOString();
  return agentRecordSchema.parse({ id: randomUUID(), projectId: input.projectId, title: input.title,
    instructions: input.instructions ?? '', model: input.model, status: 'exited', generation: 0,
    pid: null, sessionFile: null, lastRunId: null, action: '尚未启动', error: null, exitReason: null,
    createdAt: at, updatedAt: at });
}
export const agentTurnSchema = z.object({
  id: z.uuid(), agentId: z.uuid(), projectId, senderAgentId: z.uuid().nullable(),
  status: z.enum(['running', 'succeeded', 'failed', 'cancelled', 'interrupted']),
  text: z.string().min(1).max(20000), result: z.string().max(100000).nullable(),
  error: z.string().max(1000).nullable(), startedAt: z.string(), finishedAt: z.string().nullable(),
}).strict();
export type AgentTurn = z.infer<typeof agentTurnSchema>;
export const agentMessageSchema = messageSchema.extend({ senderAgentId: z.uuid().nullable(), runId: z.uuid().nullable() });
export type AgentMessage = z.infer<typeof agentMessageSchema>;
export const agentStoredEventSchema = eventSchema.extend({
  id: z.number().int(), projectId, agentId: z.uuid(), runId: z.uuid().nullable(), at: z.string(),
});
export type AgentStoredEvent = z.infer<typeof agentStoredEventSchema>;
export const peerActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('list') }).strict(),
  z.object({ kind: z.literal('create'), title: z.string().trim().min(1).max(160), instructions: z.string().max(4000) }).strict(),
  z.object({ kind: z.literal('request'), agentId: z.uuid(), message: z.string().trim().min(1).max(20000) }).strict(),
  z.object({ kind: z.literal('delegate'), definitionId: z.uuid(), message: z.string().trim().min(1).max(20000) }).strict(),
  z.object({ kind: z.literal('plan'), plan: planSchema }).strict(),
  z.object({ kind: z.literal('user_input'), request: userRequestSchema }).strict(),
]);
export type PeerAction = z.infer<typeof peerActionSchema>;
const peerViewSchema = agentRecordSchema.pick({ id: true, title: true, status: true });
export const peerResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agents'), agents: z.array(peerViewSchema) }).strict(),
  z.object({ kind: z.literal('created'), agent: peerViewSchema }).strict(),
  z.object({ kind: z.literal('reply'), agentId: z.uuid(), runId: z.uuid(), text: z.string().max(100000) }).strict(),
  z.object({ kind: z.literal('plan'), planId: z.uuid(), revision: z.number().int().min(1), accepted: z.boolean() }).strict(),
  z.object({ kind: z.literal('user_input'), requestId: z.uuid(), answer: userAnswerSchema }).strict(),
]);
export type PeerResult = z.infer<typeof peerResultSchema>;

export const agentOpenSchema = z.object({
  agentId: z.uuid(), cwd: z.string().min(1), directory: z.string().min(1),
  sessionDirectory: z.string().min(1), sessionFile: z.string().nullable(), instructions: z.string().max(4000),
  browserProject: z.string().min(1).optional(),
  definitionId: z.uuid().optional(),
  role: z.enum(['general', 'manager', 'specialist']).optional(),
  toolIds: z.array(z.enum(['repository', 'browser', 'delegate'])).max(3)
    .refine(ids => new Set(ids).size === ids.length).optional(),
  skillIds: z.array(z.enum(['browser-use', 'research', 'review', 'planning'])).max(4)
    .refine(ids => new Set(ids).size === ids.length).optional(),
  settings: piExecutionSettingsSchema,
}).strict().superRefine((input, context) => {
  if (input.role === 'manager' && input.toolIds?.includes('browser'))
    context.addIssue({ code: 'custom', path: ['toolIds'], message: 'Manager 不授予浏览器执行权限。' });
  if (input.role === 'specialist' && input.toolIds?.includes('delegate'))
    context.addIssue({ code: 'custom', path: ['toolIds'], message: '领域 Agent 不授予委派权限。' });
});
export type AgentOpen = z.infer<typeof agentOpenSchema>;
export interface AgentProcess {
  ready: Promise<{ pid: number; sessionFile: string }>;
  run(input: { id: string; text: string; signal: AbortSignal; onEvent: (event: AgentEvent) => void;
    onPeerAction: (action: PeerAction) => Promise<PeerResult> }): Promise<{ text: string }>;
  close(): Promise<void>;
}
export interface AgentRuntime {
  openAgent(input: AgentOpen, onExit: (error: string | null) => void, onSpawn?: (pid: number) => void): AgentProcess;
}
