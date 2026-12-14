import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { runTransaction } from './db-helpers.ts';
import {
  commitmentRecordSchema, muteRecordSchema, offerRecordSchema,
  type CommitmentRecord, type CommitmentStatus, type MuteRecord, type MuteScopeKind,
  type OfferRecord, type OfferStatus,
} from '../core/proactivity-contract.ts';

/**
 * Additive v10 tables. Strictly `IF NOT EXISTS`: a v9 file keeps every existing table untouched and
 * only gains the three proactivity tables and their indexes.
 */
export const PROACTIVITY_SCHEMA = `
CREATE TABLE IF NOT EXISTS commitments (
  id TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  condition TEXT NOT NULL,
  entity_refs_json TEXT NOT NULL DEFAULT '[]',
  task_id TEXT,
  check_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'resolved_silently', 'offered', 'unverifiable', 'expired_missed', 'cancelled')) DEFAULT 'pending',
  result_summary TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_commitments_status_check ON commitments(status, check_at);
CREATE INDEX IF NOT EXISTS idx_commitments_status_expires ON commitments(status, expires_at);
CREATE TABLE IF NOT EXISTS proactive_offers (
  id TEXT PRIMARY KEY,
  source_kind TEXT NOT NULL CHECK (source_kind IN ('task_settled', 'commitment_due', 'system_unlock', 'dreamer_candidates', 'external_facts')),
  dedup_key TEXT NOT NULL,
  evidence_fingerprint TEXT NOT NULL,
  category TEXT NOT NULL,
  task_id TEXT,
  title TEXT NOT NULL,
  reason TEXT NOT NULL,
  actions_json TEXT NOT NULL DEFAULT '[]',
  preview TEXT NOT NULL DEFAULT '',
  invalidation_json TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('active', 'accepted', 'dismissed', 'withdrawn', 'expired')) DEFAULT 'active',
  expires_at TEXT NOT NULL,
  surfaced_at TEXT,
  responded_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_proactive_offers_status_dedup ON proactive_offers(status, dedup_key);
CREATE INDEX IF NOT EXISTS idx_proactive_offers_status_task ON proactive_offers(status, task_id);
CREATE INDEX IF NOT EXISTS idx_proactive_offers_fingerprint ON proactive_offers(dedup_key, evidence_fingerprint);
CREATE TABLE IF NOT EXISTS proactive_mutes (
  id TEXT PRIMARY KEY,
  scope_kind TEXT NOT NULL CHECK (scope_kind IN ('category', 'entity')),
  scope_key TEXT NOT NULL,
  label TEXT NOT NULL,
  expires_at TEXT,
  created_at TEXT NOT NULL,
  revoked_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_proactive_mutes_scope ON proactive_mutes(scope_kind, scope_key, revoked_at);
`;

const stringArraySchema = z.array(z.string().min(1).max(200)).max(8);

function parseStringArray(raw: unknown): string[] {
  try {
    const parsed = stringArraySchema.safeParse(JSON.parse(typeof raw === 'string' ? raw : '[]'));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function parseActions(raw: unknown) {
  try {
    const parsed = z.array(offerRecordSchema.shape.actions.element).max(2)
      .safeParse(JSON.parse(typeof raw === 'string' ? raw : '[]'));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

function parseInvalidation(raw: unknown, expiresAt: unknown) {
  try {
    const parsed = offerRecordSchema.shape.invalidation.safeParse(
      JSON.parse(typeof raw === 'string' ? raw : '{}'),
    );
    if (parsed.success) return parsed.data;
  } catch {
    // Fall through to the offer's own deadline so a corrupt row cannot outlive its TTL.
  }
  return { expiresAt: String(expiresAt) };
}

function parseCommitmentRow(row: Record<string, unknown>): CommitmentRecord {
  return commitmentRecordSchema.parse({
    id: String(row.id),
    summary: String(row.summary ?? '').slice(0, 240),
    condition: String(row.condition ?? '').slice(0, 2000),
    entityRefs: parseStringArray(row.entity_refs_json),
    taskId: row.task_id === null || row.task_id === undefined ? null : String(row.task_id),
    checkAt: String(row.check_at),
    expiresAt: String(row.expires_at),
    status: row.status,
    resultSummary: row.result_summary === null || row.result_summary === undefined
      ? null : String(row.result_summary).slice(0, 2000),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  });
}

function parseOfferRow(row: Record<string, unknown>): OfferRecord | null {
  const expiresAt = String(row.expires_at);
  try {
    return offerRecordSchema.parse({
      id: String(row.id),
      sourceKind: row.source_kind,
      dedupKey: String(row.dedup_key).slice(0, 200),
      evidenceFingerprint: String(row.evidence_fingerprint).slice(0, 200),
      category: String(row.category).slice(0, 80),
      taskId: row.task_id === null || row.task_id === undefined ? null : String(row.task_id),
      title: String(row.title ?? '').slice(0, 160),
      reason: String(row.reason ?? '').slice(0, 2000),
      actions: parseActions(row.actions_json),
      preview: String(row.preview ?? '').slice(0, 2000),
      invalidation: parseInvalidation(row.invalidation_json, expiresAt),
      status: row.status,
      expiresAt,
      surfacedAt: row.surfaced_at === null || row.surfaced_at === undefined ? null : String(row.surfaced_at),
      respondedAt: row.responded_at === null || row.responded_at === undefined ? null : String(row.responded_at),
      createdAt: String(row.created_at),
    });
  } catch {
    // 严写宽读：a hand-edited/corrupt row must not take down the whole list. Skip it as if absent;
    // the next write repairs the queue. `parseActions` already degrades malformed JSON to [].
    return null;
  }
}

function parseOfferRows(rows: Array<Record<string, unknown>>): OfferRecord[] {
  return rows.flatMap(row => {
    const offer = parseOfferRow(row);
    return offer ? [offer] : [];
  });
}

function parseMuteRow(row: Record<string, unknown>): MuteRecord {
  return muteRecordSchema.parse({
    id: String(row.id),
    scopeKind: row.scope_kind,
    scopeKey: String(row.scope_key).slice(0, 200),
    label: String(row.label ?? '').slice(0, 120),
    expiresAt: row.expires_at === null || row.expires_at === undefined ? null : String(row.expires_at),
    createdAt: String(row.created_at),
    revokedAt: row.revoked_at === null || row.revoked_at === undefined ? null : String(row.revoked_at),
  });
}

export type CommitmentWriteInput = Omit<CommitmentRecord, 'status'> & { status?: CommitmentStatus };
export type OfferWriteInput = Omit<OfferRecord, 'status' | 'surfacedAt' | 'respondedAt'> & {
  status?: OfferStatus;
  surfacedAt?: string | null;
  respondedAt?: string | null;
};

export class ProactivityRecords {
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }

  transaction<T>(action: () => T): T { return runTransaction(this.#db, action); }

  insertCommitment(input: CommitmentWriteInput): CommitmentRecord {
    const value = commitmentRecordSchema.parse({
      ...input, status: input.status ?? 'pending', resultSummary: input.resultSummary ?? null,
    });
    this.#db.prepare(`INSERT INTO commitments
      (id,summary,condition,entity_refs_json,task_id,check_at,expires_at,status,result_summary,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(
      value.id, value.summary, value.condition, JSON.stringify(value.entityRefs), value.taskId,
      value.checkAt, value.expiresAt, value.status, value.resultSummary, value.createdAt, value.updatedAt,
    );
    return value;
  }

  commitment(id: string): CommitmentRecord | null {
    const row = this.#db.prepare('SELECT * FROM commitments WHERE id=?').get(id);
    return row ? parseCommitmentRow(row as Record<string, unknown>) : null;
  }

  /** Still-open commitments: due but unverified (`pending`) or waiting for the user (`offered`). */
  listOpenCommitments(): CommitmentRecord[] {
    return this.#db.prepare(`SELECT * FROM commitments WHERE status IN ('pending','offered')
      ORDER BY check_at, created_at, rowid`).all()
      .map(row => parseCommitmentRow(row as Record<string, unknown>));
  }

  /** Settled history stays inspectable after a silent archive or a missed window. */
  listSettledCommitments(limit = 20): CommitmentRecord[] {
    const capped = z.number().int().min(1).max(100).parse(limit);
    return this.#db.prepare(`SELECT * FROM commitments WHERE status NOT IN ('pending','offered')
      ORDER BY updated_at DESC, rowid DESC LIMIT ?`).all(capped)
      .map(row => parseCommitmentRow(row as Record<string, unknown>));
  }

  /** Indexed scheduler query: pending commitments whose window opened but has not closed yet. */
  listDueCommitments(nowIso: string, limit = 20): CommitmentRecord[] {
    const now = z.iso.datetime().parse(nowIso);
    const capped = z.number().int().min(1).max(100).parse(limit);
    return this.#db.prepare(`SELECT * FROM commitments
      WHERE status='pending' AND check_at<=? AND expires_at>?
      ORDER BY check_at, rowid LIMIT ?`).all(now, now, capped)
      .map(row => parseCommitmentRow(row as Record<string, unknown>));
  }

  updateCommitmentStatus(
    id: string, status: CommitmentStatus, resultSummary: string | null, updatedAt: string,
  ): CommitmentRecord | null {
    const changes = this.#db.prepare(
      'UPDATE commitments SET status=?, result_summary=?, updated_at=? WHERE id=?',
    ).run(status, resultSummary?.slice(0, 2000) ?? null, updatedAt, id).changes;
    return changes === 0 ? null : this.commitment(id);
  }

  /** Guarded user cancel: only active (`pending`/`offered`) rows transition; terminal rows stay untouched. */
  cancelCommitment(id: string, resultSummary: string | null, updatedAt: string): CommitmentRecord | null {
    const changes = this.#db.prepare(`UPDATE commitments SET status='cancelled', result_summary=?, updated_at=?
      WHERE id=? AND status IN ('pending','offered')`)
      .run(resultSummary?.slice(0, 2000) ?? null, updatedAt, id).changes;
    return changes === 0 ? null : this.commitment(id);
  }

  insertOffer(input: OfferWriteInput): OfferRecord {
    const value = offerRecordSchema.parse({
      ...input,
      status: input.status ?? 'active',
      surfacedAt: input.surfacedAt ?? null,
      respondedAt: input.respondedAt ?? null,
    });
    this.#db.prepare(`INSERT INTO proactive_offers
      (id,source_kind,dedup_key,evidence_fingerprint,category,task_id,title,reason,actions_json,preview,
       invalidation_json,status,expires_at,surfaced_at,responded_at,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(
      value.id, value.sourceKind, value.dedupKey, value.evidenceFingerprint, value.category, value.taskId,
      value.title, value.reason, JSON.stringify(value.actions), value.preview,
      JSON.stringify(value.invalidation), value.status, value.expiresAt, value.surfacedAt,
      value.respondedAt, value.createdAt,
    );
    return value;
  }

  offer(id: string): OfferRecord | null {
    const row = this.#db.prepare('SELECT * FROM proactive_offers WHERE id=?').get(id);
    return row ? parseOfferRow(row as Record<string, unknown>) : null;
  }

  listActiveOffers(nowIso: string): OfferRecord[] {
    const now = z.iso.datetime().parse(nowIso);
    return parseOfferRows(this.#db.prepare(`SELECT * FROM proactive_offers
      WHERE status='active' AND expires_at>? ORDER BY created_at DESC, rowid DESC`).all(now)
      .map(row => row as Record<string, unknown>));
  }

  /** Sweep input includes already-expired active rows so the gate can mark them `expired`. */
  listLiveOffers(): OfferRecord[] {
    return parseOfferRows(this.#db.prepare(`SELECT * FROM proactive_offers WHERE status='active'
      ORDER BY created_at, rowid`).all().map(row => row as Record<string, unknown>));
  }

  latestOffer(dedupKey: string): OfferRecord | null {
    const rows = this.#db.prepare(`SELECT * FROM proactive_offers WHERE dedup_key=?
      ORDER BY created_at DESC, rowid DESC`).all(dedupKey);
    for (const row of rows) {
      const offer = parseOfferRow(row as Record<string, unknown>);
      if (offer) return offer;
    }
    return null;
  }

  /** Cooldown probe: a recently answered offer for the same source key (dismissal is exempt). */
  latestRespondedOffer(dedupKey: string, sinceIso: string): OfferRecord | null {
    const rows = this.#db.prepare(`SELECT * FROM proactive_offers
      WHERE dedup_key=? AND responded_at IS NOT NULL AND responded_at>=?
        AND status IN ('accepted','withdrawn','expired')
      ORDER BY responded_at DESC, rowid DESC`).all(dedupKey, sinceIso);
    for (const row of rows) {
      const offer = parseOfferRow(row as Record<string, unknown>);
      if (offer) return offer;
    }
    return null;
  }

  updateOfferStatus(id: string, status: OfferStatus, respondedAt: string | null): OfferRecord | null {
    const changes = this.#db.prepare('UPDATE proactive_offers SET status=?, responded_at=? WHERE id=?')
      .run(status, respondedAt, id).changes;
    return changes === 0 ? null : this.offer(id);
  }

  insertMute(input: Omit<MuteRecord, 'revokedAt'> & { revokedAt?: string | null }): MuteRecord {
    const value = muteRecordSchema.parse({ ...input, revokedAt: input.revokedAt ?? null });
    this.#db.prepare(`INSERT INTO proactive_mutes
      (id,scope_kind,scope_key,label,expires_at,created_at,revoked_at) VALUES(?,?,?,?,?,?,?)`).run(
      value.id, value.scopeKind, value.scopeKey, value.label, value.expiresAt, value.createdAt, value.revokedAt,
    );
    return value;
  }

  /** Single source of mute id/expiry math for both Offer.muteCategory and the host IPC. */
  createMute(input: {
    scopeKind: MuteScopeKind;
    scopeKey: string;
    label: string;
    durationHours?: number | null;
  }, now: Date | string): MuteRecord {
    const at = typeof now === 'string' ? new Date(now) : now;
    const duration = input.durationHours ?? null;
    return this.insertMute({
      id: randomUUID(),
      scopeKind: input.scopeKind,
      scopeKey: input.scopeKey,
      label: input.label,
      expiresAt: duration === null
        ? null : new Date(at.getTime() + duration * 60 * 60_000).toISOString(),
      createdAt: at.toISOString(),
    });
  }

  listActiveMutes(nowIso: string): MuteRecord[] {
    const now = z.iso.datetime().parse(nowIso);
    return this.#db.prepare(`SELECT * FROM proactive_mutes
      WHERE revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)
      ORDER BY created_at DESC, rowid DESC`).all(now)
      .map(row => parseMuteRow(row as Record<string, unknown>));
  }

  /** Indexed gate lookup; expiry is evaluated in SQL so an expired mute can never match. */
  findActiveMute(scopeKind: MuteScopeKind, scopeKey: string, nowIso: string): MuteRecord | null {
    const now = z.iso.datetime().parse(nowIso);
    const row = this.#db.prepare(`SELECT * FROM proactive_mutes
      WHERE scope_kind=? AND scope_key=? AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at>?)
      ORDER BY created_at DESC, rowid DESC LIMIT 1`).get(scopeKind, scopeKey, now)
    return row ? parseMuteRow(row as Record<string, unknown>) : null;
  }

  revokeMute(id: string, revokedAt: string): MuteRecord | null {
    const changes = this.#db.prepare(
      'UPDATE proactive_mutes SET revoked_at=? WHERE id=? AND revoked_at IS NULL',
    ).run(revokedAt, id).changes;
    if (changes === 0) return null;
    const row = this.#db.prepare('SELECT * FROM proactive_mutes WHERE id=?').get(id);
    return row ? parseMuteRow(row as Record<string, unknown>) : null;
  }
}

