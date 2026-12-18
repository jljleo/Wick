import { z } from 'zod';
import { agentOpenSchema, peerActionSchema, peerResultSchema, promptImageSchema } from './agent-contract.ts';
import { eventSchema } from '../storage/domain.ts';
import { modelFailureSchema } from '../pi/model-failure.ts';
export const residentInputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agent_open'), input: agentOpenSchema }).strict(),
  z.object({ kind: z.literal('agent_turn'), runId: z.uuid(), text: z.string().min(1).max(20000),
    contextPrompt: z.string().max(4000).optional(), runtimeContext: z.string().max(4000).optional(),
    images: z.array(promptImageSchema).optional(), ephemeralImages: z.boolean().optional(),
    maxTurns: z.number().int().min(2).max(40) }).strict(),
  z.object({ kind: z.literal('agent_cancel'), runId: z.uuid() }).strict(),
  z.object({ kind: z.literal('agent_close') }).strict(),
  z.object({ kind: z.literal('peer_result'), runId: z.uuid(), requestId: z.uuid(), result: z.discriminatedUnion('ok', [
    z.object({ ok: z.literal(true), value: peerResultSchema }).strict(),
    z.object({ ok: z.literal(false), error: z.string().max(1000) }).strict(),
  ]) }).strict(),
]);
export const residentOutputSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('agent_ready'), sessionFile: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('agent_event'), runId: z.uuid(), event: eventSchema
    .refine(event => !event.taskDispatch && !event.dispatchReceipt, '交办事件仅限宿主写入。') }).strict(),
  z.object({ kind: z.literal('agent_result'), runId: z.uuid(), text: z.string().min(1).max(100000) }).strict(),
  z.object({
    kind: z.literal('agent_error'), runId: z.uuid().nullable(), error: z.string().max(1000),
    failure: modelFailureSchema.nullable().optional(),
    partialText: z.string().max(100000).optional(),
  }).strict(),
  z.object({ kind: z.literal('peer_request'), runId: z.uuid(), requestId: z.uuid(), action: peerActionSchema }).strict(),
]);
export type ResidentInput = z.infer<typeof residentInputSchema>;
export type ResidentOutput = z.infer<typeof residentOutputSchema>;
