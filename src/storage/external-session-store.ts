import type { DatabaseSync } from 'node:sqlite';
import { verificationSchema, type Verification, type ExternalDispatch, type ExternalSession } from './external-session-contract.ts';
import { nowIso, runTransaction } from './db-helpers.ts';
import { UserError } from './domain.ts';

export const EXTERNAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS external_sessions (
  id TEXT PRIMARY KEY NOT NULL,
  provider TEXT NOT NULL CHECK(provider='codex'),
  external_thread_id TEXT NOT NULL,
  project_path TEXT NOT NULL,
  title TEXT NOT NULL,
  follow_state TEXT NOT NULL CHECK(follow_state IN ('following','stopped')),
  last_known_status TEXT NOT NULL CHECK(last_known_status IN ('idle','running','waiting_external','completed','failed','interrupted','unreachable')),
  active_turn_id TEXT,
  last_verified_turn_id TEXT,
  last_notified_turn_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(provider,external_thread_id)
);
CREATE TABLE IF NOT EXISTS external_dispatches (
  id TEXT PRIMARY KEY NOT NULL,
  external_session_id TEXT NOT NULL REFERENCES external_sessions(id) ON DELETE CASCADE,
  home_run_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('initial','supplement','evidence_followup')),
  user_raw_text TEXT NOT NULL,
  delivery_mode TEXT NOT NULL CHECK(delivery_mode IN ('started','appended_current_turn','queued_next_turn')),
  receipt_state TEXT NOT NULL CHECK(receipt_state IN ('queued','accepted','running','completed','failed','unknown')),
  external_turn_id TEXT,
  verification_json TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);`;

const sessionQuery = `SELECT id AS externalSessionId, provider, external_thread_id AS externalThreadId,
  project_path AS projectPath, title, follow_state AS followState, last_known_status AS lastKnownStatus,
  active_turn_id AS activeTurnId, last_verified_turn_id AS lastVerifiedTurnId,
  last_notified_turn_id AS lastNotifiedTurnId FROM external_sessions`;
const dispatchColumns = `SELECT id AS dispatchId, external_session_id AS externalSessionId, home_run_id AS homeRunId,
  kind, user_raw_text AS userRawText, delivery_mode AS deliveryMode, receipt_state AS receiptState,
  external_turn_id AS externalTurnId, created_at AS createdAt`;
const dispatchQuery = dispatchColumns+" FROM external_dispatches";

export class ExternalSessionRecords {
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }

  list() {
    const sessions = this.#db.prepare(sessionQuery+' ORDER BY rowid').all() as Omit<ExternalSession, 'dispatches'>[];
    const all = new Map<string, ExternalSession>();
    for (const session of sessions) all.set(session.externalSessionId, { ...session, dispatches: [] });
    const latest = new Map<string, ExternalDispatch>();
    for (const { snapshot, ...d } of this.#db.prepare(dispatchColumns+', verification_json AS snapshot FROM external_dispatches ORDER BY rowid')
      .all() as unknown as (ExternalDispatch & { snapshot: string | null })[]) {
      if (snapshot !== null) {
        try { d.verification = verificationSchema.parse(JSON.parse(snapshot)); }
        catch { continue; } // dispatch(id) still reserves the idempotency key.
      }
      if (d.kind !== 'evidence_followup') {
        const prior = latest.get(d.homeRunId);
        if (prior && !prior.externalTurnId) prior.superseded = true;
        latest.set(d.homeRunId, d);
      }
      all.get(d.externalSessionId)!.dispatches.push(d);
    }
    return [...all.values()];
  }

  get(id: string) {
    const row = this.#db.prepare(sessionQuery+' WHERE id=?').get(id);
    if (!row) throw new UserError('未找到外部会话。', 404);
    return row as Omit<ExternalSession, 'dispatches'>;
  }

  latestDelivery(sessionId: string, homeRunId?: string) {
    const filter = homeRunId ? 'home_run_id=?' :
      "external_session_id=? AND (external_turn_id IS NOT NULL OR receipt_state NOT IN ('queued','failed'))";
    const row = this.#db.prepare(`SELECT id FROM external_dispatches WHERE kind!='evidence_followup'
      AND ${filter} ORDER BY rowid DESC LIMIT 1`)
      .get(homeRunId ?? sessionId);
    return row?.id;
  }

  dispatch(id: string) {
    return this.#db.prepare(dispatchQuery+' WHERE id=?').get(id) as unknown as ExternalDispatch | undefined;
  }

  register(id: string, thread: string, path: string, title: string) {
    const now = nowIso();
    this.#db.prepare(`INSERT INTO external_sessions
      (id,provider,external_thread_id,project_path,title,follow_state,last_known_status,created_at,updated_at)
      VALUES (?,'codex',?,?,?,'following','idle',?,?)`).run(id,thread,path,title,now,now);
  }

  record(d: ExternalDispatch) {
    this.#db.prepare(`INSERT INTO external_dispatches
      (id,external_session_id,home_run_id,kind,user_raw_text,delivery_mode,receipt_state,external_turn_id,created_at,updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(d.dispatchId,d.externalSessionId,d.homeRunId,d.kind,d.userRawText,
        d.deliveryMode,d.receiptState,d.externalTurnId,d.createdAt,d.createdAt);
  }

  receipt(id: string, state: ExternalDispatch['receiptState'], mode: ExternalDispatch['deliveryMode'], turn: string | null,
    revision?: { dispatchId: string; verification: Verification }) {
    return runTransaction(this.#db, () => {
      const now = nowIso();
      this.#db.prepare(`UPDATE external_dispatches SET receipt_state=?,delivery_mode=?,external_turn_id=?,updated_at=? WHERE id=?`)
        .run(state,mode,turn,now,id);
      const d = this.dispatch(id)!;
      if (revision) this.updateVerification(revision.dispatchId, revision.verification);
      if (turn && state === 'running' && mode !== 'appended_current_turn') this.#db.prepare(`UPDATE external_sessions SET
        last_known_status='running',active_turn_id=?,updated_at=? WHERE id=?`).run(turn,now,d.externalSessionId);
      return d;
    });
  }

  observing(thread: string) {
    return this.#db.prepare(sessionQuery+" WHERE provider='codex' AND external_thread_id=? AND follow_state='following' AND active_turn_id IS NOT NULL")
      .get(thread) as Omit<ExternalSession, 'dispatches'> | undefined;
  }

  progress(thread: string, turn: string, status: 'running' | 'waiting_external' | 'unreachable') {
    return this.#db.prepare(`UPDATE external_sessions SET last_known_status=?,updated_at=?
      WHERE provider='codex' AND external_thread_id=? AND active_turn_id=? AND follow_state='following' AND last_known_status<>?`)
      .run(status,nowIso(),thread,turn,status).changes;
  }

  updateVerification(id: string, verification: Verification) {
    this.#db.prepare('UPDATE external_dispatches SET verification_json=?,updated_at=? WHERE id=?')
      .run(JSON.stringify(verificationSchema.parse(verification)),nowIso(),id);
  }

  finalizeFollowup(owner: ExternalDispatch, reports?: string[]) {
    const saved = this.#db.prepare('SELECT verification_json FROM external_dispatches WHERE id=?').get(owner.dispatchId);
    if (typeof saved?.verification_json !== 'string') return;
    const v = verificationSchema.parse(JSON.parse(saved.verification_json));
    if (!v.pendingFollowup || !v.followupId || v.followupId !== owner.verification?.followupId || !owner.externalTurnId) return;
    const { pendingFollowup, ...final } = v;
    runTransaction(this.#db, () => {
      this.updateVerification(owner.dispatchId, { ...final, reportedItems: [...v.reportedItems, ...reports ?? []] });
      this.#db.prepare("UPDATE external_dispatches SET receipt_state=?,updated_at=? WHERE id=? AND receipt_state='accepted'")
        .run(reports ? 'completed' : 'failed', nowIso(), v.followupId!);
      this.#db.prepare('UPDATE external_sessions SET last_verified_turn_id=?,last_notified_turn_id=? WHERE id=?')
        .run(owner.externalTurnId, owner.externalTurnId, owner.externalSessionId);
    });
  }

  failUnsentQueuedDispatches(id: string) {
    return this.#db.prepare("UPDATE external_dispatches SET receipt_state='failed',updated_at=? WHERE external_session_id=? AND receipt_state='queued'")
      .run(nowIso(), id).changes;
  }

  finish(thread: string, turn: string, status: 'completed' | 'failed' | 'interrupted',
    result?: { dispatchId: string; verification: Verification; followup?: ExternalDispatch; drainQueue: boolean }) {
    return runTransaction(this.#db, () => {
      const now = nowIso();
      const session = this.#db.prepare(`UPDATE external_sessions SET last_known_status=?,active_turn_id=NULL,updated_at=?
        WHERE external_thread_id=? AND active_turn_id=? AND follow_state='following' RETURNING id`).get(status,now,thread,turn);
      if (!session) return;
      if (result) {
        this.updateVerification(result.dispatchId, result.verification);
        if (result.followup) this.record(result.followup);
        else this.#db.prepare('UPDATE external_sessions SET last_verified_turn_id=?,last_notified_turn_id=? WHERE id=?')
          .run(turn,turn,session.id!);
      }
      this.#db.prepare(`UPDATE external_dispatches SET receipt_state=?,updated_at=?
        WHERE external_session_id=? AND external_turn_id=? AND receipt_state IN ('running','accepted')`)
        .run(status === 'completed' ? 'completed' : 'failed',now,session.id!,turn);
      if (status !== 'completed' || !result?.drainQueue) {
        this.failUnsentQueuedDispatches(String(session.id));
        return null;
      }
      return this.#db.prepare(dispatchQuery+" WHERE external_session_id=? AND receipt_state='queued' ORDER BY rowid LIMIT 1")
        .get(session.id!) as unknown as ExternalDispatch | undefined ?? null;
    });
  }

  clearStoppedTurn(thread: string, turn: string, status: 'completed' | 'failed' | 'interrupted') {
    runTransaction(this.#db, () => {
      const now = nowIso();
      const session = this.#db.prepare(`UPDATE external_sessions SET active_turn_id=NULL,updated_at=?
        WHERE external_thread_id=? AND active_turn_id=? AND follow_state='stopped' RETURNING id`).get(now, thread, turn) as { id: string } | undefined;
      if (!session) return;
      this.failUnsentQueuedDispatches(session.id);
      this.#db.prepare(`UPDATE external_dispatches SET receipt_state=?,updated_at=?
        WHERE external_session_id=? AND external_turn_id=? AND receipt_state IN ('running','accepted')`)
        .run(status === 'completed' ? 'completed' : 'failed', now, session.id, turn);
    });
  }

  follow(id: string, state: ExternalSession['followState']) {
    this.#db.prepare('UPDATE external_sessions SET follow_state=?,updated_at=? WHERE id=?').run(state,nowIso(),id);
  }
}
