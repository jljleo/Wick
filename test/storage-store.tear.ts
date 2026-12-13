import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { Store } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';

type Act =
  | { op: 'create_task'; home: boolean }
  | { op: 'mark_home'; taskId: string }
  | { op: 'toggle_pause'; taskId: string; paused: boolean }
  | { op: 'archive_task'; taskId: string; archived: boolean }
  | { op: 'delete_task'; taskId: string }
  | { op: 'record_usage'; taskId: string; entryId: string; tokens: number };

type Reply = { ok: boolean; op: Act['op']; info?: string };

interface Snap {
  taskIds: string[];
  homeCount: number;
  workTaskCount: number;
  totalTaskCount: number;
  totalTokens: number;
  sumByTaskTokens: number;
  sumByModelTokens: number;
  expectedUniqueTokens: number;
  deletedTasksStillInUsage: number;
}

const DEFAULT_MODEL = { provider: 'openai', model: 'gpt-5', thinkingLevel: 'medium' as const };

class Harness {
  dir: string;
  store: Store;
  private taskSeq = 0;
  private recordedKeys = new Map<string, number>(); // `${sessionId}:${entryId}` -> tokens
  private taskToSession = new Map<string, string>();

  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'walla-store-tear-'));
    this.store = new Store(join(this.dir, 'tasks.sqlite'));
  }

  close() {
    this.store.close();
    rmSync(this.dir, { recursive: true, force: true });
  }

  async apply(action: Act): Promise<Reply> {
    try {
      if (action.op === 'create_task') {
        this.taskSeq += 1;
        const { task, session } = this.store.workspace.createTask({
          title: `任务 ${this.taskSeq}`,
          model: DEFAULT_MODEL,
          home: action.home,
        });
        this.taskToSession.set(task.id, session.id);
        return { ok: true, op: action.op, info: action.home ? 'home' : 'work' };
      }
      if (action.op === 'mark_home') {
        this.store.workspace.markHome(action.taskId);
        return { ok: true, op: action.op };
      }
      if (action.op === 'toggle_pause') {
        this.store.workspace.setPaused(action.taskId, action.paused);
        return { ok: true, op: action.op };
      }
      if (action.op === 'archive_task') {
        this.store.workspace.updateTask(action.taskId, {
          archivedAt: action.archived ? '2026-12-11T00:00:00.000Z' : null,
        });
        return { ok: true, op: action.op };
      }
      if (action.op === 'delete_task') {
        this.store.workspace.deleteTask(action.taskId);
        return { ok: true, op: action.op };
      }
      const sessionId = this.taskToSession.get(action.taskId);
      if (!sessionId) return { ok: false, op: action.op, info: 'no-session' };
      this.store.workspace.recordUsage(sessionId, null, {
        entryId: action.entryId,
        timestamp: '2026-12-11T00:00:00.000Z',
        provider: 'openai',
        model: 'gpt-5',
        input: action.tokens,
        output: 0,
        cacheRead: 0,
        cacheWrite: 0,
        totalTokens: action.tokens,
      });
      const key = `${sessionId}:${action.entryId}`;
      if (!this.recordedKeys.has(key)) this.recordedKeys.set(key, action.tokens);
      return { ok: true, op: action.op };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      return { ok: false, op: action.op, info: `${error.status}` };
    }
  }

  snapshot(): Snap {
    const tasks = this.store.workspace.tasks();
    const work = this.store.workspace.workTasks();
    const summary = this.store.workspace.usage();
    const sumByTaskTokens = summary.byTask.reduce((acc, item) => acc + item.totals.totalTokens, 0);
    const sumByModelTokens = summary.byModel.reduce((acc, item) => acc + item.totals.totalTokens, 0);
    let expectedUniqueTokens = 0;
    for (const val of this.recordedKeys.values()) expectedUniqueTokens += val;
    const deletedTasksStillInUsage = summary.byTask.filter(item => !item.available).length;
    return {
      taskIds: tasks.map(t => t.id),
      homeCount: tasks.filter(t => t.home).length,
      workTaskCount: work.length,
      totalTaskCount: tasks.length,
      totalTokens: summary.totals.totalTokens,
      sumByTaskTokens,
      sumByModelTokens,
      expectedUniqueTokens,
      deletedTasksStillInUsage,
    };
  }
}

const storeHost = host<Harness, Act, Reply, Snap>({
  open: () => new Harness(),
  close: app => app.close(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
});

export default test<Act, Record<string, never>, { store: typeof storeHost }>({
  id: 'storage-store-invariants',
  maxSteps: 14,
  concurrency: 2,
  hosts: { store: storeHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.store;
    const list: Choice<Act>[] = [
      choice<Act>({ op: 'create_task', home: false }, 3),
      choice<Act>({ op: 'create_task', home: true }, 2),
    ];
    for (const taskId of snap.taskIds.slice(-3)) {
      list.push(choice<Act>({ op: 'mark_home', taskId }, 1));
      list.push(choice<Act>({ op: 'toggle_pause', taskId, paused: true }, 1));
      list.push(choice<Act>({ op: 'toggle_pause', taskId, paused: false }, 1));
      list.push(choice<Act>({ op: 'archive_task', taskId, archived: true }, 1));
      list.push(choice<Act>({ op: 'archive_task', taskId, archived: false }, 1));
      list.push(choice<Act>({ op: 'delete_task', taskId }, 2));
      list.push(choice<Act>({ op: 'record_usage', taskId, entryId: 'e-1', tokens: 100 }, 2));
      list.push(choice<Act>({ op: 'record_usage', taskId, entryId: 'e-2', tokens: 250 }, 2));
    }
    return list;
  },
  act(w, action) {
    w.hosts.store.send(action);
  },
  check(w) {
    const snap = w.snapshots.store;
    assert(snap.homeCount <= 1, 'at-most-one-home-task', `homeCount=${snap.homeCount}`);
    expect(snap.workTaskCount + snap.homeCount, 'partition-work-plus-home').toEqual(snap.totalTaskCount);
    expect(snap.totalTokens, 'usage-idempotent-and-preserved-on-delete').toEqual(snap.expectedUniqueTokens);
    expect(snap.sumByTaskTokens, 'usage-byTask-conservation').toEqual(snap.totalTokens);
    expect(snap.sumByModelTokens, 'usage-byModel-conservation').toEqual(snap.totalTokens);
  },
});
