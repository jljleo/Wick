import { mkdtempSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { Store } from '../src/storage/store.ts';
import { UserError } from '../src/storage/domain.ts';
import { Workbench } from '../src/core/workbench.ts';
import { ScreenCapability } from '../src/screen/screen-capability.ts';
import { ScreenPreferences } from '../src/screen/screen-preferences.ts';
import { FakeRuntime, settings, waitForAbort } from './agent-fixture.ts';

type TaskSlot = 't1' | 't2';
type OpKey = '00000000-0000-4000-8000-0000000000a1' | '00000000-0000-4000-8000-0000000000b2';
type ReqKey = '00000000-0000-4000-8000-000000000101' | '00000000-0000-4000-8000-000000000102';

type Act =
  | { op: 'create_task'; slot: TaskSlot; opKey: OpKey; title: string }
  | { op: 'ensure_home' }
  | { op: 'send_msg'; slot: TaskSlot; reqKey: ReqKey; text: string; slow: boolean; withImage: boolean }
  | { op: 'pause'; slot: TaskSlot }
  | { op: 'intervene'; slot: TaskSlot; reqKey: ReqKey; text: string }
  | { op: 'cancel'; slot: TaskSlot }
  | { op: 'archive'; slot: TaskSlot; archived: boolean }
  | { op: 'delete'; slot: TaskSlot }
  | { op: 'try_delete_home' }
  | { op: 'try_archive_home' }
  | { op: 'wait_all' };

type Reply = { ok: boolean; op: Act['op']; info?: string };

interface Snap {
  homeExists: boolean;
  taskCount: number;
  hasRunningRun: boolean;
  runningRunRows: number;
  totalUsageTokens: number;
  minObservedUsageTokens: number;
  idempotencyViolation: string | null;
  writeGateViolation: string | null;
  quarantineEntries: number;
  slots: Record<TaskSlot, { exists: boolean; archived: boolean; paused: boolean }>;
}

const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

class WorkbenchHarness {
  root: string;
  store: Store;
  screen: ScreenCapability;
  runtime: FakeRuntime;
  wb: Workbench;

  slotIds: Record<TaskSlot, string | null> = { t1: null, t2: null };
  opTaskMap = new Map<string, string>();
  reqRunMap = new Map<string, string>();
  minObservedUsageTokens = 0;
  idempotencyViolation: string | null = null;
  writeGateViolation: string | null = null;
  private slowTurns = new Set<string>();

  constructor() {
    this.root = mkdtempSync(join(tmpdir(), 'walla-tear-wb-e2e-'));
    const dataDir = join(this.root, 'data');
    this.store = new Store(join(dataDir, 'tasks.sqlite'));
    this.screen = new ScreenCapability({
      preferences: new ScreenPreferences(dataDir),
      stagedTtlMs: 0,
    });
    this.runtime = new FakeRuntime(async turn => {
      turn.onEvent({
        kind: 'status',
        text: '正在处理',
        exitCode: null,
        usage: {
          entryId: `u-${turn.id}`,
          timestamp: '2026-12-11T00:00:00.000Z',
          input: 100,
          output: 50,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: 150,
          provider: 'fixture',
          model: 'model',
        },
      });
      if (this.slowTurns.has(turn.text)) {
        await Promise.race([
          waitForAbort(turn.signal),
          new Promise<void>(resolve => setTimeout(resolve, 25)),
        ]);
        turn.signal.throwIfAborted();
      }
      return { text: `完成：${turn.text}` };
    });
    this.wb = new Workbench({
      store: this.store,
      agent: this.runtime,
      directory: dataDir,
      settings,
      idleMs: 600_000,
      screen: this.screen,
      supportsImage: () => true,
    });
  }

  private getTaskState(id: string | null): { id: string; archived: boolean; paused: boolean } | null {
    if (!id) return null;
    try {
      const t = this.store.workspace.task(id);
      return { id: t.id, archived: t.archivedAt !== null, paused: t.paused };
    } catch {
      return null;
    }
  }

  private usageTokens(): number {
    let total = 0;
    for (const u of this.store.workspace.taskUsageAll().values()) {
      total += u.totalTokens;
    }
    return total;
  }

  async apply(action: Act): Promise<Reply> {
    try {
      if (action.op === 'ensure_home') {
        this.wb.ensureHome();
        return { ok: true, op: action.op };
      }
      if (action.op === 'create_task') {
        const key = `${action.opKey}:${action.title}`;
        const created = this.wb.createTask({ title: action.title, operationId: action.opKey });
        const prev = this.opTaskMap.get(key);
        if (prev && prev !== created.id) {
          this.idempotencyViolation = `operationId ${action.opKey} returned ${created.id} instead of ${prev}`;
        }
        this.opTaskMap.set(key, created.id);
        this.slotIds[action.slot] = created.id;
        return { ok: true, op: action.op, info: 'created' };
      }
      if (action.op === 'try_delete_home') {
        const home = this.wb.ensureHome();
        await this.wb.deleteTask(home.id);
        this.writeGateViolation = 'home task was deleted!';
        return { ok: true, op: action.op };
      }
      if (action.op === 'try_archive_home') {
        const home = this.wb.ensureHome();
        await this.wb.archiveTask({ taskId: home.id, archived: true });
        this.writeGateViolation = 'home task was archived!';
        return { ok: true, op: action.op };
      }
      if (action.op === 'wait_all') {
        for (const id of Object.values(this.slotIds)) {
          if (!id) continue;
          try {
            const task = this.store.workspace.task(id);
            await this.wb.wait(task.primarySessionId);
          } catch { /* deleted */ }
        }
        return { ok: true, op: action.op };
      }

      const st = this.getTaskState(this.slotIds[action.slot]);
      if (!st) return { ok: false, op: action.op, info: 'no_task' };

      if (action.op === 'send_msg') {
        const text = action.slow ? `[slow] ${action.text}` : action.text;
        if (action.slow) this.slowTurns.add(text);
        let stagedImageIds: string[] | undefined;
        if (action.withImage) {
          const view = await this.screen.stageRawImage({
            source: 'paste',
            label: '截图',
            mimeType: 'image/png',
            bytes: PNG_BYTES,
          });
          stagedImageIds = [view.id];
        }
        // Staging can overlap archive, pause or slot reuse. Check the original task at send time.
        const current = action.withImage ? this.getTaskState(st.id) : st;
        if (!current) return { ok: false, op: action.op, info: 'no_task' };
        const wasBlocked = current.archived || current.paused;
        const reqKey = `${st.id}:${action.reqKey}:${text}:${action.withImage}`;
        const res = this.wb.sendTaskMessage({
          taskId: st.id,
          text,
          requestId: action.withImage ? undefined : action.reqKey,
          stagedImageIds,
        });
        if (!action.withImage) {
          const prev = this.reqRunMap.get(reqKey);
          if (prev && prev !== res.runId) {
            this.idempotencyViolation = `requestId ${action.reqKey} returned ${res.runId} instead of ${prev}`;
          }
          if (!prev && wasBlocked) {
            this.writeGateViolation = `sendTaskMessage succeeded on archived=${current.archived}/paused=${current.paused} task`;
          }
          this.reqRunMap.set(reqKey, res.runId);
        } else if (wasBlocked) {
          this.writeGateViolation = `sendTaskMessage(withImage) succeeded on archived=${current.archived}/paused=${current.paused} task`;
        }
        return { ok: true, op: action.op, info: 'sent' };
      }
      if (action.op === 'pause') {
        await this.wb.pauseTask(st.id);
        return { ok: true, op: action.op };
      }
      if (action.op === 'intervene') {
        const wasNotPaused = !st.paused;
        const res = this.wb.interveneTask({
          taskId: st.id,
          text: action.text,
          requestId: action.reqKey,
        });
        const reqKey = `${st.id}:int:${action.reqKey}:${action.text}`;
        const prev = this.reqRunMap.get(reqKey);
        if (!prev && (wasNotPaused || st.archived)) {
          this.writeGateViolation = `interveneTask succeeded when paused=${st.paused}, archived=${st.archived}`;
        }
        this.reqRunMap.set(reqKey, res.runId);
        return { ok: true, op: action.op };
      }
      if (action.op === 'cancel') {
        await this.wb.cancelTask(st.id);
        return { ok: true, op: action.op };
      }
      if (action.op === 'archive') {
        await this.wb.archiveTask({ taskId: st.id, archived: action.archived });
        return { ok: true, op: action.op };
      }
      await this.wb.deleteTask(st.id);
      this.slotIds[action.slot] = null;
      return { ok: true, op: action.op };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      return { ok: false, op: action.op, info: `${error.status}:${error.message.slice(0, 40)}` };
    }
  }

  snapshot(): Snap {
    const qDir = join(this.root, 'data', '.delete-quarantine');
    const quarantineEntries = existsSync(qDir) ? readdirSync(qDir).length : 0;
    const totalUsageTokens = this.usageTokens();
    if (totalUsageTokens > this.minObservedUsageTokens) {
      this.minObservedUsageTokens = totalUsageTokens;
    }
    const t1 = this.getTaskState(this.slotIds.t1);
    const t2 = this.getTaskState(this.slotIds.t2);
    return {
      homeExists: this.wb.getHome() !== null,
      taskCount: this.wb.workspace().tasks.length,
      hasRunningRun: this.wb.hasRunningRun(),
      runningRunRows: this.store.agents.runningRuns().length,
      totalUsageTokens,
      minObservedUsageTokens: this.minObservedUsageTokens,
      idempotencyViolation: this.idempotencyViolation,
      writeGateViolation: this.writeGateViolation,
      quarantineEntries,
      slots: {
        t1: { exists: t1 !== null, archived: t1?.archived ?? false, paused: t1?.paused ?? false },
        t2: { exists: t2 !== null, archived: t2?.archived ?? false, paused: t2?.paused ?? false },
      },
    };
  }

  async close(): Promise<void> {
    await this.wb.shutdown();
    this.store.close();
    rmSync(this.root, { recursive: true, force: true });
  }
}

const wbHost = host<WorkbenchHarness, Act, Reply, Snap>({
  open: () => new WorkbenchHarness(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
  close: app => app.close(),
});

export default test<Act, Record<string, never>, { wb: typeof wbHost }>({
  id: 'system-workbench-e2e',
  maxSteps: 14,
  concurrency: 2,
  hosts: { wb: wbHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: 'create_task', slot: 't1', opKey: '00000000-0000-4000-8000-0000000000a1', title: '任务A' }, 3),
      choice<Act>({ op: 'create_task', slot: 't2', opKey: '00000000-0000-4000-8000-0000000000b2', title: '任务B' }, 2),
      choice<Act>({ op: 'ensure_home' }, 1),
      choice<Act>({ op: 'send_msg', slot: 't1', reqKey: '00000000-0000-4000-8000-000000000101', text: '分析首页', slow: false, withImage: false }, 3),
      choice<Act>({ op: 'send_msg', slot: 't1', reqKey: '00000000-0000-4000-8000-000000000102', text: '慢任务', slow: true, withImage: true }, 2),
      choice<Act>({ op: 'send_msg', slot: 't2', reqKey: '00000000-0000-4000-8000-000000000101', text: '核对数据', slow: true, withImage: false }, 2),
      choice<Act>({ op: 'pause', slot: 't1' }, 2),
      choice<Act>({ op: 'intervene', slot: 't1', reqKey: '00000000-0000-4000-8000-000000000102', text: '改用方案二' }, 2),
      choice<Act>({ op: 'cancel', slot: 't1' }, 2),
      choice<Act>({ op: 'cancel', slot: 't2' }, 1),
      choice<Act>({ op: 'archive', slot: 't1', archived: true }, 2),
      choice<Act>({ op: 'archive', slot: 't1', archived: false }, 2),
      choice<Act>({ op: 'delete', slot: 't2' }, 1),
      choice<Act>({ op: 'try_delete_home' }, 1),
      choice<Act>({ op: 'try_archive_home' }, 1),
      choice<Act>({ op: 'wait_all' }, 3),
    ];
  },
  act(w, action) {
    w.hosts.wb.send(action);
  },
  check(w) {
    const s = w.snapshots.wb;
    // 1. operationId & requestId idempotency must never diverge
    assert(s.idempotencyViolation === null, 'idempotency-invariant', s.idempotencyViolation ?? undefined);
    // 2. Write gates (home immunity, archived/paused guards) must never be bypassed
    assert(s.writeGateViolation === null, 'write-gate-invariant', s.writeGateViolation ?? undefined);
    // 3. When no run is active and no task is queued, SQLite must have zero lingering running runs
    if (!s.hasRunningRun) {
      expect(s.runningRunRows, 'no-zombie-running-runs-when-idle').toEqual(0);
    }
    // 4. Delete quarantine must not leave leaked directories behind after settlement
    expect(s.quarantineEntries, 'no-quarantine-dir-leak').toEqual(0);
  },
});
