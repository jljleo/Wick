import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { eventSchema, messageSchema, planSchema, userAnswerSchema, userRequestSchema } from '../storage/domain.ts';
import { piModelSelectionSchema, piExecutionSettingsSchema } from '../pi/pi-contract.ts';
import { modelFailureSchema } from '../pi/model-failure.ts';
import type { AgentEvent } from '../storage/domain.ts';
import type { PiModelSelection } from '../pi/pi-contract.ts';
import { browserIdSchema, browserTabSchema, validateHttpUrl } from '../browser/browser-bridge-contract.ts';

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
  text: z.string().min(1).max(20000), result: z.string().max(100000).nullable(),
  error: z.string().max(1000).nullable(), failure: modelFailureSchema.nullable().optional(),
  startedAt: z.string(), finishedAt: z.string().nullable(),
}).strict();
export type AgentTurn = z.infer<typeof agentTurnSchema>;
export const agentMessageSchema = messageSchema.extend({ senderAgentId: z.uuid().nullable(), runId: z.uuid().nullable() });
export type AgentMessage = z.infer<typeof agentMessageSchema>;
export const agentStoredEventSchema = eventSchema.extend({
  id: z.number().int(), agentId: z.uuid(), runId: z.uuid().nullable(), at: z.string(),
});
export type AgentStoredEvent = z.infer<typeof agentStoredEventSchema>;
const target = { browserId: browserIdSchema, tabId: z.number().int().positive() };
const safeUrl = z.string().trim().min(1).max(2048).refine(value => {
  try { validateHttpUrl(value); return true; } catch { return false; }
});
export const BROWSER_KEYS = ['Enter', 'Tab', 'Escape', 'Backspace', 'Delete', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown', 'Space'] as const;
export const browserKeySchema = z.enum(BROWSER_KEYS);
export const browserActionSchema = z.union([
  z.object({ name: z.literal('list_tabs') }).strict(),
  z.object({ name: z.literal('open_tab'), browserId: browserIdSchema, url: safeUrl }).strict(),
  z.object({ name: z.literal('focus_tab'), ...target }).strict(),
  z.object({ name: z.literal('navigate'), ...target, url: safeUrl }).strict(),
  z.object({ name: z.literal('observe'), ...target, screenshot: z.boolean().optional() }).strict(),
  z.object({ name: z.literal('click'), ...target, ref: z.string().min(1).max(100) }).strict(),
  z.object({ name: z.literal('fill'), ...target, ref: z.string().min(1).max(100), text: z.string().max(20000), submit: z.boolean().optional() }).strict(),
  z.object({ name: z.literal('press'), ...target, key: browserKeySchema }).strict(),
  z.object({ name: z.literal('scroll'), ...target, direction: z.enum(['up', 'down']) }).strict(),
  z.object({ name: z.literal('wait_for'), ...target, text: z.string().min(1).max(1000) }).strict(),
  z.object({ name: z.literal('wait_for'), ...target, ms: z.number().int().min(0).max(60000) }).strict(),
]);
export type BrowserAction = z.infer<typeof browserActionSchema>;
const browserResultDataSchema = z.object({
  tree: z.object({ running: z.boolean(), port: z.number().nullable(), error: z.string().nullable(),
    browsers: z.array(z.object({ browserId: browserIdSchema, browserName: z.string(), connectedAt: z.number(), tabs: z.array(browserTabSchema) }).strict()),
  }).strict().optional(),
  tabId: z.number().int().positive().optional(),
  openedTab: z.object({
    tabId: z.number().int().positive(),
    title: z.string().max(500),
    url: z.string().max(4096),
  }).strict().optional(),
  title: z.string().optional(), url: z.string().optional(), snapshot: z.string().max(30000).optional(),
  screenshot: z.string().max(1000).optional(), x: z.number().finite().optional(), y: z.number().finite().optional(),
}).strict();
export type BrowserResultData = z.infer<typeof browserResultDataSchema>;
export const peerActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('plan'), plan: planSchema }).strict(),
  z.object({ kind: z.literal('user_input'), request: userRequestSchema }).strict(),
  z.object({ kind: z.literal('browser'), action: browserActionSchema }).strict(),
]);
export type PeerAction = z.infer<typeof peerActionSchema>;
export const peerResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('plan'), planId: z.uuid(), revision: z.number().int().min(1), accepted: z.boolean() }).strict(),
  z.object({ kind: z.literal('user_input'), requestId: z.uuid(), answer: userAnswerSchema }).strict(),
  z.object({ kind: z.literal('browser'), ok: z.boolean(), data: browserResultDataSchema.optional(),
    error: z.object({ code: z.string().max(100), message: z.string().max(1000) }).strict().optional() }).strict()
    .refine(value => value.ok ? !!value.data && !value.error : !!value.error && !value.data),
]);
export type PeerResult = z.infer<typeof peerResultSchema>;

export const agentOpenSchema = z.object({
  agentId: z.uuid(), cwd: z.string().min(1), directory: z.string().min(1),
  sessionDirectory: z.string().min(1), sessionFile: z.string().nullable(), instructions: z.string().max(4000),
  settings: piExecutionSettingsSchema,
}).strict();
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
