import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.ts';
import { projectId } from '../src/domain.ts';
import { BUILTIN_AGENTS } from '../src/workspace-contract.ts';

const model = { provider: 'faux', model: 'model-a', thinkingLevel: 'medium' } as const;
async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'workspace-store-'));
  const path = join(directory, 'state.sqlite');
  const store = new Store(path);
  const project = store.add({ id: projectId.parse(randomUUID()), path: directory, name: '项目', createdAt: new Date().toISOString() });
  return { store, project, path, async close() { store.close(); await rm(directory, { recursive: true, force: true }); } };
}

test('配置复用、任务会话隔离，同任务重复加入复用旧快照和上下文', async () => {
  const f = await fixture();
  try {
    const w = f.store.workspace;
    assert.equal(w.definitions().length, 4);
    const definition = w.definition(BUILTIN_AGENTS.general);
    const a = w.createTask({ projectId: f.project.id, title: '任务A', definition, model });
    const b = w.createTask({ projectId: f.project.id, title: '任务B', definition, model });
    assert.notEqual(a.task.id, a.session.id);
    assert.notEqual(a.session.id, b.session.id);
    assert.equal(a.task.primarySessionId, a.session.id);
    const research = w.definition(BUILTIN_AGENTS.research);
    const child = w.joinTask(a.task.id, research, model);
    w.saveDefinition({ id: research.id, name: '新研究', instructions: '新职责', role: research.role,
      model: research.model, toolIds: research.toolIds, skillIds: research.skillIds });
    const again = w.joinTask(a.task.id, w.definition(research.id), model);
    assert.equal(again.session.id, child.session.id);
    assert.equal(again.participant.definition.instructions, research.instructions);
    assert.equal(w.participants(a.task.id).length, 2);
    assert.equal(w.forSession(child.session.id)?.taskId, a.task.id);
    assert.throws(() => w.participant(b.task.id, child.session.id), /参与|归属|找不到/);
    w.setPaused(a.task.id, true);
    assert.equal(w.task(a.task.id).paused, true);
    assert.equal(w.tasks(f.project.id).length, 2);
    assert.equal(w.forSession(randomUUID()), null);
  } finally { await f.close(); }
});

test('配置权限和停用校验，停用不改变已有参与者', async () => {
  const f = await fixture();
  try {
    const w = f.store.workspace, general = w.definition(BUILTIN_AGENTS.general);
    const input = { name: '自定义', role: 'specialist', instructions: '审阅', model: null, toolIds: ['repository'], skillIds: ['review'] } as const;
    const custom = w.saveDefinition({ ...input, toolIds: [...input.toolIds], skillIds: [...input.skillIds] });
    const a = w.createTask({ projectId: f.project.id, title: '任务', definition: general, model });
    w.joinTask(a.task.id, custom, model);
    w.archiveDefinition(custom.id, true);
    assert.equal(w.definitions().length, 4);
    assert.equal(w.definitions({ includeArchived: true }).length, 5);
    assert.equal(w.participants(a.task.id)[1]?.definition.archived, false);
    assert.throws(() => w.archiveDefinition(general.id, true), /内置|停用/);
    assert.throws(() => w.archiveDefinition(BUILTIN_AGENTS.manager, true), /内置|停用/);
    const { builtin: _builtin, archived: _archived, createdAt: _createdAt, updatedAt: _updatedAt, ...generalInput } = general;
    assert.throws(() => w.saveDefinition({ ...generalInput, role: 'specialist' }), /内置|角色/);
    assert.throws(() => w.saveDefinition({ ...input, toolIds: ['delegate'], skillIds: ['review'] }), /委派|权限|delegate/);
    assert.throws(() => w.createTask({ projectId: f.project.id, title: '停用', definition: custom, model }), /停用/);
  } finally { await f.close(); }
});

test('新任务与首会话原子写入，参与者删除门禁失败回滚整个任务', async () => {
  const f = await fixture();
  const db = new DatabaseSync(f.path);
  try {
    const w = f.store.workspace, definition = w.definition(BUILTIN_AGENTS.general);
    db.exec("CREATE TRIGGER reject_task BEFORE INSERT ON workspace_tasks BEGIN SELECT RAISE(ABORT, 'reject task'); END;");
    assert.throws(() => w.createTask({ projectId: f.project.id, title: '失败', definition, model }), /reject task/);
    assert.equal(f.store.agents.all().length, 0);
    db.exec('DROP TRIGGER reject_task');
    const a = w.createTask({ projectId: f.project.id, title: '任务', definition, model });
    const child = w.joinTask(a.task.id, w.definition(BUILTIN_AGENTS.research), model);
    const run = f.store.agents.startTurn(f.project.id, child.session.id, '运行中', null);
    assert.throws(() => w.deleteTask(a.task.id), /未结束|无法删除/);
    assert.equal(w.participants(a.task.id).length, 2);
    assert.equal(f.store.agents.all().length, 2);
    f.store.agents.finishTurn(f.project.id, child.session.id, run.id, 'cancelled', null, null);
    w.deleteTask(a.task.id);
    assert.deepEqual(w.tasks(), []);
    assert.deepEqual(f.store.agents.all(), []);
  } finally { db.close(); await f.close(); }
});

test('BUG-0091：本地日期筛选与按日期聚合使用相同 IANA 时区，原始记录 UTC 不变', async () => {
  const f = await fixture();
  try {
    const w = f.store.workspace;
    const task = w.createTask({ projectId: f.project.id, title: '本地日期', definition: w.definition(BUILTIN_AGENTS.general), model });
    const entry = { entryId: 'local-day', timestamp: '2026-11-02T00:30:00.000Z', provider: 'faux', model: 'model-a',
      input: 3, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 5 };
    w.recordUsage(task.session.id, null, entry);
    const local = w.usage({ from: '2026-11-01T07:00:00.000Z', to: '2026-11-02T08:00:00.000Z', timeZone: 'America/Los_Angeles' });
    assert.equal(local.entries, 1);
    assert.deepEqual(local.byDay.map(day => day.date), ['2026-11-01']);
    assert.deepEqual(w.usage().byDay.map(day => day.date), ['2026-11-02']);
    assert.equal(w.usage({ timeZone: 'Asia/Shanghai' }).byDay[0]?.date, '2026-11-02');
    assert.throws(() => w.usage({ timeZone: 'not-a-time-zone' }), /timeZone|时区|Invalid/);
  } finally { await f.close(); }
});

test('实际用量按entry去重、快照归因、排他时间筛选；删除任务和项目保留统计', async () => {
  const f = await fixture();
  try {
    const w = f.store.workspace;
    const a = w.createTask({ projectId: f.project.id, title: '可追溯', definition: w.definition(BUILTIN_AGENTS.general), model });
    const child = w.joinTask(a.task.id, w.definition(BUILTIN_AGENTS.research), model);
    const entry = { entryId: 'entry1', timestamp: '2026-11-02T00:00:00.000Z', provider: 'faux', model: 'model-a', input: 10, output: 5, cacheRead: 3, cacheWrite: 2, totalTokens: 20 };
    w.recordUsage(a.session.id, null, { ...entry, timestamp: '2026-11-02T00:00:00Z' });
    w.recordUsage(a.session.id, null, entry);
    w.recordUsage(child.session.id, null, { ...entry, timestamp: '2026-11-03T00:00:00.000Z' });
    assert.equal(w.usage().entries, 2);
    assert.equal(w.usage().totals.totalTokens, 40);
    assert.equal(w.taskUsage(a.task.id)?.totalTokens, 40);
    assert.equal(w.usage({ definitionId: BUILTIN_AGENTS.research }).totals.totalTokens, 20);
    assert.equal(w.usage({ to: '2026-11-03T00:00:00.000Z' }).entries, 1);
    assert.equal(w.usage({ to: '2026-11-02T00:00:00Z' }).entries, 0);
    assert.equal(w.usage({ from: '2026-11-02T00:00:00.001Z' }).entries, 1);
    assert.equal(w.usage({ from: '2026-11-03T00:00:00.000Z', provider: 'faux', model: 'model-a', projectId: f.project.id, taskId: a.task.id }).entries, 1);
    assert.equal(w.usage({ model: 'other' }).entries, 0);
    assert.throws(() => w.recordUsage(a.session.id, randomUUID(), entry), /执行|归属|找不到/);
    assert.throws(() => w.recordUsage(a.session.id, null, { ...entry, input: -1 }));
    w.deleteTask(a.task.id);
    assert.equal(w.usage().byTask[0]?.available, false);
    assert.equal(w.usage().byTask[0]?.title, '可追溯');
    assert.equal(w.usage().totals.totalTokens, 40);
    f.store.deleteProject(f.project.id);
    assert.equal(w.usage({ projectId: f.project.id }).totals.totalTokens, 40);
  } finally { await f.close(); }
});
