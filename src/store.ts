import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { UserError } from './domain.ts';
import { AGENT_SCHEMA, AgentRecords } from './agent-store.ts';
import { WORKSPACE_SCHEMA, WorkspaceRecords } from './workspace-store.ts';
import { BROWSER_SCHEMA_VERSION, BrowserExecutionRecords, BROWSER_EXECUTION_SCHEMA, migrateBrowserExecution, validateTaskSchema } from './browser-execution-store.ts';

export const TASK_DATABASE = 'tasks.sqlite';
const SCHEMA = AGENT_SCHEMA + WORKSPACE_SCHEMA + BROWSER_EXECUTION_SCHEMA;
function schemaState(db: DatabaseSync) {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const objects = db.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%'").all();
  return { version, objects };
}
function validateState(db: DatabaseSync) {
  const state = schemaState(db);
  if (state.version > BROWSER_SCHEMA_VERSION) throw new UserError('应用数据来自更新版本的 GoalLead，当前版本不会覆盖该数据库。', 409);
  if (state.version === 8 || state.version === 9 || state.version === BROWSER_SCHEMA_VERSION) validateTaskSchema(db, state.version);
  else if (state.version !== 0 || state.objects.length) throw new UserError('当前任务数据库来自旧版或无项目改造前结构，原文件已保留。', 409);
  return state;
}

export class Store {
  #db: DatabaseSync;
  readonly path: string;
  readonly agents: AgentRecords;
  readonly workspace: WorkspaceRecords;
  readonly browser: BrowserExecutionRecords;

  constructor(path: string) {
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path) && statSync(path).size > 0) {
      const existing = new DatabaseSync(path, { readOnly: true });
      try { validateState(existing); } finally { existing.close(); }
    }
    this.#db = new DatabaseSync(path);
    this.agents = new AgentRecords(this.#db);
    this.workspace = new WorkspaceRecords(this.#db, this.agents);
    this.browser = new BrowserExecutionRecords(this.#db, this.workspace);
    try {
      this.#db.exec('PRAGMA foreign_keys=ON; BEGIN IMMEDIATE');
      try {
        // Recheck after the lock: another opener may have completed the migration.
        const state = validateState(this.#db);
        if (state.version !== BROWSER_SCHEMA_VERSION) {
          if (state.version === 0) this.#db.exec(SCHEMA);
          else migrateBrowserExecution(this.#db, state.version);
          validateTaskSchema(this.#db, BROWSER_SCHEMA_VERSION);
          this.#db.exec(`PRAGMA user_version=${BROWSER_SCHEMA_VERSION}`);
        }
        this.#db.exec('COMMIT');
      } catch (error) {
        if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
        throw error;
      }
      this.#db.exec('PRAGMA journal_mode=WAL');
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  close() {
    this.browser.close();
    this.#db.close();
  }
}
