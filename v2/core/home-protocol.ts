import { z } from 'zod';
import { failure, selection } from './model.ts';

const rates = z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number() }).strict();
export const homeModel = selection.extend({
  api: z.string().min(1), contextWindow: z.int().positive(), maxTokens: z.int().positive(),
  cost: rates.extend({ imageOutput: z.number().optional(), tiers: z.array(rates.extend({ inputTokensAbove: z.number() })).optional() }),
  vision: z.literal(true).optional(), adaptive: z.boolean().optional(), clientOnlyLimit: z.literal(true).optional(),
}).strict();
export const tokens = z.object({
  input: z.int().nonnegative(), output: z.int().nonnegative(), cacheRead: z.int().nonnegative(), cacheWrite: z.int().nonnegative(),
  totalTokens: z.int().nonnegative(), reasoning: z.int().nonnegative().optional(), imageOutput: z.int().nonnegative().optional(),
  cacheWrite1h: z.int().nonnegative().optional(),
  cost: rates.extend({ total: z.number(), totalFromProvider: z.boolean().optional() }),
}).strict();

const entryId = z.string().min(1).max(128);
export const delivery = z.object({ runId: z.uuid(), id: z.uuid() }).strict();
export const inputRef = z.object({ id: z.uuid(), entry: entryId }).strict();
export const publication = z.object({
  runId: z.uuid(), inputs: z.array(inputRef).min(1), entry: entryId, text: z.string().trim().min(1),
}).strict();
const textBlock = z.object({ type: z.literal('text'), text: z.string(), textSignature: z.string().optional() }).strict();
const assistantBlock = z.discriminatedUnion('type', [
  textBlock,
  z.object({ type: z.literal('thinking'), thinking: z.string(), thinkingSignature: z.string().optional(),
    redacted: z.boolean().optional() }).strict(),
  z.object({ type: z.literal('toolCall'), id: z.string().min(1), name: z.string(), arguments: z.record(z.string(), z.json()),
    thoughtSignature: z.string().optional(), namespace: z.string().optional(), argumentsError: z.string().optional() }).strict(),
]);
export const assistantContent = z.array(assistantBlock).min(1);
export type AssistantContent = z.infer<typeof assistantContent>;
export const screenToolName = 'view_screen';
export const maxScreenIds = 32;
export const maxScreenIdLength = 128;
export const screenArgs = z.object({ ids: z.array(z.string().max(maxScreenIdLength)).max(maxScreenIds) }).strict();
const rawArgs = z.object({ ids: z.array(z.unknown()).max(maxScreenIds) }).strict();
export function prepareScreenArgs(raw: unknown): z.infer<typeof screenArgs> {
  const ids = rawArgs.safeParse(raw).data?.ids ?? [];
  return { ids: ids.map(id => typeof id === 'string' && id.length <= maxScreenIdLength ? id : '') };
}

const toolRequest = z.object({
  type: z.literal('tool'), callId: z.uuid(), runId: z.uuid(), turnId: z.uuid(), toolCallId: z.string().min(1),
  name: z.literal(screenToolName), args: screenArgs,
}).strict();
export const toolResult = z.object({ content: z.array(textBlock).min(1), isError: z.boolean() }).strict();
export const toolReply = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), result: toolResult }).strict(),
  z.object({ ok: z.literal(false), error: z.enum(['stale', 'cancelled']) }).strict(),
]);
export type ToolReply = z.infer<typeof toolReply>;
export type ToolRequest = z.infer<typeof toolRequest>;
export type ToolResult = z.infer<typeof toolResult>;
export type CallTool = (request: ToolRequest, signal: AbortSignal) => Promise<ToolResult>;
export const transcript = z.array(z.union([
  z.object({ role: z.enum(['user', 'assistant']), text: z.string(), entry: entryId.optional() }).strict(),
  z.object({ role: z.literal('assistant'), content: assistantContent,
    api: z.string().optional(), model: z.string().optional(), entry: entryId.optional() }).strict(),
  toolResult.extend({ role: z.literal('toolResult'), toolName: z.literal(screenToolName),
    toolCallId: z.string().min(1), entry: entryId.optional() }).strict(),
])).min(1);
export const modelRequest = z.object({
  runId: z.uuid(), requestId: z.uuid(), kind: z.enum(['answer', 'handoff']),
  messages: transcript, inputs: z.array(inputRef),
}).strict().refine(request => request.kind === 'handoff' || request.inputs.length > 0);
export const generationError = z.enum([...failure.options, 'context']);
export const modelReply = z.union([
  z.object({ ok: z.literal(true), stopReason: z.literal('stop'), text: z.string(), usage: tokens }).strict(),
  z.object({ ok: z.literal(true), stopReason: z.literal('toolUse'), content: assistantContent, usage: tokens }).strict(),
  z.object({ ok: z.literal(false), error: generationError }).strict(),
]);

export type HomeModel = z.infer<typeof homeModel>;
export type Tokens = z.infer<typeof tokens>;
export type Publication = z.infer<typeof publication>;
export type Transcript = z.infer<typeof transcript>;
export type ModelRequest = z.infer<typeof modelRequest>;
export type ModelReply = z.infer<typeof modelReply>;
export type CallModel = (request: ModelRequest, signal: AbortSignal) => Promise<ModelReply>;

const userInput = z.object({ id: z.uuid(), text: z.string().min(1) }).strict();
export const legacyCheckpoint = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unwritten') }).strict(),
  z.object({ kind: z.literal('empty') }).strict(),
  z.object({ kind: z.literal('leaf'), entry: entryId }).strict(),
]);
export const legacyRestore = z.object({ runId: z.uuid(), before: legacyCheckpoint }).strict();
export const pendingRun = z.object({
  runId: z.uuid(), status: z.enum(['stopped', 'failed', 'interrupted']), inputs: z.array(userInput).min(1),
  legacyBefore: legacyCheckpoint.optional(),
}).strict();
export const prepare = z.object({
  home: z.uuid(), required: z.boolean(), lastEntry: entryId.nullable(), pending: pendingRun.nullable(),
}).strict();
const recovery = z.object({ runId: z.uuid(), marker: entryId, inputs: z.array(inputRef).min(1) }).strict();
const rollback = recovery.extend({
  legacyBefore: legacyCheckpoint,
  inputs: z.array(inputRef.extend({ entry: entryId.nullable() })).min(1),
});
export const prepared = z.object({ restored: z.union([recovery, rollback]).nullable() }).strict();
export const toHome = z.discriminatedUnion('type', [
  z.object({ type: z.literal('prepare'), ticket: z.uuid(), state: prepare }).strict(),
  z.object({ type: z.literal('start'), runId: z.uuid(), spec: homeModel, input: userInput }).strict(),
  z.object({ type: z.literal('add'), runId: z.uuid(), input: userInput }).strict(),
  z.object({ type: z.literal('reply'), requestId: z.uuid(), result: modelReply }).strict(),
  z.object({ type: z.literal('tool_result'), callId: z.uuid(), reply: toolReply }).strict(),
  z.object({ type: z.literal('close') }).strict(),
]);
export const fromHome = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), ticket: z.uuid(), state: prepared.nullable() }).strict(),
  toolRequest,
  z.object({ type: z.literal('ask'), request: modelRequest }).strict(),
  z.object({ type: z.literal('cancel'), requestId: z.uuid() }).strict(),
  z.object({ type: z.literal('answer'), answer: publication }).strict(),
  z.object({ type: z.literal('failure'), runId: z.uuid(), error: generationError }).strict(),
]);
export type PendingRun = z.infer<typeof pendingRun>;
export type Prepare = z.infer<typeof prepare>;
export type Prepared = z.infer<typeof prepared>;
export type ToHome = z.infer<typeof toHome>;
export type FromHome = z.infer<typeof fromHome>;
export type HomeEvent = Extract<FromHome, { type: 'answer' | 'failure' }>;
export type HomeAction = Extract<ToHome, { type: 'start' | 'add' }>;
export type HomeEvents = { call: CallModel; tool: CallTool; event(value: HomeEvent): void; lost(): void };
export type HomePort = {
  prepare(state: Prepare): Promise<Prepared>;
  send(action: HomeAction): void;
  close(): Promise<void>;
};
