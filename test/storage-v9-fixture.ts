import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { AGENT_SCHEMA, AgentRecords } from '../src/storage/agent-store.ts';
import { WORKSPACE_SCHEMA, WorkspaceRecords } from '../src/storage/workspace-store.ts';
import { COGNITION_SCHEMA, CognitionRecords } from '../src/storage/cognition-store.ts';

const model = { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' as const };

/**
 * Seeds a genuine v9 database (agent + workspace + cognition DDL, `user_version=9`) and, when a
 * data directory is supplied, the untouched `data/pi/*` files an upgrade must preserve.
 * Rows are created through production record classes so the fixture cannot drift from the schema.
 */
export function seedV9Database(path: string, options: {
  title?: string;
  timestamp?: string;
  dataDirectory?: string;
} = {}) {
  const piSettings = '{"model":"keep"}\n';
  const piAuth = '{"token":"keep"}\n';
  if (options.dataDirectory) {
    mkdirSync(join(options.dataDirectory, 'pi'), { recursive: true });
    writeFileSync(join(options.dataDirectory, 'pi', 'settings.json'), piSettings);
    writeFileSync(join(options.dataDirectory, 'pi', 'auth.json'), piAuth);
  }
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
    db.exec(`${AGENT_SCHEMA}\n${WORKSPACE_SCHEMA}\n${COGNITION_SCHEMA}`);
    db.exec('PRAGMA user_version=9');
    const agents = new AgentRecords(db);
    const workspace = new WorkspaceRecords(db, agents);
    const cognition = new CognitionRecords(db);
    const timestamp = options.timestamp ?? '2026-11-02T00:00:00.000Z';
    const { task, session } = workspace.createTask({ title: options.title ?? '升级前任务', model });
    const run = agents.startTurn(session.id, '升级前运行', null);
    agents.event(session.id, run.id, { kind: 'status', text: '迁移前事件', exitCode: null });
    agents.finishTurn(session.id, run.id, 'succeeded', '已完成', null);
    for (const entryId of ['usage-a', 'usage-b']) {
      workspace.recordUsage(session.id, run.id, {
        entryId, timestamp, provider: 'fixture', model: 'browser',
        input: 3, output: 2, cacheRead: 1, cacheWrite: 4, totalTokens: 10,
      });
    }
    const memory = cognition.upsertMemory({
      id: 'memory-v9', scope: 'global', content: '升级前记忆', origin: 'explicit',
      evidenceRefs: ['session:v9'], nowIso: timestamp,
    });
    if (!memory.ok) throw new Error('v9 fixture failed to seed memory');
    db.prepare(`INSERT INTO attention_items(id,summary,linked_task_ids_json,created_at,updated_at)
      VALUES(?,?,?,?,?)`).run('attention-v9', '升级前关注', JSON.stringify([task.id]), timestamp, timestamp);
    return {
      taskId: task.id, sessionId: session.id, runId: run.id,
      memoryId: memory.item.id, attentionId: 'attention-v9',
      piSettings, piAuth,
    };
  } finally {
    db.close();
  }
}
