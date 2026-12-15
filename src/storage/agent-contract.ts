import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { eventSchema, messageSchema } from './domain.ts';
import { piModelSelectionSchema } from '../pi/pi-contract.ts';
import { modelFailureSchema } from '../pi/model-failure.ts';
import type { PiModelSelection } from '../pi/pi-contract.ts';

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
