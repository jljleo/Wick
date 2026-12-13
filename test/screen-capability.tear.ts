import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { ScreenCapability } from '../src/screen/screen-capability.ts';
import type { ScreenPreferences } from '../src/screen/screen-preferences.ts';
import { UserError } from '../src/storage/domain.ts';

// Minimal valid 1x1 PNG header + bytes
const PNG_BYTES = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);

type RunKey = 'run-1' | 'run-2';

type Act =
  | { op: 'stage_manual' }
  | { op: 'stage_auto' }
  | { op: 'discard'; id: string }
  | { op: 'consume'; run: RunKey; ephemeral: boolean; useAll: boolean }
  | { op: 'commit'; run: RunKey }
  | { op: 'rollback'; run: RunKey }
  | { op: 'cleanup_session' };

type Reply = { ok: boolean; op: Act['op']; info?: string };

interface Snap {
  stagedIds: string[];
  diskFiles: string[];
  committedFiles: string[];
  pendingRuns: RunKey[];
  lockCount: number;
  ephemeralDiskLeak: string | null;
}

class Harness {
  dir: string;
  capability: ScreenCapability;
  committedFiles = new Set<string>();
  pendingRuns = new Set<RunKey>();
  ephemeralDiskLeak: string | null = null;

  constructor() {
    this.dir = mkdtempSync(join(tmpdir(), 'walla-screen-tear-'));
    const preferences = {
      load: async () => ({ autoCaptureEnabled: false, ephemeral: false }),
      set: async () => ({ autoCaptureEnabled: false, ephemeral: false }),
    } as unknown as ScreenPreferences;
    this.capability = new ScreenCapability({ preferences, stagedTtlMs: 0 });
  }

  close() {
    this.capability.shutdown();
    rmSync(this.dir, { recursive: true, force: true });
  }

  private listDiskFiles(): string[] {
    try {
      return readdirSync(this.dir).sort();
    } catch {
      return [];
    }
  }

  async apply(action: Act): Promise<Reply> {
    try {
      if (action.op === 'stage_manual') {
        await this.capability.stageRawImage({
          source: 'paste',
          label: '截图',
          mimeType: 'image/png',
          bytes: PNG_BYTES,
        });
        return { ok: true, op: action.op, info: 'staged' };
      }
      if (action.op === 'stage_auto') {
        await this.capability.stageEphemeralAutoFrame({
          data: PNG_BYTES.toString('base64'),
          mimeType: 'image/png',
        });
        return { ok: true, op: action.op, info: 'staged-auto' };
      }
      if (action.op === 'discard') {
        this.capability.discard(action.id);
        return { ok: true, op: action.op, info: 'discarded' };
      }
      if (action.op === 'consume') {
        const staged = this.capability.listStaged();
        if (!staged.length) return { ok: false, op: action.op, info: 'empty' };
        const ids = action.useAll ? staged.map(s => s.id) : [staged[0]!.id];
        const beforeFiles = new Set(this.listDiskFiles());
        const res = await this.capability.consumeForRun(
          {
            runId: action.run,
            taskId: 'task-1',
            session: { sessionId: 'session-1', directory: this.dir },
            signal: new AbortController().signal,
            active: () => true,
          },
          ids,
          { ephemeral: action.ephemeral },
        );
        this.pendingRuns.add(action.run);
        if (res.ephemeral) {
          const afterFiles = this.listDiskFiles();
          const added = afterFiles.filter(f => !beforeFiles.has(f));
          if (added.length > 0) {
            this.ephemeralDiskLeak = `ephemeral run ${action.run} wrote files: ${added.join(',')}`;
          }
        }
        return { ok: true, op: action.op, info: `${action.run}:ephemeral=${res.ephemeral}` };
      }
      if (action.op === 'commit') {
        const event = this.capability.commitRunAttachments(action.run);
        this.pendingRuns.delete(action.run);
        for (const att of event?.screenAttachments ?? []) {
          if (att.path) this.committedFiles.add(att.path);
        }
        return { ok: true, op: action.op, info: action.run };
      }
      if (action.op === 'rollback') {
        await this.capability.rollbackRunAttachments(action.run);
        this.pendingRuns.delete(action.run);
        return { ok: true, op: action.op, info: action.run };
      }
      await this.capability.cleanupSession('session-1');
      this.pendingRuns.clear();
      return { ok: true, op: action.op };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      return { ok: false, op: action.op, info: `${error.status}:${error.message}` };
    }
  }

  snapshot(): Snap {
    const locks = (this.capability as unknown as { locks: Map<string, Promise<unknown>> }).locks;
    return {
      stagedIds: this.capability.listStaged().map(s => s.id),
      diskFiles: this.listDiskFiles(),
      committedFiles: [...this.committedFiles].sort(),
      pendingRuns: [...this.pendingRuns].sort(),
      lockCount: locks.size,
      ephemeralDiskLeak: this.ephemeralDiskLeak,
    };
  }
}

const screenHost = host<Harness, Act, Reply, Snap>({
  open: () => new Harness(),
  close: app => app.close(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
});

export default test<Act, Record<string, never>, { screen: typeof screenHost }>({
  id: 'screen-capability-staging-and-ephemeral',
  maxSteps: 14,
  concurrency: 2,
  hosts: { screen: screenHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const snap = w.snapshots.screen;
    const list: Choice<Act>[] = [
      choice<Act>({ op: 'stage_manual' }, 3),
      choice<Act>({ op: 'stage_auto' }, 2),
      choice<Act>({ op: 'consume', run: 'run-1', ephemeral: false, useAll: false }, 3),
      choice<Act>({ op: 'consume', run: 'run-1', ephemeral: true, useAll: true }, 2),
      choice<Act>({ op: 'consume', run: 'run-2', ephemeral: false, useAll: true }, 2),
      choice<Act>({ op: 'commit', run: 'run-1' }, 2),
      choice<Act>({ op: 'commit', run: 'run-2' }, 2),
      choice<Act>({ op: 'rollback', run: 'run-1' }, 2),
      choice<Act>({ op: 'rollback', run: 'run-2' }, 2),
      choice<Act>({ op: 'cleanup_session' }, 1),
    ];
    for (const id of snap.stagedIds.slice(-2)) {
      list.push(choice<Act>({ op: 'discard', id }, 1));
    }
    return list;
  },
  act(w, action) {
    w.hosts.screen.send(action);
  },
  check(w) {
    const snap = w.snapshots.screen;
    // 1. Ephemeral or auto-frame runs must NEVER write any file to disk
    assert(snap.ephemeralDiskLeak === null, 'ephemeral-no-disk-write', snap.ephemeralDiskLeak ?? undefined);
    // 2. When no runs are pending, every file on disk must be a committed file (zero orphans or .tmp leaks)
    if (snap.pendingRuns.length === 0) {
      expect(snap.diskFiles, 'no-orphaned-files-after-settlement').toEqual(snap.committedFiles);
    }
    // 3. No .tmp files may ever linger after an operation completes
    assert(!snap.diskFiles.some(f => f.endsWith('.tmp')), 'no-temp-file-leak', `tmp files: ${snap.diskFiles.join(',')}`);
  },
});
