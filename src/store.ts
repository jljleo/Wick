import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { z } from 'zod';
import { eventSchema, projectSchema, UserError } from './domain.ts';
import type { Project, ProjectId, RunId, AgentEvent, StoredEvent } from './domain.ts';

const rowSchema = z.object({ data: z.string() });
const storedEvent = eventSchema.extend({ id: z.number(), projectId: z.string(), runId: z.string(), at: z.string() });

export class Store {
  #db: DatabaseSync;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.#db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, path TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT NOT NULL,
        run_id TEXT NOT NULL, at TEXT NOT NULL, data TEXT NOT NULL,
        FOREIGN KEY(project_id) REFERENCES projects(id));
      CREATE INDEX IF NOT EXISTS events_project ON events(project_id,id);`);
  }
  list(): Project[] {
    return this.#db.prepare('SELECT data FROM projects ORDER BY rowid DESC').all()
      .map(row => projectSchema.parse(JSON.parse(rowSchema.parse(row).data)));
  }
  get(id: ProjectId): Project {
    const row = this.#db.prepare('SELECT data FROM projects WHERE id=?').get(id);
    if (!row) throw new UserError('找不到该项目。', 404);
    return projectSchema.parse(JSON.parse(rowSchema.parse(row).data));
  }
  add(project: Project) {
    try {
      this.#db.prepare('INSERT INTO projects(id,path,data) VALUES(?,?,?)')
        .run(project.id, project.path, JSON.stringify(projectSchema.parse(project)));
    } catch (error) {
      if (error instanceof Error && error.message.includes('UNIQUE')) throw new UserError('该仓库已经添加。', 409);
      throw error;
    }
    return project;
  }
  update(id: ProjectId, change: (project: Project) => void): Project {
    this.#db.exec('BEGIN IMMEDIATE');
    try {
      const project = this.get(id);
      change(project);
      this.#db.prepare('UPDATE projects SET data=? WHERE id=?').run(JSON.stringify(projectSchema.parse(project)), id);
      this.#db.exec('COMMIT');
      return project;
    } catch (error) { this.#db.exec('ROLLBACK'); throw error; }
  }
  event(projectId: ProjectId, runId: RunId, event: AgentEvent) {
    const bounded = { ...event, text: event.text.slice(0, 16000) };
    this.#db.prepare('INSERT INTO events(project_id,run_id,at,data) VALUES(?,?,?,?)')
      .run(projectId, runId, new Date().toISOString(), JSON.stringify(bounded));
  }
  events(projectId: ProjectId, after = 0, runId?: RunId): StoredEvent[] {
    const rows = runId ? this.#db.prepare(`SELECT id,project_id AS projectId,run_id AS runId,at,data
      FROM events WHERE project_id=? AND run_id=? ORDER BY id LIMIT 3000`).all(projectId, runId)
      : this.#db.prepare(`SELECT id,project_id AS projectId,run_id AS runId,at,data
      FROM events WHERE project_id=? AND id>? ORDER BY id LIMIT 500`).all(projectId, after);
    return rows.map(row => {
      const parsed = z.object({ id: z.number(), projectId: z.string(), runId: z.string(), at: z.string(), data: z.string() }).parse(row);
      return storedEvent.parse({ ...JSON.parse(parsed.data), id: parsed.id, projectId: parsed.projectId, runId: parsed.runId, at: parsed.at });
    });
  }
  close() { this.#db.close(); }
}
