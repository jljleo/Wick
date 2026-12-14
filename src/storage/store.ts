import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { UserError } from './domain.ts';
import { AGENT_SCHEMA, AgentRecords } from './agent-store.ts';
import { WORKSPACE_SCHEMA, WorkspaceRecords } from './workspace-store.ts';
import { COGNITION_SCHEMA, CognitionRecords } from './cognition-store.ts';
import { PROACTIVITY_SCHEMA, ProactivityRecords } from './proactivity-store.ts';

export const SCHEMA_VERSION = 10;
export const TASK_DATABASE = 'tasks.sqlite';
const SCHEMA = `${AGENT_SCHEMA}\n${WORKSPACE_SCHEMA}\n${COGNITION_SCHEMA}\n${PROACTIVITY_SCHEMA}`;

export type Migration = (db: DatabaseSync) => void;
export type StoreOptions = {
  targetVersion?: number;
  migrations?: Readonly<Record<number, Migration>>;
};

/**
 * Pure additive v8 → v9 migration: four cognition tables only. Existing task/session rows,
 * `data/pi/*` and `usage_records` are never rebuilt or rewritten.
 */
export function migrateV8ToV9(db: DatabaseSync) {
  db.exec(COGNITION_SCHEMA);
  const violations = db.prepare('PRAGMA foreign_key_check').all();
  if (violations.length > 0) throw new UserError('认知数据迁移后外键校验失败，已回滚。', 409);
}

/**
 * Pure additive v9 → v10 migration: commitments, proactive offers and mute rules only.
 * Every statement is `IF NOT EXISTS`; foreign keys are re-checked before the outer commit.
 */
export function migrateV9ToV10(db: DatabaseSync) {
  db.exec(PROACTIVITY_SCHEMA);
  const violations = db.prepare('PRAGMA foreign_key_check').all();
  if (violations.length > 0) throw new UserError('主动提醒数据迁移后外键校验失败，已回滚。', 409);
}

const BUILT_IN_MIGRATIONS: Readonly<Record<number, Migration>> = { 8: migrateV8ToV9, 9: migrateV9ToV10 };

function schemaState(db: DatabaseSync) {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  return { version, tables };
}

const newerData = () => new UserError('应用数据来自更新版本的 WALLA，当前版本不会覆盖该数据库。', 409);
const legacyStructure = () => new UserError(
  '当前任务数据库来自旧版无项目改造前结构。原文件已保留；开发数据可删除后重建。', 409);
const missingMigration = (version: number) => new UserError(
  `缺少 v${version} 到 v${version + 1} 的数据库迁移步骤，已拒绝覆盖现有数据。`, 409);

export class Store {
  #db: DatabaseSync;
  readonly path: string;
  readonly agents: AgentRecords;
  readonly workspace: WorkspaceRecords;
  readonly cognition: CognitionRecords;
  readonly proactivity: ProactivityRecords;

  constructor(path: string, options: StoreOptions = {}) {
    const targetVersion = options.targetVersion ?? SCHEMA_VERSION;
    const migrations = { ...BUILT_IN_MIGRATIONS, ...options.migrations };
    if (!Number.isInteger(targetVersion) || targetVersion < 1 || targetVersion < SCHEMA_VERSION) {
      throw new Error(`目标版本 v${String(targetVersion)} 无效或低于基线 v${SCHEMA_VERSION}。`);
    }
    this.path = path;
    mkdirSync(dirname(path), { recursive: true });
    if (existsSync(path) && statSync(path).size > 0) {
      const existing = new DatabaseSync(path, { readOnly: true, timeout: 5000 });
      try {
        const state = schemaState(existing);
        if (state.version > targetVersion) throw newerData();
        if (state.version === 0 && state.tables.length) throw legacyStructure();
        // Fail before touching the file when an upgrade step is missing.
        const from = state.version === 0 ? SCHEMA_VERSION : state.version;
        for (let version = from; version < targetVersion; version++) {
          if (!migrations[version]) throw missingMigration(version);
        }
      } finally {
        existing.close();
      }
    }
    this.#db = new DatabaseSync(path, { timeout: 5000 });
    this.agents = new AgentRecords(this.#db);
    this.workspace = new WorkspaceRecords(this.#db, this.agents);
    this.cognition = new CognitionRecords(this.#db);
    this.proactivity = new ProactivityRecords(this.#db);
    try {
      this.#db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;');
      const state = schemaState(this.#db);
      if (state.version === targetVersion) return;
      let version = state.version;
      this.#db.exec('BEGIN IMMEDIATE');
      try {
        if (version === 0) {
          if (state.tables.length) throw legacyStructure();
          this.#db.exec(SCHEMA);
          this.#db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
          version = SCHEMA_VERSION;
        }
        for (; version < targetVersion; version++) {
          const migration = migrations[version];
          if (!migration) throw missingMigration(version);
          migration(this.#db);
        }
        this.#db.exec(`PRAGMA user_version=${targetVersion}`);
        this.#db.exec('COMMIT');
      } catch (error) {
        if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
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
