import { z } from 'zod';
import { failure, selection } from './model.ts';

const rates = z.object({ input: z.number(), output: z.number(), cacheRead: z.number(), cacheWrite: z.number() }).strict();
export const homeModel = selection.extend({
  api: z.string().min(1), contextWindow: z.int().positive(), maxTokens: z.int().positive(),
  cost: rates.extend({ imageOutput: z.number().optional(), tiers: z.array(rates.extend({ inputTokensAbove: z.number() })).optional() }),
  adaptive: z.boolean().optional(), clientOnlyLimit: z.literal(true).optional(),
}).strict();
export const tokens = z.object({
  input: z.int().nonnegative(), output: z.int().nonnegative(), cacheRead: z.int().nonnegative(), cacheWrite: z.int().nonnegative(),
  totalTokens: z.int().nonnegative(), reasoning: z.int().nonnegative().optional(), imageOutput: z.int().nonnegative().optional(),
  cacheWrite1h: z.int().nonnegative().optional(),
  cost: rates.extend({ total: z.number(), totalFromProvider: z.boolean().optional() }),
}).strict();

const entryId = z.string().min(1).max(128);
export const checkpoint = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('unwritten') }).strict(),
  z.object({ kind: z.literal('empty') }).strict(),
  z.object({ kind: z.literal('leaf'), entry: entryId }).strict(),
]);
export const delivery = z.object({ runId: z.uuid(), id: z.uuid() }).strict();
export const inputRef = z.object({ id: z.uuid(), entry: entryId }).strict();
export const rollback = z.object({ runId: z.uuid(), before: checkpoint }).strict();
export const publication = z.object({
  runId: z.uuid(), inputs: z.array(inputRef).min(1), entry: entryId, text: z.string().trim().min(1),
}).strict();
export const transcript = z.array(z.object({ role: z.enum(['user', 'assistant']), text: z.string() }).strict()).min(1);
export const modelRequest = z.object({
  runId: z.uuid(), requestId: z.uuid(), kind: z.enum(['answer', 'handoff']),
  messages: transcript, inputs: z.array(inputRef).min(1),
}).strict();
export const generationError = z.enum([...failure.options, 'context']);
export const modelReply = z.discriminatedUnion('ok', [
  z.object({ ok: z.literal(true), text: z.string(), usage: tokens }).strict(),
  z.object({ ok: z.literal(false), error: generationError }).strict(),
]);

export type HomeModel = z.infer<typeof homeModel>;
export type Tokens = z.infer<typeof tokens>;
export type Checkpoint = z.infer<typeof checkpoint>;
export type Rollback = z.infer<typeof rollback>;
export type Publication = z.infer<typeof publication>;
export type Transcript = z.infer<typeof transcript>;
export type ModelRequest = z.infer<typeof modelRequest>;
export type ModelReply = z.infer<typeof modelReply>;
export type CallModel = (request: ModelRequest, signal: AbortSignal) => Promise<ModelReply>;

const userInput = z.object({ id: z.uuid(), text: z.string().min(1) }).strict();
export const prepare = z.object({
  home: z.uuid(), required: z.boolean(), pending: z.array(rollback),
  published: z.array(publication.extend({ users: z.array(z.string()).min(1) })),
}).strict();
export const prepared = z.object({
  before: checkpoint,
  restored: z.array(z.object({ runId: z.uuid(), marker: entryId.nullable(), inputs: z.array(inputRef) }).strict()),
}).strict();
export const toHome = z.discriminatedUnion('type', [
  z.object({ type: z.literal('prepare'), ticket: z.uuid(), state: prepare }).strict(),
  z.object({ type: z.literal('start'), runId: z.uuid(), spec: homeModel, input: userInput }).strict(),
  z.object({ type: z.literal('add'), runId: z.uuid(), input: userInput }).strict(),
  z.object({ type: z.literal('reply'), requestId: z.uuid(), result: modelReply }).strict(),
  z.object({ type: z.literal('close') }).strict(),
]);
export const fromHome = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), ticket: z.uuid(), state: prepared.nullable() }).strict(),
  z.object({ type: z.literal('ask'), request: modelRequest }).strict(),
  z.object({ type: z.literal('cancel'), requestId: z.uuid() }).strict(),
  z.object({ type: z.literal('answer'), answer: publication }).strict(),
  z.object({ type: z.literal('failure'), runId: z.uuid(), error: generationError }).strict(),
]);
export type Prepare = z.infer<typeof prepare>;
export type Prepared = z.infer<typeof prepared>;
export type ToHome = z.infer<typeof toHome>;
export type FromHome = z.infer<typeof fromHome>;
export type HomeEvent = Extract<FromHome, { type: 'answer' | 'failure' }>;
export type HomeAction = Extract<ToHome, { type: 'start' | 'add' }>;
export type HomeEvents = { call: CallModel; event(value: HomeEvent): void; lost(): void };
export type HomePort = {
  prepare(state: Prepare): Promise<Prepared>;
  send(action: HomeAction): void;
  close(): Promise<void>;
};
