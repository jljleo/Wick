import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { UserError, eventSchema } from './domain.ts';
import type { AgentEvent } from './domain.ts';
import { agentRecordSchema, agentTurnSchema, agentMessageSchema, agentStoredEventSchema } from '../core/agent-contract.ts';
import type { AgentRecord, AgentTurn, AgentMessage, AgentStoredEvent } from '../core/agent-contract.ts';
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

const now = () => new Date().toISOString();
function parse<T>(schema: z.ZodType<T>, row: { data?: unknown } | undefined): T {
  return schema.parse(JSON.parse(z.string().parse(row?.data)));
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
      .map(row => parse(agentRecordSchema, row));
  }

  get(id: string): AgentRecord {
    const row = this.#db.prepare('SELECT data FROM agents WHERE id=?').get(id);
    if (!row) throw new UserError('找不到该任务会话。', 404);
    return parse(agentRecordSchema, row);
  }

  save(agent: AgentRecord) {
    const value = agentRecordSchema.parse({ ...agent, updatedAt: now() });
    const updated = this.#db.prepare('UPDATE agents SET data=? WHERE id=?').run(JSON.stringify(value), value.id);
    if (updated.changes !== 1) throw new UserError('任务会话已经删除。', 409);
    return value;
  }

  delete(id: string) {
    this.#transaction(() => {
      this.get(id);
      const running = this.#db.prepare(
        "SELECT 1 FROM agent_turns WHERE agent_id=? AND json_extract(data,'$.status')='running' LIMIT 1",
      ).get(id);
      if (running) throw new UserError('任务仍有未结束的执行，无法删除。', 409);
      this.#db.prepare('DELETE FROM agents WHERE id=?').run(id);
    });
  }

  messages(id: string): AgentMessage[] {
    this.get(id);
    return this.#db.prepare('SELECT data FROM agent_messages WHERE agent_id=? ORDER BY rowid DESC LIMIT 500').all(id)
      .map(row => parse(agentMessageSchema, row)).reverse();
  }

  latestRun(id: string): AgentTurn | null {
    this.get(id);
    const row = this.#db.prepare('SELECT data FROM agent_turns WHERE agent_id=? ORDER BY rowid DESC LIMIT 1').get(id);
    return row ? parse(agentTurnSchema, row) : null;
  }

  runs(id: string): AgentTurn[] {
    this.get(id);
    return this.#db.prepare('SELECT data FROM agent_turns WHERE agent_id=? ORDER BY rowid DESC LIMIT 100').all(id)
      .map(row => parse(agentTurnSchema, row));
  }

  turnByRequestId(id: string, requestId: string): AgentTurn | null {
    this.get(id);
    const row = this.#db.prepare(
      "SELECT data FROM agent_turns WHERE agent_id=? AND json_extract(data,'$.requestId')=? ORDER BY rowid LIMIT 1",
    ).get(id, requestId);
    return row ? parse(agentTurnSchema, row) : null;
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
      .map(row => {
        const { data, ...identity } = row;
        return agentStoredEventSchema.parse({ ...identity, ...JSON.parse(z.string().parse(data)) });
      });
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
      .all().map(row => parse(agentTurnSchema, row));
  }

  #message(agent: AgentRecord, run: AgentTurn, role: AgentMessage['role'], text: string) {
    const message = agentMessageSchema.parse({
      id: randomUUID(), role, text, at: now(), senderAgentId: run.senderAgentId, runId: run.id,
    });
    this.#db.prepare('INSERT INTO agent_messages VALUES(?,?,?)').run(message.id, agent.id, JSON.stringify(message));
  }

  #transaction<T>(action: () => T): T {
    if (this.#db.isTransaction) return action();
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const value = action();
      this.#db.exec('COMMIT');
      return value;
    } catch (error) {
      this.#db.exec('ROLLBACK');
      throw error;
    }
  }

  startTurn(id: string, text: string, senderAgentId: string | null, requestId: string = randomUUID()): AgentTurn {
    return this.#transaction(() => {
      const agent = this.get(id);
      const existing = this.turnByRequestId(id, requestId);
      if (existing) {
        if (existing.text !== text || existing.senderAgentId !== senderAgentId) {
          throw new UserError('请求标识已用于另一条消息。', 409);
        }
        return existing;
      }
      if (['running', 'stopping'].includes(agent.status)) throw new UserError('Agent 正在处理上一条消息。', 409);
      const run = agentTurnSchema.parse({
        id: randomUUID(), agentId: id, senderAgentId, requestId, status: 'running', text, result: null, error: null,
        failure: null, startedAt: now(), finishedAt: null,
      });
      this.#db.prepare('INSERT INTO agent_turns VALUES(?,?,?)').run(run.id, id, JSON.stringify(run));
      this.#message(agent, run, 'user', run.text);
      this.save({ ...agent, status: 'running', lastRunId: run.id, action: '正在处理消息', error: null });
      return run;
    });
  }

  finishTurn(id: string, runId: string, status: Exclude<AgentTurn['status'], 'running'>, text: string | null,
    error: string | null, failure: ModelFailure | null = null) {
    return this.#transaction(() => {
      const agent = this.get(id);
      const run = parse(agentTurnSchema, this.#db.prepare('SELECT data FROM agent_turns WHERE id=? AND agent_id=?').get(runId, id));
      if (run.status !== 'running') return run;
      const updated = agentTurnSchema.parse({
        ...run, status, result: text, error: error?.slice(0, 1000) ?? null, failure,
        finishedAt: now(),
      });
      this.#db.prepare('UPDATE agent_turns SET data=? WHERE id=?').run(JSON.stringify(updated), runId);
      this.#message(agent, run, status === 'succeeded' ? 'assistant' : 'system', text ?? updated.error ?? '请求已结束。');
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
    const value = eventSchema.parse({ ...event, text: event.text.slice(0, 16000) });
    if (value.browser && value.browser.workerId !== id) {
      throw new UserError('浏览器事件的 Worker 身份不符。', 409);
    }
    this.#db.prepare('INSERT INTO agent_events(agent_id,run_id,at,data) VALUES(?,?,?,?)')
      .run(id, runId, now(), JSON.stringify(value));
  }

  pending(sessionIds?: string[]): AgentStoredEvent[] {
    const ids = sessionIds ? [...new Set(sessionIds)] : null;
    if (ids && !ids.length) return [];
    const placeholders = ids?.map(() => '?').join(',');
    const rows = this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events
      WHERE ${ids ? `agent_id IN (${placeholders}) AND ` : ''}
      (json_type(data,'$.interaction') IS NOT NULL OR json_type(data,'$.plan') IS NOT NULL)
      ORDER BY id DESC`).all(...(ids ?? []));
    const seen = new Set<string>();
    const pending: AgentStoredEvent[] = [];
    for (const row of rows) {
      const { data, ...identity } = row;
      const event = agentStoredEventSchema.parse({ ...identity, ...JSON.parse(z.string().parse(data)) });
      const key = event.interaction
        ? `request:${event.agentId}:${event.interaction.requestId}`
        : event.plan ? `plan:${event.agentId}:${event.plan.planId}:${event.plan.revision}` : null;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (event.interaction?.phase === 'requested' || event.plan?.phase === 'proposed') pending.push(event);
    }
    return pending.reverse();
  }

  storedEvent(agentId: string, eventId: number): AgentStoredEvent {
    this.get(agentId);
    const row = this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events WHERE agent_id=? AND id=?`).get(agentId, eventId);
    if (!row) throw new UserError('找不到该任务的浏览器事件。', 404);
    const { data, ...identity } = row;
    return agentStoredEventSchema.parse({ ...identity, ...JSON.parse(z.string().parse(data)) });
  }

  events(sessionIds: string[], after = 0): AgentStoredEvent[] {
    const ids = [...new Set(sessionIds)];
    if (!ids.length) return [];
    const placeholders = ids.map(() => '?').join(',');
    return this.#db.prepare(`SELECT id,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events WHERE agent_id IN (${placeholders}) AND id>? ORDER BY id LIMIT 500`).all(...ids, after)
      .map(row => {
        const { data, ...identity } = row;
        return agentStoredEventSchema.parse({ ...identity, ...JSON.parse(z.string().parse(data)) });
      });
  }

  participantHistory(sessionIds: string[]) {
    const ids = [...new Set(sessionIds)];
    if (!ids.length) return { messages: [], events: [], runs: [] };
    const placeholders = ids.map(() => '?').join(',');
    const messages = this.#db.prepare(
      `SELECT agent_id AS sessionId,data FROM agent_messages WHERE agent_id IN (${placeholders}) ORDER BY rowid DESC LIMIT 500`,
    ).all(...ids).map(row => ({
      ...parse(agentMessageSchema, row), sessionId: z.string().parse(row.sessionId),
    })).reverse();
    const events = this.#db.prepare(
      `SELECT id,agent_id AS agentId,run_id AS runId,at,data FROM agent_events
       WHERE agent_id IN (${placeholders}) ORDER BY id DESC LIMIT 500`,
    ).all(...ids).map(row => {
      const { data, ...identity } = row;
      return agentStoredEventSchema.parse({ ...identity, ...JSON.parse(z.string().parse(data)) });
    }).reverse();
    const runs = this.#db.prepare(
      `SELECT data FROM agent_turns WHERE agent_id IN (${placeholders}) ORDER BY rowid DESC LIMIT 100`,
    ).all(...ids).map(row => parse(agentTurnSchema, row));
    return { messages, events, runs };
  }
}
