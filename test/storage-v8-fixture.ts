import { DatabaseSync } from 'node:sqlite';
import { AGENT_SCHEMA, AgentRecords } from '../src/storage/agent-store.ts';
import { WORKSPACE_SCHEMA, WorkspaceRecords } from '../src/storage/workspace-store.ts';

const model = { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' as const };

/**
 * Seeds a genuine v8 database. The v8 agent/workspace DDL is byte-identical to the current
 * agent/workspace schema because v9 only adds cognition tables; rows go through production records.
 */
export function seedV8Database(path: string, options: {
  title?: string;
  timestamp?: string;
  finishRun?: boolean;
} = {}) {
  const db = new DatabaseSync(path, { timeout: 5000 });
  try {
    db.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
    db.exec(`${AGENT_SCHEMA}\n${WORKSPACE_SCHEMA}`);
    db.exec('PRAGMA user_version=8');
    const agents = new AgentRecords(db);
    const workspace = new WorkspaceRecords(db, agents);
    const { task, session } = workspace.createTask({ title: options.title ?? '升级前任务', model });
    const run = agents.startTurn(session.id, '升级前运行', null);
    agents.event(session.id, run.id, { kind: 'status', text: '迁移前事件', exitCode: null });
    if (options.finishRun) agents.finishTurn(session.id, run.id, 'succeeded', '已完成', null);
    for (const entryId of ['usage-a', 'usage-b']) {
      workspace.recordUsage(session.id, run.id, {
        entryId, timestamp: options.timestamp ?? '2026-11-02T00:00:00.000Z',
        provider: 'fixture', model: 'browser',
        input: 3, output: 2, cacheRead: 1, cacheWrite: 4, totalTokens: 10,
      });
    }
    return { taskId: task.id, sessionId: session.id, runId: run.id };
  } finally {
    db.close();
  }
}
