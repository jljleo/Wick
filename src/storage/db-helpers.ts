import type { DatabaseSync } from 'node:sqlite';
import { z } from 'zod';

export const nowIso = () => new Date().toISOString();

export function parseJsonRow<T>(schema: z.ZodType<T>, row: { data?: unknown } | undefined): T {
  return schema.parse(JSON.parse(z.string().parse(row?.data)));
}

export function runTransaction<T>(db: DatabaseSync, action: () => T): T {
  if (db.isTransaction) return action();
  db.exec('BEGIN IMMEDIATE');
  try {
    const value = action();
    db.exec('COMMIT');
    return value;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}
