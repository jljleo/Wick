import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import { agentTaskId, agentTaskSchema, eventSchema, messageSchema, projectId, runId, runSchema, taskGroupId, taskGroupSchema, taskMutationSchema, UserError } from './domain.ts';
import type { AgentEvent, AgentTask, Message, ProjectId, Run, RunId, StoredEvent, TaskGroup, TaskGroupView, TaskMutation, TaskMutationResult } from './domain.ts';
import { z } from 'zod';
import { AGENT_SCHEMA, AgentRecords } from './agent-store.ts';

const now = () => new Date().toISOString();

export type ProjectRow = { id: ProjectId; path: string; name: string; createdAt: string };
const projectRowSchema = z.object({ id: projectId, path: z.string(), name: z.string(), createdAt: z.string() });
const legacyRunsSchema = z.object({ runs: z.array(z.object({
  status: z.string(), pid: z.number().int().positive().nullish(),
})).default([]) });

function assertLegacyProcessesStopped(db: DatabaseSync) {
  for (const table of ['projects', 'sessions']) {
    const columns = db.prepare(`PRAGMA table_info(${table})`).all();
    if (!columns.some(column => column.name === 'data')) continue;
    for (const row of db.prepare(`SELECT data FROM ${table}`).all()) {
      let runs: z.infer<typeof legacyRunsSchema>['runs'];
      try { runs = legacyRunsSchema.parse(JSON.parse(z.string().parse(row.data))).runs; }
      catch { throw new UserError('旧执行记录无法校验，原库已保留，请先在旧版本检查运行状态。', 409); }
      for (const run of runs) {
        if (!run.pid || !['running', 'interrupted'].includes(run.status)) continue;
        try { process.kill(run.pid, 0); }
        catch (error) {
          if (error && typeof error === 'object' && 'code' in error && error.code === 'ESRCH') continue;
        }
        throw new UserError('仍有未确认停止的旧执行进程，原库已保留，请先在旧版本确认进程停止后重新启动。', 409);
      }
    }
  }
}

// v3 项目对话基线、v4 历史任务规划、v5 平级 Agent；v3/v4 原位升级。
const CURRENT_SCHEMA_VERSION = 5;
const BASE_SCHEMA = `
  CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS manager_messages(id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
    role TEXT NOT NULL, text TEXT NOT NULL, at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id));
  CREATE INDEX IF NOT EXISTS manager_messages_project ON manager_messages(project_id);
  CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY, project_id TEXT NOT NULL,
    kind TEXT NOT NULL, status TEXT NOT NULL, started_at TEXT NOT NULL,
    finished_at TEXT, pid INTEGER, error TEXT,
    FOREIGN KEY(project_id) REFERENCES projects(id));
  CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL,
    run_id TEXT, at TEXT NOT NULL, data TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id));
  CREATE INDEX IF NOT EXISTS events_project ON events(project_id, id);
`;
const TASK_SCHEMA = `
  CREATE TABLE IF NOT EXISTS task_groups(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id));
  CREATE INDEX IF NOT EXISTS task_groups_project ON task_groups(project_id, created_at, id);
  CREATE TABLE IF NOT EXISTS agent_tasks(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, group_id TEXT NOT NULL,
    title TEXT NOT NULL, description TEXT NOT NULL, status TEXT NOT NULL, depends_on TEXT NOT NULL,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    FOREIGN KEY(project_id) REFERENCES projects(id), FOREIGN KEY(group_id) REFERENCES task_groups(id));
  CREATE INDEX IF NOT EXISTS agent_tasks_group ON agent_tasks(project_id, group_id, created_at, id);
`;
const SCHEMA = `${BASE_SCHEMA}\n${TASK_SCHEMA}\n${AGENT_SCHEMA}`;

export class Store {
  #db: DatabaseSync;
  readonly path: string;
  readonly agents: AgentRecords;
  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
      const version = (this.#db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      if (version > CURRENT_SCHEMA_VERSION) throw new UserError('应用数据来自更新版本的 GoalLead，当前版本不会覆盖该数据库。', 409);
      if (version === 3 || version === 4) {
        // 保留已有项目、对话、规划与运行，仅增加本版本表。
        this.#db.exec('BEGIN IMMEDIATE');
        try {
          this.#db.exec(`${TASK_SCHEMA}\n${AGENT_SCHEMA}`);
          this.#db.exec(`PRAGMA user_version=${CURRENT_SCHEMA_VERSION}`);
          this.#db.exec('COMMIT');
        } catch (error) { this.#db.exec('ROLLBACK'); throw error; }
      } else if (version !== CURRENT_SCHEMA_VERSION) {
        assertLegacyProcessesStopped(this.#db);
        // v0-v2 属于已下线产品数据：按现行策略整库重建。先关外键，避免旧子表残留阻断父表删除。
        this.#db.exec('PRAGMA foreign_keys=OFF');
        this.#db.exec(`
          DROP TABLE IF EXISTS agent_tasks; DROP TABLE IF EXISTS task_groups;
          DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS workspaces; DROP TABLE IF EXISTS repositories;
          DROP TABLE IF EXISTS events; DROP TABLE IF EXISTS projects;
          DROP TABLE IF EXISTS manager_messages; DROP TABLE IF EXISTS runs;
        `);
        this.#db.exec(SCHEMA);
        this.#db.exec(`PRAGMA user_version=${CURRENT_SCHEMA_VERSION}`);
        this.#db.exec('PRAGMA foreign_keys=ON');
      } else {
        this.#db.exec(SCHEMA);
      }
    } catch (error) { this.#db.close(); throw error; }
    this.agents = new AgentRecords(this.#db);
  }

  list(): ProjectRow[] {
    return this.#db.prepare('SELECT id, path, name, created_at AS createdAt FROM projects ORDER BY rowid').all()
      .map(row => projectRowSchema.parse(row));
  }
  get(id: ProjectId): ProjectRow {
    const row = this.#db.prepare('SELECT id, path, name, created_at AS createdAt FROM projects WHERE id=?').get(id);
    if (!row) throw new UserError('找不到该项目。', 404);
    return projectRowSchema.parse(row);
  }
  add(project: ProjectRow): ProjectRow {
    try {
      this.#db.prepare('INSERT INTO projects VALUES(?,?,?,?)').run(project.id, project.path, project.name, project.createdAt);
    } catch (error) {
      if (error instanceof Error && error.message.includes('UNIQUE')) throw new UserError('该目录已经添加为项目。', 409);
      throw error;
    }
    return project;
  }
  deleteProject(id: ProjectId) {
    this.get(id);
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      this.agents.deleteProject(id);
      this.#db.prepare('DELETE FROM events WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM runs WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM manager_messages WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM agent_tasks WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM task_groups WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM projects WHERE id=?').run(id);
      this.#db.exec('COMMIT');
    } catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }

  messages(id: ProjectId, limit = 500): Message[] {
    this.get(id);
    return this.#db.prepare('SELECT id, role, text, at FROM manager_messages WHERE project_id=? ORDER BY rowid DESC LIMIT ?').all(id, limit)
      .map(row => messageSchema.parse(row)).reverse();
  }
  addMessage(id: ProjectId, message: Message): Message {
    const parsed = messageSchema.parse(message);
    this.#db.prepare('INSERT INTO manager_messages VALUES(?,?,?,?,?)').run(parsed.id, id, parsed.role, parsed.text, parsed.at);
    return parsed;
  }

  pushRun(run: Run): Run {
    const parsed = runSchema.parse(run);
    this.#db.prepare('INSERT INTO runs VALUES(?,?,?,?,?,?,?,?)')
      .run(parsed.id, parsed.projectId, parsed.kind, parsed.status, parsed.startedAt, parsed.finishedAt, parsed.pid, parsed.error);
    return parsed;
  }
  finishRun(id: RunId, status: Run['status'], error: string | null) {
    this.#db.prepare('UPDATE runs SET status=?, finished_at=?, pid=NULL, error=? WHERE id=?').run(status, now(), error, id);
  }
  setRunPid(id: RunId, pid: number | null) {
    this.#db.prepare('UPDATE runs SET pid=? WHERE id=?').run(pid, id);
  }
  activeRuns(): Run[] {
    return this.#db.prepare("SELECT * FROM runs WHERE status='running' OR (status='interrupted' AND pid IS NOT NULL)").all()
      .map(row => runSchema.parse(runFromRow(row)));
  }

  event(projectId: ProjectId, runId: RunId | null, event: AgentEvent) {
    this.#db.prepare('INSERT INTO events(project_id, run_id, at, data) VALUES(?,?,?,?)')
      .run(projectId, runId, now(), JSON.stringify(eventSchema.parse({ ...event, text: event.text.slice(0, 16000) })));
  }
  events(projectId: ProjectId, after = 0): StoredEvent[] {
    this.get(projectId);
    return this.#db.prepare('SELECT id, project_id AS projectId, run_id AS runId, at, data FROM events WHERE project_id=? AND id>? ORDER BY id LIMIT 500')
      .all(projectId, after)
      .map(raw => {
        const row = raw as { id: number; projectId: string; runId: string | null; at: string; data: string };
        return { ...eventSchema.parse(JSON.parse(row.data)), id: row.id, projectId: row.projectId, runId: row.runId, at: row.at };
      });
  }

  taskGroups(projectIdValue: ProjectId): TaskGroupView[] {
    this.get(projectIdValue);
    const groups = this.#db.prepare('SELECT id, project_id AS projectId, title, created_at AS createdAt, updated_at AS updatedAt FROM task_groups WHERE project_id=? ORDER BY created_at, id')
      .all(projectIdValue).map(taskGroupFromRow);
    const tasks = this.#db.prepare('SELECT id, project_id AS projectId, group_id AS groupId, title, description, status, depends_on AS dependsOn, created_at AS createdAt, updated_at AS updatedAt FROM agent_tasks WHERE project_id=? ORDER BY created_at, id')
      .all(projectIdValue).map(agentTaskFromRow);
    return groups.map(group => ({ ...group, tasks: tasks.filter(task => task.groupId === group.id) }));
  }

  mutateTasks(projectIdValue: ProjectId, raw: TaskMutation): TaskMutationResult {
    this.get(projectIdValue);
    const mutation = taskMutationSchema.parse(raw);
    const changedAt = now();
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      let result: TaskMutationResult;
      if (mutation.kind === 'create_group') {
        const group = taskGroupSchema.parse({
          id: taskGroupId.parse(randomUUID()), projectId: projectIdValue, title: mutation.title,
          createdAt: changedAt, updatedAt: changedAt,
        });
        this.#db.prepare('INSERT INTO task_groups VALUES(?,?,?,?,?)')
          .run(group.id, group.projectId, group.title, group.createdAt, group.updatedAt);
        result = { entity: 'group', value: withoutGroupProject(group) };
      } else if (mutation.kind === 'update_group') {
        const group = this.#taskGroup(mutation.groupId);
        if (group.projectId !== projectIdValue) throw new UserError('任务组不属于当前项目。', 409);
        const next = taskGroupSchema.parse({ ...group, title: mutation.title, updatedAt: changedAt });
        this.#db.prepare('UPDATE task_groups SET title=?, updated_at=? WHERE id=? AND project_id=?')
          .run(next.title, next.updatedAt, next.id, projectIdValue);
        result = { entity: 'group', value: withoutGroupProject(next) };
      } else if (mutation.kind === 'create_task') {
        const group = this.#taskGroup(mutation.groupId);
        if (group.projectId !== projectIdValue) throw new UserError('任务组不属于当前项目。', 409);
        const id = agentTaskId.parse(randomUUID());
        this.#validateDependencies(projectIdValue, group.id, id, mutation.dependsOn);
        const task = agentTaskSchema.parse({
          id, projectId: projectIdValue, groupId: group.id, title: mutation.title,
          description: mutation.description, status: 'pending', dependsOn: mutation.dependsOn,
          createdAt: changedAt, updatedAt: changedAt,
        });
        this.#assertAcyclic(group.id, task.id, task.dependsOn);
        this.#db.prepare('INSERT INTO agent_tasks VALUES(?,?,?,?,?,?,?,?,?)')
          .run(task.id, task.projectId, task.groupId, task.title, task.description, task.status, JSON.stringify(task.dependsOn), task.createdAt, task.updatedAt);
        result = { entity: 'task', value: withoutTaskProject(task) };
      } else {
        const task = this.#agentTask(mutation.taskId);
        if (task.projectId !== projectIdValue) throw new UserError('任务不属于当前项目。', 409);
        if (mutation.title === undefined && mutation.description === undefined && mutation.dependsOn === undefined)
          throw new UserError('更新任务时至少提供一个需要修改的字段。');
        const dependsOn = mutation.dependsOn ?? task.dependsOn;
        this.#validateDependencies(projectIdValue, task.groupId, task.id, dependsOn);
        this.#assertAcyclic(task.groupId, task.id, dependsOn);
        const next = agentTaskSchema.parse({
          ...task, title: mutation.title ?? task.title, description: mutation.description ?? task.description,
          dependsOn, updatedAt: changedAt,
        });
        this.#db.prepare('UPDATE agent_tasks SET title=?, description=?, depends_on=?, updated_at=? WHERE id=? AND project_id=?')
          .run(next.title, next.description, JSON.stringify(next.dependsOn), next.updatedAt, next.id, projectIdValue);
        result = { entity: 'task', value: withoutTaskProject(next) };
      }
      this.#db.exec('COMMIT');
      return result;
    } catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }

  #taskGroup(id: string): TaskGroup {
    const row = this.#db.prepare('SELECT id, project_id AS projectId, title, created_at AS createdAt, updated_at AS updatedAt FROM task_groups WHERE id=?').get(id);
    if (!row) throw new UserError('找不到该任务组。', 404);
    return taskGroupFromRow(row);
  }

  #agentTask(id: string): AgentTask {
    const row = this.#db.prepare('SELECT id, project_id AS projectId, group_id AS groupId, title, description, status, depends_on AS dependsOn, created_at AS createdAt, updated_at AS updatedAt FROM agent_tasks WHERE id=?').get(id);
    if (!row) throw new UserError('找不到该任务。', 404);
    return agentTaskFromRow(row);
  }

  #validateDependencies(projectIdValue: ProjectId, groupIdValue: string, taskIdValue: string, dependsOn: readonly string[]) {
    if (new Set(dependsOn).size !== dependsOn.length) throw new UserError('同一个前置任务不能重复引用。');
    for (const dependencyId of dependsOn) {
      if (dependencyId === taskIdValue) throw new UserError('任务不能依赖自身。');
      const dependency = this.#agentTask(dependencyId);
      if (dependency.projectId !== projectIdValue) throw new UserError('不能引用其他项目的任务。', 409);
      if (dependency.groupId !== groupIdValue) throw new UserError('依赖任务必须位于同一任务组。', 409);
    }
  }

  #assertAcyclic(groupIdValue: string, candidateId: string, candidateDependencies: readonly string[]) {
    const tasks = this.#db.prepare('SELECT id, project_id AS projectId, group_id AS groupId, title, description, status, depends_on AS dependsOn, created_at AS createdAt, updated_at AS updatedAt FROM agent_tasks WHERE group_id=?').all(groupIdValue)
      .map(agentTaskFromRow);
    const graph = new Map(tasks.map(task => [task.id as string, task.dependsOn as readonly string[]]));
    graph.set(candidateId, candidateDependencies);
    const visiting = new Set<string>(); const visited = new Set<string>();
    const visit = (id: string) => {
      if (visiting.has(id)) throw new UserError('任务依赖不能形成循环。', 409);
      if (visited.has(id)) return;
      visiting.add(id);
      for (const dependency of graph.get(id) ?? []) if (graph.has(dependency)) visit(dependency);
      visiting.delete(id); visited.add(id);
    };
    for (const id of graph.keys()) visit(id);
  }

  close() { this.#db.close(); }
}

function taskGroupFromRow(row: unknown): TaskGroup {
  return taskGroupSchema.parse(row);
}
function agentTaskFromRow(row: unknown): AgentTask {
  const raw = row as { dependsOn?: unknown };
  return agentTaskSchema.parse({ ...(row as object), dependsOn: JSON.parse(z.string().parse(raw.dependsOn)) });
}
function withoutGroupProject(group: TaskGroup) {
  const { projectId: _projectId, ...value } = group; return value;
}
function withoutTaskProject(task: AgentTask) {
  const { projectId: _projectId, ...value } = task; return value;
}

function runFromRow(row: unknown): Run {
  const r = row as { id: string; project_id: string; kind: string; status: string; started_at: string; finished_at: string | null; pid: number | null; error: string | null };
  return { id: runId.parse(r.id), projectId: projectId.parse(r.project_id), kind: r.kind as Run['kind'],
    status: r.status as Run['status'], startedAt: r.started_at, finishedAt: r.finished_at, pid: r.pid, error: r.error };
}
