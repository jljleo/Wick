import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.ts';
import { modelActionSchema } from '../src/browser-contract.ts';

const model = { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' as const };
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'browser-execution-'));
  const path = join(directory, 'tasks.sqlite');
  const store = new Store(path);
  const a = store.workspace.createTask({ title: 'A', model });
  const b = store.workspace.createTask({ title: 'B', model });
  return { store, path, a, b, async close() { store.close(); await rm(directory, { recursive: true, force: true }); } };
}

function scope(store: Store, task: { task: { id: string }; session: { id: string } }) {
  const run = store.agents.startTurn(task.session.id, 'synthetic task', null);
  return { taskId: task.task.id, sessionId: task.session.id, runRef: run.id,
    executionRef: randomUUID(), adapterInstanceId: randomUUID() };
}
function binding(identity: { taskId: string; sessionId: string }) {
  return { ...identity, bindingRef: randomUUID(), connectionRef: randomUUID(), connectionEpoch: 1,
    bindingEpoch: 1, targetRef: randomUUID(), profileAlias: 'test-profile', scope: 'task_page' as const };
}

test('F1b execution registration, binding and ledger enforce ownership and fixed request identity', async () => {
  const f = await fixture();
  try {
    const s = scope(f.store, f.a);
    const c = f.store.browser.registerExecution(s);
    assert.equal(c.controlEpoch, 1);
    assert.throws(() => f.store.browser.registerExecution({ ...s, taskId: f.b.task.id }));
    assert.throws(() => f.store.browser.registerExecution({ ...s, runRef: randomUUID() }));
    assert.throws(() => f.store.browser.registerExecution({ ...s, executionRef: randomUUID() }));
    const b = f.store.browser.bindTarget(binding({ taskId: s.taskId, sessionId: s.sessionId }));
    const request = { ...s, requestId: randomUUID(), actionRef: randomUUID(), kind: 'click' as const,
      payloadFingerprint: 'a'.repeat(64), keyVersion: 1, summary: { kind: 'click' as const, observationRef: 'o1', elementRef: 'e1' },
      bindingRef: b.bindingRef, bindingEpoch: b.bindingEpoch, targetRef: b.targetRef,
      connectionRef: b.connectionRef, connectionEpoch: b.connectionEpoch, controlEpoch: c.controlEpoch };
    const action = f.store.browser.registerAction(request);
    assert.equal(action.dispatchIntended, false);
    assert.deepEqual(f.store.browser.registerAction(request), action);
    for (const patch of [{ executionRef: randomUUID() }, { runRef: randomUUID() }, { adapterInstanceId: randomUUID() },
      { bindingEpoch: 2 }, { connectionEpoch: 2 }, { controlEpoch: 0 }, { payloadFingerprint: 'b'.repeat(64) }]) {
      assert.throws(() => f.store.browser.registerAction({ ...request, ...patch }));
    }
    assert.throws(() => f.store.browser.revokeExecution({ ...s, expectedStateVersion: 99, reason: 'test' }));
    const revoked = f.store.browser.revokeExecution({ ...s, expectedStateVersion: c.stateVersion, reason: 'test' });
    assert.equal(revoked.stopState, 'unconfirmed');
    assert.throws(() => f.store.browser.registerAction({ ...request, requestId: randomUUID(), actionRef: randomUUID() }));
    assert.deepEqual(f.store.browser.action(s.sessionId, request.requestId), action);
    const db = new DatabaseSync(f.path);
    try {
      db.prepare('UPDATE browser_action_requests SET data=? WHERE action_ref=?').run('{"schemaVersion":99}', action.actionRef);
      assert.throws(() => f.store.browser.action(s.sessionId, request.requestId));
    } finally { db.close(); }
  } finally { await f.close(); }
});

test('F1b contradictory persisted stop controls fail closed', async () => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  try {
    const control = f.store.browser.registerExecution(scope(f.store, f.a));
    for (const patch of [
      { stopRequestRef: randomUUID() }, { scopeRef: randomUUID() }, { stopReason: 'stale stop' },
      { recoveryRequired: true }, { stopState: 'unconfirmed' },
      { stopState: 'unconfirmed', stopRequestRef: randomUUID(), scopeRef: randomUUID() },
    ]) {
      db.prepare('UPDATE browser_execution_controls SET data=? WHERE session_id=?')
        .run(JSON.stringify({ ...control, ...patch }), control.sessionId);
      assert.throws(() => f.store.browser.control(control.sessionId), JSON.stringify(patch));
    }
  } finally { db.close(); await f.close(); }
});

test('F1b target requests are idempotent and pending results use CAS', async () => {
  const f = await fixture();
  try {
    const input = { taskId: f.a.task.id, sessionId: f.a.session.id, requestId: randomUUID(), kind: 'create' as const,
      connectionRef: randomUUID(), connectionEpoch: 1, profileAlias: 'test', scope: 'task_page' as const, payloadFingerprint: 'c'.repeat(64) };
    const result = f.store.browser.registerTargetRequest(input);
    assert.deepEqual(f.store.browser.registerTargetRequest(input), result);
    assert.throws(() => f.store.browser.registerTargetRequest({ ...input, payloadFingerprint: 'd'.repeat(64) }));
    assert.throws(() => f.store.browser.registerTargetRequest({ ...input, taskId: f.b.task.id }));
    assert.throws(() => f.store.browser.recordTargetResult({ sessionId: input.sessionId, requestId: input.requestId,
      expectedStateVersion: 4, state: 'unknown', targetRef: null }));
    const next = f.store.browser.recordTargetResult({ sessionId: input.sessionId, requestId: input.requestId,
      expectedStateVersion: 0, state: 'unknown', targetRef: null });
    assert.equal(next.stateVersion, 1);
    assert.deepEqual(f.store.browser.registerTargetRequest(input), next);
  } finally { await f.close(); }
});

test('F2 unknown create remains unresolved until a trustworthy result arrives', async () => {
  const f = await fixture();
  try {
    const input = { taskId: f.a.task.id, sessionId: f.a.session.id, requestId: randomUUID(), kind: 'create' as const,
      connectionRef: randomUUID(), connectionEpoch: 1, profileAlias: 'test', scope: 'task_page' as const, payloadFingerprint: 'f'.repeat(64) };
    const pending = f.store.browser.registerTargetRequest(input);
    const cancelled = f.store.browser.cancelTargetRequest({ sessionId: input.sessionId, requestId: input.requestId,
      expectedStateVersion: pending.stateVersion });
    const unknown = f.store.browser.recordTargetResult({ sessionId: input.sessionId, requestId: input.requestId,
      expectedStateVersion: cancelled.stateVersion, state: 'unknown', targetRef: null, cancelled: true });
    const targetRef = randomUUID();
    assert.throws(() => f.store.browser.bindTarget(binding({ taskId: f.b.task.id, sessionId: f.b.session.id })));
    assert.equal(f.store.browser.targetRequest(input.sessionId, input.requestId)?.state, 'unknown');
    assert.equal('retireTargetRequest' in f.store.browser, false);
    assert.throws(() => f.store.browser.bindTarget(binding({ taskId: f.b.task.id, sessionId: f.b.session.id })));
    assert.throws(() => f.store.browser.recordTargetResult({ sessionId: input.sessionId, requestId: input.requestId,
      expectedStateVersion: unknown.stateVersion, state: 'known', targetRef, cancelled: true }));
    assert.throws(() => f.store.browser.bindTarget({ ...binding({ taskId: f.b.task.id, sessionId: f.b.session.id }), targetRef }));
  } finally { await f.close(); }
});

test('F2 an invalid binding can be replaced after its history is preserved', async () => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  try {
    const old = f.store.browser.bindTarget(binding({ taskId: f.a.task.id, sessionId: f.a.session.id }));
    const invalid = f.store.browser.invalidateBinding({ taskId: old.taskId, bindingRef: old.bindingRef,
      expectedStateVersion: old.stateVersion, reason: 'connection_lost' });
    const replacement = { ...binding({ taskId: f.a.task.id, sessionId: f.a.session.id }),
      bindingRef: randomUUID(), targetRef: randomUUID(), bindingEpoch: 2 };
    assert.equal(f.store.browser.bindTarget(replacement).targetRef, replacement.targetRef);
    const history = db.prepare('SELECT data FROM browser_task_bindings WHERE binding_ref=?').get(old.bindingRef) as { data: string };
    assert.deepEqual(JSON.parse(history.data), invalid);
    assert.equal(f.store.browser.binding(f.a.task.id)?.targetRef, replacement.targetRef);
  } finally { db.close(); await f.close(); }
});

test('F2 action lookup and replay retain the original binding across A/B/A replacements', async () => {
  const f = await fixture();
  try {
    const identity = scope(f.store, f.a);
    const control = f.store.browser.registerExecution(identity);
    const first = f.store.browser.bindTarget(binding({ taskId: identity.taskId, sessionId: identity.sessionId }));
    const registration = {
      ...identity, requestId: randomUUID(), actionRef: randomUUID(), kind: 'click' as const,
      payloadFingerprint: 'a'.repeat(64), keyVersion: 1,
      summary: { kind: 'click' as const, observationRef: 'o1', elementRef: 'e1' },
      bindingRef: first.bindingRef, bindingEpoch: first.bindingEpoch, targetRef: first.targetRef,
      connectionRef: first.connectionRef, connectionEpoch: first.connectionEpoch,
      controlEpoch: control.controlEpoch,
    };
    const original = f.store.browser.registerAction(registration);
    const originalRaw = new DatabaseSync(f.path, { readOnly: true });
    const originalBindingBefore = originalRaw.prepare('SELECT rowid,task_id,session_id,binding_ref,target_ref,state_version,data FROM browser_task_bindings WHERE binding_ref=?').get(first.bindingRef);
    originalRaw.close();
    const second = f.store.browser.invalidateBinding({ taskId: first.taskId, bindingRef: first.bindingRef,
      expectedStateVersion: first.stateVersion, reason: 'rebind' });
    assert.throws(() => f.store.browser.bindTarget({ ...binding({ taskId: identity.taskId, sessionId: identity.sessionId }), bindingRef: first.bindingRef }));
    const replacementB = f.store.browser.bindTarget({ ...binding({ taskId: identity.taskId, sessionId: identity.sessionId }), bindingEpoch: second.bindingEpoch + 1 });
    assert.equal(replacementB.bindingEpoch, 2);
    const invalidB = f.store.browser.invalidateBinding({ taskId: replacementB.taskId, bindingRef: replacementB.bindingRef,
      expectedStateVersion: replacementB.stateVersion, reason: 'rebind' });
    assert.throws(() => f.store.browser.bindTarget({ ...binding({ taskId: identity.taskId, sessionId: identity.sessionId }),
      bindingRef: first.bindingRef, bindingEpoch: invalidB.bindingEpoch + 1 }), /request_conflict/);
    const replacementA = f.store.browser.bindTarget({ ...binding({ taskId: identity.taskId, sessionId: identity.sessionId }), targetRef: first.targetRef,
      bindingEpoch: invalidB.bindingEpoch + 1 });
    assert.equal(replacementA.bindingEpoch, 3);
    const next = f.store.browser.registerAction({ ...registration, requestId: randomUUID(),
      actionRef: randomUUID(), bindingRef: replacementA.bindingRef, bindingEpoch: replacementA.bindingEpoch,
      targetRef: replacementA.targetRef, connectionRef: replacementA.connectionRef, connectionEpoch: replacementA.connectionEpoch });
    assert.equal(next.bindingRef, replacementA.bindingRef);
    assert.deepEqual(f.store.browser.action(identity.sessionId, registration.requestId), original);
    assert.deepEqual(f.store.browser.registerAction(registration), original);
    const db = new DatabaseSync(f.path, { readOnly: true });
    try {
      assert.equal(db.prepare('PRAGMA foreign_key_check').get(), undefined);
      assert.equal(db.prepare('SELECT count(*) AS count FROM browser_task_bindings WHERE task_id=?').get(first.taskId)?.count, 3);
      assert.deepEqual({ ...db.prepare('SELECT rowid,task_id,session_id,binding_ref,target_ref,state_version,data FROM browser_task_bindings WHERE binding_ref=?').get(first.bindingRef)! }, {
        ...originalBindingBefore, state_version: second.stateVersion, data: JSON.stringify(second),
      });
    } finally { db.close(); }
  } finally { await f.close(); }
});

const snapshot = { schemaVersion: 1, settingsVersion: 'settings-v3', readAt: '2026-11-17T00:00:00.000Z', timeoutMinutes: 1, maxTurns: 2 };
function budgetedTask(store: Store) {
  const initialized = store.browser.createTaskWithBudget({ operationId: randomUUID(), title: 'budgeted', model, initialSnapshot: snapshot });
  return { task: { id: initialized.taskId }, session: { id: initialized.sessionId } };
}
function permitRequest(store: Store, task = budgetedTask(store)) {
  const s = scope(store, task);
  const control = store.browser.registerExecution(s);
  const b = store.browser.bindTarget(binding({ taskId: s.taskId, sessionId: s.sessionId }));
  const account = store.browser.budget(s.taskId);
  return { ...s, operationId: randomUUID(), bindingRef: b.bindingRef, bindingEpoch: b.bindingEpoch,
    connectionRef: b.connectionRef, connectionEpoch: b.connectionEpoch, targetRef: b.targetRef,
    controlEpoch: control.controlEpoch, ownerEpoch: account.ownerEpoch,
    expectedGrantRevision: account.grantRevision, expectedStateVersion: account.stateVersion };
}

test('F1c explicit new task budget initializes once and old or unknown history never receives zero baseline', async () => {
  const f = await fixture();
  try {
    const input = { operationId: randomUUID(), title: 'new budgeted', model, initialSnapshot: snapshot };
    const initialized = f.store.browser.createTaskWithBudget(input);
    assert.deepEqual(f.store.browser.createTaskWithBudget(input), initialized);
    assert.throws(() => f.store.browser.createTaskWithBudget({ ...input, title: 'different' }));
    assert.throws(() => f.store.browser.createTaskWithBudget({ ...input, taskId: f.a.task.id }));
    assert.throws(() => f.store.browser.createTaskWithBudget({ ...input, operationId: randomUUID(), initialSnapshot: { ...snapshot, timeoutMinutes: 31 } }));
    const account = f.store.browser.budget(initialized.taskId);
    assert.equal(account.grantedActiveMs, 60000);
    assert.equal(account.reservedActiveMs, 0);
    assert.equal(account.uncertainChargedMs, 0);
    assert.throws(() => f.store.browser.budget(f.a.task.id), /recovery_required/);
    const old = scope(f.store, f.a);
    f.store.agents.finishTurn(old.sessionId, old.runRef, 'interrupted', null, 'legacy unknown');
    assert.throws(() => f.store.browser.budget(f.a.task.id), /recovery_required/);
  } finally { await f.close(); }
});

test('F1c initialization failure rolls back Task, Session, account and operation together', async () => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  try {
    const input = { operationId: randomUUID(), title: 'atomic budget initialization', model, initialSnapshot: snapshot };
    db.exec("CREATE TRIGGER reject_budget_initialize BEFORE INSERT ON task_budget_operations WHEN NEW.kind='initialize' BEGIN SELECT RAISE(ABORT,'blocked initialize'); END");
    assert.throws(() => f.store.browser.createTaskWithBudget(input), /blocked initialize/);
    for (const table of ['workspace_tasks', 'task_participants', 'agents']) {
      assert.equal(db.prepare(`SELECT count(*) AS count FROM ${table}`).get()?.count, 2, table);
    }
    assert.equal(db.prepare('SELECT count(*) AS count FROM task_execution_budgets').get()?.count, 0);
    assert.equal(db.prepare('SELECT count(*) AS count FROM task_budget_operations').get()?.count, 0);
    db.exec('DROP TRIGGER reject_budget_initialize');
    const initialized = f.store.browser.createTaskWithBudget(input);
    assert.equal(f.store.browser.budget(initialized.taskId).grantedActiveMs, 60000);
  } finally { db.close(); await f.close(); }
});

test('F1c finite persisted reservation replays the original receipt and original monotonic deadline', async t => {
  const f = await fixture();
  let monotonic = 100;
  t.mock.method(performance, 'now', () => monotonic);
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    assert.equal(result.receipt.validForMs, 5000);
    assert.equal(result.deadlineMonotonicMs, 5100);
    assert.equal(result.valid, true);
    assert.equal(f.store.browser.budget(request.taskId).reservedActiveMs, 5000);
    monotonic = 900;
    const replay = f.store.browser.reservePermit(request);
    assert.deepEqual(replay.receipt, result.receipt);
    assert.equal(replay.deadlineMonotonicMs, result.deadlineMonotonicMs);
    assert.equal(replay.currentLeaseRemainingMs, 4200);
    for (const patch of [{ runRef: randomUUID() }, { executionRef: randomUUID() }, { adapterInstanceId: randomUUID() },
      { connectionEpoch: 2 }, { bindingEpoch: 2 }, { controlEpoch: 0 }, { ownerEpoch: 0 }, { expectedStateVersion: 99 }]) {
      assert.throws(() => f.store.browser.reservePermit({ ...request, ...patch }));
    }
    assert.throws(() => f.store.browser.reservePermit({ ...request, operationId: randomUUID(), expectedStateVersion: 1 }));
    monotonic = 5100;
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
    assert.equal(f.store.browser.reservePermit(request).valid, false);
    assert.equal(f.store.browser.reservePermit(request).deadlineMonotonicMs, 5100);
    const settled = f.store.browser.recoverReservation({ taskId: request.taskId, sessionId: request.sessionId, expectedStateVersion: 1, reason: 'expired' });
    assert.equal(settled.uncertainChargedMs, 5000);
    assert.equal(settled.reservedActiveMs, 0);
    assert.equal(settled.recoveryRequired, true);
    assert.equal(settled.ownerEpoch, 2);
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
  } finally { await f.close(); }
});

test('F1c first reservation rejects mismatched account versions without writing', async t => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  t.mock.method(performance, 'now', () => 100);
  try {
    const request = permitRequest(f.store);
    const account = f.store.browser.budget(request.taskId);
    for (const patch of [{ ownerEpoch: 2 }, { expectedGrantRevision: 0 }, { expectedStateVersion: 99 }]) {
      assert.throws(() => f.store.browser.reservePermit({ ...request, operationId: randomUUID(), ...patch }),
        /request_conflict/, JSON.stringify(patch));
      assert.deepEqual(f.store.browser.budget(request.taskId), account);
      assert.equal(db.prepare("SELECT count(*) AS count FROM task_budget_operations WHERE task_id=? AND kind='reserve_time'")
        .get(request.taskId)?.count, 0);
    }
    const result = f.store.browser.reservePermit(request);
    assert.equal(result.valid, true);
    assert.equal(f.store.browser.budget(request.taskId).reservedActiveMs, result.receipt.validForMs);
    assert.equal(db.prepare("SELECT count(*) AS count FROM task_budget_operations WHERE task_id=? AND kind='reserve_time'")
      .get(request.taskId)?.count, 1);
  } finally { db.close(); await f.close(); }
});

test('F1c persisted reservation must match the complete operation receipt', async () => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    const account = f.store.browser.budget(request.taskId);
    for (const patch of [{ runRef: randomUUID() }, { executionRef: randomUUID() }, { stateVersionAfter: 99 }]) {
      const corrupted = { ...account, reservation: { ...account.reservation, ...patch } };
      db.prepare('UPDATE task_execution_budgets SET data=? WHERE task_id=?').run(JSON.stringify(corrupted), request.taskId);
      assert.throws(() => f.store.browser.permitStatus(result.receipt), JSON.stringify(patch));
    }
  } finally { db.close(); await f.close(); }
});

test('F1c account CAS mismatch invalidates an otherwise live permit', async t => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  t.mock.method(performance, 'now', () => 100);
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    assert.equal(result.valid, true);
    const account = f.store.browser.budget(request.taskId);
    db.prepare('UPDATE task_execution_budgets SET data=?,state_version=? WHERE task_id=?')
      .run(JSON.stringify({ ...account, stateVersion: 2 }), 2, request.taskId);
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
  } finally { db.close(); await f.close(); }
});

test('F1c recovery rejects a reservation amount that diverges from the fixed receipt', async () => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  let reopened: Store | undefined;
  try {
    const request = permitRequest(f.store);
    f.store.browser.reservePermit(request);
    const account = f.store.browser.budget(request.taskId);
    const corrupted = { ...account, reservedActiveMs: 3000,
      reservation: { ...account.reservation!, validForMs: 3000 } };
    db.prepare('UPDATE task_execution_budgets SET data=?,reserved_active_ms=? WHERE task_id=?')
      .run(JSON.stringify(corrupted), 3000, request.taskId);
    reopened = new Store(f.path);
    const control = reopened.browser.control(request.sessionId);
    assert.throws(() => reopened!.browser.recoverReservation({ taskId: request.taskId,
      sessionId: request.sessionId, expectedStateVersion: account.stateVersion, reason: 'restart' }));
    assert.deepEqual(reopened.browser.budget(request.taskId), corrupted);
    assert.deepEqual(reopened.browser.control(request.sessionId), control);
    assert.equal(db.prepare("SELECT count(*) AS count FROM task_budget_operations WHERE kind='settle_time'").get()?.count, 0);
  } finally { db.close(); reopened?.close(); await f.close(); }
});

test('F1c revocation rejects a reservation amount that diverges from the fixed receipt', async t => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  t.mock.method(performance, 'now', () => 100);
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    const account = f.store.browser.budget(request.taskId);
    const corrupted = { ...account, reservedActiveMs: 3000,
      reservation: { ...account.reservation!, validForMs: 3000 } };
    db.prepare('UPDATE task_execution_budgets SET data=?,reserved_active_ms=? WHERE task_id=?')
      .run(JSON.stringify(corrupted), 3000, request.taskId);
    const control = f.store.browser.control(request.sessionId);
    assert.throws(() => f.store.browser.revokeExecution({ taskId: request.taskId, sessionId: request.sessionId,
      runRef: request.runRef, executionRef: request.executionRef, adapterInstanceId: request.adapterInstanceId,
      expectedStateVersion: control!.stateVersion, reason: 'user stop' }));
    assert.deepEqual(f.store.browser.budget(request.taskId), corrupted);
    assert.deepEqual(f.store.browser.control(request.sessionId), control);
    db.prepare('UPDATE task_execution_budgets SET data=?,reserved_active_ms=? WHERE task_id=?')
      .run(JSON.stringify(account), account.reservedActiveMs, request.taskId);
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
    assert.equal(db.prepare("SELECT count(*) AS count FROM task_budget_operations WHERE kind='settle_time'").get()?.count, 0);
  } finally { db.close(); await f.close(); }
});

test('F1c binding ownership conflict permanently revokes the live permit', async t => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  t.mock.method(performance, 'now', () => 100);
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    const bound = f.store.browser.binding(request.taskId)!;
    db.prepare('UPDATE browser_task_bindings SET data=? WHERE task_id=?')
      .run(JSON.stringify({ ...bound, bindingEpoch: 2 }), request.taskId);
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
    db.prepare('UPDATE browser_task_bindings SET data=? WHERE task_id=?')
      .run(JSON.stringify(bound), request.taskId);
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
    const settled = f.store.browser.recoverReservation({ taskId: request.taskId, sessionId: request.sessionId,
      expectedStateVersion: result.receipt.stateVersionAfter, reason: 'revoked' });
    assert.equal(settled.uncertainChargedMs, result.receipt.validForMs);
  } finally { db.close(); await f.close(); }
});

test('F1c reservation is capped by the remaining persisted budget', async t => {
  const f = await fixture();
  let monotonic = 100;
  t.mock.method(performance, 'now', () => monotonic);
  try {
    const request = permitRequest(f.store);
    const account = f.store.browser.budget(request.taskId);
    const updated = { ...account, confirmedUsedMs: 57000 };
    const db = new DatabaseSync(f.path);
    try {
      db.prepare('UPDATE task_execution_budgets SET data=? WHERE task_id=?').run(JSON.stringify(updated), request.taskId);
    } finally { db.close(); }
    const result = f.store.browser.reservePermit(request);
    assert.equal(result.receipt.validForMs, 3000);
    assert.equal(f.store.browser.budget(request.taskId).reservedActiveMs, 3000);
    monotonic = 3100;
    const settled = f.store.browser.recoverReservation({ taskId: request.taskId, sessionId: request.sessionId,
      expectedStateVersion: 1, reason: 'expired' });
    assert.equal(settled.uncertainChargedMs, 3000);
    assert.equal(settled.confirmedUsedMs + settled.uncertainChargedMs, settled.grantedActiveMs);
  } finally { await f.close(); }
});

test('F1c permission cannot expire during its final ownership recheck', async t => {
  const f = await fixture();
  const times = [100, 200, 300, 1000, 5100];
  t.mock.method(performance, 'now', () => times.shift() ?? 5100);
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    assert.equal(result.valid, true);
    const status = f.store.browser.permitStatus(result.receipt);
    assert.equal(status.currentLeaseRemainingMs, 0);
    assert.equal(status.valid, false);
  } finally { await f.close(); }
});

test('F1c permit status storage failure revokes only the matching live owner', async t => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  t.mock.method(performance, 'now', () => 100);
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    assert.throws(() => f.store.browser.permitStatus({ ...result.receipt, taskId: f.b.task.id }));
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, true);
    const account = f.store.browser.budget(request.taskId);
    db.prepare('UPDATE task_execution_budgets SET data=? WHERE task_id=?').run('{', request.taskId);
    assert.throws(() => f.store.browser.permitStatus(result.receipt));
    db.prepare('UPDATE task_execution_budgets SET data=? WHERE task_id=?').run(JSON.stringify(account), request.taskId);
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
    const settled = f.store.browser.recoverReservation({ taskId: request.taskId, sessionId: request.sessionId,
      expectedStateVersion: account.stateVersion, reason: 'revoked' });
    assert.equal(settled.uncertainChargedMs, 5000);
  } finally { db.close(); await f.close(); }
});

test('F1c stop revokes live permission before failing SQLite writes, then charges once without refund', async t => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  t.mock.method(performance, 'now', () => 100);
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    db.exec("CREATE TRIGGER reject_revoke BEFORE UPDATE ON browser_execution_controls BEGIN SELECT RAISE(ABORT,'blocked revoke'); END");
    assert.throws(() => f.store.browser.revokeExecution({ taskId: request.taskId, sessionId: request.sessionId, runRef: request.runRef,
      executionRef: request.executionRef, adapterInstanceId: request.adapterInstanceId, expectedStateVersion: 0, reason: 'user stop' }), /blocked revoke/);
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
    assert.equal(f.store.browser.budget(request.taskId).reservedActiveMs, 5000);
    db.exec('DROP TRIGGER reject_revoke');
    const settled = f.store.browser.recoverReservation({ taskId: request.taskId, sessionId: request.sessionId, expectedStateVersion: 1, reason: 'revoked' });
    assert.equal(settled.uncertainChargedMs, 5000);
    const duplicate = f.store.browser.recoverReservation({ taskId: request.taskId, sessionId: request.sessionId, expectedStateVersion: settled.stateVersion, reason: 'revoked' });
    assert.deepEqual(duplicate, settled);
    assert.equal(f.store.browser.control(request.sessionId)?.stopState, 'unconfirmed');
  } finally { db.close(); await f.close(); }
});

test('F1c restart rejects old instance receipts and explicitly settles only the outstanding slice', async () => {
  const f = await fixture();
  let reopened: Store | undefined;
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    reopened = new Store(f.path);
    assert.equal(reopened.browser.permitStatus(result.receipt).valid, false);
    assert.equal(reopened.browser.reservePermit(request).valid, false);
    assert.throws(() => reopened!.browser.registerExecution({ taskId: request.taskId, sessionId: request.sessionId,
      runRef: request.runRef, executionRef: randomUUID(), adapterInstanceId: randomUUID() }));
    const settled = reopened.browser.recoverReservation({ taskId: request.taskId, sessionId: request.sessionId, expectedStateVersion: 1, reason: 'restart' });
    assert.equal(settled.uncertainChargedMs, 5000);
    assert.equal(settled.recoveryRequired, true);
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
    assert.equal(reopened.browser.reservePermit(request).valid, false);
    assert.throws(() => reopened!.browser.reservePermit({ ...request, operationId: randomUUID(), ownerEpoch: 2, expectedStateVersion: settled.stateVersion }));
  } finally { reopened?.close(); await f.close(); }
});

test('F1c budget reservation trigger failure rolls back account and operation and grants no permission', async () => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  try {
    const request = permitRequest(f.store);
    db.exec("CREATE TRIGGER reject_reserve BEFORE INSERT ON task_budget_operations WHEN NEW.kind='reserve_time' BEGIN SELECT RAISE(ABORT,'blocked reserve'); END");
    assert.throws(() => f.store.browser.reservePermit(request), /blocked reserve/);
    assert.equal(f.store.browser.budget(request.taskId).reservedActiveMs, 0);
    assert.equal(db.prepare("SELECT count(*) AS count FROM task_budget_operations WHERE kind='reserve_time'").get()?.count, 0);
    db.exec('DROP TRIGGER reject_reserve');
    assert.throws(() => f.store.browser.reservePermit(request), /revoked|recovery/);
  } finally { db.close(); await f.close(); }
});

test('F1c wrong-owner reservation storage failure cannot revoke another live permit', async t => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  t.mock.method(performance, 'now', () => 100);
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    for (const patch of [{ taskId: f.b.task.id }, { runRef: randomUUID() },
      { executionRef: randomUUID() }, { adapterInstanceId: randomUUID() }]) {
      db.exec('BEGIN IMMEDIATE');
      try {
        assert.throws(() => f.store.browser.reservePermit({ ...request, operationId: randomUUID(), ...patch }));
      } finally { db.exec('ROLLBACK'); }
      assert.equal(f.store.browser.permitStatus(result.receipt).valid, true, JSON.stringify(patch));
    }
  } finally { db.close(); await f.close(); }
});

test('F1c wrong Task/Session/Run/Execution revoke cannot disable another task live permit', async () => {
  const f = await fixture();
  try {
    const request = permitRequest(f.store);
    const result = f.store.browser.reservePermit(request);
    for (const patch of [{ taskId: f.b.task.id }, { runRef: randomUUID() }, { executionRef: randomUUID() }, { adapterInstanceId: randomUUID() }]) {
      assert.throws(() => f.store.browser.revokeExecution({ taskId: request.taskId, sessionId: request.sessionId, runRef: request.runRef,
        executionRef: request.executionRef, adapterInstanceId: request.adapterInstanceId, expectedStateVersion: 0, reason: 'wrong owner', ...patch }));
      assert.equal(f.store.browser.permitStatus(result.receipt).valid, true);
    }
    assert.throws(() => f.store.browser.reservePermit({ ...request, operationId: randomUUID(), taskId: f.b.task.id }));
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, true);
    assert.throws(() => f.store.browser.recoverReservation({ taskId: f.b.task.id, sessionId: request.sessionId, expectedStateVersion: 1, reason: 'expired' }));
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, true);
    assert.throws(() => f.store.browser.recoverReservation({ taskId: request.taskId, sessionId: request.sessionId, expectedStateVersion: 1, reason: 'expired' }), /live reservation/);
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, true);
    assert.throws(() => f.store.browser.revokeExecution({ taskId: request.taskId, sessionId: request.sessionId, runRef: request.runRef,
      executionRef: request.executionRef, adapterInstanceId: request.adapterInstanceId, expectedStateVersion: 99, reason: 'correct owner stale CAS' }));
    assert.equal(f.store.browser.permitStatus(result.receipt).valid, false);
  } finally { await f.close(); }
});

test('F1a action byte limit accepts exactly 64 KiB and rejects escaped overflow', () => {
  const base = { kind: 'fill', observationRef: 'o', elementRef: 'e', value: '' };
  const remaining = 64 * 1024 - new TextEncoder().encode(JSON.stringify(base)).byteLength;
  const value = 'x'.repeat(remaining % 6) + '\u0000'.repeat(Math.floor(remaining / 6));
  const action = { ...base, value };
  assert.equal(new TextEncoder().encode(JSON.stringify(action)).byteLength, 64 * 1024);
  assert.equal(modelActionSchema.safeParse(action).success, true);
  assert.equal(modelActionSchema.safeParse({ ...action, value: value + '\u0000' }).success, false);
});

test('F1a seven strict model actions preserve fill content', () => {
  const observationRef = 'obs_1';
  for (const action of [
    { kind: 'observe' }, { kind: 'navigate', observationRef, url: 'https://example.test/a?q=1' },
    { kind: 'click', observationRef, elementRef: 'e1' },
    { kind: 'fill', observationRef, elementRef: 'e1', value: '  é\n' },
    { kind: 'select', observationRef, elementRef: 'e1', optionRef: 'o1' },
    { kind: 'scroll', observationRef, direction: 'down', distancePx: 4000 },
    { kind: 'wait', observationRef, condition: { kind: 'document_changed' }, timeoutMs: 30000 },
  ]) assert.deepEqual(modelActionSchema.parse(action), action);
  for (const field of ['taskId', 'sessionId', 'runRef', 'executionRef', 'targetId', 'cdp', 'profile', 'code', 'selector', 'actions']) {
    assert.equal(modelActionSchema.safeParse({ kind: 'observe', [field]: 'injected' }).success, false, field);
  }
  for (const action of [
    { kind: 'python', code: 'pass' }, [],
    { kind: 'wait', observationRef, condition: { kind: 'document_changed', expression: 'true' }, timeoutMs: 100 },
    { kind: 'click', observationRef, elementRef: 'div > a' },
    { kind: 'click', observationRef: 'x'.repeat(65), elementRef: 'e1' },
    { kind: 'scroll', observationRef, direction: 'down', distancePx: 0 },
    { kind: 'scroll', observationRef, direction: 'down', distancePx: 1.5 },
    { kind: 'scroll', observationRef, direction: 'down', distancePx: 4001 },
    { kind: 'wait', observationRef, condition: { kind: 'element_visible', elementRef: 'e1' }, timeoutMs: 99 },
    { kind: 'wait', observationRef, condition: { kind: 'document_changed' }, timeoutMs: 30001 },
    { kind: 'fill', observationRef, elementRef: 'e1', value: 'x'.repeat(20001) },
    { kind: 'fill', observationRef, elementRef: 'e1', value: '\u0000'.repeat(20000) },
    ...['file:///tmp/x', 'javascript:alert(1)', 'https://a:b@example.test', 'https://example.test/' + 'a'.repeat(4096)].map(url => ({ kind: 'navigate', observationRef, url })),
  ]) assert.equal(modelActionSchema.safeParse(action).success, false, JSON.stringify(action).slice(0, 180));
});
