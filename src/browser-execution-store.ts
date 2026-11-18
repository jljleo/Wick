import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { UserError } from './domain.ts';
import { AGENT_SCHEMA } from './agent-store.ts';
import { WORKSPACE_SCHEMA } from './workspace-store.ts';
import type { WorkspaceRecords } from './workspace-store.ts';
import { agentTurnSchema } from './agent-contract.ts';
import { taskParticipantSchema, taskRecordSchema } from './workspace-contract.ts';
import {
  actionRegistrationSchema, actionRequestSchema, bindingInputSchema, browserTaskIdentitySchema,
  browserVersionSchema, executionControlSchema, executionIdentitySchema, targetRequestInputSchema,
  targetRequestSchema, taskBindingSchema, budgetInitializationSchema, budgetOperationSchema,
  permitRequestSchema, permitReceiptSchema, taskBudgetSchema,
} from './browser-contract.ts';
import type { ExecutionIdentity, PermitReceipt, TaskBudget } from './browser-contract.ts';

export const BROWSER_SCHEMA_VERSION = 9;
export const BROWSER_EXECUTION_SCHEMA = `
CREATE TABLE browser_execution_controls(session_id TEXT PRIMARY KEY, task_id TEXT NOT NULL,
  run_ref TEXT NOT NULL, execution_ref TEXT UNIQUE NOT NULL, adapter_instance_id TEXT UNIQUE NOT NULL,
  state_version INTEGER NOT NULL CHECK(state_version>=0), data TEXT NOT NULL,
  FOREIGN KEY(task_id,session_id) REFERENCES task_participants(task_id,session_id) ON DELETE CASCADE,
  FOREIGN KEY(run_ref) REFERENCES agent_turns(id));
CREATE TABLE browser_task_bindings(task_id TEXT PRIMARY KEY, session_id TEXT NOT NULL,
  binding_ref TEXT UNIQUE NOT NULL, target_ref TEXT NOT NULL, state_version INTEGER NOT NULL CHECK(state_version>=0), data TEXT NOT NULL,
  FOREIGN KEY(task_id,session_id) REFERENCES task_participants(task_id,session_id) ON DELETE CASCADE);
CREATE TABLE browser_target_requests(session_id TEXT NOT NULL, request_id TEXT NOT NULL,
  task_id TEXT NOT NULL, state_version INTEGER NOT NULL CHECK(state_version>=0), data TEXT NOT NULL, PRIMARY KEY(session_id,request_id),
  FOREIGN KEY(task_id,session_id) REFERENCES task_participants(task_id,session_id) ON DELETE CASCADE);
CREATE TABLE browser_action_requests(action_ref TEXT PRIMARY KEY, session_id TEXT NOT NULL,
  request_id TEXT NOT NULL, task_id TEXT NOT NULL, run_ref TEXT NOT NULL, execution_ref TEXT NOT NULL,
  adapter_instance_id TEXT NOT NULL, binding_ref TEXT NOT NULL, state_version INTEGER NOT NULL CHECK(state_version>=0), data TEXT NOT NULL,
  UNIQUE(session_id,request_id),
  FOREIGN KEY(task_id,session_id) REFERENCES task_participants(task_id,session_id) ON DELETE CASCADE,
  FOREIGN KEY(run_ref) REFERENCES agent_turns(id),
  FOREIGN KEY(execution_ref) REFERENCES browser_execution_controls(execution_ref),
  FOREIGN KEY(binding_ref) REFERENCES browser_task_bindings(binding_ref));
CREATE TABLE task_execution_budgets(task_id TEXT PRIMARY KEY, session_id TEXT UNIQUE NOT NULL,
  owner_epoch INTEGER NOT NULL CHECK(owner_epoch>=1), state_version INTEGER NOT NULL CHECK(state_version>=0),
  reserved_active_ms INTEGER NOT NULL CHECK(reserved_active_ms BETWEEN 0 AND 5000), data TEXT NOT NULL,
  FOREIGN KEY(task_id,session_id) REFERENCES task_participants(task_id,session_id) ON DELETE CASCADE);
CREATE TABLE task_budget_operations(task_id TEXT NOT NULL, operation_id TEXT NOT NULL,
  session_id TEXT NOT NULL, run_ref TEXT, execution_ref TEXT, kind TEXT NOT NULL CHECK(kind IN ('initialize','reserve_time','settle_time')),
  data TEXT NOT NULL, PRIMARY KEY(task_id,operation_id),
  FOREIGN KEY(task_id,session_id) REFERENCES task_participants(task_id,session_id) ON DELETE CASCADE,
  FOREIGN KEY(run_ref) REFERENCES agent_turns(id),
  FOREIGN KEY(execution_ref) REFERENCES browser_execution_controls(execution_ref));
CREATE UNIQUE INDEX task_budget_initialize_request ON task_budget_operations(operation_id) WHERE kind='initialize';
CREATE INDEX browser_action_requests_run ON browser_action_requests(session_id,run_ref,action_ref);
`;
const now = () => new Date().toISOString();
const audit = () => ({ schemaVersion: 1 as const, stateVersion: 0, createdAt: now(), updatedAt: now() });
function conflict(): never { throw new UserError('request_conflict or stale ownership/version', 409); }
const normalizedSql = (sql: unknown) => String(sql).replace(/\bIF NOT EXISTS\s+/gi, '').replace(/\s+/g, ' ').trim();
function decode<T>(schema: z.ZodType<T>, row: { data?: unknown } | undefined): T {
  return schema.parse(JSON.parse(z.string().parse(row?.data)));
}
function same<T extends object>(schema: z.ZodType<T>, input: T, persisted: unknown) {
  const record = z.record(z.string(), z.unknown()).parse(persisted);
  const projection = Object.fromEntries(Object.keys(input).map(key => [key, record[key]]));
  if (JSON.stringify(schema.parse(projection)) !== JSON.stringify(input)) conflict();
}

// Compare only registered object names. Unknown objects are never removed or repaired.
export function validateTaskSchema(db: DatabaseSync, version: number) {
  const reference = new DatabaseSync(':memory:');
  try {
    reference.exec(AGENT_SCHEMA + WORKSPACE_SCHEMA + (version === BROWSER_SCHEMA_VERSION ? BROWSER_EXECUTION_SCHEMA : ''));
    const expected = reference.prepare("SELECT type,name,sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%'").all();
    for (const object of expected) {
      const actual = db.prepare('SELECT type,sql FROM sqlite_master WHERE name=?').get(String(object.name));
      if (!actual || actual.type !== object.type || normalizedSql(actual.sql) !== normalizedSql(object.sql)) {
        throw new Error(`Invalid marked schema: ${String(object.name)}`);
      }
    }
    if (db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok') throw new UserError('Invalid marked schema: database integrity', 409);
    if (db.prepare('PRAGMA foreign_key_check').get()) throw new UserError('Invalid marked schema: foreign key integrity', 409);
  } finally { reference.close(); }
}
export function migrateBrowserExecution(db: DatabaseSync, fromVersion: number) {
  if (!db.isTransaction || fromVersion !== 8) throw new Error('Migration requires Store transaction from v8');
  db.exec(BROWSER_EXECUTION_SCHEMA);
}

export class BrowserExecutionRecords {
  #db: DatabaseSync;
  #workspace: WorkspaceRecords;
  #instance: string | null = null;
  #revoked = new Set<string>();
  #owners = new Map<string, ExecutionIdentity>();
  #live = new Map<string, { receipt: PermitReceipt; deadlineMonotonicMs: number }>();
  constructor(db: DatabaseSync, workspace: WorkspaceRecords) { this.#db = db; this.#workspace = workspace; }
  #host() { return this.#instance ??= randomUUID(); }
  close() { this.#live.clear(); this.#owners.clear(); this.#instance = null; this.#revoked.add('*'); }
  #transaction<T>(operation: () => T): T {
    if (this.#db.isTransaction) throw new Error('Browser operation requires its own synchronous transaction');
    this.#db.exec('BEGIN IMMEDIATE');
    try { const result = operation(); this.#db.exec('COMMIT'); return result; }
    catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }
  #task(raw: unknown, active = false) {
    const input = browserTaskIdentitySchema.parse(raw);
    const memberRow = this.#db.prepare('SELECT data FROM task_participants WHERE task_id=? AND session_id=?').get(input.taskId, input.sessionId);
    const taskRow = this.#db.prepare('SELECT data FROM workspace_tasks WHERE id=?').get(input.taskId);
    if (!memberRow || !taskRow) conflict();
    const member = decode(taskParticipantSchema, memberRow);
    const task = decode(taskRecordSchema, taskRow);
    if (member.taskId !== input.taskId || member.sessionId !== input.sessionId || task.id !== input.taskId || task.primarySessionId !== input.sessionId) conflict();
    if (active && (task.paused || task.archivedAt)) throw new Error('Task is paused or archived');
    return input;
  }
  #run(input: ExecutionIdentity) {
    this.#task({ taskId: input.taskId, sessionId: input.sessionId }, true);
    const row = this.#db.prepare('SELECT data FROM agent_turns WHERE id=? AND agent_id=?').get(input.runRef, input.sessionId);
    if (!row) conflict();
    const run = decode(agentTurnSchema, row);
    if (run.id !== input.runRef || run.agentId !== input.sessionId || run.status !== 'running') conflict();
  }
  control(sessionId: string) {
    z.uuid().parse(sessionId);
    const row = this.#db.prepare('SELECT * FROM browser_execution_controls WHERE session_id=?').get(sessionId);
    if (!row) return null;
    const result = decode(executionControlSchema, row);
    if (result.sessionId !== row.session_id || result.taskId !== row.task_id || result.runRef !== row.run_ref || result.executionRef !== row.execution_ref || result.adapterInstanceId !== row.adapter_instance_id || result.stateVersion !== row.state_version) conflict();
    this.#task({ taskId: result.taskId, sessionId: result.sessionId });
    const run = this.#db.prepare('SELECT agent_id FROM agent_turns WHERE id=?').get(result.runRef);
    if (run?.agent_id !== result.sessionId) conflict();
    return result;
  }
  #owned(input: ExecutionIdentity) {
    this.#run(input);
    const control = this.control(input.sessionId);
    if (!control) conflict();
    same(executionIdentitySchema, input, control);
    if (control.hostInstanceId !== this.#host() || control.stopState !== 'idle' || control.recoveryRequired || this.#revoked.has(input.sessionId) || this.#revoked.has('*')) throw new UserError('Execution revoked or requires recovery', 409);
    return control;
  }
  registerExecution(raw: unknown) {
    const input = executionIdentitySchema.parse(raw);
    const registered = this.#transaction(() => {
      this.#run(input);
      const old = this.control(input.sessionId);
      if (old) { this.#owned(input); return old; }
      if (this.#revoked.has('*') || this.#revoked.has(input.sessionId)) throw new Error('Execution revoked');
      const result = executionControlSchema.parse({ ...input, ...audit(), hostInstanceId: this.#host(), controlEpoch: 1,
        evidenceProductionEpoch: 1, stopState: 'idle', stopRequestRef: null, scopeRef: null, stopReason: null, unresolvedTotal: 0, recoveryRequired: false });
      this.#db.prepare('INSERT INTO browser_execution_controls VALUES(?,?,?,?,?,?,?)').run(input.sessionId, input.taskId, input.runRef, input.executionRef, input.adapterInstanceId, result.stateVersion, JSON.stringify(result));
      return result;
    });
    this.#owners.set(input.sessionId, input);
    return registered;
  }
  binding(taskId: string) {
    z.uuid().parse(taskId);
    const row = this.#db.prepare('SELECT * FROM browser_task_bindings WHERE task_id=?').get(taskId);
    if (!row) return null;
    const result = decode(taskBindingSchema, row);
    if (result.taskId !== row.task_id || result.sessionId !== row.session_id || result.bindingRef !== row.binding_ref || result.targetRef !== row.target_ref || result.stateVersion !== row.state_version) conflict();
    this.#task({ taskId: result.taskId, sessionId: result.sessionId });
    return result;
  }
  bindTarget(raw: unknown) {
    const input = bindingInputSchema.parse(raw);
    return this.#transaction(() => {
      this.#task({ taskId: input.taskId, sessionId: input.sessionId }, true);
      const old = this.binding(input.taskId);
      if (old) { same(bindingInputSchema, input, old); return old; }
      const control = this.control(input.sessionId);
      if (this.#revoked.has('*') || this.#revoked.has(input.sessionId) || (control && (control.hostInstanceId !== this.#host() || control.stopState !== 'idle' || control.recoveryRequired))) throw new UserError('Stopping or recovery required', 409);
      const result = taskBindingSchema.parse({ ...input, ...audit(), valid: true, invalidReason: null });
      this.#db.prepare('INSERT INTO browser_task_bindings VALUES(?,?,?,?,?,?)').run(input.taskId, input.sessionId, input.bindingRef, input.targetRef, result.stateVersion, JSON.stringify(result));
      return result;
    });
  }
  targetRequest(sessionId: string, requestId: string) {
    z.uuid().parse(sessionId); z.uuid().parse(requestId);
    const row = this.#db.prepare('SELECT * FROM browser_target_requests WHERE session_id=? AND request_id=?').get(sessionId, requestId);
    if (!row) return null;
    const result = decode(targetRequestSchema, row);
    if (result.sessionId !== row.session_id || result.requestId !== row.request_id || result.taskId !== row.task_id || result.stateVersion !== row.state_version) conflict();
    this.#task({ taskId: result.taskId, sessionId: result.sessionId });
    return result;
  }
  registerTargetRequest(raw: unknown) {
    const input = targetRequestInputSchema.parse(raw);
    return this.#transaction(() => {
      this.#task({ taskId: input.taskId, sessionId: input.sessionId }, true);
      const old = this.targetRequest(input.sessionId, input.requestId);
      if (old) { same(targetRequestInputSchema, input, old); return old; }
      const result = targetRequestSchema.parse({ ...input, ...audit(), state: 'pending', targetRef: null, cancelled: false });
      this.#db.prepare('INSERT INTO browser_target_requests VALUES(?,?,?,?,?)').run(input.sessionId, input.requestId, input.taskId, 0, JSON.stringify(result));
      return result;
    });
  }
  recordTargetResult(raw: unknown) {
    const input = z.object({ sessionId: z.uuid(), requestId: z.uuid(), expectedStateVersion: browserVersionSchema,
      state: z.enum(['known', 'unknown', 'rejected']), targetRef: z.uuid().nullable() }).strict().parse(raw);
    return this.#transaction(() => {
      const old = this.targetRequest(input.sessionId, input.requestId);
      if (!old || old.state !== 'pending' || old.stateVersion !== input.expectedStateVersion) conflict();
      const result = targetRequestSchema.parse({ ...old, state: input.state, targetRef: input.targetRef, stateVersion: old.stateVersion + 1, updatedAt: now() });
      const changed = this.#db.prepare('UPDATE browser_target_requests SET data=?,state_version=? WHERE session_id=? AND request_id=? AND state_version=?')
        .run(JSON.stringify(result), result.stateVersion, input.sessionId, input.requestId, input.expectedStateVersion);
      if (changed.changes !== 1) conflict();
      return result;
    });
  }
  action(sessionId: string, requestId: string) {
    z.uuid().parse(sessionId); z.uuid().parse(requestId);
    const row = this.#db.prepare('SELECT * FROM browser_action_requests WHERE session_id=? AND request_id=?').get(sessionId, requestId);
    if (!row) return null;
    const result = decode(actionRequestSchema, row);
    if (result.sessionId !== row.session_id || result.requestId !== row.request_id || result.taskId !== row.task_id || result.runRef !== row.run_ref || result.executionRef !== row.execution_ref || result.adapterInstanceId !== row.adapter_instance_id || result.bindingRef !== row.binding_ref || result.actionRef !== row.action_ref || result.stateVersion !== row.state_version) conflict();
    this.#task({ taskId: result.taskId, sessionId: result.sessionId });
    const run = this.#db.prepare('SELECT agent_id FROM agent_turns WHERE id=?').get(result.runRef);
    if (run?.agent_id !== result.sessionId) conflict();
    const control = this.control(result.sessionId);
    if (!control || control.executionRef !== result.executionRef || control.runRef !== result.runRef || control.adapterInstanceId !== result.adapterInstanceId) conflict();
    const binding = this.binding(result.taskId);
    if (!binding || binding.bindingRef !== result.bindingRef || binding.sessionId !== result.sessionId) conflict();
    return result;
  }
  registerAction(raw: unknown) {
    const input = actionRegistrationSchema.parse(raw);
    return this.#transaction(() => {
      const old = this.action(input.sessionId, input.requestId);
      if (old) { same(actionRegistrationSchema, input, old); return old; }
      const control = this.#owned({ taskId: input.taskId, sessionId: input.sessionId, runRef: input.runRef, executionRef: input.executionRef, adapterInstanceId: input.adapterInstanceId });
      const binding = this.binding(input.taskId);
      if (!binding || !binding.valid || binding.sessionId !== input.sessionId || binding.bindingRef !== input.bindingRef || binding.bindingEpoch !== input.bindingEpoch || binding.targetRef !== input.targetRef || binding.connectionRef !== input.connectionRef || binding.connectionEpoch !== input.connectionEpoch || control.controlEpoch !== input.controlEpoch) conflict();
      const result = actionRequestSchema.parse({ ...input, ...audit(), dispatchIntended: false, dispatch: 'not_dispatched', tool: 'not_started', verification: 'not_checked', userResolution: 'none', receiptSequence: 0, error: null, evidenceRefs: [] });
      this.#db.prepare('INSERT INTO browser_action_requests VALUES(?,?,?,?,?,?,?,?,?,?)').run(input.actionRef, input.sessionId, input.requestId, input.taskId, input.runRef, input.executionRef, input.adapterInstanceId, input.bindingRef, 0, JSON.stringify(result));
      return result;
    });
  }
  #operation(taskId: string, operationId: string) {
    const row = this.#db.prepare('SELECT * FROM task_budget_operations WHERE task_id=? AND operation_id=?').get(taskId, operationId);
    if (!row) return null;
    const value = decode(budgetOperationSchema, row);
    if (value.taskId !== row.task_id || value.sessionId !== row.session_id || value.operationId !== row.operation_id || value.kind !== row.kind || value.runRef !== row.run_ref || value.executionRef !== row.execution_ref) conflict();
    this.#task({ taskId: value.taskId, sessionId: value.sessionId });
    if (value.kind === 'initialize') {
      if (value.request.operationId !== value.operationId || value.result.operationId !== value.operationId || value.result.taskId !== value.taskId || value.result.sessionId !== value.sessionId) conflict();
    } else {
      const run = this.#db.prepare('SELECT agent_id FROM agent_turns WHERE id=?').get(value.runRef);
      if (run?.agent_id !== value.sessionId) conflict();
      if (value.kind === 'reserve_time' && (value.request.taskId !== value.taskId || value.request.sessionId !== value.sessionId || value.request.operationId !== value.operationId || value.request.runRef !== value.runRef || value.request.executionRef !== value.executionRef || value.result.taskId !== value.taskId || value.result.sessionId !== value.sessionId || value.result.runRef !== value.runRef || value.result.executionRef !== value.executionRef || value.result.operationId !== value.operationId)) conflict();
    }
    return value;
  }
  #recordOperation(raw: unknown) {
    const value = budgetOperationSchema.parse(raw);
    this.#db.prepare('INSERT INTO task_budget_operations VALUES(?,?,?,?,?,?,?)').run(value.taskId, value.operationId, value.sessionId,
      value.runRef, value.executionRef, value.kind, JSON.stringify(value));
  }
  #saveBudget(raw: unknown, expectedStateVersion: number) {
    const value = taskBudgetSchema.parse(raw);
    if (value.stateVersion !== expectedStateVersion + 1) conflict();
    const changed = this.#db.prepare('UPDATE task_execution_budgets SET owner_epoch=?,state_version=?,reserved_active_ms=?,data=? WHERE task_id=? AND state_version=?')
      .run(value.ownerEpoch, value.stateVersion, value.reservedActiveMs, JSON.stringify(value), value.taskId, expectedStateVersion);
    if (changed.changes !== 1) conflict();
    return value;
  }
  budget(taskId: string): TaskBudget {
    z.uuid().parse(taskId);
    const row = this.#db.prepare('SELECT * FROM task_execution_budgets WHERE task_id=?').get(taskId);
    if (!row) throw new UserError('recovery_required: no trustworthy task budget', 409);
    const value = decode(taskBudgetSchema, row);
    if (value.taskId !== row.task_id || value.sessionId !== row.session_id || value.ownerEpoch !== row.owner_epoch || value.stateVersion !== row.state_version || value.reservedActiveMs !== row.reserved_active_ms) conflict();
    this.#task({ taskId: value.taskId, sessionId: value.sessionId });
    return value;
  }
  createTaskWithBudget(raw: unknown) {
    const input = budgetInitializationSchema.parse(raw);
    return this.#transaction(() => {
      const prior = this.#db.prepare("SELECT task_id FROM task_budget_operations WHERE operation_id=? AND kind='initialize'").get(input.operationId);
      if (prior) {
        const operation = this.#operation(z.string().parse(prior.task_id), input.operationId);
        if (!operation || operation.kind !== 'initialize') conflict();
        same(budgetInitializationSchema, input, operation.request);
        return operation.result;
      }
      // Creating here proves newness; no existing or migrated task may claim zero history.
      const created = this.#workspace.createTask({ title: input.title, model: input.model });
      const account = taskBudgetSchema.parse({ taskId: created.task.id, sessionId: created.session.id, ...audit(),
        initialSnapshot: input.initialSnapshot, grantedActiveMs: input.initialSnapshot.timeoutMinutes * 60000,
        grantedTurns: input.initialSnapshot.maxTurns, confirmedUsedMs: 0, uncertainChargedMs: 0, usedTurns: 0,
        reservedActiveMs: 0, reservation: null, ownerEpoch: 1, grantRevision: 1,
        accountingState: 'ready', historyUnknown: false, recoveryRequired: false });
      this.#db.prepare('INSERT INTO task_execution_budgets VALUES(?,?,?,?,?,?)').run(account.taskId, account.sessionId, account.ownerEpoch, 0, 0, JSON.stringify(account));
      const result = { schemaVersion: 1, taskId: account.taskId, sessionId: account.sessionId, operationId: input.operationId,
        ownerEpoch: account.ownerEpoch, grantRevision: account.grantRevision, stateVersion: account.stateVersion };
      this.#recordOperation({ schemaVersion: 1, kind: 'initialize', taskId: account.taskId, sessionId: account.sessionId,
        operationId: input.operationId, runRef: null, executionRef: null, request: input, result, createdAt: now() });
      return result;
    });
  }
  #permitBinding(input: z.infer<typeof permitRequestSchema>) {
    const control = this.#owned({ taskId: input.taskId, sessionId: input.sessionId, runRef: input.runRef, executionRef: input.executionRef, adapterInstanceId: input.adapterInstanceId });
    const binding = this.binding(input.taskId);
    if (!binding || !binding.valid || binding.sessionId !== input.sessionId || binding.bindingRef !== input.bindingRef || binding.bindingEpoch !== input.bindingEpoch || binding.connectionRef !== input.connectionRef || binding.connectionEpoch !== input.connectionEpoch || binding.targetRef !== input.targetRef || control.controlEpoch !== input.controlEpoch) conflict();
  }
  permitStatus(raw: unknown) {
    const receipt = permitReceiptSchema.parse(raw);
    const live = this.#live.get(receipt.leaseRef);
    let localOwnerVerified = false;
    try {
      if (live) {
        same(permitReceiptSchema, receipt, live.receipt);
        localOwnerVerified = true;
      }
      const operation = this.#operation(receipt.taskId, receipt.operationId);
      if (!operation || operation.kind !== 'reserve_time') conflict();
      same(permitReceiptSchema, receipt, operation.result);
      const account = this.budget(receipt.taskId);
      if (account.reservation?.leaseRef === receipt.leaseRef) same(permitReceiptSchema, receipt, account.reservation);
      const deadlineMonotonicMs = live?.deadlineMonotonicMs ?? null;
      let valid = !!live && receipt.hostInstanceId === this.#instance && !this.#revoked.has('*') && !this.#revoked.has(receipt.sessionId)
        && performance.now() < live.deadlineMonotonicMs && !account.recoveryRequired && account.ownerEpoch === receipt.ownerEpoch
        && account.stateVersion === receipt.stateVersionAfter && account.reservation?.leaseRef === receipt.leaseRef;
      if (valid) {
        try { this.#permitBinding(operation.request); }
        catch (error) {
          if (!(error instanceof UserError)) throw error;
          this.#revoked.add(receipt.sessionId);
          valid = false;
        }
      }
      const currentLeaseRemainingMs = valid && live ? Math.max(0, Math.ceil(live.deadlineMonotonicMs - performance.now())) : 0;
      if (currentLeaseRemainingMs === 0) valid = false;
      return { receipt: operation.result, deadlineMonotonicMs, valid, currentLeaseRemainingMs };
    } catch (error) {
      if (localOwnerVerified) this.#revoked.add(receipt.sessionId);
      throw error;
    }
  }
  reservePermit(raw: unknown) {
    const requestStartedMonotonicMs = performance.now();
    const input = permitRequestSchema.parse(raw);
    let newlyIssued = false;
    try {
      const receipt = this.#transaction(() => {
        const old = this.#operation(input.taskId, input.operationId);
        if (old) {
          if (old.kind !== 'reserve_time') conflict();
          same(permitRequestSchema, input, old.request);
          return old.result;
        }
        this.#permitBinding(input);
        const account = this.budget(input.taskId);
        if (account.sessionId !== input.sessionId || account.ownerEpoch !== input.ownerEpoch || account.grantRevision !== input.expectedGrantRevision || account.stateVersion !== input.expectedStateVersion) conflict();
        if (account.recoveryRequired || account.reservation) throw new UserError('recovery_required: outstanding or uncertain reservation', 409);
        const available = account.grantedActiveMs - account.confirmedUsedMs - account.uncertainChargedMs - account.reservedActiveMs;
        if (available <= 0) throw new UserError('budget_exhausted', 409);
        const result = permitReceiptSchema.parse({ ...input, schemaVersion: 1, hostInstanceId: this.#host(), spanRef: randomUUID(),
          leaseRef: randomUUID(), sequence: 1, validForMs: Math.min(5000, available), grantRevision: account.grantRevision, stateVersionAfter: account.stateVersion + 1 });
        this.#saveBudget({ ...account, reservedActiveMs: result.validForMs, reservation: result, accountingState: 'reserved', stateVersion: account.stateVersion + 1, updatedAt: now() }, account.stateVersion);
        this.#recordOperation({ schemaVersion: 1, kind: 'reserve_time', taskId: input.taskId, sessionId: input.sessionId,
          operationId: input.operationId, runRef: input.runRef, executionRef: input.executionRef, request: input, result, createdAt: now() });
        newlyIssued = true;
        return result;
      });
      // Replays only read the existing deadline; storage latency consumes this original slice.
      if (newlyIssued) this.#live.set(receipt.leaseRef, { receipt, deadlineMonotonicMs: requestStartedMonotonicMs + receipt.validForMs });
      return this.permitStatus(receipt);
    } catch (error) {
      const owner = this.#owners.get(input.sessionId);
      if (!(error instanceof UserError) && owner
        && owner.taskId === input.taskId && owner.runRef === input.runRef
        && owner.executionRef === input.executionRef && owner.adapterInstanceId === input.adapterInstanceId) {
        this.#revoked.add(input.sessionId);
      }
      throw error;
    }
  }
  #chargeOutstanding(account: TaskBudget, reason: 'restart' | 'expired' | 'revoked') {
    const receipt = account.reservation;
    if (!receipt) return account;
    const operation = this.#operation(receipt.taskId, receipt.operationId);
    if (!operation || operation.kind !== 'reserve_time') conflict();
    same(permitReceiptSchema, receipt, operation.result);
    const validForMs = operation.result.validForMs;
    const result = this.#saveBudget({ ...account, uncertainChargedMs: account.uncertainChargedMs + validForMs,
      reservedActiveMs: 0, reservation: null, accountingState: 'accounting_uncertain', recoveryRequired: true,
      ownerEpoch: account.ownerEpoch + 1, stateVersion: account.stateVersion + 1, updatedAt: now() }, account.stateVersion);
    this.#recordOperation({ schemaVersion: 1, kind: 'settle_time', taskId: account.taskId, sessionId: account.sessionId,
      operationId: receipt.leaseRef, runRef: receipt.runRef, executionRef: receipt.executionRef,
      request: { leaseRef: receipt.leaseRef, reason }, result: { uncertainChargedMs: validForMs, stateVersionAfter: result.stateVersion, ownerEpoch: result.ownerEpoch }, createdAt: now() });
    return result;
  }
  recoverReservation(raw: unknown) {
    const input = browserTaskIdentitySchema.extend({ expectedStateVersion: browserVersionSchema, reason: z.enum(['restart', 'expired', 'revoked']) }).strict().parse(raw);
    const wasRevoked = this.#revoked.has('*') || this.#revoked.has(input.sessionId);
    return this.#transaction(() => {
      this.#task({ taskId: input.taskId, sessionId: input.sessionId });
      const account = this.budget(input.taskId);
      if (account.stateVersion !== input.expectedStateVersion || account.sessionId !== input.sessionId) conflict();
      if (!account.reservation) return account;
      const local = this.#live.get(account.reservation.leaseRef);
      if (!wasRevoked && local && performance.now() < local.deadlineMonotonicMs) throw new UserError('Cannot recover a live reservation', 409);
      const control = this.control(input.sessionId);
      if (!control) conflict();
      // Only eligible recovery revokes locally; subsequent write failures still fail closed.
      this.#revoked.add(input.sessionId);
      const updated = executionControlSchema.parse({ ...control, recoveryRequired: true, stopState: 'unconfirmed',
        controlEpoch: control.controlEpoch + 1, stateVersion: control.stateVersion + 1,
        stopRequestRef: control.stopRequestRef ?? randomUUID(), scopeRef: control.scopeRef ?? randomUUID(), stopReason: input.reason, updatedAt: now() });
      const changed = this.#db.prepare('UPDATE browser_execution_controls SET state_version=?,data=? WHERE session_id=? AND state_version=?')
        .run(updated.stateVersion, JSON.stringify(updated), input.sessionId, control.stateVersion);
      if (changed.changes !== 1) conflict();
      return this.#chargeOutstanding(account, input.reason);
    });
  }
  revokeExecution(raw: unknown) {
    const input = executionIdentitySchema.extend({ expectedStateVersion: browserVersionSchema, reason: z.string().min(1).max(2000) }).strict().parse(raw);
    const identity = { taskId: input.taskId, sessionId: input.sessionId, runRef: input.runRef, executionRef: input.executionRef, adapterInstanceId: input.adapterInstanceId };
    const owner = this.#owners.get(input.sessionId);
    if (!owner) conflict();
    same(executionIdentitySchema, identity, owner);
    // Verify local ownership before revoking; valid owners revoke even when persistence fails.
    this.#revoked.add(input.sessionId);
    return this.#transaction(() => {
      const old = this.control(input.sessionId);
      if (!old) conflict();
      same(executionIdentitySchema, { taskId: input.taskId, sessionId: input.sessionId, runRef: input.runRef, executionRef: input.executionRef, adapterInstanceId: input.adapterInstanceId }, old);
      if (old.stateVersion !== input.expectedStateVersion) conflict();
      const result = executionControlSchema.parse({ ...old, controlEpoch: old.controlEpoch + 1, stateVersion: old.stateVersion + 1,
        stopState: 'unconfirmed', recoveryRequired: true, stopRequestRef: old.stopRequestRef ?? randomUUID(), scopeRef: old.scopeRef ?? randomUUID(), stopReason: input.reason, updatedAt: now() });
      const changed = this.#db.prepare('UPDATE browser_execution_controls SET state_version=?,data=? WHERE session_id=? AND state_version=?')
        .run(result.stateVersion, JSON.stringify(result), input.sessionId, input.expectedStateVersion);
      if (changed.changes !== 1) conflict();
      if (this.#db.prepare('SELECT 1 FROM task_execution_budgets WHERE task_id=?').get(input.taskId)) {
        this.#chargeOutstanding(this.budget(input.taskId), 'revoked');
      }
      return result;
    });
  }
}
