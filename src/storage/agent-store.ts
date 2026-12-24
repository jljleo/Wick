import { interventionKey } from './intervention-key.ts';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { EVENT_TEXT_MAX_CHARS, UserError, eventSchema } from './domain.ts';
import type { AgentEvent } from './domain.ts';
import {
  agentMessageSchema, agentRecordSchema, agentStoredEventSchema, agentTurnSchema, storedAgentMessageSchema,
} from './agent-contract.ts';
import type { AgentRecord, AgentTurn, AgentMessage, AgentStoredEvent } from './agent-contract.ts';
import { nowIso, parseJsonRow, runTransaction } from './db-helpers.ts';
import type { ModelFailure } from '../pi/model-failure.ts';

export const AGENT_SCHEMA = `
CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS agent_messages(id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, data TEXT NOT NULL,
  FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS agent_messages_agent ON agent_messages(agent_id);
CREATE TABLE IF NOT EXISTS agent_turns(id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, data TEXT NOT NULL,
  FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS agent_turns_agent ON agent_turns(agent_id);
CREATE TABLE IF NOT EXISTS agent_events(id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT NOT NULL,
  run_id TEXT, at TEXT NOT NULL, data TEXT NOT NULL,
  FOREIGN KEY(agent_id) REFERENCES agents(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS agent_events_agent ON agent_events(agent_id,id);
`;

// Historical rows may still carry the retired `browser` key; read them without failing `.strict()`.
function parseStoredEvent(row: Record<string, unknown>): AgentStoredEvent {
  const { data, ...identity } = row;
  const { browser: _retired, ...event } = JSON.parse(z.string().parse(data)) ?? {};
  // 旧版本事件可能超过当前写入上限，读取侧截断而不是让整条历史不可读。
  if (typeof event.text === 'string') event.text = event.text.slice(0, EVENT_TEXT_MAX_CHARS);
  return agentStoredEventSchema.loose().parse({ ...identity, ...event });
}

function validStoredEvent(row: Record<string, unknown>): AgentStoredEvent[] {
  try { return [parseStoredEvent(row)]; }
  catch (error) {
    if (error instanceof SyntaxError || error instanceof z.ZodError) return [];
    throw error;
  }
}

export class AgentRecords {
  #db: DatabaseSync;
  constructor(db: DatabaseSync) { this.#db = db; }

  create(agent: AgentRecord) {
    const value = agentRecordSchema.parse(agent);
    this.#db.prepare('INSERT INTO agents(id,data) VALUES(?,?)').run(value.id, JSON.stringify(value));
    return value;
  }

  all(): AgentRecord[] {
    return this.#db.prepare('SELECT data FROM agents ORDER BY rowid').all()
      .map(row => parseJsonRow(agentRecordSchema, row));
  }

  get(id: string): AgentRecord {
    const row = this.#db.prepare('SELECT data FROM agents WHERE id=?').get(id);
    if (!row) throw new UserError('找不到该任务会话。', 404);
    return parseJsonRow(agentRecordSchema, row);
  }

  getMany(ids: string[]): Map<string, AgentRecord> {
    const unique = [...new Set(ids)];
    const result = new Map<string, AgentRecord>();
    for (let i = 0; i < unique.length; i += 500) {
      const batch = unique.slice(i, i + 500);
      const placeholders = batch.map(() => '?').join(',');
      const rows = this.#db.prepare(`SELECT data FROM agents WHERE id IN (${placeholders})`).all(...batch);
      for (const row of rows) {
        const record = parseJsonRow(agentRecordSchema, row);
        result.set(record.id, record);
      }
    }
    return result;
  }

  save(agent: AgentRecord) {
    const value = agentRecordSchema.parse({ ...agent, updatedAt: nowIso() });
    const updated = this.#db.prepare('UPDATE agents SET data=? WHERE id=?').run(JSON.stringify(value), value.id);
    if (updated.changes !== 1) throw new UserError('任务会话已经删除。', 409);
    return value;
  }

  delete(id: string) {
    this.transaction(() => {
      this.get(id);
      const running = this.#db.prepare(
        "SELECT 1 FROM agent_turns WHERE agent_id=? AND json_extract(data,'$.status')='running' LIMIT 1",
      ).get(id);
      if (running) throw new UserError('任务仍有未结束的执行，无法删除。', 409);
      this.#db.prepare('DELETE FROM agents WHERE id=?').run(id);
    });
  }

  // Saved material can outlive the latest 500 messages shown in a conversation.
  messageById(id: string) {
    const row = this.#db.prepare('SELECT agent_id AS sessionId,data FROM agent_messages WHERE id=?').get(id);
    if (!row) throw new UserError('原消息已不可用。', 404);
    return { ...parseJsonRow(storedAgentMessageSchema, row), sessionId: z.string().parse(row.sessionId) };
  }

  latestMessage(id: string) {
    const row = this.#db.prepare('SELECT data FROM agent_messages WHERE agent_id=? ORDER BY rowid DESC LIMIT 1').get(id);
    return row ? parseJsonRow(storedAgentMessageSchema, row) : undefined;
  }

  messages(id: string): AgentMessage[] {
    this.get(id);
    return this.#db.prepare('SELECT data FROM agent_messages WHERE agent_id=? ORDER BY rowid DESC LIMIT 500').all(id)
      .map(row => parseJsonRow(storedAgentMessageSchema, row)).reverse();
  }

  latestRun(id: string): AgentTurn | null {
    this.get(id);
    const row = this.#db.prepare('SELECT data FROM agent_turns WHERE agent_id=? ORDER BY rowid DESC LIMIT 1').get(id);
    return row ? parseJsonRow(agentTurnSchema, row) : null;
  }

  latestRuns(ids: string[]): Map<string, AgentTurn> {
    const unique = [...new Set(ids)];
    const result = new Map<string, AgentTurn>();
    for (let i = 0; i < unique.length; i += 500) {
      const batch = unique.slice(i, i + 500);
      const placeholders = batch.map(() => '?').join(',');
      const rows = this.#db.prepare(
        `SELECT data FROM agent_turns
         WHERE rowid IN (SELECT MAX(rowid) FROM agent_turns WHERE agent_id IN (${placeholders}) GROUP BY agent_id)`,
      ).all(...batch);
      for (const row of rows) {
        const turn = parseJsonRow(agentTurnSchema, row);
        result.set(turn.agentId, turn);
      }
    }
    return result;
  }

  runs(id: string): AgentTurn[] {
    this.get(id);
    return this.#db.prepare('SELECT data FROM agent_turns WHERE agent_id=? ORDER BY rowid DESC LIMIT 100').all(id)
      .map(row => parseJsonRow(agentTurnSchema, row));
  }

  turn(id: string, runId: string): AgentTurn | null {
    const row = this.#db.prepare('SELECT data FROM agent_turns WHERE id=? AND agent_id=?').get(runId, id);
    return row ? parseJsonRow(agentTurnSchema, row) : null;
  }

  turnByRequestId(id: string, requestId: string): AgentTurn | null {
    this.get(id);
    const row = this.#db.prepare(
      "SELECT data FROM agent_turns WHERE agent_id=? AND json_extract(data,'$.requestId')=? ORDER BY rowid LIMIT 1",
    ).get(id, requestId);
    return row ? parseJsonRow(agentTurnSchema, row) : null;
  }

  hasUserMessageByRunAfter(id: string, runId: string, text: string, messageBaseline: number): boolean {
    this.get(id);
    return !!this.#db.prepare(
      `SELECT 1 FROM agent_messages WHERE agent_id=?
       AND json_extract(data,'$.role')='user'
       AND json_extract(data,'$.runId')=?
       AND json_extract(data,'$.text')=?
       AND rowid>?
       LIMIT 1`,
    ).get(id, runId, text, messageBaseline);
  }

  hasUserMessageAfter(id: string, text: string, messageBaseline: number): boolean {
    this.get(id);
    return !!this.#db.prepare(
      `SELECT 1 FROM agent_messages WHERE agent_id=?
       AND json_extract(data,'$.role')='user'
       AND json_extract(data,'$.text')=?
       AND rowid>?
       LIMIT 1`,
    ).get(id, text, messageBaseline);
  }

  eventsForRun(id: string, runId: string): AgentStoredEvent[] {
    this.get(id);
    return this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events WHERE agent_id=? AND run_id=? ORDER BY id`).all(id, runId)
      .flatMap(validStoredEvent);
  }

  eventsForRuns(pairs: Array<{ agentId: string; runId: string }>) {
    const incompleteRuns = new Set<string>();
    const result = new Map<string, AgentStoredEvent[]>();
    const uniquePairs: Array<{ agentId: string; runId: string; key: string }> = [];
    for (const pair of pairs) {
      const key = `${pair.agentId}\u0000${pair.runId}`;
      if (result.has(key)) continue;
      result.set(key, []);
      uniquePairs.push({ ...pair, key });
    }
    for (let i = 0; i < uniquePairs.length; i += 200) {
      const batch = uniquePairs.slice(i, i + 200);
      const agentIds = [...new Set(batch.map(item => item.agentId))];
      const runIds = [...new Set(batch.map(item => item.runId))];
      const agentPlaceholders = agentIds.map(() => '?').join(',');
      const runPlaceholders = runIds.map(() => '?').join(',');
      const rows = this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data
        FROM agent_events WHERE agent_id IN (${agentPlaceholders}) AND run_id IN (${runPlaceholders})
        ORDER BY id`).all(...agentIds, ...runIds);
      for (const row of rows) {
        const [event] = validStoredEvent(row);
        if (!event) {
          incompleteRuns.add(String(row.runId));
          continue;
        }
        result.get(`${event.agentId}\u0000${event.runId}`)?.push(event);
      }
    }
    return { eventsByRun: result, incompleteRuns };
  }

  messageCursor(sessionIds: string[]): number {
    const ids = [...new Set(sessionIds)];
    if (!ids.length) return 0;
    const placeholders = ids.map(() => '?').join(',');
    const row = this.#db.prepare(
      `SELECT COALESCE(MAX(rowid),0) AS messageCursor
       FROM agent_messages WHERE agent_id IN (${placeholders})`,
    ).get(...ids);
    return z.number().int().nonnegative().parse(row?.messageCursor);
  }

  runningRuns(): AgentTurn[] {
    return this.#db.prepare("SELECT data FROM agent_turns WHERE json_extract(data,'$.status')='running' ORDER BY rowid")
      .all().map(row => parseJsonRow(agentTurnSchema, row));
  }

  #message(agent: AgentRecord, run: AgentTurn, role: AgentMessage['role'], text: string) {
    const message = agentMessageSchema.parse({
      id: randomUUID(), role, text, at: nowIso(), senderAgentId: run.senderAgentId, runId: run.id,
    });
    this.#db.prepare('INSERT INTO agent_messages VALUES(?,?,?)').run(message.id, agent.id, JSON.stringify(message));
  }

  transaction<T>(action: () => T): T {
    return runTransaction(this.#db, action);
  }

  startTurn(id: string, text: string, senderAgentId: string | null, requestId: string = randomUUID(),
    imageIds?: string[], fileContextIds?: string[]): AgentTurn {
    return this.transaction(() => {
      const agent = this.get(id);
      const existing = this.turnByRequestId(id, requestId);
      if (existing) {
        if (existing.text !== text || existing.senderAgentId !== senderAgentId
          || JSON.stringify(existing.imageIds ?? []) !== JSON.stringify(imageIds ?? [])
          || JSON.stringify(existing.fileContextIds ?? []) !== JSON.stringify(fileContextIds ?? [])) {
          throw new UserError('请求标识已用于另一条消息。', 409);
        }
        return existing;
      }
      if (['running', 'stopping'].includes(agent.status)) throw new UserError('Agent 正在处理上一条消息。', 409);
      const run = agentTurnSchema.parse({
        id: randomUUID(), agentId: id, senderAgentId, requestId, status: 'running', text, result: null, error: null,
        ...(imageIds?.length ? { imageIds: [...imageIds] } : {}),
        ...(fileContextIds?.length ? { fileContextIds: [...fileContextIds] } : {}),
        failure: null, startedAt: nowIso(), finishedAt: null,
      });
      this.#db.prepare('INSERT INTO agent_turns VALUES(?,?,?)').run(run.id, id, JSON.stringify(run));
      this.#message(agent, run, 'user', run.text);
      this.save({ ...agent, status: 'running', lastRunId: run.id, action: '正在处理消息', error: null });
      return run;
    });
  }

  finishTurn(id: string, runId: string, status: Exclude<AgentTurn['status'], 'running'>, text: string | null,
    error: string | null, failure: ModelFailure | null = null) {
    return this.transaction(() => {
      const agent = this.get(id);
      const row = this.#db.prepare('SELECT data FROM agent_turns WHERE id=? AND agent_id=?').get(runId, id);
      if (!row) throw new UserError('找不到该执行轮次。', 404);
      const run = parseJsonRow(agentTurnSchema, row);
      if (run.status !== 'running') return run;
      const updated = agentTurnSchema.parse({
        ...run, status, result: text, error: error?.slice(0, 1000) ?? null, failure,
        finishedAt: nowIso(),
      });
      this.#db.prepare('UPDATE agent_turns SET data=? WHERE id=?').run(JSON.stringify(updated), runId);
      if (status === 'succeeded') {
        this.#message(agent, run, 'assistant', text ?? updated.error ?? '请求已结束。');
      } else {
        if (text) this.#message(agent, run, 'assistant', text);
        this.#message(agent, run, 'system', updated.error ?? '请求已结束。');
      }
      if (agent.lastRunId === runId) this.save({
        ...agent,
        status: ['stopping', 'failed', 'interrupted'].includes(agent.status) ? agent.status : agent.pid ? 'idle' : 'exited',
        action: status === 'succeeded' ? '回复完成' : status === 'cancelled' ? '本次请求已停止' : '请求未完成',
        error: updated.error,
      });
      return updated;
    });
  }

  event(id: string, runId: string | null, event: AgentEvent) {
    this.get(id);
    if (runId) {
      const ownsRun = this.#db.prepare('SELECT 1 FROM agent_turns WHERE id=? AND agent_id=?').get(runId, id);
      if (!ownsRun) throw new UserError('事件执行归属不符。', 409);
    }
    const value = eventSchema.parse({ ...event, text: event.text.slice(0, EVENT_TEXT_MAX_CHARS) });
    this.#db.prepare('INSERT INTO agent_events(agent_id,run_id,at,data) VALUES(?,?,?,?)')
      .run(id, runId, nowIso(), JSON.stringify(value));
  }

  pending(sessionIds?: string[], mode: 'execution' | 'display' = 'execution'): AgentStoredEvent[] {
    const ids = sessionIds ? [...new Set(sessionIds)] : null;
    if (ids && !ids.length) return [];
    const placeholders = ids?.map(() => '?').join(',');
    const rows = this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events
      WHERE ${ids ? `agent_id IN (${placeholders}) AND ` : ''}
      json_valid(data) AND (json_type(data,'$.interaction') IS NOT NULL OR json_type(data,'$.plan') IS NOT NULL
       OR json_type(data,'$.approval') IS NOT NULL)
      ORDER BY id DESC`).all(...(ids ?? []));
    const seen = new Set<string>();
    const pending: AgentStoredEvent[] = [];
    for (const row of rows) {
      const [event] = validStoredEvent(row);
      if (!event) {
        if (mode === 'display') continue;
        throw new UserError('待办记录损坏，无法确认当前授权状态。', 409);
      }
      const subject = event.interaction ?? event.plan ?? event.approval;
      const key = subject && interventionKey(event.agentId, subject);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (event.interaction?.phase === 'requested' || event.plan?.phase === 'proposed'
        || event.approval?.phase === 'requested') pending.push(event);
    }
    return pending.reverse();
  }

  storedEvent(agentId: string, eventId: number): AgentStoredEvent {
    this.get(agentId);
    const row = this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events WHERE agent_id=? AND id=?`).get(agentId, eventId);
    if (!row) throw new UserError('找不到该任务的事件。', 404);
    return parseStoredEvent(row);
  }

  taskDispatchEvents(agentId: string, limit = 1000): AgentStoredEvent[] {
    this.get(agentId);
    return this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events WHERE agent_id=? AND json_valid(data) AND json_extract(data,'$.taskDispatch') IS NOT NULL
      ORDER BY id DESC LIMIT ?`).all(agentId, limit).flatMap(validStoredEvent).reverse();
  }

  dispatchReceipts(agentId: string, dispatchIds: string[]): AgentStoredEvent[] {
    if (!dispatchIds.length) return [];
    return this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data FROM agent_events
      WHERE agent_id=? AND json_valid(data) AND json_extract(data,'$.dispatchReceipt.dispatchId') IN (SELECT value FROM json_each(?))
      ORDER BY id`).all(agentId, JSON.stringify(dispatchIds)).flatMap(validStoredEvent);
  }

  events(sessionIds: string[], after = 0): AgentStoredEvent[] {
    const ids = [...new Set(sessionIds)];
    if (!ids.length) return [];
    const placeholders = ids.map(() => '?').join(',');
    return this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events WHERE agent_id IN (${placeholders}) AND id>? ORDER BY id LIMIT 500`).all(...ids, after)
      .flatMap(validStoredEvent);
  }

  recentEvents(sessionIds: string[], limit = 500): AgentStoredEvent[] {
    const ids = [...new Set(sessionIds)];
    if (!ids.length) return [];
    const placeholders = ids.map(() => '?').join(',');
    return this.#db.prepare(
      `SELECT id,agent_id AS agentId,run_id AS runId,at,data FROM agent_events
       WHERE agent_id IN (${placeholders}) ORDER BY id DESC LIMIT ?`,
    ).all(...ids, limit).flatMap(validStoredEvent).reverse();
  }

  participantHistory(sessionIds: string[]) {
    const ids = [...new Set(sessionIds)];
    if (!ids.length) return { messages: [], events: [], runs: [] };
    const placeholders = ids.map(() => '?').join(',');
    const messages = this.#db.prepare(
      `SELECT agent_id AS sessionId,data FROM agent_messages WHERE agent_id IN (${placeholders}) ORDER BY rowid DESC LIMIT 500`,
    ).all(...ids).map(row => ({
      ...parseJsonRow(storedAgentMessageSchema, row), sessionId: z.string().parse(row.sessionId),
    })).reverse();
    const events = this.recentEvents(ids, 500);
    const runs = this.#db.prepare(
      `SELECT data FROM agent_turns WHERE agent_id IN (${placeholders}) ORDER BY rowid DESC LIMIT 100`,
    ).all(...ids).map(row => parseJsonRow(agentTurnSchema, row));
    return { messages, events, runs };
  }
}
