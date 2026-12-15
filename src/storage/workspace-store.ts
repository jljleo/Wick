import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { UserError } from './domain.ts';
import { newAgent } from './agent-contract.ts';
import type { AgentRecords } from './agent-store.ts';
import type { PiModelSelection } from '../pi/pi-contract.ts';
import {
  TASK_AGENT_INSTRUCTIONS, TASK_AGENT_TOOL_IDS, TASK_SKILL_IDS,
  HOME_AGENT_INSTRUCTIONS, HOME_AGENT_TOOL_IDS, WICK_AGENT_NAME,
  taskRecordSchema, taskParticipantSchema, usageEntrySchema, usageFilterSchema, usageOwnerSnapshotSchema,
  usageTotalsSchema,
} from './workspace-contract.ts';
import { nowIso, parseJsonRow, runTransaction } from './db-helpers.ts';
import type {
  TaskRecord, TaskParticipant, UsageEntry, UsageFilter, UsageOwnerSnapshot, UsageSummary, UsageTotals,
} from './workspace-contract.ts';
export type { UsageOwnerSnapshot } from './workspace-contract.ts';

const emptyTotals = (): UsageTotals => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 });
function addTotals(target: UsageTotals, entry: UsageTotals) {
  target.input += entry.input; target.output += entry.output; target.cacheRead += entry.cacheRead;
  target.cacheWrite += entry.cacheWrite; target.totalTokens += entry.totalTokens;
}

export const WORKSPACE_SCHEMA = `
CREATE TABLE IF NOT EXISTS workspace_tasks(id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS task_participants(task_id TEXT NOT NULL, session_id TEXT UNIQUE NOT NULL,
  data TEXT NOT NULL, PRIMARY KEY(task_id,session_id),
  FOREIGN KEY(task_id) REFERENCES workspace_tasks(id) ON DELETE CASCADE,
  FOREIGN KEY(session_id) REFERENCES agents(id) ON DELETE CASCADE);
CREATE INDEX IF NOT EXISTS task_participants_task ON task_participants(task_id);
CREATE TABLE IF NOT EXISTS usage_records(session_id TEXT NOT NULL, entry_id TEXT NOT NULL,
  task_id TEXT NOT NULL, task_title TEXT NOT NULL, agent_name TEXT NOT NULL, run_id TEXT,
  at TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL, data TEXT NOT NULL,
  PRIMARY KEY(session_id,entry_id));
CREATE INDEX IF NOT EXISTS usage_records_task ON usage_records(task_id);
CREATE INDEX IF NOT EXISTS usage_records_time ON usage_records(at);
`;

export class WorkspaceRecords {
  #db: DatabaseSync;
  #agents: AgentRecords;
  constructor(db: DatabaseSync, agents: AgentRecords) { this.#db = db; this.#agents = agents; }

  tasks(): TaskRecord[] {
    return this.#db.prepare('SELECT data FROM workspace_tasks ORDER BY rowid').all()
      .map(row => parseJsonRow(taskRecordSchema, row));
  }

  transaction<T>(action: () => T): T { return runTransaction(this.#db, action); }

  task(id: string): TaskRecord {
    const row = this.#db.prepare('SELECT data FROM workspace_tasks WHERE id=?').get(id);
    if (!row) throw new UserError('找不到该任务。', 404);
    return parseJsonRow(taskRecordSchema, row);
  }

  participants(taskId: string): TaskParticipant[] {
    this.task(taskId);
    return this.#db.prepare('SELECT data FROM task_participants WHERE task_id=? ORDER BY rowid').all(taskId)
      .map(row => parseJsonRow(taskParticipantSchema, row));
  }

  participantsForTasks(taskIds: string[]): Map<string, TaskParticipant[]> {
    const unique = [...new Set(taskIds)];
    const grouped = new Map<string, TaskParticipant[]>(unique.map(id => [id, []]));
    for (let i = 0; i < unique.length; i += 500) {
      const batch = unique.slice(i, i + 500);
      const placeholders = batch.map(() => '?').join(',');
      const rows = this.#db.prepare(
        `SELECT task_id, data FROM task_participants WHERE task_id IN (${placeholders}) ORDER BY rowid`,
      ).all(...batch);
      for (const row of rows) {
        const participant = parseJsonRow(taskParticipantSchema, row);
        grouped.get(String(row.task_id))?.push(participant);
      }
    }
    return grouped;
  }

  participant(taskId: string, sessionId: string): TaskParticipant {
    const result = this.forSession(sessionId);
    if (!result || result.taskId !== taskId) throw new UserError('找不到该任务中的参与会话。', 404);
    return result;
  }

  forSession(sessionId: string): TaskParticipant | null {
    const row = this.#db.prepare('SELECT data FROM task_participants WHERE session_id=?').get(sessionId);
    return row ? parseJsonRow(taskParticipantSchema, row) : null;
  }

  createTask(input: { title: string; model: PiModelSelection; home?: boolean; skillIds?: string[] }): { task: TaskRecord; session: ReturnType<typeof newAgent> } {
    if (input.home === true && this.home()) throw new UserError('专属对话已经存在。', 409);
    return runTransaction(this.#db, () => {
      const home = input.home === true;
      const session = this.#agents.create(newAgent({
        title: input.title, model: input.model,
        instructions: home ? HOME_AGENT_INSTRUCTIONS : TASK_AGENT_INSTRUCTIONS,
      }));
      const task = taskRecordSchema.parse({
        id: randomUUID(), title: input.title, primarySessionId: session.id, paused: false, archivedAt: null,
        browserOutcomeReviewedRunId: null, home,
        createdAt: session.createdAt, updatedAt: session.updatedAt,
      });
      const participant = taskParticipantSchema.parse({
        taskId: task.id, sessionId: session.id,
        agent: {
          name: WICK_AGENT_NAME,
          instructions: home ? HOME_AGENT_INSTRUCTIONS : TASK_AGENT_INSTRUCTIONS,
          model: input.model,
          toolIds: home ? HOME_AGENT_TOOL_IDS : TASK_AGENT_TOOL_IDS,
          skillIds: home ? [] : (input.skillIds ?? TASK_SKILL_IDS),
        },
      });
      this.#db.prepare('INSERT INTO workspace_tasks VALUES(?,?)').run(task.id, JSON.stringify(task));
      this.#db.prepare('INSERT INTO task_participants VALUES(?,?,?)')
        .run(task.id, session.id, JSON.stringify(participant));
      return { task, session };
    });
  }

  home(): TaskRecord | null {
    return this.tasks().find(task => task.home) ?? null;
  }

  workTasks(): TaskRecord[] {
    return this.tasks().filter(task => !task.home);
  }

  markHome(taskId: string): TaskRecord {
    return runTransaction(this.#db, () => {
      const task = this.task(taskId);
      const current = this.home();
      if (current && current.id !== taskId) throw new UserError('专属对话已经存在。', 409);
      const next = taskRecordSchema.parse({ ...task, home: true, updatedAt: nowIso() });
      this.#db.prepare('UPDATE workspace_tasks SET data=? WHERE id=?').run(JSON.stringify(next), taskId);
      return next;
    });
  }

  updateTask(taskId: string, patch: {
    title?: string; paused?: boolean; archivedAt?: string | null; browserOutcomeReviewedRunId?: string | null;
  }): TaskRecord {
    const task = this.task(taskId);
    const next = taskRecordSchema.parse({ ...task, ...patch, updatedAt: nowIso() });
    this.#db.prepare('UPDATE workspace_tasks SET data=? WHERE id=?').run(JSON.stringify(next), taskId);
    return next;
  }

  setPaused(taskId: string, paused: boolean): TaskRecord {
    return this.updateTask(taskId, { paused });
  }

  updateParticipantModel(taskId: string, sessionId: string, model: PiModelSelection): void {
    runTransaction(this.#db, () => {
      const participant = this.participant(taskId, sessionId);
      const next = taskParticipantSchema.parse({
        ...participant,
        agent: { ...participant.agent, model },
      });
      this.#db.prepare('UPDATE task_participants SET data=? WHERE task_id=? AND session_id=?')
        .run(JSON.stringify(next), taskId, sessionId);
      this.#agents.save({ ...this.#agents.get(sessionId), model });
    });
  }

  deleteTask(taskId: string): void {
    runTransaction(this.#db, () => {
      this.task(taskId);
      const participants = this.participants(taskId);
      for (const participant of participants) this.#agents.delete(participant.sessionId);
      this.#db.prepare('DELETE FROM workspace_tasks WHERE id=?').run(taskId);
    });
  }

  hasUsage(sessionId: string): boolean {
    return this.#db.prepare('SELECT 1 FROM usage_records WHERE session_id=? LIMIT 1').get(sessionId) !== undefined;
  }

  recordUsage(sessionId: string, runId: string | null, entry: UsageEntry, owner?: UsageOwnerSnapshot): void {
    const value = usageEntrySchema.parse(entry);
    let resolvedOwner: UsageOwnerSnapshot;
    if (owner !== undefined) {
      resolvedOwner = usageOwnerSnapshotSchema.parse(owner);
    } else {
      const participant = this.forSession(sessionId);
      if (!participant) throw new UserError('找不到用量对应的任务会话。', 404);
      const task = this.task(participant.taskId);
      resolvedOwner = { taskId: task.id, taskTitle: task.title, agentName: participant.agent.name };
    }
    if (runId && !this.#db.prepare('SELECT 1 FROM agent_turns WHERE id=? AND agent_id=?').get(runId, sessionId)) {
      throw new UserError('用量执行归属不符。', 409);
    }
    this.#db.prepare('INSERT OR IGNORE INTO usage_records VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      sessionId, value.entryId, resolvedOwner.taskId, resolvedOwner.taskTitle, resolvedOwner.agentName, runId,
      new Date(value.timestamp).toISOString(), value.provider, value.model, JSON.stringify(value),
    );
  }

  /**
   * Background cognition has no task session row; it still bills the shared usage ledger under a
   * dedicated, visibly synthetic owner so data/pi/* and task accounting stay untouched.
   */
  recordCognitiveUsage(entry: UsageEntry): void {
    const value = usageEntrySchema.parse(entry);
    this.#db.prepare('INSERT OR IGNORE INTO usage_records VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      'cognition:dreamer', value.entryId, 'cognition:dreamer', 'Wick 认知整理', 'Dreamer', null,
      new Date(value.timestamp).toISOString(), value.provider, value.model, JSON.stringify(value),
    );
  }

  /**
   * Proactivity gate calls bill the same ledger under their own synthetic owner. `byTask.available`
   * is false because the synthetic task id has no `workspace_tasks` row (LEFT JOIN semantics).
   */
  recordProactiveUsage(entry: UsageEntry): void {
    const value = usageEntrySchema.parse(entry);
    this.#db.prepare('INSERT OR IGNORE INTO usage_records VALUES(?,?,?,?,?,?,?,?,?,?)').run(
      'proactivity:gate', value.entryId, 'proactivity:gate', 'Wick 主动提醒', 'Proactivity', null,
      new Date(value.timestamp).toISOString(), value.provider, value.model, JSON.stringify(value),
    );
  }

  usage(filter: UsageFilter = {}): UsageSummary {
    const parsed = usageFilterSchema.parse(filter), where: string[] = [], args: string[] = [];
    for (const [key, column] of [['taskId', 'task_id'], ['provider', 'provider'], ['model', 'model']] as const) {
      if (parsed[key] !== undefined) { where.push(`u.${column}=?`); args.push(parsed[key]); }
    }
    if (parsed.from) { where.push('u.at>=?'); args.push(new Date(parsed.from).toISOString()); }
    if (parsed.to) { where.push('u.at<?'); args.push(new Date(parsed.to).toISOString()); }
    const rows = this.#db.prepare(`SELECT u.*, t.id AS available, t.data AS task_data FROM usage_records u
      LEFT JOIN workspace_tasks t ON t.id=u.task_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.at,u.rowid`).all(...args);
    const summary: UsageSummary = {
      totals: emptyTotals(), entries: rows.length, byDay: [], byTask: [], byAgent: [], byModel: [],
    };
    const localDay = parsed.timeZone ? new Intl.DateTimeFormat('en-US', {
      timeZone: parsed.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }) : null;
    // Rows arrive in timestamp order: Map lookups keep grouping linear instead of a scan per row.
    const byDay = new Map<string, UsageSummary['byDay'][number]>();
    const byTask = new Map<string, UsageSummary['byTask'][number]>();
    const byAgent = new Map<string, UsageSummary['byAgent'][number]>();
    const byModel = new Map<string, UsageSummary['byModel'][number]>();
    const group = <T>(map: Map<string, T>, key: string, create: () => T) => {
      let item = map.get(key);
      if (!item) { item = create(); map.set(key, item); }
      return item;
    };
    for (const row of rows) {
      const entry = parseJsonRow(usageEntrySchema, row);
      addTotals(summary.totals, entry);
      const date = localDay ? (() => {
        const parts = Object.fromEntries(localDay.formatToParts(new Date(entry.timestamp)).map(part => [part.type, part.value]));
        return `${parts.year}-${parts.month}-${parts.day}`;
      })() : entry.timestamp.slice(0, 10);
      addTotals(group(byDay, date, () => ({ date, totals: emptyTotals() })).totals, entry);
      const taskId = z.string().parse(row.task_id), sessionId = z.string().parse(row.session_id);
      addTotals(group(byTask, taskId, () => {
        const available = row.available !== null;
        let title = z.string().parse(row.task_title);
        if (available && typeof row.task_data === 'string') {
          try {
            const live = taskRecordSchema.safeParse(JSON.parse(row.task_data));
            if (live.success) title = live.data.title;
          } catch { /* 退回插入时的快照标题 */ }
        }
        return { taskId, title, available, totals: emptyTotals() };
      }).totals, entry);
      addTotals(group(byAgent, sessionId, () => ({
        sessionId, name: z.string().parse(row.agent_name), totals: emptyTotals(),
      })).totals, entry);
      addTotals(group(byModel, `${entry.provider}\u0000${entry.model}`, () => ({
        provider: entry.provider, model: entry.model, totals: emptyTotals(),
      })).totals, entry);
    }
    return { ...summary, byDay: [...byDay.values()], byTask: [...byTask.values()],
      byAgent: [...byAgent.values()], byModel: [...byModel.values()] };
  }

  /** Task totals for a whole workspace projection in one aggregate query. */
  taskUsageAll(): Map<string, UsageTotals> {
    const rows = this.#db.prepare(`SELECT task_id, COUNT(*) AS entries,
      SUM(json_extract(data,'$.input')) AS input, SUM(json_extract(data,'$.output')) AS output,
      SUM(json_extract(data,'$.cacheRead')) AS cacheRead, SUM(json_extract(data,'$.cacheWrite')) AS cacheWrite,
      SUM(json_extract(data,'$.totalTokens')) AS totalTokens
      FROM usage_records GROUP BY task_id`).all() as Array<Record<string, number>>;
    return new Map(rows.filter(row => Number(row.entries)).map(row => [String(row.task_id), usageTotalsSchema.parse({
      input: row.input, output: row.output, cacheRead: row.cacheRead,
      cacheWrite: row.cacheWrite, totalTokens: row.totalTokens,
    })]));
  }

  taskUsage(taskId: string): UsageTotals | null {
    const row = this.#db.prepare(`SELECT COUNT(*) AS entries,
      SUM(json_extract(data,'$.input')) AS input, SUM(json_extract(data,'$.output')) AS output,
      SUM(json_extract(data,'$.cacheRead')) AS cacheRead, SUM(json_extract(data,'$.cacheWrite')) AS cacheWrite,
      SUM(json_extract(data,'$.totalTokens')) AS totalTokens
      FROM usage_records WHERE task_id=?`).get(taskId) as Record<string, number> | undefined;
    if (!row || !Number(row.entries)) return null;
    return usageTotalsSchema.parse({ input: row.input, output: row.output, cacheRead: row.cacheRead,
      cacheWrite: row.cacheWrite, totalTokens: row.totalTokens });
  }
}
