import { z } from 'zod';
import { piModelSelectionSchema } from './pi-contract.ts';

export const browserVersionSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
export const browserRefSchema = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const observation = { observationRef: browserRefSchema };
const element = { ...observation, elementRef: browserRefSchema };
const waitConditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('element_visible'), elementRef: browserRefSchema }).strict(),
  z.object({ kind: z.literal('element_hidden'), elementRef: browserRefSchema }).strict(),
  z.object({ kind: z.literal('document_changed') }).strict(),
]);
const urlSchema = z.string().max(4096).refine(value => {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch { return false; }
}, 'Expected http/https URL without userinfo');

export const modelActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('observe') }).strict(),
  z.object({ kind: z.literal('navigate'), ...observation, url: urlSchema }).strict(),
  z.object({ kind: z.literal('click'), ...element }).strict(),
  z.object({ kind: z.literal('fill'), ...element, value: z.string().max(20000) }).strict(),
  z.object({ kind: z.literal('select'), ...element, optionRef: browserRefSchema }).strict(),
  z.object({ kind: z.literal('scroll'), ...observation, direction: z.enum(['up', 'down']), distancePx: z.number().int().min(1).max(4000) }).strict(),
  z.object({ kind: z.literal('wait'), ...observation, condition: waitConditionSchema, timeoutMs: z.number().int().min(100).max(30000) }).strict(),
]).refine(value => new TextEncoder().encode(JSON.stringify(value)).byteLength <= 64 * 1024, 'Action exceeds 64 KiB');
export type ModelAction = z.infer<typeof modelActionSchema>;

const uuid = z.uuid();
const version = browserVersionSchema;
const audit = { schemaVersion: z.literal(1), stateVersion: version, createdAt: z.iso.datetime(), updatedAt: z.iso.datetime() };
export const browserTaskIdentitySchema = z.object({ taskId: uuid, sessionId: uuid }).strict();
export const executionIdentitySchema = browserTaskIdentitySchema.extend({ runRef: uuid, executionRef: uuid, adapterInstanceId: uuid }).strict();
export const executionControlSchema = executionIdentitySchema.extend({ ...audit,
  hostInstanceId: uuid, controlEpoch: version, evidenceProductionEpoch: version,
  stopState: z.enum(['idle', 'unconfirmed']), stopRequestRef: uuid.nullable(), scopeRef: uuid.nullable(),
  stopReason: z.string().max(2000).nullable(), unresolvedTotal: version, recoveryRequired: z.boolean(),
}).strict().refine(value => value.stopState === 'idle'
  ? value.stopRequestRef === null && value.scopeRef === null && value.stopReason === null && !value.recoveryRequired
  : value.stopRequestRef !== null && value.scopeRef !== null && value.recoveryRequired,
'Inconsistent execution stop control');
export const bindingInputSchema = browserTaskIdentitySchema.extend({ bindingRef: uuid,
  connectionRef: uuid, connectionEpoch: version, bindingEpoch: version, targetRef: uuid,
  profileAlias: browserRefSchema, scope: z.literal('task_page'),
}).strict();
export const taskBindingSchema = bindingInputSchema.extend({ ...audit, valid: z.boolean(), invalidReason: z.string().max(2000).nullable() }).strict();
export const targetRequestInputSchema = browserTaskIdentitySchema.extend({ requestId: uuid,
  kind: z.enum(['create', 'deliver']), connectionRef: uuid, connectionEpoch: version,
  profileAlias: browserRefSchema, scope: z.literal('task_page'), payloadFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const targetRequestSchema = targetRequestInputSchema.extend({ ...audit,
  state: z.enum(['pending', 'known', 'unknown', 'rejected']), targetRef: uuid.nullable(), cancelled: z.boolean(),
}).strict().refine(value => value.state !== 'known' || value.targetRef !== null, 'Known target requires reference');

// Summaries cannot reconstruct sensitive values or a full navigation URL.
const originSchema = z.string().max(4096).refine(value => {
  try { const url = new URL(value); return urlSchema.safeParse(value).success && url.origin === value; }
  catch { return false; }
});
export const actionSummarySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('observe') }).strict(),
  z.object({ kind: z.literal('navigate'), ...observation, origin: originSchema }).strict(),
  z.object({ kind: z.literal('click'), ...element }).strict(),
  z.object({ kind: z.literal('fill'), ...element, valueLength: version.max(20000) }).strict(),
  z.object({ kind: z.literal('select'), ...element, optionRef: browserRefSchema }).strict(),
  z.object({ kind: z.literal('scroll'), ...observation, direction: z.enum(['up', 'down']), distancePx: z.number().int().min(1).max(4000) }).strict(),
  z.object({ kind: z.literal('wait'), ...observation, condition: waitConditionSchema, timeoutMs: z.number().int().min(100).max(30000) }).strict(),
]);
export const actionRegistrationSchema = executionIdentitySchema.extend({ requestId: uuid, actionRef: uuid,
  kind: z.enum(['observe', 'navigate', 'click', 'fill', 'select', 'scroll', 'wait']),
  payloadFingerprint: z.string().regex(/^[a-f0-9]{64}$/), keyVersion: version.min(1), summary: actionSummarySchema,
  bindingRef: uuid, bindingEpoch: version, targetRef: uuid, connectionRef: uuid, connectionEpoch: version, controlEpoch: version,
}).strict().refine(value => value.kind === value.summary.kind, 'Summary kind mismatch');
export const actionRequestSchema = actionRegistrationSchema.safeExtend({ ...audit,
  dispatchIntended: z.literal(false), dispatch: z.literal('not_dispatched'), tool: z.literal('not_started'),
  verification: z.literal('not_checked'), userResolution: z.literal('none'), receiptSequence: z.literal(0),
  error: z.null(), evidenceRefs: z.array(uuid).max(16),
}).strict();
export type ExecutionIdentity = z.infer<typeof executionIdentitySchema>;
export type ExecutionControl = z.infer<typeof executionControlSchema>;
export type TaskBinding = z.infer<typeof taskBindingSchema>;
export type TargetRequest = z.infer<typeof targetRequestSchema>;
export type ActionRequest = z.infer<typeof actionRequestSchema>;

export const budgetSnapshotSchema = z.object({ schemaVersion: z.literal(1), settingsVersion: browserRefSchema,
  readAt: z.iso.datetime(), timeoutMinutes: z.number().int().min(1).max(30), maxTurns: z.number().int().min(2).max(40),
}).strict();
export const budgetInitializationSchema = z.object({ operationId: uuid, title: z.string().trim().min(1).max(160),
  model: piModelSelectionSchema, initialSnapshot: budgetSnapshotSchema,
}).strict();
export const permitRequestSchema = executionIdentitySchema.extend({ operationId: uuid,
  bindingRef: uuid, bindingEpoch: version, connectionRef: uuid, connectionEpoch: version, targetRef: uuid,
  controlEpoch: version, ownerEpoch: version, expectedGrantRevision: version, expectedStateVersion: version,
}).strict();
export const permitReceiptSchema = permitRequestSchema.extend({ schemaVersion: z.literal(1),
  hostInstanceId: uuid, spanRef: uuid, leaseRef: uuid, sequence: z.literal(1),
  validForMs: z.number().int().min(1).max(5000), grantRevision: version, stateVersionAfter: version,
}).strict();
export const taskBudgetSchema = browserTaskIdentitySchema.extend({ ...audit,
  initialSnapshot: budgetSnapshotSchema, grantedActiveMs: version, grantedTurns: version,
  confirmedUsedMs: version, uncertainChargedMs: version, usedTurns: version, reservedActiveMs: version,
  reservation: permitReceiptSchema.nullable(), ownerEpoch: version, grantRevision: version,
  accountingState: z.enum(['ready', 'reserved', 'accounting_uncertain']), historyUnknown: z.literal(false),
  recoveryRequired: z.boolean(),
}).strict().refine(value => value.grantedActiveMs === value.initialSnapshot.timeoutMinutes * 60000
  && value.grantedTurns === value.initialSnapshot.maxTurns
  && value.usedTurns <= value.grantedTurns
  && value.confirmedUsedMs + value.uncertainChargedMs + value.reservedActiveMs <= value.grantedActiveMs
  && (value.reservation === null ? value.reservedActiveMs === 0 : value.reservedActiveMs === value.reservation.validForMs
    && value.reservation.taskId === value.taskId && value.reservation.sessionId === value.sessionId
    && value.reservation.ownerEpoch === value.ownerEpoch && value.reservation.grantRevision === value.grantRevision)
  && (value.accountingState === 'reserved') === (value.reservation !== null)
  && (value.accountingState !== 'accounting_uncertain' || value.recoveryRequired), 'Inconsistent budget account');
const initializationReceiptSchema = browserTaskIdentitySchema.extend({ schemaVersion: z.literal(1), operationId: uuid,
  ownerEpoch: version, grantRevision: version, stateVersion: version,
}).strict();
export const budgetOperationSchema = z.discriminatedUnion('kind', [
  z.object({ schemaVersion: z.literal(1), kind: z.literal('initialize'), taskId: uuid, sessionId: uuid,
    operationId: uuid, runRef: z.null(), executionRef: z.null(), request: budgetInitializationSchema,
    result: initializationReceiptSchema, createdAt: z.iso.datetime(),
  }).strict(),
  z.object({ schemaVersion: z.literal(1), kind: z.literal('reserve_time'), taskId: uuid, sessionId: uuid,
    operationId: uuid, runRef: uuid, executionRef: uuid, request: permitRequestSchema,
    result: permitReceiptSchema, createdAt: z.iso.datetime(),
  }).strict(),
  z.object({ schemaVersion: z.literal(1), kind: z.literal('settle_time'), taskId: uuid, sessionId: uuid,
    operationId: uuid, runRef: uuid, executionRef: uuid,
    request: z.object({ leaseRef: uuid, reason: z.enum(['restart', 'expired', 'revoked']) }).strict(),
    result: z.object({ uncertainChargedMs: version, stateVersionAfter: version, ownerEpoch: version }).strict(), createdAt: z.iso.datetime(),
  }).strict(),
]);
export type TaskBudget = z.infer<typeof taskBudgetSchema>;
export type PermitReceipt = z.infer<typeof permitReceiptSchema>;
