import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { z } from 'zod';
import { Store, SCHEMA_VERSION } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import { CognitionPreferences } from '../src/core/cognition-settings.ts';
import { seedV8Database } from './storage-v8-fixture.ts';

const seedV8 = (path: string) => seedV8Database(path, {
  title: '迁移前任务', timestamp: '2026-12-01T00:00:00.000Z', finishRun: true,
});

async function scratch(prefix: string) {
  const root = await mkdtemp(join(tmpdir(), prefix));
  return {
    root,
    path: join(root, 'tasks.sqlite'),
    async close() { await rm(root, { recursive: true, force: true }); },
  };
}

function version(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return (db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version; }
  finally { db.close(); }
}

function tableNames(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
      .all().map(row => String(row.name)));
  } finally { db.close(); }
}

function foreignKeyViolations(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return db.prepare('PRAGMA foreign_key_check').all(); }
  finally { db.close(); }
}

function usageRows(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare('SELECT session_id,entry_id,task_id,at,data FROM usage_records ORDER BY entry_id').all()
      .map(row => ({ ...row }));
  } finally { db.close(); }
}

function messageAndEventCounts(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return {
      messages: (db.prepare('SELECT COUNT(*) AS n FROM agent_messages').get() as { n: number }).n,
      events: (db.prepare('SELECT COUNT(*) AS n FROM agent_events').get() as { n: number }).n,
      turns: (db.prepare('SELECT COUNT(*) AS n FROM agent_turns').get() as { n: number }).n,
    };
  } finally { db.close(); }
}

test('A01-1 全新空库直接初始化为 v10 并包含 4 张认知表', async () => {
  const f = await scratch('codelead-cognition-fresh-');
  try {
    const store = new Store(f.path);
    store.close();
    assert.equal(SCHEMA_VERSION, 10);
    assert.equal(version(f.path), 10);
    const tables = tableNames(f.path);
    for (const table of ['memory_items', 'attention_items', 'retraction_tombstones', 'cognition_meta']) {
      assert.equal(tables.has(table), true, table);
    }
    for (const table of ['agents', 'agent_messages', 'agent_turns', 'agent_events', 'workspace_tasks',
      'task_participants', 'usage_records']) assert.equal(tables.has(table), true, table);
    assert.deepEqual(foreignKeyViolations(f.path), []);
  } finally {
    await f.close();
  }
});

test('A01-1 真实 v8 库自动迁移到 v10，历史会话、事件与用量账本零丢失', async () => {
  const f = await scratch('codelead-cognition-upgrade-');
  try {
    const seeded = seedV8(f.path);
    const beforeUsage = usageRows(f.path);
    const beforeCounts = messageAndEventCounts(f.path);
    assert.equal(version(f.path), 8);
    const store = new Store(f.path);
    try {
      assert.equal(version(f.path), 10);
      assert.equal(store.workspace.task(seeded.taskId).title, '迁移前任务');
      assert.equal(store.workspace.taskUsage(seeded.taskId)?.totalTokens, 20);
      assert.equal(store.workspace.usage().entries, 2);
      assert.equal(store.agents.messages(seeded.sessionId).length > 0, true);
      assert.equal(store.cognition.listActiveMemories('2026-12-13T00:00:00.000Z').length, 0);
    } finally { store.close(); }
    const tables = tableNames(f.path);
    for (const table of ['memory_items', 'attention_items', 'retraction_tombstones', 'cognition_meta']) {
      assert.equal(tables.has(table), true, table);
    }
    assert.deepEqual(usageRows(f.path), beforeUsage);
    assert.deepEqual(messageAndEventCounts(f.path), beforeCounts);
    assert.deepEqual(foreignKeyViolations(f.path), []);
    const reopened = new Store(f.path);
    try { assert.equal(reopened.workspace.usage().entries, 2); }
    finally { reopened.close(); }
  } finally {
    await f.close();
  }
});

test('A01-2 数据库版本高于 v10 时抛 409 且原文件字节不变', async () => {
  const f = await scratch('codelead-cognition-newer-');
  try {
    const db = new DatabaseSync(f.path);
    db.exec('PRAGMA user_version=11; CREATE TABLE future_projection(id TEXT PRIMARY KEY);');
    db.close();
    const before = await readFile(f.path);
    assert.throws(() => new Store(f.path), error => error instanceof UserError && error.status === 409);
    assert.deepEqual(await readFile(f.path), before);
  } finally {
    await f.close();
  }
});

test('A01-2 迁移中途失败完整回滚：版本仍为 v8、无残缺认知表且原库可读', async () => {
  const f = await scratch('codelead-cognition-rollback-');
  try {
    const seeded = seedV8(f.path);
    const beforeUsage = usageRows(f.path);
    const db = new DatabaseSync(f.path);
    // A conflicting legacy object makes the second index statement fail after the first tables exist.
    db.exec('CREATE TABLE retraction_tombstones(id TEXT PRIMARY KEY);');
    db.close();
    assert.throws(() => new Store(f.path), /topic_fingerprint/);
    assert.equal(version(f.path), 8);
    assert.equal(tableNames(f.path).has('memory_items'), false);
    assert.deepEqual(usageRows(f.path), beforeUsage);
    const raw = new DatabaseSync(f.path, { readOnly: true });
    try { assert.equal(raw.prepare('PRAGMA foreign_key_check').all().length, 0); }
    finally { raw.close(); }
    // Removing the conflicting object lets the same file upgrade cleanly: nothing was corrupted.
    const repair = new DatabaseSync(f.path);
    repair.exec('DROP TABLE retraction_tombstones;');
    repair.close();
    const store = new Store(f.path);
    try {
      assert.equal(version(f.path), 10);
      assert.equal(store.workspace.taskUsage(seeded.taskId)?.input, 6);
      assert.equal(tableNames(f.path).has('retraction_tombstones'), true);
    } finally { store.close(); }
  } finally {
    await f.close();
  }
});

test('A01-3 记忆与关注更新强制 CAS 版本校验，陈旧写入返回明确冲突', async () => {
  const f = await scratch('codelead-cognition-cas-');
  try {
    const store = new Store(f.path);
    try {
      const created = store.cognition.upsertMemory({
        id: 'memory-1', scope: 'project', scopeKey: 'CodeLead', condition: '汇报进展',
        content: '先给结论再给细节', origin: 'explicit', evidenceRefs: ['session:a'],
        nowIso: '2026-12-01T00:00:00.000Z',
      });
      assert.equal(created.ok, true);
      assert.equal(created.ok && created.item.version, 1);
      const duplicate = store.cognition.upsertMemory({
        id: 'memory-1', scope: 'global', content: '重复插入', origin: 'explicit',
        nowIso: '2026-12-01T00:00:00.000Z',
      });
      assert.deepEqual(duplicate, { ok: false, code: 'duplicate', current: created.ok ? created.item : null });
      const corrected = store.cognition.upsertMemory({
        id: 'memory-1', scope: 'project', scopeKey: 'CodeLead', condition: '汇报进展',
        content: '先给结论，再给三条细节', origin: 'explicit', expectedVersion: 1,
        nowIso: '2026-12-02T00:00:00.000Z',
      });
      assert.equal(corrected.ok, true);
      assert.equal(corrected.ok && corrected.item.version, 2);
      const stale = store.cognition.upsertMemory({
        id: 'memory-1', scope: 'global', content: '陈旧窗口覆盖', origin: 'explicit',
        expectedVersion: 1, nowIso: '2026-12-03T00:00:00.000Z',
      });
      assert.deepEqual(stale, { ok: false, code: 'version_conflict', current: corrected.ok ? corrected.item : null });
      assert.deepEqual(store.cognition.listActiveMemories('2026-12-03T00:00:00.000Z').map(item => item.content),
        ['先给结论，再给三条细节']);
      const missing = store.cognition.upsertMemory({
        id: 'memory-missing', scope: 'global', content: '不存在', origin: 'inferred',
        expectedVersion: 1, nowIso: '2026-12-03T00:00:00.000Z',
      });
      assert.deepEqual(missing, { ok: false, code: 'not_found', current: null });

      const attention = store.cognition.upsertAttention({
        id: 'attention-1', summary: '周五前给出阶段 A 验收', dueAt: '2026-12-18T00:00:00.000Z',
        linkedTaskIds: [], evidenceRef: 'session:a', nowIso: '2026-12-01T00:00:00.000Z',
      });
      assert.equal(attention.ok, true);
      const resolved = store.cognition.resolveAttention({
        id: 'attention-1', expectedVersion: 1, status: 'resolved', nowIso: '2026-12-02T00:00:00.000Z',
      });
      assert.equal(resolved.ok, true);
      assert.equal(resolved.ok && resolved.item.status, 'resolved');
      assert.deepEqual(store.cognition.listActiveAttentions('2026-12-03T00:00:00.000Z'), []);
      const staleResolve = store.cognition.resolveAttention({
        id: 'attention-1', expectedVersion: 1, status: 'cancelled', nowIso: '2026-12-03T00:00:00.000Z',
      });
      assert.deepEqual(staleResolve, { ok: false, code: 'version_conflict', current: resolved.ok ? resolved.item : null });
    } finally { store.close(); }
  } finally {
    await f.close();
  }
});

test('A01-3 撤回在同一事务写入墓碑，墓碑插入失败时记忆保持原状', async () => {
  const f = await scratch('codelead-cognition-tombstone-');
  const sessionId = '11111111-1111-4111-8111-111111111111';
  const otherSession = '22222222-2222-4222-8222-222222222222';
  try {
    const store = new Store(f.path);
    try {
      for (const id of ['memory-1', 'memory-2']) {
        store.cognition.upsertMemory({
          id, scope: 'global', content: `偏好 ${id}`, origin: 'explicit',
          nowIso: '2026-12-01T00:00:00.000Z',
        });
      }
      const tombstone = {
        id: 'tombstone-1', topicFingerprint: 'preference:reporting-length', summary: '汇报偏好已撤回',
        evidenceCutoffId: 'turn-42', sessionId, retractedAt: '2026-12-02T00:00:00.000Z',
      };
      const retracted = store.cognition.markMemoryRetractedWithTombstone({
        id: 'memory-1', expectedVersion: 1, tombstone, nowIso: '2026-12-02T00:00:00.000Z',
      });
      assert.equal(retracted.ok, true);
      assert.equal(retracted.ok && retracted.item.status, 'retracted');
      assert.equal(retracted.ok && retracted.item.version, 2);
      assert.deepEqual(store.cognition.listActiveMemories('2026-12-03T00:00:00.000Z').map(item => item.id),
        ['memory-2']);
      assert.deepEqual(store.cognition.listTombstones(sessionId).map(item => item.id), ['tombstone-1']);
      assert.deepEqual(store.cognition.listTombstones(otherSession), []);

      // Reusing the tombstone identity makes the insert fail after the memory update: both must roll back.
      assert.throws(() => store.cognition.markMemoryRetractedWithTombstone({
        id: 'memory-2', expectedVersion: 1, tombstone, nowIso: '2026-12-03T00:00:00.000Z',
      }));
      assert.deepEqual(store.cognition.listActiveMemories('2026-12-03T00:00:00.000Z').map(item => item.id),
        ['memory-2']);
      const stale = store.cognition.markMemoryRetractedWithTombstone({
        id: 'memory-1', expectedVersion: 1, tombstone: { ...tombstone, id: 'tombstone-2' },
        nowIso: '2026-12-03T00:00:00.000Z',
      });
      assert.equal(stale.ok, false);
      assert.equal(!stale.ok && stale.code, 'version_conflict');
    } finally { store.close(); }
  } finally {
    await f.close();
  }
});

test('A01-4 expireStaleItems 过期不删除原始行且不误伤未到期条目', async () => {
  const f = await scratch('codelead-cognition-expire-');
  try {
    const store = new Store(f.path);
    try {
      store.cognition.upsertMemory({
        id: 'memory-due', scope: 'temporary', content: '临时偏好', origin: 'explicit',
        expiresAt: '2026-12-02T00:00:00.000Z', nowIso: '2026-12-01T00:00:00.000Z',
      });
      store.cognition.upsertMemory({
        id: 'memory-future', scope: 'global', content: '长期偏好', origin: 'explicit',
        expiresAt: '2027-01-01T00:00:00.000Z', nowIso: '2026-12-01T00:00:00.000Z',
      });
      store.cognition.upsertAttention({
        id: 'attention-due', summary: '已到期关注', dueAt: '2026-12-02T00:00:00.000Z',
        linkedTaskIds: [], nowIso: '2026-12-01T00:00:00.000Z',
      });
      store.cognition.upsertAttention({
        id: 'attention-future', summary: '未到期关注', dueAt: '2027-01-01T00:00:00.000Z',
        linkedTaskIds: [], nowIso: '2026-12-01T00:00:00.000Z',
      });
      assert.deepEqual(store.cognition.expireStaleItems('2026-12-03T00:00:00.000Z'),
        { memories: 1, attentions: 1 });
      assert.deepEqual(store.cognition.listActiveMemories('2026-12-03T00:00:00.000Z').map(item => item.id),
        ['memory-future']);
      assert.deepEqual(store.cognition.listActiveAttentions('2026-12-03T00:00:00.000Z').map(item => item.id),
        ['attention-future']);
      assert.equal(store.cognition.expireStaleItems('2026-12-03T00:00:00.000Z').memories, 0);
    } finally { store.close(); }
    const raw = new DatabaseSync(f.path, { readOnly: true });
    try {
      assert.equal((raw.prepare('SELECT COUNT(*) AS n FROM memory_items').get() as { n: number }).n, 2);
      assert.equal((raw.prepare("SELECT status FROM memory_items WHERE id='memory-due'").get() as { status: string }).status,
        'expired');
    } finally { raw.close(); }
  } finally {
    await f.close();
  }
});

test('A01-4 cognition_meta 以 JSON 水位线原子读写', async () => {
  const f = await scratch('codelead-cognition-meta-');
  try {
    const store = new Store(f.path);
    try {
      assert.equal(store.cognition.getMeta('dreamer', z.object({ watermark: z.string() }).strict()), null);
      store.cognition.setMeta('dreamer', { watermark: 'message:42', dreamsToday: 1 }, '2026-12-01T00:00:00.000Z');
      assert.deepEqual(store.cognition.getMeta('dreamer',
        z.object({ watermark: z.string(), dreamsToday: z.number().int() }).strict()),
      { watermark: 'message:42', dreamsToday: 1 });
      store.cognition.setMeta('dreamer', { watermark: 'message:60', dreamsToday: 2 }, '2026-12-02T00:00:00.000Z');
      assert.deepEqual(store.cognition.getMeta('dreamer',
        z.object({ watermark: z.string(), dreamsToday: z.number().int() }).strict()),
      { watermark: 'message:60', dreamsToday: 2 });
    } finally { store.close(); }
  } finally {
    await f.close();
  }
});

test('A01-5 首次读取无文件返回默认值，保存使用 0o600 原子替换', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-cognition-settings-'));
  const directory = join(root, 'data');
  try {
    const preferences = new CognitionPreferences(directory);
    assert.deepEqual(await preferences.load(), {
      version: 1, enabled: true, dreamerEnabled: true, idleThresholdMinutes: 10,
      maxDreamsPerDay: 2, allowOnBattery: false, dreamerModel: null,
    });
    const saved = await preferences.set({ idleThresholdMinutes: 15, allowOnBattery: true });
    assert.equal(saved.idleThresholdMinutes, 15);
    assert.equal(saved.allowOnBattery, true);
    const file = join(directory, 'cognition-settings.json');
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual((await readdir(directory)).filter(name => name.endsWith('.tmp')), []);
    assert.deepEqual(await new CognitionPreferences(directory).load(), saved);
    const merged = await Promise.all([
      preferences.set({ maxDreamsPerDay: 5 }),
      preferences.set({ dreamerEnabled: false }),
    ]);
    assert.equal(merged[1].maxDreamsPerDay, 5);
    assert.equal(merged[1].dreamerEnabled, false);
    assert.equal(merged[1].idleThresholdMinutes, 15);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('A01-5 非法字段、越界数值与未知键由 Zod 拒绝且不覆盖磁盘文件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-cognition-settings-invalid-'));
  const directory = join(root, 'data');
  try {
    const preferences = new CognitionPreferences(directory);
    await preferences.set({ idleThresholdMinutes: 20 });
    const file = join(directory, 'cognition-settings.json');
    const before = await readFile(file);
    await assert.rejects(preferences.set({ idleThresholdMinutes: 1 }), /校验|invalid|too small|>=/i);
    await assert.rejects(preferences.set({ maxDreamsPerDay: 7 }), /校验|invalid|too big|<=/i);
    await assert.rejects(preferences.set({ unknownKey: true } as never), /校验|unrecognized|unknown/i);
    assert.deepEqual(await readFile(file), before);
    assert.equal((await preferences.load()).idleThresholdMinutes, 20);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('A01-5 磁盘 JSON 损坏时保留原文件并抛出明确错误', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-cognition-settings-corrupt-'));
  const directory = join(root, 'data');
  try {
    const preferences = new CognitionPreferences(directory);
    await preferences.set({ maxDreamsPerDay: 3 });
    const file = join(directory, 'cognition-settings.json');
    await writeFile(file, '{ not json', { mode: 0o600 });
    const before = await readFile(file);
    await assert.rejects(preferences.load(), error => error instanceof UserError && error.status === 500);
    await assert.rejects(preferences.set({ enabled: true }), error => error instanceof UserError && error.status === 500);
    assert.deepEqual(await readFile(file), before);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
