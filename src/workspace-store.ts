import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';
import { UserError } from './domain.ts';
import type { ProjectId } from './domain.ts';
import { newAgent } from './agent-contract.ts';
import type { AgentRecord } from './agent-contract.ts';
import type { AgentRecords } from './agent-store.ts';
import type { PiModelSelection } from './pi-contract.ts';
import { BUILTIN_AGENTS, agentDefinitionInputSchema, agentDefinitionSchema, taskRecordSchema,
  taskParticipantSchema, usageEntrySchema, usageFilterSchema } from './workspace-contract.ts';
import type { AgentDefinition, AgentDefinitionInput, TaskRecord, TaskParticipant, UsageEntry,
  UsageFilter, UsageSummary, UsageTotals } from './workspace-contract.ts';

const now = () => new Date().toISOString();
const emptyTotals = (): UsageTotals => ({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 });
function addTotals(target: UsageTotals, entry: UsageTotals) {
  target.input += entry.input; target.output += entry.output; target.cacheRead += entry.cacheRead;
  target.cacheWrite += entry.cacheWrite; target.totalTokens += entry.totalTokens;
}
function parse<T>(schema: z.ZodType<T>, row: { data?: unknown }): T {
  return schema.parse(JSON.parse(z.string().parse(row.data)));
}

const WORKSPACE_SCHEMA = `
CREATE TABLE IF NOT EXISTS agent_definitions(id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS workspace_tasks(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, data TEXT NOT NULL,
  FOREIGN KEY(project_id) REFERENCES projects(id));
CREATE INDEX IF NOT EXISTS workspace_tasks_project ON workspace_tasks(project_id);
CREATE TABLE IF NOT EXISTS task_participants(task_id TEXT NOT NULL, session_id TEXT UNIQUE NOT NULL,
  definition_id TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(task_id,definition_id),
  FOREIGN KEY(task_id) REFERENCES workspace_tasks(id), FOREIGN KEY(session_id) REFERENCES agents(id),
  FOREIGN KEY(definition_id) REFERENCES agent_definitions(id));
CREATE TABLE IF NOT EXISTS usage_records(session_id TEXT NOT NULL, entry_id TEXT NOT NULL,
  task_id TEXT NOT NULL, project_id TEXT NOT NULL, definition_id TEXT NOT NULL,
  task_title TEXT NOT NULL, agent_name TEXT NOT NULL, run_id TEXT, at TEXT NOT NULL,
  provider TEXT NOT NULL, model TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(session_id,entry_id));
CREATE INDEX IF NOT EXISTS usage_records_task ON usage_records(task_id);
CREATE INDEX IF NOT EXISTS usage_records_time ON usage_records(at);
`;

export class WorkspaceRecords {
  #db: DatabaseSync;
  #agents: AgentRecords;
  constructor(db: DatabaseSync, agents: AgentRecords) { this.#db = db; this.#agents = agents; }

  // Store calls this inside its schema transaction; old runtime identities and files remain untouched.
  initialize(migrateLegacy: boolean) {
    this.#db.exec(WORKSPACE_SCHEMA);
    const at = now();
    const builtins: Array<AgentDefinitionInput & { id: string }> = [
      { id: BUILTIN_AGENTS.general, name: '通用 Agent', role: 'general', instructions: '直接完成一般任务，按需加载技能；仅在需要独立职责、上下文隔离或协调时委派。', model: null, toolIds: ['repository', 'browser', 'delegate'], skillIds: ['browser-use', 'research', 'review', 'planning'] },
      { id: BUILTIN_AGENTS.manager, name: 'Manager', role: 'manager', instructions: '按需协调任务参与者、依赖和交付；不要机械拆分简单任务。', model: null, toolIds: ['repository', 'delegate'], skillIds: ['planning', 'review'] },
      { id: BUILTIN_AGENTS.research, name: 'Research', role: 'specialist', instructions: '独立调查指定资料，保留来源、证据和不确定性，向当前任务返回结论。', model: null, toolIds: ['repository', 'browser'], skillIds: ['research', 'browser-use'] },
      { id: BUILTIN_AGENTS.review, name: 'Review', role: 'specialist', instructions: '在独立上下文审阅指定材料，返回有依据、可复现的问题；不把自报完成作为独立验收。', model: null, toolIds: ['repository'], skillIds: ['review'] },
    ];
    for (const input of builtins) {
      const definition = agentDefinitionSchema.parse({ ...input, builtin: true, archived: false, createdAt: at, updatedAt: at });
      this.#db.prepare('INSERT OR IGNORE INTO agent_definitions VALUES(?,?)').run(input.id, JSON.stringify(definition));
    }
    if (!migrateLegacy) return;
    const general = this.definition(BUILTIN_AGENTS.general);
    for (const session of this.#agents.all()) {
      if (this.forSession(session.id)) continue;
      const task = taskRecordSchema.parse({ id: session.id, projectId: session.projectId, title: session.title,
        primarySessionId: session.id, paused: false, createdAt: session.createdAt, updatedAt: session.updatedAt });
      this.#insertTask(task);
      this.#insertParticipant(task.id, session, { ...general, instructions: session.instructions, model: session.model });
    }
  }

  #transaction<T>(action: () => T): T {
    if (this.#db.isTransaction) return action();
    this.#db.exec('BEGIN IMMEDIATE');
    try { const value = action(); this.#db.exec('COMMIT'); return value; }
    catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }
  definitions({ includeArchived = false }: { includeArchived?: boolean } = {}): AgentDefinition[] {
    return this.#db.prepare('SELECT data FROM agent_definitions ORDER BY rowid').all()
      .map(row => parse(agentDefinitionSchema, row)).filter(value => includeArchived || !value.archived);
  }
  definition(id: string): AgentDefinition {
    const row = this.#db.prepare('SELECT data FROM agent_definitions WHERE id=?').get(id);
    if (!row) throw new UserError('找不到该 Agent 配置。', 404);
    return parse(agentDefinitionSchema, row);
  }
  saveDefinition(input: AgentDefinitionInput & { id?: string }): AgentDefinition {
    const { id, ...fields } = input;
    const value = agentDefinitionInputSchema.parse(fields);
    const old = id ? this.definition(id) : null;
    if (old?.builtin && value.role !== old.role) throw new UserError('内置 Agent 不能更改角色。', 409);
    if (value.role === 'specialist' && value.toolIds.includes('delegate')) throw new UserError('领域 Agent 没有委派权限。', 409);
    if (value.role === 'manager' && value.toolIds.includes('browser')) throw new UserError('Manager 不授予浏览器执行权限。', 409);
    const at = now();
    const result = agentDefinitionSchema.parse({ ...value, id: old?.id ?? randomUUID(), builtin: old?.builtin ?? false,
      archived: old?.archived ?? false, createdAt: old?.createdAt ?? at, updatedAt: at });
    this.#db.prepare('INSERT INTO agent_definitions VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data')
      .run(result.id, JSON.stringify(result));
    return result;
  }
  archiveDefinition(id: string, archived: boolean): void {
    const old = this.definition(id);
    if (archived && [BUILTIN_AGENTS.general, BUILTIN_AGENTS.manager].some(value => value === id)) throw new UserError('内置通用 Agent 和 Manager 不能停用。', 409);
    this.#db.prepare('UPDATE agent_definitions SET data=? WHERE id=?').run(JSON.stringify({ ...old, archived, updatedAt: now() }), id);
  }
  tasks(project?: ProjectId): TaskRecord[] {
    const rows = project ? this.#db.prepare('SELECT data FROM workspace_tasks WHERE project_id=? ORDER BY rowid').all(project)
      : this.#db.prepare('SELECT data FROM workspace_tasks ORDER BY rowid').all();
    return rows.map(row => parse(taskRecordSchema, row));
  }
  task(id: string): TaskRecord {
    const row = this.#db.prepare('SELECT data FROM workspace_tasks WHERE id=?').get(id);
    if (!row) throw new UserError('找不到该任务。', 404);
    return parse(taskRecordSchema, row);
  }
  participants(taskId: string): TaskParticipant[] {
    this.task(taskId);
    return this.#db.prepare('SELECT data FROM task_participants WHERE task_id=? ORDER BY rowid').all(taskId)
      .map(row => parse(taskParticipantSchema, row));
  }
  participant(taskId: string, sessionId: string): TaskParticipant {
    const result = this.forSession(sessionId);
    if (!result || result.taskId !== taskId) throw new UserError('找不到该任务中的参与会话。', 404);
    return result;
  }
  forSession(sessionId: string): TaskParticipant | null {
    const row = this.#db.prepare('SELECT data FROM task_participants WHERE session_id=?').get(sessionId);
    return row ? parse(taskParticipantSchema, row) : null;
  }
  #insertTask(task: TaskRecord) {
    this.#db.prepare('INSERT INTO workspace_tasks VALUES(?,?,?)').run(task.id, task.projectId, JSON.stringify(task));
  }
  #insertParticipant(taskId: string, session: AgentRecord, definition: AgentDefinition): TaskParticipant {
    const participant = taskParticipantSchema.parse({ taskId, sessionId: session.id, definitionId: definition.id, definition });
    this.#db.prepare('INSERT INTO task_participants VALUES(?,?,?,?)').run(taskId, session.id, definition.id, JSON.stringify(participant));
    return participant;
  }
  #activeDefinition(id: string): AgentDefinition {
    const value = this.definition(id);
    if (value.archived) throw new UserError('该 Agent 配置已停用。', 409);
    return value;
  }
  createTask(input: { projectId: ProjectId; title: string; definition: AgentDefinition; model: PiModelSelection }): { task: TaskRecord; session: AgentRecord } {
    return this.#transaction(() => {
      const definition = this.#activeDefinition(input.definition.id);
      const session = this.#agents.create(newAgent({ projectId: input.projectId, title: input.title, model: input.model, instructions: definition.instructions }));
      const task = taskRecordSchema.parse({ id: randomUUID(), projectId: input.projectId, title: input.title,
        primarySessionId: session.id, paused: false, createdAt: session.createdAt, updatedAt: session.updatedAt });
      this.#insertTask(task); this.#insertParticipant(task.id, session, definition);
      return { task, session };
    });
  }
  joinTask(taskId: string, definition: AgentDefinition, model: PiModelSelection): { participant: TaskParticipant; session: AgentRecord } {
    return this.#transaction(() => {
      const task = this.task(taskId);
      const existing = this.participants(taskId).find(participant => participant.definitionId === definition.id);
      if (existing) return { participant: existing, session: this.#agents.get(task.projectId, existing.sessionId) };
      const active = this.#activeDefinition(definition.id);
      const session = this.#agents.create(newAgent({ projectId: task.projectId, title: task.title, model, instructions: active.instructions }));
      return { participant: this.#insertParticipant(taskId, session, active), session };
    });
  }
  setPaused(taskId: string, paused: boolean): void {
    const task = this.task(taskId);
    this.#db.prepare('UPDATE workspace_tasks SET data=? WHERE id=?').run(JSON.stringify({ ...task, paused, updatedAt: now() }), taskId);
  }
  deleteTask(taskId: string): void {
    this.#transaction(() => {
      const task = this.task(taskId), participants = this.participants(taskId);
      this.#db.prepare('DELETE FROM task_participants WHERE task_id=?').run(taskId);
      for (const participant of participants) this.#agents.delete(task.projectId, participant.sessionId);
      this.#db.prepare('DELETE FROM workspace_tasks WHERE id=?').run(taskId);
    });
  }
  deleteProject(project: ProjectId): void {
    // The caller owns the project transaction and removes the underlying sessions next.
    this.#db.prepare('DELETE FROM task_participants WHERE task_id IN (SELECT id FROM workspace_tasks WHERE project_id=?)').run(project);
    this.#db.prepare('DELETE FROM workspace_tasks WHERE project_id=?').run(project);
  }
  recordUsage(sessionId: string, runId: string | null, entry: UsageEntry): void {
    const value = usageEntrySchema.parse(entry), participant = this.forSession(sessionId);
    if (!participant) throw new UserError('找不到用量对应的参与会话。', 404);
    const task = this.task(participant.taskId);
    if (runId && !this.#db.prepare('SELECT 1 FROM agent_turns WHERE id=? AND agent_id=?').get(runId, sessionId)) throw new UserError('用量执行归属不符。', 409);
    this.#db.prepare('INSERT OR IGNORE INTO usage_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(sessionId, value.entryId,
      task.id, task.projectId, participant.definitionId, task.title, participant.definition.name, runId, new Date(value.timestamp).toISOString(),
      value.provider, value.model, JSON.stringify(value));
  }
  usage(filter: UsageFilter = {}): UsageSummary {
    const parsed = usageFilterSchema.parse(filter), where: string[] = [], args: string[] = [];
    for (const [key, column] of [['projectId', 'project_id'], ['taskId', 'task_id'], ['definitionId', 'definition_id'], ['provider', 'provider'], ['model', 'model']] as const) {
      if (parsed[key] !== undefined) { where.push(`u.${column}=?`); args.push(parsed[key]); }
    }
    if (parsed.from) { where.push('u.at>=?'); args.push(new Date(parsed.from).toISOString()); }
    if (parsed.to) { where.push('u.at<?'); args.push(new Date(parsed.to).toISOString()); }
    const rows = this.#db.prepare(`SELECT u.*, t.id AS available FROM usage_records u LEFT JOIN workspace_tasks t ON t.id=u.task_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY u.at,u.rowid`).all(...args);
    const summary: UsageSummary = { totals: emptyTotals(), entries: rows.length, byDay: [], byTask: [], byAgent: [], byModel: [] };
    const localDay = parsed.timeZone ? new Intl.DateTimeFormat('en-US', {
      timeZone: parsed.timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }) : null;
    for (const row of rows) {
      const entry = parse(usageEntrySchema, row);
      addTotals(summary.totals, entry);
      const date = localDay ? (() => {
        const parts = Object.fromEntries(localDay.formatToParts(new Date(entry.timestamp)).map(part => [part.type, part.value]));
        return `${parts.year}-${parts.month}-${parts.day}`;
      })() : entry.timestamp.slice(0, 10);
      let day = summary.byDay.find(item => item.date === date);
      if (!day) { day = { date, totals: emptyTotals() }; summary.byDay.push(day); }
      addTotals(day.totals, entry);
      const taskId = z.string().parse(row.task_id), definitionId = z.string().parse(row.definition_id);
      let task = summary.byTask.find(item => item.taskId === taskId);
      if (!task) { task = { taskId, projectId: z.string().parse(row.project_id), title: z.string().parse(row.task_title), available: row.available !== null, totals: emptyTotals() }; summary.byTask.push(task); }
      addTotals(task.totals, entry);
      let agent = summary.byAgent.find(item => item.definitionId === definitionId);
      if (!agent) { agent = { definitionId, name: z.string().parse(row.agent_name), totals: emptyTotals() }; summary.byAgent.push(agent); }
      addTotals(agent.totals, entry);
      let model = summary.byModel.find(item => item.provider === entry.provider && item.model === entry.model);
      if (!model) { model = { provider: entry.provider, model: entry.model, totals: emptyTotals() }; summary.byModel.push(model); }
      addTotals(model.totals, entry);
    }
    return summary;
  }
  taskUsage(taskId: string): UsageTotals | null {
    const summary = this.usage({ taskId });
    return summary.entries ? summary.totals : null;
  }
}
