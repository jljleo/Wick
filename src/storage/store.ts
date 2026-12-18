import { existsSync, mkdirSync, statSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { UserError } from './domain.ts';
import { AGENT_SCHEMA, AgentRecords } from './agent-store.ts';
import { WORKSPACE_SCHEMA, WorkspaceRecords } from './workspace-store.ts';
import { COGNITION_SCHEMA, CognitionRecords } from './cognition-store.ts';
import { PROACTIVITY_SCHEMA, ProactivityRecords } from './proactivity-store.ts';
import { EXTERNAL_SCHEMA, ExternalSessionRecords } from './external-session-store.ts';

export const SCHEMA_VERSION = 11;
export const TASK_DATABASE = 'tasks.sqlite';
const SCHEMA = `${AGENT_SCHEMA}\n${WORKSPACE_SCHEMA}\n${COGNITION_SCHEMA}\n${PROACTIVITY_SCHEMA}\n${EXTERNAL_SCHEMA}`;

export type MigrationFn = (db: DatabaseSync) => void;
export type MigrationStep = {
  foreignKeysOff?: boolean;
  run: MigrationFn;
};
export type Migration = MigrationFn | MigrationStep;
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

export function migrateV10ToV11(db: DatabaseSync) {
  db.exec(EXTERNAL_SCHEMA);
  if (db.prepare('PRAGMA foreign_key_check').get()) throw new UserError('外部会话迁移外键校验失败。', 409);
}

const BUILT_IN_MIGRATIONS: Readonly<Record<number, Migration>> = { 8: migrateV8ToV9, 9: migrateV9ToV10, 10: migrateV10ToV11 };

function schemaState(db: DatabaseSync) {
  const version = (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version;
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
  return { version, tables };
}

const newerData = () => new UserError('应用数据来自更新版本的 Wick，当前版本不会覆盖该数据库。', 409);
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
  readonly externalSessions: ExternalSessionRecords;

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
    this.externalSessions = new ExternalSessionRecords(this.#db);
    try {
      this.#db.exec('PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON;');
      const state = schemaState(this.#db);
      if (state.version === targetVersion) return;
      const from = state.version === 0 ? SCHEMA_VERSION : state.version;
      const groups: Array<{
        foreignKeysOff: boolean;
        steps: Array<{ run: MigrationFn; toVersion: number }>;
      }> = [];
      for (let v = from; v < targetVersion; v++) {
        const migration = migrations[v];
        if (!migration) throw missingMigration(v);
        const foreignKeysOff = typeof migration === 'function' ? false : migration.foreignKeysOff === true;
        const step = { run: typeof migration === 'function' ? migration : migration.run, toVersion: v + 1 };
        const current = groups.at(-1);
        if (current?.foreignKeysOff === foreignKeysOff) current.steps.push(step);
        else groups.push({ foreignKeysOff, steps: [step] });
      }
      // A fresh database has no incremental steps but still needs the schema-creation transaction.
      if (!groups.length) groups.push({ foreignKeysOff: false, steps: [] });
      let version = state.version;
      for (const group of groups) {
        // PRAGMA foreign_keys cannot change inside a transaction. Keep each same-mode group atomic,
        // and only commit at a mode boundary so an unrelated rebuild never disables FKs for normal steps.
        this.#db.exec(`PRAGMA foreign_keys=${group.foreignKeysOff ? 'OFF' : 'ON'}`);
        try {
          this.#db.exec('BEGIN IMMEDIATE');
          try {
            if (version === 0) {
              if (state.tables.length) throw legacyStructure();
              this.#db.exec(SCHEMA);
              this.#db.exec(`PRAGMA user_version=${SCHEMA_VERSION}`);
              version = SCHEMA_VERSION;
            }
            for (const step of group.steps) step.run(this.#db);
            const violations = this.#db.prepare('PRAGMA foreign_key_check').all();
            if (violations.length > 0) {
              throw new UserError('数据库迁移后外键校验失败，已回滚。', 409);
            }
            version = group.steps.at(-1)?.toVersion ?? targetVersion;
            this.#db.exec(`PRAGMA user_version=${version}`);
            this.#db.exec('COMMIT');
          } catch (error) {
            if (this.#db.isTransaction) this.#db.exec('ROLLBACK');
            throw error;
          }
        } finally {
          this.#db.exec('PRAGMA foreign_keys=ON');
        }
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
