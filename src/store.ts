import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { UserError } from './domain.ts';
import { AGENT_SCHEMA, AgentRecords } from './agent-store.ts';
import { WORKSPACE_SCHEMA, WorkspaceRecords } from './workspace-store.ts';

const CURRENT_SCHEMA_VERSION = 8;
export const TASK_DATABASE = 'tasks.sqlite';
const SCHEMA = `${AGENT_SCHEMA}\n${WORKSPACE_SCHEMA}`;

function schemaState(db: DatabaseSync) {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  return { version, tables };
}

function rejectUnsupported(existing: ReturnType<typeof schemaState>) {
  if (existing.version > CURRENT_SCHEMA_VERSION) {
    throw new UserError('应用数据来自更新版本的 CodeLead，当前版本不会覆盖该数据库。', 409);
  }
  if (existing.version !== 0 || existing.tables.length) {
    throw new UserError('当前任务数据库来自旧版无项目改造前结构。原文件已保留；开发数据可删除后重建。', 409);
  }
}

export class Store {
  #db: DatabaseSync;
  readonly path: string;
  readonly agents: AgentRecords;
  readonly workspace: WorkspaceRecords;

  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path) && statSync(path).size > 0) {
      const existing = new DatabaseSync(path, { readOnly: true });
      try {
        const state = schemaState(existing);
        if (state.version !== CURRENT_SCHEMA_VERSION) rejectUnsupported(state);
      } finally {
        existing.close();
      }
    }
    this.#db = new DatabaseSync(path);
    this.agents = new AgentRecords(this.#db);
    this.workspace = new WorkspaceRecords(this.#db, this.agents);
    try {
      this.#db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
      const state = schemaState(this.#db);
      if (state.version === CURRENT_SCHEMA_VERSION) return;
      rejectUnsupported(state);
      this.#db.exec('BEGIN IMMEDIATE');
      try {
        this.#db.exec(SCHEMA);
        this.#db.exec(`PRAGMA user_version=${CURRENT_SCHEMA_VERSION}`);
        this.#db.exec('COMMIT');
      } catch (error) {
        this.#db.exec('ROLLBACK');
        throw error;
      }
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close() {
    this.#db.close();
  }
}
