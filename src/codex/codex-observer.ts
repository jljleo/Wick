import { z } from 'zod';

export const threadId = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
const active = z.object({ type: z.literal('active'), activeFlags: z.array(z.enum(['waitingOnApproval','waitingOnUserInput'])) });
const requestId = z.union([z.string().min(1), z.number().int()]);
const approval = z.object({ threadId, turnId: z.string().min(1), itemId: z.string().min(1), reason: z.string().nullish() });
export const serverRequest = z.object({ id: requestId, method: z.string() });
const legacy = z.object({ conversationId:threadId, callId:z.string(), reason:z.string().nullish() });
const legacyParams = (p: z.infer<typeof legacy>) => ({threadId:p.conversationId, itemId:p.callId, reason:p.reason});
export const eventSchema = z.discriminatedUnion('method', [
  z.object({ method:z.literal('execCommandApproval'), id:requestId, params:legacy.extend({
    command:z.array(z.string()), cwd:z.string(),
  }).transform(p => ({ ...legacyParams(p), command:p.command, cwd:p.cwd })) }),
  z.object({ method:z.literal('applyPatchApproval'), id:requestId, params:legacy.extend({
    fileChanges:z.record(z.string(), z.unknown()), grantRoot:z.string().nullish(),
  }).transform(p => ({ ...legacyParams(p), fileChanges:p.fileChanges, grantRoot:p.grantRoot })) }),
  z.object({ method:z.literal('mcpServer/elicitation/request'), id:requestId, params:z.object({
    threadId, turnId:z.string().nullish(), serverName:z.string(), mode:z.string(),
    _meta:z.object({allowPersistentApproval:z.boolean().optional()}).nullish(), message:z.string().optional(), requestedSchema:z.unknown().optional(),
  }) }),
  z.object({ method: z.literal('item/commandExecution/requestApproval'), id: requestId, params: approval.extend({
    command: z.string().nullish(), cwd: z.string().nullish(), kind: z.enum(['command','humanCommand','writeStdin']).optional(),
    availableDecisions:z.unknown().optional(), proposedExecpolicyAmendment:z.unknown().optional(),
    proposedNetworkPolicyAmendments:z.unknown().optional(), additionalPermissions:z.unknown().optional(),
    networkApprovalContext: z.object({ host: z.string(), protocol: z.string() }).nullish(),
  }) }),
  z.object({ method: z.literal('item/fileChange/requestApproval'), id: requestId, params: approval.extend({ grantRoot: z.string().nullish() }) }),
  z.object({ method: z.literal('item/permissions/requestApproval'), id: requestId, params: approval.extend({ permissions: z.unknown() }) }),
  z.object({ method: z.literal('item/tool/requestUserInput'), id: requestId, params: approval.extend({ isBlocking: z.boolean(), questions: z.unknown().optional() }) }),
  z.object({ method: z.literal('serverRequest/resolved'), params: z.object({ threadId, requestId }) }),
  z.object({ method: z.literal('item/started'), params: z.object({
    threadId, turnId: z.string(), item: z.object({ type: z.literal('fileChange'), id: z.string(), changes: z.unknown() }),
  }) }),
  z.object({ method: z.literal('item/fileChange/patchUpdated'), params: approval.extend({ changes: z.unknown() }) }),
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
