import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { InMemoryForegroundDesktopMutex, type DesktopMutexHolder } from '../src/desktop/desktop-mutex.ts';

type SessionKey = 's1' | 's2' | 's3';

type Act =
  | { op: 'acquire'; session: SessionKey; app: string }
  | { op: 'update'; session: SessionKey; app: string }
  | { op: 'release'; session: SessionKey }
  | { op: 'abort_waiter'; session: SessionKey };

type Reply = { ok: boolean; op: Act['op']; session: SessionKey; status: string };

interface Snap {
  holder: DesktopMutexHolder | null;
  lastListenerHolder: DesktopMutexHolder | null;
  grantedSessions: SessionKey[];
  pendingSessions: SessionKey[];
  abortedSessions: SessionKey[];
  doubleGrantError: string | null;
}

class Harness {
  mutex = new InMemoryForegroundDesktopMutex();
  lastListenerHolder: DesktopMutexHolder | null = null;
  granted = new Set<SessionKey>();
  pending = new Map<SessionKey, AbortController>();
  aborted = new Set<SessionKey>();
  doubleGrantError: string | null = null;
  private seq = 0;

  constructor() {
    this.mutex.onChange(holder => {
      this.lastListenerHolder = holder;
    });
  }

  async apply(action: Act): Promise<Reply> {
    if (action.op === 'acquire') {
      if (this.pending.has(action.session)) {
        return { ok: false, op: action.op, session: action.session, status: 'already-waiting' };
      }
      const controller = new AbortController();
      this.pending.set(action.session, controller);
      const runId = `run-${++this.seq}`;
      const p = this.mutex.acquire({
        taskId: `task-${action.session}`,
        sessionId: action.session,
        runId,
        targetApp: action.app,
        actionSummary: `act ${runId}`,
      }, controller.signal);

      p.then(() => {
        this.pending.delete(action.session);
        // Only mark granted if this session is still the current holder (may have been released before microtask).
        if (this.mutex.current()?.sessionId === action.session) {
          if (this.granted.size > 0 && !this.granted.has(action.session)) {
            this.doubleGrantError = `mutex granted to ${action.session} while held by ${[...this.granted].join(',')}`;
          }
          this.granted.add(action.session);
        }
      }, () => {
        this.pending.delete(action.session);
        this.aborted.add(action.session);
      });
      await Promise.resolve();
      return { ok: true, op: action.op, session: action.session, status: this.granted.has(action.session) ? 'granted' : 'queued' };
    }
    if (action.op === 'update') {
      this.mutex.updateMetadata(action.session, { targetApp: action.app, actionSummary: `upd ${action.app}` });
      return { ok: true, op: action.op, session: action.session, status: 'updated' };
    }
    if (action.op === 'release') {
      if (this.mutex.current()?.sessionId === action.session) {
        this.granted.delete(action.session);
      }
      this.mutex.release(action.session);
      await Promise.resolve();
      return { ok: true, op: action.op, session: action.session, status: 'released' };
    }
    const controller = this.pending.get(action.session);
    if (!controller) return { ok: false, op: action.op, session: action.session, status: 'not-waiting' };
    controller.abort(new Error('user aborted'));
    await Promise.resolve();
    return { ok: true, op: action.op, session: action.session, status: 'aborted' };
  }

  snapshot(): Snap {
    return {
      holder: this.mutex.current(),
      lastListenerHolder: this.lastListenerHolder,
      grantedSessions: [...this.granted],
      pendingSessions: [...this.pending.keys()],
      abortedSessions: [...this.aborted],
      doubleGrantError: this.doubleGrantError,
    };
  }
}

const mutexHost = host<Harness, Act, Reply, Snap>({
  open: () => new Harness(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
});

export default test<Act, Record<string, never>, { mutex: typeof mutexHost }>({
  id: 'desktop-mutex-exclusivity',
  maxSteps: 16,
  concurrency: 2,
  hosts: { mutex: mutexHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: 'acquire', session: 's1', app: 'Notes' }, 3),
      choice<Act>({ op: 'acquire', session: 's2', app: 'Safari' }, 3),
      choice<Act>({ op: 'acquire', session: 's3', app: 'Finder' }, 2),
      choice<Act>({ op: 'update', session: 's1', app: 'Mail' }, 1),
      choice<Act>({ op: 'update', session: 's2', app: 'Terminal' }, 1),
      choice<Act>({ op: 'release', session: 's1' }, 3),
      choice<Act>({ op: 'release', session: 's2' }, 3),
      choice<Act>({ op: 'release', session: 's3' }, 2),
      choice<Act>({ op: 'abort_waiter', session: 's1' }, 2),
      choice<Act>({ op: 'abort_waiter', session: 's2' }, 2),
      choice<Act>({ op: 'abort_waiter', session: 's3' }, 2),
    ];
  },
  act(w, action) {
    w.hosts.mutex.send(action);
  },
  check(w) {
    const snap = w.snapshots.mutex;
    assert(snap.doubleGrantError === null, 'mutual-exclusion', snap.doubleGrantError ?? undefined);
    assert(snap.grantedSessions.length <= 1, 'at-most-one-holder', `holders=${snap.grantedSessions.join(',')}`);
    expect(snap.holder?.sessionId ?? null, 'holder-matches-granted').toEqual(snap.grantedSessions[0] ?? null);
    expect(snap.lastListenerHolder?.sessionId ?? null, 'listener-in-sync').toEqual(snap.holder?.sessionId ?? null);
    if (snap.holder === null) {
      expect(snap.pendingSessions, 'no-starved-waiter-when-free').toEqual([]);
    }
  },
});
