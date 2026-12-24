import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { runTransaction } from './db-helpers.ts';

/** Additive cognition tables; the v8 agent/workspace DDL is never rebuilt. */
export const COGNITION_SCHEMA = `
CREATE TABLE IF NOT EXISTS memory_items (
  id TEXT PRIMARY KEY,
  scope TEXT NOT NULL CHECK (scope IN ('global', 'project', 'scene', 'temporary')),
  scope_key TEXT NOT NULL DEFAULT '',
  condition TEXT NOT NULL DEFAULT '',
  content TEXT NOT NULL,
  origin TEXT NOT NULL CHECK (origin IN ('explicit', 'inferred')),
  evidence_refs_json TEXT NOT NULL DEFAULT '[]',
  expires_at TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('active', 'expired', 'retracted')) DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_items_status_origin ON memory_items(status, origin, updated_at DESC);
CREATE TABLE IF NOT EXISTS attention_items (
  id TEXT PRIMARY KEY,
  summary TEXT NOT NULL,
  due_at TEXT,
  linked_task_ids_json TEXT NOT NULL DEFAULT '[]',
  evidence_ref TEXT,
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('active', 'resolved', 'expired', 'cancelled')) DEFAULT 'active',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_attention_items_status_due ON attention_items(status, due_at);
CREATE TABLE IF NOT EXISTS retraction_tombstones (
  id TEXT PRIMARY KEY,
  topic_fingerprint TEXT NOT NULL,
  summary TEXT NOT NULL,
  evidence_cutoff_id TEXT NOT NULL,
  session_id TEXT,
  retracted_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_retraction_tombstones_fp ON retraction_tombstones(topic_fingerprint);
CREATE TABLE IF NOT EXISTS cognition_meta (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
`;

const PREFERENCE = "scope='global' AND origin='explicit'";

export const memoryStatusSchema = z.enum(['active', 'expired', 'retracted']);
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;
export const memoryItemSchema = z.object({
  id: z.string().min(1).max(80),
  scope: z.literal('global'),
  scopeKey: z.string().max(120),
  condition: z.string().max(200),
  content: z.string().min(1).max(300),
  origin: z.literal('explicit'),
  evidenceRefs: z.array(z.string().min(1).max(200)).max(20),
  expiresAt: z.iso.datetime().nullable(),
  version: z.number().int().min(1),
  status: memoryStatusSchema,
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
}).strict();
export type MemoryItem = z.infer<typeof memoryItemSchema>;

export const retractionTombstoneSchema = z.object({
  id: z.string().min(1).max(80),
  topicFingerprint: z.string().min(1).max(200),
  summary: z.string().min(1).max(300),
  evidenceCutoffId: z.string().min(1).max(200),
  sessionId: z.string().min(1).max(80).nullable(),
  retractedAt: z.iso.datetime(),
}).strict();
export type RetractionTombstone = z.infer<typeof retractionTombstoneSchema>;

export type CognitionWriteFailure = 'version_conflict' | 'not_found' | 'duplicate';
export type CognitionWriteResult<T> =
  | { ok: true; item: T }
  | { ok: false; code: CognitionWriteFailure; current: T | null };

export type MemoryWriteInput = {
  id: string;
  scope: 'global';
  content: string;
  origin: 'explicit';
  evidenceRefs?: string[];
  /** Omit to insert; provide to update with compare-and-swap. */
  expectedVersion?: number;
  nowIso: string;
};

function parseStringArray(raw: unknown, itemMaxLength: number): string[] {
  try {
    const value = JSON.parse(typeof raw === 'string' ? raw : '[]') as unknown;
    return z.array(z.string().min(1).max(itemMaxLength)).max(20).parse(value);
  } catch {
    return [];
  }
}

function normalizeDate(raw: unknown): string | null {
  if (raw === null || raw === undefined) return null;
  return z.iso.datetime().safeParse(raw).success ? String(raw) : null;
}

function parseMemoryRow(row: Record<string, unknown>): MemoryItem {
  // Wide read: clamp historical values instead of letting one old row break the whole projection.
  return memoryItemSchema.parse({
    id: String(row.id),
    scope: row.scope,
    scopeKey: String(row.scope_key ?? '').slice(0, 120),
    condition: String(row.condition ?? '').slice(0, 200),
    content: String(row.content ?? '').slice(0, 300),
    origin: row.origin,
    evidenceRefs: parseStringArray(row.evidence_refs_json, 200),
    expiresAt: normalizeDate(row.expires_at),
    version: Number(row.version),
    status: row.status,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  });
}

function parseTombstoneRow(row: Record<string, unknown>): RetractionTombstone {
  return retractionTombstoneSchema.parse({
    id: String(row.id),
    topicFingerprint: String(row.topic_fingerprint),
    summary: String(row.summary),
    evidenceCutoffId: String(row.evidence_cutoff_id),
    sessionId: row.session_id === null || row.session_id === undefined ? null : String(row.session_id),
    retractedAt: String(row.retracted_at),
  });
}

export class CognitionRecords {
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }

  transaction<T>(action: () => T): T { return runTransaction(this.#db, action); }

  #memory(id: string, now: string): MemoryItem | null {
    const row = this.#db.prepare(`SELECT * FROM memory_items WHERE id=? AND ${PREFERENCE}
      AND (expires_at IS NULL OR expires_at > ?)`).get(id, now);
    return row ? parseMemoryRow(row as Record<string, unknown>) : null;
  }

  listActiveMemories(nowIso: string): MemoryItem[] {
    const now = z.iso.datetime().parse(nowIso);
    return this.#db.prepare(`SELECT * FROM memory_items
      WHERE ${PREFERENCE} AND status='active' AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY updated_at DESC, rowid DESC`).all(now)
      .map(row => parseMemoryRow(row as Record<string, unknown>));
  }

  upsertMemory(input: MemoryWriteInput): CognitionWriteResult<MemoryItem> {
    const now = z.iso.datetime().parse(input.nowIso);
    const fields = {
      scope: input.scope,
      content: input.content,
      origin: input.origin,
      evidenceRefs: input.evidenceRefs ?? [],
    };
    const current = this.#memory(input.id, now);
    if (input.expectedVersion === undefined) {
      if (current) return { ok: false, code: 'duplicate', current };
      const item = memoryItemSchema.parse({ id: input.id, ...fields, scopeKey: '', condition: '', expiresAt: null,
        version: 1, status: 'active',
        createdAt: now, updatedAt: now });
      const { changes } = this.#db.prepare(`INSERT INTO memory_items
        (id,scope,scope_key,condition,content,origin,evidence_refs_json,expires_at,version,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING`).run(
        item.id, item.scope, item.scopeKey, item.condition, item.content, item.origin,
        JSON.stringify(item.evidenceRefs), item.expiresAt, item.version, item.status, item.createdAt, item.updatedAt,
      );
      if (!changes) return { ok: false, code: 'duplicate', current: null };
      return { ok: true, item };
    }
    if (!current) return { ok: false, code: 'not_found', current: null };
    if (current.version !== input.expectedVersion) return { ok: false, code: 'version_conflict', current };
    const item = memoryItemSchema.parse({ ...current, ...fields, version: current.version + 1, updatedAt: now });
    const changes = this.#db.prepare(`UPDATE memory_items SET content=?, evidence_refs_json=?, version=?, updated_at=?
      WHERE id=? AND version=? AND ${PREFERENCE} AND status='active'`).run(
      item.content, JSON.stringify(item.evidenceRefs), item.version, item.updatedAt, item.id, input.expectedVersion,
    ).changes;
    if (changes !== 1) {
      const latest = this.#memory(input.id, now);
      return latest
        ? { ok: false, code: 'version_conflict', current: latest }
        : { ok: false, code: 'not_found', current: null };
    }
    return { ok: true, item };
  }

  addTombstone(tombstone: RetractionTombstone): RetractionTombstone {
    const value = retractionTombstoneSchema.parse(tombstone);
    this.#db.prepare(`INSERT INTO retraction_tombstones
      (id,topic_fingerprint,summary,evidence_cutoff_id,session_id,retracted_at)
      VALUES(?,?,?,?,?,?)`).run(
      value.id, value.topicFingerprint, value.summary,
      value.evidenceCutoffId, value.sessionId, value.retractedAt,
    );
    return value;
  }

  /**
   * L1 retraction: the status flip and the tombstone are one transaction. A failed tombstone
   * insert rolls the memory back to its previous active state.
   */
  markMemoryRetractedWithTombstone(input: {
    id: string;
    expectedVersion: number;
    tombstone: RetractionTombstone;
    nowIso: string;
  }): CognitionWriteResult<MemoryItem> {
    const now = z.iso.datetime().parse(input.nowIso);
    return runTransaction(this.#db, () => {
      const current = this.#memory(input.id, now);
      if (!current) return { ok: false as const, code: 'not_found' as const, current: null };
      if (current.version !== input.expectedVersion) {
        return { ok: false as const, code: 'version_conflict' as const, current };
      }
      const item = memoryItemSchema.parse({ ...current, status: 'retracted',
        version: current.version + 1, updatedAt: now });
      const changes = this.#db.prepare(`UPDATE memory_items SET status=?, version=?, updated_at=?
        WHERE id=? AND version=? AND ${PREFERENCE} AND status='active'`).run(
        item.status, item.version, item.updatedAt, item.id, input.expectedVersion,
      ).changes;
      if (changes !== 1) {
        const latest = this.#memory(input.id, now);
        return latest
          ? { ok: false as const, code: 'version_conflict' as const, current: latest }
          : { ok: false as const, code: 'not_found' as const, current: null };
      }
      this.addTombstone(input.tombstone);
      return { ok: true as const, item };
    });
  }

  listTombstones(sessionId?: string): RetractionTombstone[] {
    const rows = sessionId === undefined
      ? this.#db.prepare('SELECT * FROM retraction_tombstones ORDER BY retracted_at DESC, rowid DESC LIMIT 100').all()
      : this.#db.prepare(`SELECT * FROM retraction_tombstones
        WHERE session_id=? OR session_id IS NULL ORDER BY retracted_at DESC, rowid DESC LIMIT 100`).all(sessionId);
    return rows.map(row => parseTombstoneRow(row as Record<string, unknown>));
  }

  /** Indexed tombstone gate; never rely on `listTombstones`' display limit for correctness. */
  findTombstone(topicFingerprint: string): RetractionTombstone | null {
    const row = this.#db.prepare(`SELECT * FROM retraction_tombstones
      WHERE topic_fingerprint=? ORDER BY retracted_at DESC, rowid DESC LIMIT 1`).get(
      z.string().min(1).max(200).parse(topicFingerprint));
    return row ? parseTombstoneRow(row as Record<string, unknown>) : null;
  }

  /** An explicit re-add clears the matching tombstone so the user can override their own retraction. */
  deleteTombstones(topicFingerprint: string): number {
    return Number(this.#db.prepare('DELETE FROM retraction_tombstones WHERE topic_fingerprint=?').run(
      z.string().min(1).max(200).parse(topicFingerprint)).changes);
  }
}
