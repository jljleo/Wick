/**
 * TEAR's `*.tear.ts` host runs in Bun, which does not ship `node:sqlite` (Bun 1.3).
 * The app's `Store` uses Node's synchronous SQLite API, so this preload aliases
 * `node:sqlite` to a thin `bun:sqlite` adapter. It is test-only; production keeps
 * the real Node built-in.
 */
import { mock } from 'bun:test';
import { Database } from 'bun:sqlite';

export class DatabaseSync {
  #db;

  constructor(path, options = {}) {
    this.#db = new Database(path, options.readOnly ? { readonly: true } : undefined);
  }

  prepare(sql) { return this.#db.prepare(sql); }

  exec(sql) { return this.#db.exec(sql); }

  close() { this.#db.close(); }

  get isTransaction() { return this.#db.inTransaction; }
}

mock.module('node:sqlite', () => ({ DatabaseSync }));
