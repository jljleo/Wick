import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { UserError, eventSchema } from './domain.ts';
import type { AgentEvent, ProjectId } from './domain.ts';
import { agentRecordSchema, agentTurnSchema, agentMessageSchema, agentStoredEventSchema } from './agent-contract.ts';
import type { AgentRecord, AgentTurn, AgentMessage, AgentStoredEvent } from './agent-contract.ts';

export const AGENT_SCHEMA = `
CREATE TABLE IF NOT EXISTS agents(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, data TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE INDEX IF NOT EXISTS agents_project ON agents(project_id);
CREATE TABLE IF NOT EXISTS agent_messages(id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, data TEXT NOT NULL,
  FOREIGN KEY(agent_id) REFERENCES agents(id));
CREATE INDEX IF NOT EXISTS agent_messages_agent ON agent_messages(agent_id);
CREATE TABLE IF NOT EXISTS agent_turns(id TEXT PRIMARY KEY, agent_id TEXT NOT NULL, data TEXT NOT NULL,
  FOREIGN KEY(agent_id) REFERENCES agents(id));
CREATE INDEX IF NOT EXISTS agent_turns_agent ON agent_turns(agent_id);
CREATE TABLE IF NOT EXISTS agent_events(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL,
  agent_id TEXT NOT NULL, run_id TEXT, at TEXT NOT NULL, data TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id), FOREIGN KEY(agent_id) REFERENCES agents(id));
CREATE INDEX IF NOT EXISTS agent_events_project ON agent_events(project_id,id);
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
    this.#db.prepare('INSERT INTO agents(id,project_id,data) VALUES(?,?,?)').run(value.id, value.projectId, JSON.stringify(value));
    return value;
  }
  list(project: ProjectId): AgentRecord[] {
    return this.#db.prepare('SELECT data FROM agents WHERE project_id=? ORDER BY rowid').all(project).map(row => parse(agentRecordSchema, row));
  }
  all(): AgentRecord[] { return this.#db.prepare('SELECT data FROM agents ORDER BY rowid').all().map(row => parse(agentRecordSchema, row)); }
  get(project: ProjectId, id: string): AgentRecord {
    const row = this.#db.prepare('SELECT data FROM agents WHERE id=? AND project_id=?').get(id, project);
    if (!row) throw new UserError('找不到该项目中的 Agent。', 404);
    return parse(agentRecordSchema, row);
  }
  save(agent: AgentRecord) {
    const value = agentRecordSchema.parse({ ...agent, updatedAt: now() });
    const updated = this.#db.prepare('UPDATE agents SET data=? WHERE id=? AND project_id=?').run(JSON.stringify(value), value.id, value.projectId);
    if (updated.changes !== 1) throw new UserError('Agent 归属不符或已经删除。', 409);
    return value;
  }
  delete(project: ProjectId, id: string) {
    return this.#transaction(() => {
      this.get(project, id);
      const running = this.#db.prepare("SELECT 1 FROM agent_turns WHERE agent_id=? AND json_extract(data,'$.status')='running' LIMIT 1").get(id);
      if (running) throw new UserError('任务仍有未结束的执行，无法删除。', 409);
      this.#db.prepare('DELETE FROM agent_events WHERE project_id=? AND agent_id=?').run(project, id);
      this.#db.prepare('DELETE FROM agent_messages WHERE agent_id=?').run(id);
      this.#db.prepare('DELETE FROM agent_turns WHERE agent_id=?').run(id);
      this.#db.prepare('DELETE FROM agents WHERE id=? AND project_id=?').run(id, project);
    });
  }
  messages(project: ProjectId, id: string): AgentMessage[] {
    this.get(project, id);
    return this.#db.prepare('SELECT data FROM agent_messages WHERE agent_id=? ORDER BY rowid DESC LIMIT 500').all(id)
      .map(row => parse(agentMessageSchema, row)).reverse();
  }
  conversation(project: ProjectId): Array<AgentMessage & { agentId: string }> {
    return this.#db.prepare(`SELECT agent_id AS agentId,data FROM agent_messages
      WHERE agent_id IN (SELECT id FROM agents WHERE project_id=?) ORDER BY rowid DESC LIMIT 500`).all(project)
      .map(row => ({ ...parse(agentMessageSchema, row), agentId: z.string().parse(row.agentId) })).reverse();
  }
  latestRun(project: ProjectId, id: string): AgentTurn | null {
    this.get(project, id);
    const row = this.#db.prepare('SELECT data FROM agent_turns WHERE agent_id=? ORDER BY rowid DESC LIMIT 1').get(id);
    return row ? parse(agentTurnSchema, row) : null;
  }
  runs(project: ProjectId, id: string): AgentTurn[] {
    this.get(project, id);
    return this.#db.prepare('SELECT data FROM agent_turns WHERE agent_id=? ORDER BY rowid DESC LIMIT 100').all(id)
      .map(row => parse(agentTurnSchema, row));
  }
  #message(agent: AgentRecord, run: AgentTurn, role: AgentMessage['role'], text: string) {
    const message = agentMessageSchema.parse({ id: randomUUID(), role, text, at: now(), senderAgentId: run.senderAgentId, runId: run.id });
    this.#db.prepare('INSERT INTO agent_messages VALUES(?,?,?)').run(message.id, agent.id, JSON.stringify(message));
  }
  #transaction<T>(action: () => T): T {
    if (this.#db.isTransaction) return action();
    this.#db.exec('BEGIN IMMEDIATE');
    try { const value = action(); this.#db.exec('COMMIT'); return value; }
    catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }
  startTurn(project: ProjectId, id: string, text: string, senderAgentId: string | null): AgentTurn {
    return this.#transaction(() => {
      const agent = this.get(project, id);
      if (['running', 'stopping'].includes(agent.status)) throw new UserError('Agent 正在处理上一条消息。', 409);
      const run = agentTurnSchema.parse({ id: randomUUID(), agentId: id, projectId: project, senderAgentId,
        status: 'running', text, result: null, error: null, startedAt: now(), finishedAt: null });
      this.#db.prepare('INSERT INTO agent_turns VALUES(?,?,?)').run(run.id, id, JSON.stringify(run));
      this.#message(agent, run, 'user', run.text);
      this.save({ ...agent, status: 'running', lastRunId: run.id, action: '正在处理消息', error: null });
      return run;
    });
  }
  finishTurn(project: ProjectId, id: string, runId: string, status: Exclude<AgentTurn['status'], 'running'>, text: string | null, error: string | null) {
    return this.#transaction(() => {
      const agent = this.get(project, id);
      const run = parse(agentTurnSchema, this.#db.prepare('SELECT data FROM agent_turns WHERE id=? AND agent_id=?').get(runId, id));
      if (run.status !== 'running') return run;
      const updated = agentTurnSchema.parse({ ...run, status, result: text, error: error?.slice(0, 1000) ?? null, finishedAt: now() });
      this.#db.prepare('UPDATE agent_turns SET data=? WHERE id=?').run(JSON.stringify(updated), runId);
      this.#message(agent, run, status === 'succeeded' ? 'assistant' : 'system', text ?? updated.error ?? '请求已结束。');
      if (agent.lastRunId === runId) this.save({ ...agent, status: ['stopping','failed','interrupted'].includes(agent.status) ? agent.status : agent.pid ? 'idle' : 'exited',
        action: status === 'succeeded' ? '回复完成' : status === 'cancelled' ? '本次请求已停止' : '请求未完成', error: updated.error });
      return updated;
    });
  }
  event(project: ProjectId, id: string, runId: string | null, event: AgentEvent) {
    this.get(project, id);
    const value = eventSchema.parse({ ...event, text: event.text.slice(0, 16000) });
    this.#db.prepare('INSERT INTO agent_events(project_id,agent_id,run_id,at,data) VALUES(?,?,?,?,?)').run(project, id, runId, now(), JSON.stringify(value));
  }
  pending(project: ProjectId): AgentStoredEvent[] {
    const rows = this.#db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events WHERE project_id=?
      AND (json_type(data,'$.interaction') IS NOT NULL OR json_type(data,'$.plan') IS NOT NULL)
      ORDER BY id DESC`).all(project);
    const seen = new Set<string>(); const pending: AgentStoredEvent[] = [];
    for (const row of rows) {
      const { data, ...identity } = row;
      const event = agentStoredEventSchema.parse({ ...identity, ...JSON.parse(z.string().parse(data)) });
      const key = event.interaction ? `request:${event.agentId}:${event.interaction.requestId}`
        : event.plan ? `plan:${event.agentId}:${event.plan.planId}:${event.plan.revision}` : null;
      if (!key || seen.has(key)) continue;
      seen.add(key);
      if (event.interaction?.phase === 'requested' || event.plan?.phase === 'proposed') pending.push(event);
    }
    return pending.reverse();
  }
  storedEvent(project: ProjectId, agentId: string, eventId: number): AgentStoredEvent {
    const row = this.#db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,run_id AS runId,at,data
      FROM agent_events WHERE project_id=? AND agent_id=? AND id=?`).get(project, agentId, eventId);
    if (!row) throw new UserError('找不到该任务的浏览器事件。', 404);
    const { data, ...identity } = row;
    return agentStoredEventSchema.parse({ ...identity, ...JSON.parse(z.string().parse(data)) });
  }
  events(project: ProjectId, after = 0): AgentStoredEvent[] {
    return this.#db.prepare('SELECT id,project_id AS projectId,agent_id AS agentId,run_id AS runId,at,data FROM agent_events WHERE project_id=? AND id>? ORDER BY id LIMIT 500')
      .all(project, after).map(row => {
        const { data, ...identity } = row;
        return agentStoredEventSchema.parse({ ...identity, ...JSON.parse(z.string().parse(data)) });
      });
  }
  participantHistory(sessionIds: string[]) {
    if (!sessionIds.length) return { messages: [], events: [], runs: [] };
    const ids = sessionIds.map(() => '?').join(',');
    const messages = this.#db.prepare(`SELECT agent_id AS sessionId,data FROM agent_messages WHERE agent_id IN (${ids}) ORDER BY rowid DESC LIMIT 500`)
      .all(...sessionIds).map(row => ({ ...parse(agentMessageSchema, row), sessionId: z.string().parse(row.sessionId) })).reverse();
    const events = this.#db.prepare(`SELECT id,project_id AS projectId,agent_id AS agentId,run_id AS runId,at,data FROM agent_events WHERE agent_id IN (${ids}) ORDER BY id DESC LIMIT 500`)
      .all(...sessionIds).map(row => { const { data, ...identity } = row;
        return agentStoredEventSchema.parse({ ...identity, ...JSON.parse(z.string().parse(data)) }); }).reverse();
    const runs = this.#db.prepare(`SELECT data FROM agent_turns WHERE agent_id IN (${ids}) ORDER BY rowid DESC LIMIT 100`)
      .all(...sessionIds).map(row => parse(agentTurnSchema, row));
    return { messages, events, runs };
  }
  deleteProject(project: ProjectId) {
    this.#db.prepare('DELETE FROM agent_events WHERE project_id=?').run(project);
    this.#db.prepare('DELETE FROM agent_messages WHERE agent_id IN (SELECT id FROM agents WHERE project_id=?)').run(project);
    this.#db.prepare('DELETE FROM agent_turns WHERE agent_id IN (SELECT id FROM agents WHERE project_id=?)').run(project);
    this.#db.prepare('DELETE FROM agents WHERE project_id=?').run(project);
  }
}
