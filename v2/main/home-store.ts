import { DatabaseSync } from 'node:sqlite';
import { closeSync, lstatSync, openSync, renameSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { voiceShortcut } from '../core/voice-shortcut.ts';
import {
  historyPage, preferences, type Preference, type Submission, type HomeError,
} from '../core/home.ts';
import {
  inputRef, legacyCheckpoint, pendingRun, publication, tokens, type ModelRequest, type PendingRun, type Prepare,
  type Prepared, type Publication, type Tokens,
} from '../core/home-protocol.ts';
import type { Selection } from '../core/model.ts';
import { confirmLastDiskAnswer } from '../pi/session-file.ts';

const storedPreferences = preferences.extend({ voiceKey: voiceShortcut.catch('left_option') });

const schema = `
  CREATE TABLE home (
    singleton INTEGER PRIMARY KEY CHECK (singleton=1), id TEXT NOT NULL, has_file INTEGER NOT NULL DEFAULT 0,
    voice INTEGER NOT NULL DEFAULT 1, captions INTEGER NOT NULL DEFAULT 0, input_captions INTEGER NOT NULL DEFAULT 0,
    voice_key TEXT NOT NULL DEFAULT 'left_option'
  ) STRICT;
  CREATE TABLE executions (
    id TEXT PRIMARY KEY, selection TEXT NOT NULL, connection_version TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('running','completed','failed','stopped','interrupted')),
    error TEXT, start_position TEXT, restored INTEGER NOT NULL DEFAULT 0, restore_entry TEXT,
    covered INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE UNIQUE INDEX one_home_run ON executions(status) WHERE status='running';
  CREATE TABLE messages (
    seq INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, run_id TEXT NOT NULL REFERENCES executions(id),
    operation_id TEXT UNIQUE, ordinal INTEGER NOT NULL, role TEXT NOT NULL, source TEXT NOT NULL,
    text TEXT NOT NULL CHECK(length(trim(text))>0), time INTEGER NOT NULL, entry_id TEXT UNIQUE,
    requested INTEGER NOT NULL DEFAULT 0,
    UNIQUE(run_id, ordinal),
    CHECK ((role='user' AND source='text' AND ordinal>0 AND operation_id IS NOT NULL)
        OR (role='assistant' AND source='home' AND ordinal=0 AND operation_id IS NULL AND length(entry_id)>0))
  ) STRICT;
  CREATE TABLE usage_records (
    request_id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES executions(id),
    kind TEXT NOT NULL CHECK(kind IN ('answer','handoff')), usage TEXT NOT NULL, time INTEGER NOT NULL
  ) STRICT;
  PRAGMA user_version=1;
`;

function requireChange(changes: number | bigint) {
  if (changes !== 1) throw new Error('stale');
}

export type HomeStore = ReturnType<typeof openHomeStore>;
type Pin = { selection: Selection; version: string };
const columns = { voice: 'voice', captions: 'captions', inputCaptions: 'input_captions' } as const;
// Older V2 builds validate every error in a page against a closed enum.
const storedErrors: Partial<Record<HomeError, HomeError>> = {
  'missing-session': 'model', 'bad-request': 'model', 'model-not-found': 'model',
  'service-error': 'offline', quota: 'limited', 'rate-limit': 'limited',
};

function createDatabase(path: string) {
  const id = randomUUID();
  const pending = path + '.' + id + '.new';
  closeSync(openSync(pending, 'wx', 0o600));
  try {
    const db = new DatabaseSync(pending);
    try {
      db.exec('BEGIN IMMEDIATE');
      db.exec(schema);
      db.prepare('INSERT INTO home(singleton,id) VALUES (1,?)').run(id);
      db.exec('COMMIT');
    } finally { db.close(); }
    if (lstatSync(path, { throwIfNoEntry: false })) throw new Error('storage');
    renameSync(pending, path);
  } catch (error) {
    unlinkSync(pending);
    throw error;
  }
}

export function openHomeStore(profile: string) {
  const path = join(profile, 'home.sqlite');
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (existing && (!existing.isFile() || existing.nlink !== 1)) throw new Error('storage');
  if (!existing) createDatabase(path);
  const db = new DatabaseSync(path);
  const recentErrors = new Map<string, HomeError>();
  function transaction<T>(operation: () => T) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const value = operation();
      db.exec('COMMIT');
      return value;
    } catch (error) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw error;
    }
  }
  let home: string;
  let receivedStmt: ReturnType<DatabaseSync['prepare']>;
  let refsStmt: ReturnType<DatabaseSync['prepare']>;
  let historyStmt: ReturnType<DatabaseSync['prepare']>;
  let answerStmt: ReturnType<DatabaseSync['prepare']>;
  let originalStmt: ReturnType<DatabaseSync['prepare']>;
  let prefsStmt: ReturnType<DatabaseSync['prepare']>;
  const pending = new Map<string, PendingRun['status']>();
  let checkpointStmt: ReturnType<DatabaseSync['prepare']>;
  let inputsStmt: ReturnType<DatabaseSync['prepare']>;
  let lastEntryStmt: ReturnType<DatabaseSync['prepare']>;
  let hasFileStmt: ReturnType<DatabaseSync['prepare']>;
  try {
    db.exec('PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF');
    if (db.prepare('PRAGMA user_version').get()?.user_version !== 1) throw new Error('storage');
    home = z.uuid().parse(db.prepare('SELECT id FROM home WHERE singleton=1').get()?.id);
    if (!db.prepare("SELECT name FROM pragma_table_info('home') WHERE name='input_captions'").get()) {
      db.exec('ALTER TABLE home ADD COLUMN input_captions INTEGER NOT NULL DEFAULT 0');
    }
    if (!db.prepare("SELECT name FROM pragma_table_info('home') WHERE name='voice_key'").get()) {
      db.exec("ALTER TABLE home ADD COLUMN voice_key TEXT NOT NULL DEFAULT 'left_option'");
    }
    db.exec("UPDATE executions SET status='interrupted' WHERE status='running'");
    receivedStmt = db.prepare('SELECT id,text FROM messages WHERE operation_id=?');
    refsStmt = db.prepare("SELECT id,entry_id AS entry FROM messages WHERE run_id=? AND role='user' AND requested=1 ORDER BY ordinal");
    historyStmt = db.prepare(`SELECT m.seq,m.id,m.run_id AS runId,m.role,m.text,m.time,e.status,e.error
      FROM messages m JOIN executions e ON e.id=m.run_id WHERE m.seq<? ORDER BY m.seq DESC LIMIT ?`);
    answerStmt = db.prepare("SELECT text FROM messages WHERE id=? AND role='assistant'");
    originalStmt = db.prepare('SELECT text FROM messages WHERE id=?');
    prefsStmt = db.prepare('SELECT voice,captions,input_captions,voice_key FROM home WHERE singleton=1');
    for (const row of db.prepare(`SELECT id,status FROM executions
      WHERE restored=0 AND status IN ('stopped','failed','interrupted') ORDER BY rowid`).all()) {
      pending.set(z.uuid().parse(row.id), pendingRun.shape.status.parse(row.status));
    }
    checkpointStmt = db.prepare(`SELECT e.rowid,e.start_position,
      (SELECT start_position FROM executions WHERE rowid>e.rowid AND start_position IS NOT NULL ORDER BY rowid LIMIT 1) AS later
      FROM executions e WHERE id=? AND restored=0`);
    inputsStmt = db.prepare("SELECT id,text FROM messages WHERE run_id=? AND role='user' ORDER BY ordinal");
    lastEntryStmt = db.prepare(`SELECT e.rowid, coalesce(e.restore_entry,m.entry_id) AS entry FROM executions e
      LEFT JOIN messages m ON m.run_id=e.id AND m.ordinal=0 WHERE e.restored=1
      AND (e.status='completed' OR e.restore_entry IS NOT NULL) ORDER BY e.rowid DESC LIMIT 1`);
    hasFileStmt = db.prepare('SELECT has_file FROM home');
  } catch (error) {
    db.close();
    throw error;
  }

  function received(operationId: string, text: string) {
    const row = receivedStmt.get(operationId);
    if (!row) return;
    if (row.text !== text) throw new Error('invalid');
    return z.uuid().parse(row.id);
  }

  function accept(input: Submission, runId: string, pin: Pin) {
    return transaction(() => {
      const run = db.prepare('SELECT status FROM executions WHERE id=?').get(runId);
      if (!run) db.prepare("INSERT INTO executions(id,selection,connection_version,status) VALUES (?,?,?,'running')")
        .run(runId, JSON.stringify(pin.selection), pin.version);
      else if (run.status !== 'running') throw new Error('stale');
      const id = randomUUID();
      const { lastInsertRowid } = db.prepare(`INSERT INTO messages(id,run_id,operation_id,ordinal,role,source,text,time)
        SELECT ?,?,?,count(*)+1,'user','text',?,? FROM messages WHERE run_id=?`)
        .run(id, runId, input.operationId, input.text, Date.now(), runId);
      return { id, text: input.text, seq: Number(lastInsertRowid) };
    });
  }

  function bind(runId: string, inputs: NonNullable<Prepared['restored']>['inputs'], requested: boolean) {
    const update = db.prepare(`UPDATE messages SET entry_id=?, requested=max(requested,?)
      WHERE id=? AND run_id=? AND ordinal=? AND (entry_id IS NULL OR entry_id=?)`);
    inputs.forEach(({ id, entry }, i) => {
      requireChange(update.run(entry, Number(requested), id, runId, i + 1, entry).changes);
    });
  }

  function references(runId: string) {
    return refsStmt.all(runId).map(row => inputRef.parse(row));
  }

  function publish(value: Publication) {
    const answer = publication.parse(value);
    return transaction(() => {
      const { runId, inputs } = answer;
      const run = db.prepare("SELECT 1 FROM executions WHERE id=? AND status='running'").get(runId);
      if (!run) return null;
      const count = db.prepare('SELECT count(*) AS n FROM messages WHERE run_id=?').get(runId)?.n;
      if (count !== inputs.length) return null;
      if (!isDeepStrictEqual(inputs, references(runId))) throw new Error('storage');
      const id = randomUUID();
      requireChange(db.prepare("UPDATE executions SET status='completed',covered=?,restored=1 WHERE id=? AND status='running'")
        .run(inputs.length, runId).changes);
      db.prepare(`INSERT INTO messages(id,run_id,ordinal,role,source,text,time,entry_id)
        VALUES(?,?,0,'assistant','home',?,?,?)`).run(id, runId, answer.text, Date.now(), answer.entry);
      return id;
    });
  }

  function nextPending(last: number): PendingRun | null {
    for (const [runId, status] of pending) {
      const row = checkpointStmt.get(runId);
      if (!row) throw new Error('recovery');
      if (status === 'interrupted' && row.start_position === null && row.later !== null) {
        legacyCheckpoint.parse(JSON.parse(String(row.later)));
        requireChange(db.prepare(`UPDATE executions SET restored=1 WHERE id=? AND status='interrupted'
          AND start_position IS NULL AND restored=0 AND restore_entry IS NULL AND covered=0
          AND NOT EXISTS (SELECT 1 FROM messages WHERE run_id=executions.id AND (entry_id IS NOT NULL OR requested<>0))`)
          .run(runId).changes);
        pending.delete(runId);
        continue;
      }
      if (Number(row.rowid) < last) throw new Error('recovery');
      const run = { runId, status, inputs: inputsStmt.all(runId) };
      return pendingRun.parse(row.start_position === null ? run : { ...run, legacyBefore: JSON.parse(String(row.start_position)) });
    }
    return null;
  }

  function prepare(): Prepare {
    const last = lastEntryStmt.get();
    return {
      home, required: hasFileStmt.get()?.has_file === 1, lastEntry: typeof last?.entry === 'string' ? last.entry : null,
      pending: nextPending(Number(last?.rowid ?? 0)),
    };
  }

  return {
    home, accept, received, publish, prepare, hasPending: () => pending.size > 0,
    confirm(answer: Publication) { confirmLastDiskAnswer(join(profile, 'home'), home, answer); },
    sent(request: ModelRequest) {
      transaction(() => {
        if (!db.prepare("SELECT 1 FROM executions WHERE id=? AND status='running'").get(request.runId)) {
          throw new Error('stale');
        }
        if (request.kind === 'answer' && db.prepare('SELECT 1 FROM messages WHERE run_id=? AND ordinal=? AND requested=1')
          .get(request.runId, request.inputs.length)) throw new Error('stale');
        bind(request.runId, request.inputs, request.kind === 'answer');
        db.exec('UPDATE home SET has_file=1');
      });
    },
    usage(request: ModelRequest, value: Tokens) {
      db.prepare(`INSERT INTO usage_records(request_id,run_id,kind,usage,time) VALUES(?,?,?,?,?)
        ON CONFLICT(request_id) DO NOTHING`)
        .run(request.requestId, request.runId, request.kind, JSON.stringify(tokens.parse(value)), Date.now());
    },
    finish(runId: string, status: 'failed' | 'interrupted' | 'stopped', error: HomeError | null = null) {
      const stored = error && (storedErrors[error] ?? error);
      const saved = db.prepare(`UPDATE executions SET status=?,error=?
        WHERE id=? AND status='running'`).run(status, stored, runId).changes === 1;
      if (saved) pending.set(runId, status);
      if (saved && error && error !== stored) {
        recentErrors.set(runId, error);
        if (recentErrors.size > 40) {
          const oldest = recentErrors.keys().next();
          if (!oldest.done) recentErrors.delete(oldest.value);
        }
      }
      return saved;
    },
    restored({ restored }: Prepared) {
      if (!restored) return;
      const { runId, marker, inputs } = restored;
      transaction(() => {
        if ('legacyBefore' in restored) {
          const saved = checkpointStmt.get(runId)?.start_position;
          if (typeof saved !== 'string' || !isDeepStrictEqual(JSON.parse(saved), restored.legacyBefore)) throw new Error('recovery');
        }
        bind(runId, inputs, false);
        requireChange(db.prepare(`UPDATE executions SET restored=1,restore_entry=?
          WHERE id=? AND status IN ('failed','interrupted','stopped') AND restored=0`).run(marker, runId).changes);
        db.exec('UPDATE home SET has_file=1');
      });
      pending.delete(runId);
    },
    history(before = Number.MAX_SAFE_INTEGER, limit = 40) {
      const rows = historyStmt.all(before, limit + 1);
      const page = historyPage.parse({ items: rows.slice(0, limit).reverse(), more: rows.length > limit });
      for (const item of page.items) item.error = recentErrors.get(item.runId) ?? item.error;
      return page;
    },
    answer(id: string) {
      const text = answerStmt.get(id)?.text;
      return typeof text === 'string' ? text : undefined;
    },
    original(id: string) {
      const text = originalStmt.get(id)?.text;
      return typeof text === 'string' ? text : undefined;
    },
    preferences() {
      const row = prefsStmt.get();
      if (!row) throw new Error('storage');
      return storedPreferences.parse({
        voice: row.voice === 1, captions: row.captions === 1, inputCaptions: row.input_captions === 1, voiceKey: row.voice_key,
      });
    },
    setVoiceKey(value: string) {
      requireChange(db.prepare('UPDATE home SET voice_key=? WHERE singleton=1').run(voiceShortcut.parse(value)).changes);
    },
    preference(key: Preference, value: boolean) {
      requireChange(db.prepare('UPDATE home SET ' + columns[key] + '=? WHERE singleton=1').run(Number(value)).changes);
    },
    close() { db.close(); recentErrors.clear(); },
  };
}
