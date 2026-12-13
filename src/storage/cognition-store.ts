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

export const memoryScopeSchema = z.enum(['global', 'project', 'scene', 'temporary']);
export type MemoryScope = z.infer<typeof memoryScopeSchema>;
export const memoryOriginSchema = z.enum(['explicit', 'inferred']);
export type MemoryOrigin = z.infer<typeof memoryOriginSchema>;
export const memoryStatusSchema = z.enum(['active', 'expired', 'retracted']);
export type MemoryStatus = z.infer<typeof memoryStatusSchema>;
export const attentionStatusSchema = z.enum(['active', 'resolved', 'expired', 'cancelled']);
export type AttentionStatus = z.infer<typeof attentionStatusSchema>;

export const memoryItemSchema = z.object({
  id: z.string().min(1).max(80),
  scope: memoryScopeSchema,
  scopeKey: z.string().max(120),
  condition: z.string().max(200),
  content: z.string().min(1).max(300),
  origin: memoryOriginSchema,
  evidenceRefs: z.array(z.string().min(1).max(200)).max(20),
  expiresAt: z.iso.datetime().nullable(),
  version: z.number().int().min(1),
  status: memoryStatusSchema,
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
}).strict();
export type MemoryItem = z.infer<typeof memoryItemSchema>;

export const attentionItemSchema = z.object({
  id: z.string().min(1).max(80),
  summary: z.string().min(1).max(240),
  dueAt: z.iso.datetime().nullable(),
  linkedTaskIds: z.array(z.string().min(1).max(80)).max(8),
  evidenceRef: z.string().min(1).max(200).nullable(),
  version: z.number().int().min(1),
  status: attentionStatusSchema,
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
}).strict();
export type AttentionItem = z.infer<typeof attentionItemSchema>;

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
  scope: MemoryScope;
  scopeKey?: string;
  condition?: string;
  content: string;
  origin: MemoryOrigin;
  evidenceRefs?: string[];
  expiresAt?: string | null;
  /** Omit to insert; provide to update with compare-and-swap. */
  expectedVersion?: number;
  nowIso: string;
};

export type AttentionWriteInput = {
  id: string;
  summary: string;
  dueAt?: string | null;
  linkedTaskIds?: string[];
  evidenceRef?: string | null;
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

function parseAttentionRow(row: Record<string, unknown>): AttentionItem {
  return attentionItemSchema.parse({
    id: String(row.id),
    summary: String(row.summary ?? '').slice(0, 240),
    dueAt: normalizeDate(row.due_at),
    linkedTaskIds: parseStringArray(row.linked_task_ids_json, 80),
    evidenceRef: row.evidence_ref === null || row.evidence_ref === undefined
      ? null : String(row.evidence_ref).slice(0, 200),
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

export type CognitionMessageDelta = {
  rowId: number;
  messageId: string;
  sessionId: string;
  role: 'user' | 'assistant';
  text: string;
  at: string;
};

export class CognitionRecords {
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }

  transaction<T>(action: () => T): T { return runTransaction(this.#db, action); }

  /** Ordered conversation delta after a message-row watermark, for the idle Dreamer only. */
  listMessageDelta(afterRowId: number, limit = 200): CognitionMessageDelta[] {
    const cursor = z.number().int().nonnegative().parse(afterRowId);
    const rows = this.#db.prepare(`SELECT rowid AS rowId, agent_id AS sessionId, data FROM agent_messages
      WHERE rowid > ? AND json_extract(data,'$.role') IN ('user','assistant')
      ORDER BY rowid LIMIT ?`).all(cursor, z.number().int().min(1).max(500).parse(limit));
    const messages: CognitionMessageDelta[] = [];
    for (const row of rows as Array<Record<string, unknown>>) {
      try {
        const data = JSON.parse(z.string().parse(row.data)) as Record<string, unknown>;
        const role = z.enum(['user', 'assistant']).parse(data.role);
        messages.push({
          rowId: z.number().int().nonnegative().parse(row.rowId),
          messageId: z.string().min(1).max(100).parse(data.id),
          sessionId: z.string().min(1).max(80).parse(row.sessionId),
          role,
          text: z.string().min(1).max(100000).parse(data.text).slice(0, 4000),
          at: z.string().max(40).parse(data.at),
        });
      } catch {
        // Historical/corrupt rows are skipped; one bad message must not stall consolidation.
      }
    }
    return messages;
  }

  #memory(id: string): MemoryItem | null {
    const row = this.#db.prepare('SELECT * FROM memory_items WHERE id=?').get(id);
    return row ? parseMemoryRow(row as Record<string, unknown>) : null;
  }

  #attention(id: string): AttentionItem | null {
    const row = this.#db.prepare('SELECT * FROM attention_items WHERE id=?').get(id);
    return row ? parseAttentionRow(row as Record<string, unknown>) : null;
  }

  listActiveMemories(nowIso: string): MemoryItem[] {
    const now = z.iso.datetime().parse(nowIso);
    return this.#db.prepare(`SELECT * FROM memory_items
      WHERE status='active' AND (expires_at IS NULL OR expires_at > ?)
      ORDER BY updated_at DESC, rowid DESC`).all(now)
      .map(row => parseMemoryRow(row as Record<string, unknown>));
  }

  upsertMemory(input: MemoryWriteInput): CognitionWriteResult<MemoryItem> {
    const now = z.iso.datetime().parse(input.nowIso);
    const fields = {
      scope: input.scope,
      scopeKey: input.scopeKey ?? '',
      condition: input.condition ?? '',
      content: input.content,
      origin: input.origin,
      evidenceRefs: input.evidenceRefs ?? [],
      expiresAt: input.expiresAt ?? null,
    };
    const current = this.#memory(input.id);
    if (input.expectedVersion === undefined) {
      if (current) return { ok: false, code: 'duplicate', current };
      const item = memoryItemSchema.parse({ id: input.id, ...fields, version: 1, status: 'active',
        createdAt: now, updatedAt: now });
      this.#db.prepare(`INSERT INTO memory_items
        (id,scope,scope_key,condition,content,origin,evidence_refs_json,expires_at,version,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`).run(
        item.id, item.scope, item.scopeKey, item.condition, item.content, item.origin,
        JSON.stringify(item.evidenceRefs), item.expiresAt, item.version, item.status, item.createdAt, item.updatedAt,
      );
      return { ok: true, item };
    }
    if (!current) return { ok: false, code: 'not_found', current: null };
    if (current.version !== input.expectedVersion) return { ok: false, code: 'version_conflict', current };
    const item = memoryItemSchema.parse({ ...current, ...fields, version: current.version + 1, updatedAt: now });
    const changes = this.#db.prepare(`UPDATE memory_items SET scope=?, scope_key=?, condition=?, content=?,
      origin=?, evidence_refs_json=?, expires_at=?, version=?, status=?, updated_at=?
      WHERE id=? AND version=?`).run(
      item.scope, item.scopeKey, item.condition, item.content, item.origin,
      JSON.stringify(item.evidenceRefs), item.expiresAt, item.version, item.status, item.updatedAt,
      item.id, input.expectedVersion,
    ).changes;
    if (changes !== 1) {
      const latest = this.#memory(input.id);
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
    const tombstone = retractionTombstoneSchema.parse(input.tombstone);
    return runTransaction(this.#db, () => {
      const current = this.#memory(input.id);
      if (!current) return { ok: false as const, code: 'not_found' as const, current: null };
      if (current.version !== input.expectedVersion) {
        return { ok: false as const, code: 'version_conflict' as const, current };
      }
      const item = memoryItemSchema.parse({ ...current, status: 'retracted',
        version: current.version + 1, updatedAt: now });
      const changes = this.#db.prepare(`UPDATE memory_items SET status=?, version=?, updated_at=?
        WHERE id=? AND version=?`).run(item.status, item.version, item.updatedAt, item.id, input.expectedVersion).changes;
      if (changes !== 1) {
        const latest = this.#memory(input.id);
        return latest
          ? { ok: false as const, code: 'version_conflict' as const, current: latest }
          : { ok: false as const, code: 'not_found' as const, current: null };
      }
      this.#db.prepare(`INSERT INTO retraction_tombstones
        (id,topic_fingerprint,summary,evidence_cutoff_id,session_id,retracted_at)
        VALUES(?,?,?,?,?,?)`).run(
        tombstone.id, tombstone.topicFingerprint, tombstone.summary,
        tombstone.evidenceCutoffId, tombstone.sessionId, tombstone.retractedAt,
      );
      return { ok: true as const, item };
    });
  }

  listActiveAttentions(nowIso: string): AttentionItem[] {
    const now = z.iso.datetime().parse(nowIso);
    return this.#db.prepare(`SELECT * FROM attention_items
      WHERE status='active' AND (due_at IS NULL OR due_at > ?)
      ORDER BY due_at IS NULL, due_at, updated_at DESC, rowid DESC`).all(now)
      .map(row => parseAttentionRow(row as Record<string, unknown>));
  }

  upsertAttention(input: AttentionWriteInput): CognitionWriteResult<AttentionItem> {
    const now = z.iso.datetime().parse(input.nowIso);
    const fields = {
      summary: input.summary,
      dueAt: input.dueAt ?? null,
      linkedTaskIds: input.linkedTaskIds ?? [],
      evidenceRef: input.evidenceRef ?? null,
    };
    const current = this.#attention(input.id);
    if (input.expectedVersion === undefined) {
      if (current) return { ok: false, code: 'duplicate', current };
      const item = attentionItemSchema.parse({ id: input.id, ...fields, version: 1, status: 'active',
        createdAt: now, updatedAt: now });
      this.#db.prepare(`INSERT INTO attention_items
        (id,summary,due_at,linked_task_ids_json,evidence_ref,version,status,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?)`).run(
        item.id, item.summary, item.dueAt, JSON.stringify(item.linkedTaskIds), item.evidenceRef,
        item.version, item.status, item.createdAt, item.updatedAt,
      );
      return { ok: true, item };
    }
    if (!current) return { ok: false, code: 'not_found', current: null };
    if (current.version !== input.expectedVersion) return { ok: false, code: 'version_conflict', current };
    const item = attentionItemSchema.parse({ ...current, ...fields, version: current.version + 1, updatedAt: now });
    const changes = this.#db.prepare(`UPDATE attention_items SET summary=?, due_at=?, linked_task_ids_json=?,
      evidence_ref=?, version=?, status=?, updated_at=? WHERE id=? AND version=?`).run(
      item.summary, item.dueAt, JSON.stringify(item.linkedTaskIds), item.evidenceRef,
      item.version, item.status, item.updatedAt, item.id, input.expectedVersion,
    ).changes;
    if (changes !== 1) {
      const latest = this.#attention(input.id);
      return latest
        ? { ok: false, code: 'version_conflict', current: latest }
        : { ok: false, code: 'not_found', current: null };
    }
    return { ok: true, item };
  }

  resolveAttention(input: {
    id: string;
    expectedVersion: number;
    status: 'resolved' | 'cancelled';
    nowIso: string;
  }): CognitionWriteResult<AttentionItem> {
    const now = z.iso.datetime().parse(input.nowIso);
    const current = this.#attention(input.id);
    if (!current) return { ok: false, code: 'not_found', current: null };
    if (current.version !== input.expectedVersion) return { ok: false, code: 'version_conflict', current };
    const item = attentionItemSchema.parse({ ...current, status: input.status,
      version: current.version + 1, updatedAt: now });
    const changes = this.#db.prepare(`UPDATE attention_items SET status=?, version=?, updated_at=?
      WHERE id=? AND version=?`).run(item.status, item.version, item.updatedAt, item.id, input.expectedVersion).changes;
    if (changes !== 1) {
      const latest = this.#attention(input.id);
      return latest
        ? { ok: false, code: 'version_conflict', current: latest }
        : { ok: false, code: 'not_found', current: null };
    }
    return { ok: true, item };
  }

  /** Without a session the full ledger is returned; with one, that session's rows plus global rows. */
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

  /** Highest live message rowid; detects a deleted tail so a stale watermark cannot skip new rows. */
  maxMessageRowId(): number {
    const row = this.#db.prepare('SELECT COALESCE(MAX(rowid),0) AS maxRowId FROM agent_messages').get();
    return z.number().int().nonnegative().parse((row as { maxRowId?: unknown } | undefined)?.maxRowId);
  }

  /** True when the last processed message still exists; a missing tail means rowids were recycled. */
  hasMessage(messageId: string): boolean {
    return this.#db.prepare('SELECT 1 FROM agent_messages WHERE id=? LIMIT 1').get(
      z.string().min(1).max(100).parse(messageId)) !== undefined;
  }

  getMeta<T>(key: string, schema: z.ZodType<T>): T | null {
    const row = this.#db.prepare('SELECT value_json FROM cognition_meta WHERE key=?').get(
      z.string().min(1).max(120).parse(key));
    if (!row) return null;
    try {
      const parsed = schema.safeParse(JSON.parse(z.string().parse((row as { value_json: unknown }).value_json)));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  setMeta(key: string, value: unknown, nowIso = new Date().toISOString()): void {
    const now = z.iso.datetime().parse(nowIso);
    this.#db.prepare(`INSERT INTO cognition_meta(key,value_json,updated_at) VALUES(?,?,?)
      ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at`).run(
      z.string().min(1).max(120).parse(key), JSON.stringify(value), now,
    );
  }

  /** Marks stale rows `expired` in place; original rows are never deleted. */
  expireStaleItems(nowIso: string): { memories: number; attentions: number } {
    const now = z.iso.datetime().parse(nowIso);
    return runTransaction(this.#db, () => {
      const memories = this.#db.prepare(`UPDATE memory_items SET status='expired', version=version+1, updated_at=?
        WHERE status='active' AND expires_at IS NOT NULL AND expires_at <= ?`).run(now, now).changes;
      const attentions = this.#db.prepare(`UPDATE attention_items SET status='expired', version=version+1, updated_at=?
        WHERE status='active' AND due_at IS NOT NULL AND due_at <= ?`).run(now, now).changes;
      return { memories: Number(memories), attentions: Number(attentions) };
    });
  }
}
