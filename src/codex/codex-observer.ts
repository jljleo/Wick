import { z } from 'zod';

export const threadId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
const active = z.object({ type: z.literal('active'), activeFlags: z.array(z.enum(['waitingOnApproval','waitingOnUserInput'])) });
const requestId = z.union([z.string().min(1), z.number().int()]);
const approval = z.object({ threadId, turnId: z.string().min(1), itemId: z.string().min(1), reason: z.string().nullish() });
export const eventSchema = z.discriminatedUnion('method', [
  z.object({ method: z.literal('item/commandExecution/requestApproval'), id: requestId, params: approval.extend({
    command: z.string().nullish(), cwd: z.string().nullish(), kind: z.enum(['command','humanCommand','writeStdin']).optional(),
    networkApprovalContext: z.object({ host: z.string(), protocol: z.string() }).nullish(),
  }) }),
  z.object({ method: z.literal('item/fileChange/requestApproval'), id: requestId, params: approval.extend({ grantRoot: z.string().nullish() }) }),
  z.object({ method: z.literal('item/permissions/requestApproval'), id: requestId, params: approval }),
  z.object({ method: z.literal('item/tool/requestUserInput'), id: requestId, params: approval.extend({ isBlocking: z.literal(true) }) }),
  z.object({ method: z.literal('serverRequest/resolved'), params: z.object({ threadId, requestId }) }),
  z.object({ method: z.literal('item/completed'), params: z.object({ threadId, turnId: z.string(), item: z.unknown() }) }),
  z.object({ method: z.literal('turn/completed'), params: z.object({
    threadId, turn: z.object({ id: z.string().min(1), items: z.array(z.unknown()).optional(), itemsView: z.string().optional(), status: z.enum(['completed','failed','interrupted']) }),
  }) }),
  z.object({ method: z.literal('thread/status/changed'), params: z.object({ threadId, turnId: z.string().min(1).optional(), status: active }) }),
]);

export const readSchema = z.object({ thread: z.object({
  id: threadId,
  status: z.unknown().optional(),
  turns: z.array(z.object({
    id: z.string().min(1), completedAt: z.number().nullish(), items: z.array(z.unknown()).optional(), itemsView: z.string().optional(), status: z.enum(['inProgress','completed','failed','interrupted']),
  })),
}) });
