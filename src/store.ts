import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { agentTaskSchema, eventSchema, messageSchema, projectId, runId, runSchema, taskGroupSchema, UserError } from './domain.ts';
import type { AgentEvent, AgentTask, Message, ProjectId, Run, RunId, StoredEvent, TaskGroup, TaskGroupView } from './domain.ts';
import { z } from 'zod';
import { AGENT_SCHEMA, AgentRecords } from './agent-store.ts';
import { WorkspaceRecords } from './workspace-store.ts';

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

// v3 项目对话、v4 历史规划、v5 会话身份均原位保留；v6 分离任务与可复用配置。
const CURRENT_SCHEMA_VERSION = 6;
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
  readonly workspace: WorkspaceRecords;
  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.agents = new AgentRecords(this.#db);
    this.workspace = new WorkspaceRecords(this.#db, this.agents);
    try {
      this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
      const version = (this.#db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      if (version > CURRENT_SCHEMA_VERSION) throw new UserError('应用数据来自更新版本的 GoalLead，当前版本不会覆盖该数据库。', 409);
      if (version >= 3) {
        // 所有新增结构、配置和旧会话映射随版本号一起提交；失败保留完整旧库。
        this.#db.exec('BEGIN IMMEDIATE');
        try {
          this.#db.exec(SCHEMA);
          this.workspace.initialize(version < CURRENT_SCHEMA_VERSION);
          this.#db.exec(`PRAGMA user_version=${CURRENT_SCHEMA_VERSION}`);
          this.#db.exec('COMMIT');
        } catch (error) { this.#db.exec('ROLLBACK'); throw error; }
      } else {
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
        this.workspace.initialize(false);
        this.#db.exec(`PRAGMA user_version=${CURRENT_SCHEMA_VERSION}`);
        this.#db.exec('PRAGMA foreign_keys=ON');
      }
    } catch (error) { this.#db.close(); throw error; }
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
      this.workspace.deleteProject(id);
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
  finishRun(id: RunId, status: Run['status'], error: string | null, pid: number | null = null) {
    this.#db.prepare('UPDATE runs SET status=?, finished_at=?, pid=?, error=? WHERE id=?').run(status, now(), pid, error, id);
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

  close() { this.#db.close(); }
}

function taskGroupFromRow(row: unknown): TaskGroup {
  return taskGroupSchema.parse(row);
}
function agentTaskFromRow(row: unknown): AgentTask {
  const raw = row as { dependsOn?: unknown };
  return agentTaskSchema.parse({ ...(row as object), dependsOn: JSON.parse(z.string().parse(raw.dependsOn)) });
}
function runFromRow(row: unknown): Run {
  const r = row as { id: string; project_id: string; kind: string; status: string; started_at: string; finished_at: string | null; pid: number | null; error: string | null };
  return { id: runId.parse(r.id), projectId: projectId.parse(r.project_id), kind: r.kind as Run['kind'],
    status: r.status as Run['status'], startedAt: r.started_at, finishedAt: r.finished_at, pid: r.pid, error: r.error };
}
