import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { agentOpenSchema, newAgent } from '../src/core/agent-contract.ts';
import { taskRecordSchema } from '../src/storage/workspace-contract.ts';
import { Store } from '../src/storage/store.ts';

const id = '11111111-1111-4111-8111-111111111111';

test('task and browser session contracts contain no project or template identity', () => {
  const task = taskRecordSchema.parse({
    id, title: '查价格', primarySessionId: '22222222-2222-4222-8222-222222222222',
    paused: false, archivedAt: null, createdAt: '2026-11-11T00:00:00.000Z',
    updatedAt: '2026-11-11T00:00:00.000Z',
  });
  assert.equal('projectId' in task, false);

  const session = newAgent({
    title: '查价格',
    model: { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' },
  });
  assert.equal('projectId' in session, false);

  const input = {
    agentId: id,
    cwd: '/tmp/task',
    directory: '/tmp/pi',
    sessionDirectory: '/tmp/pi/sessions',
    sessionFile: null,
    instructions: '',
    settings: { provider: 'fixture', model: 'browser', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 },
  };
  assert.equal(agentOpenSchema.safeParse(input).success, true);
  assert.equal(agentOpenSchema.safeParse({
    ...input, definitionId: id, role: 'general', toolIds: ['repository', 'browser'], skillIds: ['planning'],
  }).success, false);
});

test('fresh task database contains no projects, templates, or delegated work tables', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-schema-'));
  const path = join(root, 'tasks.sqlite');
  const store = new Store(path);
  store.close();
  try {
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      const tables = new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(row => row.name));
      for (const forbidden of ['projects', 'manager_messages', 'runs', 'events', 'task_groups', 'agent_tasks', 'agent_definitions']) {
        assert.equal(tables.has(forbidden), false, forbidden);
      }
      for (const table of tables) {
        const columns = db.prepare(`PRAGMA table_info("${String(table).replaceAll('"', '""')}")`).all().map(row => row.name);
        assert.equal(columns.includes('project_id'), false, String(table));
        assert.equal(columns.includes('definition_id'), false, String(table));
      }
    } finally {
      db.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
