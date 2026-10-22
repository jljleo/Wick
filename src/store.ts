import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { eventSchema, messageSchema, projectId, runId, runSchema, UserError } from './domain.ts';
import type { Message, ProjectId, Run, RunId, AgentEvent, StoredEvent } from './domain.ts';
import { z } from 'zod';

const now = () => new Date().toISOString();

export type ProjectRow = { id: ProjectId; path: string; name: string; createdAt: string };
const projectRowSchema = z.object({ id: projectId, path: z.string(), name: z.string(), createdAt: z.string() });

// 2026-10-22 起产品改为 AI agent 集群面板：项目、manager 对话、运行与事件。
// 旧会话/任务/知识数据不再迁移；检测到旧版库时整库重建。
const SCHEMA = `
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

export class Store {
  #db: DatabaseSync;
  readonly path: string;
  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    try {
      this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
      const version = (this.#db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
      if (version !== 3) {
        // 旧库整库重建：先关外键再按任意顺序DROP，避免旧子表残留行阻断父表删除（BUG-0037）。
        this.#db.exec('PRAGMA foreign_keys=OFF');
        this.#db.exec(`
          DROP TABLE IF EXISTS sessions; DROP TABLE IF EXISTS workspaces; DROP TABLE IF EXISTS repositories;
          DROP TABLE IF EXISTS events; DROP TABLE IF EXISTS projects;
          DROP TABLE IF EXISTS manager_messages; DROP TABLE IF EXISTS runs;
        `);
        this.#db.exec(SCHEMA);
        this.#db.exec('PRAGMA user_version=3');
        this.#db.exec('PRAGMA foreign_keys=ON');
      } else {
        this.#db.exec(SCHEMA);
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
      this.#db.prepare('DELETE FROM events WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM runs WHERE project_id=?').run(id);
      this.#db.prepare('DELETE FROM manager_messages WHERE project_id=?').run(id);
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

  close() { this.#db.close(); }
}

function runFromRow(row: unknown): Run {
  const r = row as { id: string; project_id: string; kind: string; status: string; started_at: string; finished_at: string | null; pid: number | null; error: string | null };
  return { id: runId.parse(r.id), projectId: projectId.parse(r.project_id), kind: r.kind as Run['kind'],
    status: r.status as Run['status'], startedAt: r.started_at, finishedAt: r.finished_at, pid: r.pid, error: r.error };
}
