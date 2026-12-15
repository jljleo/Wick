import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { ExecutionScheduler, type ExecutionLane, type ScheduledRun } from '../src/core/execution-scheduler.ts';
import { UserError } from '../src/storage/domain.ts';
import type { PiSettings } from '../src/pi/pi-contract.ts';

type SessionKey = 'home-1' | 'task-1' | 'task-2' | 'task-3';

type Act =
  | { op: 'start'; session: SessionKey; lane: ExecutionLane }
  | { op: 'mark_ready'; session: SessionKey }
  | { op: 'advance'; ms: number }
  | { op: 'enter_waiting'; session: SessionKey }
  | { op: 'leave_waiting'; session: SessionKey }
  | { op: 'settle'; session: SessionKey }
  | { op: 'abort'; session: SessionKey }
  | { op: 'terminate'; session: SessionKey };

type Reply =
  | { ok: true; op: Act['op']; session?: SessionKey; runId?: string }
  | { ok: false; op: Act['op']; session?: SessionKey; status?: number; message: string };

interface Snap {
  hasRunningRun: boolean;
  hasHomeRun: boolean;
  hasTaskRun: boolean;
  activeHomeCount: number;
  activeExecutingTaskCount: number;
  activeTaskCount: number;
  activeSessions: SessionKey[];
  waitingSessions: SessionKey[];
  residentSessions: SessionKey[];
  runIds: Partial<Record<SessionKey, string>>;
  armedBeforeReadyViolations: number;
  armedAfterAbortViolations: number;
  budgetOvershootViolations: number;
  unexpectedTaskRejects: number;
}

const SESSIONS: SessionKey[] = ['home-1', 'task-1', 'task-2', 'task-3'];
const TIMEOUT_MINUTES = 1; // 60_000 ms virtual budget

interface FakeTimer {
  id: number;
  fireAt: number;
  delay: number;
  fn: () => void;
  cleared: boolean;
  unref(): FakeTimer;
}

class Harness {
  scheduler: ExecutionScheduler;
  waiting = new Set<SessionKey>();
  residents = new Set<SessionKey>();
  handles = new Map<SessionKey, {
    run: ScheduledRun;
    lane: ExecutionLane;
    ready: boolean;
    resolveReady: () => void;
    activeSince: number | null;
    elapsedMs: number;
    aborted: boolean;
  }>();
  armedBeforeReadyViolations = 0;
  armedAfterAbortViolations = 0;
  budgetOvershootViolations = 0;
  unexpectedTaskRejects = 0;
  private nowMs = 1_000;
  private nextTimerId = 1;
  private timers = new Map<number, FakeTimer>();
  private seq = 0;

  constructor() {
    this.scheduler = new ExecutionScheduler({
      settings: () => ({ timeoutMinutes: TIMEOUT_MINUTES, maxTurns: 10 } as PiSettings),
      isSessionWaiting: sessionId => this.waiting.has(sessionId as SessionKey),
      resident: sessionId => {
        const key = sessionId as SessionKey;
        this.residents.add(key);
        let resolveReady!: () => void;
        const readyPromise = new Promise<void>(resolve => { resolveReady = resolve; });
        this.#pendingReady.set(key, resolveReady);
        return {
          ready: readyPromise,
          run: async ({ signal }) => new Promise<{ text: string }>((_resolve, reject) => {
            if (signal.aborted) {
              reject(signal.reason ?? new Error('aborted'));
              return;
            }
            signal.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')), { once: true });
          }),
        };
      },
      releaseResident: async sessionId => {
        this.residents.delete(sessionId as SessionKey);
      },
      recycleResident: async sessionId => {
        this.residents.delete(sessionId as SessionKey);
      },
      residentIds: () => [...this.residents],
      idleMs: 600_000,
      clock: {
        now: () => this.nowMs,
        setTimeout: (fn, ms) => {
          const timer: FakeTimer = {
            id: this.nextTimerId++,
            fireAt: this.nowMs + Math.max(0, ms),
            delay: ms,
            fn,
            cleared: false,
            unref() { return this; },
          };
          this.timers.set(timer.id, timer);
          return timer as unknown as ReturnType<typeof setTimeout>;
        },
        clearTimeout: raw => {
          const timer = raw as unknown as FakeTimer;
          if (!timer) return;
          timer.cleared = true;
          this.timers.delete(timer.id);
        },
      },
    });
  }

  #pendingReady = new Map<SessionKey, () => void>();

  private countRunTimers() {
    // Only timeout timers (idleMs is 600_000, timeout budget <= 60_000).
    return [...this.timers.values()].filter(t => !t.cleared && t.delay <= TIMEOUT_MINUTES * 60_000);
  }

  async apply(action: Act): Promise<Reply> {
    try {
      if (action.op === 'start') {
        const hadActive = this.handles.has(action.session) || this.waiting.has(action.session)
          || (action.lane === 'home' && [...this.handles.values()].some(h => h.lane === 'home'));
        const runId = `run-${++this.seq}`;
        const timersBefore = this.countRunTimers().length;
        try {
          const scheduled = this.scheduler.start({
            sessionId: action.session,
            lane: action.lane,
            runId,
            text: 'hello',
            handlers: () => ({
              onEvent: () => {},
              onPeerAction: async () => ({ kind: 'plan', planId: 'p', revision: 1, accepted: true }),
            }),
          });
          scheduled.result.catch(() => {});
          const resolveReady = this.#pendingReady.get(action.session) ?? (() => {});
          this.#pendingReady.delete(action.session);
          this.handles.set(action.session, {
            run: scheduled, lane: action.lane, ready: false, resolveReady,
            activeSince: null, elapsedMs: 0, aborted: false,
          });
          // Timer must NOT be armed before resident.ready resolves.
          if (this.countRunTimers().length > timersBefore) {
            this.armedBeforeReadyViolations += 1;
          }
          return { ok: true, op: action.op, session: action.session, runId };
        } catch (error) {
          if (error instanceof UserError && error.status === 409 && !hadActive && action.lane === 'task') {
            this.unexpectedTaskRejects += 1;
          }
          throw error;
        }
      }
      if (action.op === 'mark_ready') {
        const entry = this.handles.get(action.session);
        if (!entry || entry.ready) return { ok: true, op: action.op, session: action.session };
        entry.ready = true;
        entry.resolveReady();
        await Promise.resolve();
        await Promise.resolve();
        if (!entry.aborted && !this.waiting.has(action.session)) {
          entry.activeSince = this.nowMs;
        }
        return { ok: true, op: action.op, session: action.session };
      }
      if (action.op === 'advance') {
        this.nowMs += action.ms;
        const due = [...this.timers.values()]
          .filter(t => !t.cleared && t.fireAt <= this.nowMs)
          .sort((a, b) => a.fireAt - b.fireAt);
        for (const timer of due) {
          if (timer.cleared) continue;
          this.timers.delete(timer.id);
          timer.fn();
        }
        await Promise.resolve();
        return { ok: true, op: action.op };
      }
      if (action.op === 'enter_waiting') {
        const entry = this.handles.get(action.session);
        const handle = this.scheduler.runHandle(action.session);
        if (!entry || !handle) return { ok: false, op: action.op, session: action.session, message: 'no active run' };
        this.waiting.add(action.session);
        if (entry.activeSince !== null) {
          entry.elapsedMs += Math.max(0, this.nowMs - entry.activeSince);
          entry.activeSince = null;
        }
        handle.pause();
        return { ok: true, op: action.op, session: action.session };
      }
      if (action.op === 'leave_waiting') {
        const entry = this.handles.get(action.session);
        this.waiting.delete(action.session);
        const timersBefore = this.countRunTimers();
        this.scheduler.runHandle(action.session)?.resume();
        const timersAfter = this.countRunTimers();
        if (entry) {
          const added = timersAfter.filter(t => !timersBefore.includes(t));
          if (entry.aborted && added.length > 0) this.armedAfterAbortViolations += 1;
          if (!entry.ready && added.length > 0) this.armedBeforeReadyViolations += 1;
          if (entry.ready && !entry.aborted && added.length > 0) {
            const expectedMax = Math.max(1, TIMEOUT_MINUTES * 60_000 - entry.elapsedMs);
            if (added.some(t => t.delay > expectedMax)) this.budgetOvershootViolations += 1;
            entry.activeSince = this.nowMs;
          }
        }
        return { ok: true, op: action.op, session: action.session };
      }
      if (action.op === 'settle') {
        const entry = this.handles.get(action.session);
        if (!entry) return { ok: false, op: action.op, session: action.session, message: 'no active run' };
        this.waiting.delete(action.session);
        entry.resolveReady();
        entry.run.settle();
        this.handles.delete(action.session);
        await Promise.resolve();
        return { ok: true, op: action.op, session: action.session };
      }
      if (action.op === 'abort') {
        const entry = this.handles.get(action.session);
        if (entry) {
          entry.aborted = true;
          if (entry.activeSince !== null) {
            entry.elapsedMs += Math.max(0, this.nowMs - entry.activeSince);
            entry.activeSince = null;
          }
        }
        this.scheduler.abort(action.session);
        // Calling resume() right after abort() must be a no-op and never arm a timer.
        const before = this.countRunTimers().length;
        this.scheduler.runHandle(action.session)?.resume();
        if (this.countRunTimers().length > before) this.armedAfterAbortViolations += 1;
        await Promise.resolve();
        return { ok: true, op: action.op, session: action.session };
      }
      await this.scheduler.terminateSession(action.session);
      return { ok: true, op: action.op, session: action.session };
    } catch (error) {
      if (!(error instanceof UserError)) throw error;
      return {
        ok: false,
        op: action.op,
        session: 'session' in action ? action.session : undefined,
        status: error.status,
        message: error.message,
      };
    }
  }

  snapshot(): Snap {
    const activeSessions: SessionKey[] = [];
    const runIds: Partial<Record<SessionKey, string>> = {};
    let activeHomeCount = 0;
    let activeExecutingTaskCount = 0;
    let activeTaskCount = 0;
    for (const session of SESSIONS) {
      const id = this.scheduler.runId(session);
      if (!id) continue;
      activeSessions.push(session);
      runIds[session] = id;
      const entry = this.handles.get(session);
      if (entry?.lane === 'home') activeHomeCount += 1;
      if (entry?.lane === 'task') {
        activeTaskCount += 1;
        if (!this.waiting.has(session)) activeExecutingTaskCount += 1;
      }
    }
    return {
      hasRunningRun: this.scheduler.hasRunningRun(),
      hasHomeRun: this.scheduler.hasHomeRun(),
      hasTaskRun: this.scheduler.hasTaskRun(),
      activeHomeCount,
      activeExecutingTaskCount,
      activeTaskCount,
      activeSessions,
      waitingSessions: [...this.waiting],
      residentSessions: [...this.residents],
      runIds,
      armedBeforeReadyViolations: this.armedBeforeReadyViolations,
      armedAfterAbortViolations: this.armedAfterAbortViolations,
      budgetOvershootViolations: this.budgetOvershootViolations,
      unexpectedTaskRejects: this.unexpectedTaskRejects,
    };
  }
}

const schedulerHost = host<Harness, Act, Reply, Snap>({
  open: () => new Harness(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
});

export default test<Act, Record<string, never>, { scheduler: typeof schedulerHost }>({
  id: 'execution-scheduler-lanes',
  maxSteps: 18,
  concurrency: 2,
  hosts: { scheduler: schedulerHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: 'start', session: 'home-1', lane: 'home' }, 2),
      choice<Act>({ op: 'start', session: 'task-1', lane: 'task' }, 3),
      choice<Act>({ op: 'start', session: 'task-2', lane: 'task' }, 3),
      choice<Act>({ op: 'start', session: 'task-3', lane: 'task' }, 3),
      choice<Act>({ op: 'mark_ready', session: 'home-1' }, 2),
      choice<Act>({ op: 'mark_ready', session: 'task-1' }, 3),
      choice<Act>({ op: 'mark_ready', session: 'task-2' }, 3),
      choice<Act>({ op: 'mark_ready', session: 'task-3' }, 3),
      choice<Act>({ op: 'advance', ms: 20_000 }, 2),
      choice<Act>({ op: 'enter_waiting', session: 'task-1' }, 2),
      choice<Act>({ op: 'enter_waiting', session: 'task-2' }, 2),
      choice<Act>({ op: 'leave_waiting', session: 'task-1' }, 2),
      choice<Act>({ op: 'leave_waiting', session: 'task-2' }, 2),
      choice<Act>({ op: 'settle', session: 'home-1' }, 2),
      choice<Act>({ op: 'settle', session: 'task-1' }, 2),
      choice<Act>({ op: 'settle', session: 'task-2' }, 2),
      choice<Act>({ op: 'settle', session: 'task-3' }, 2),
      choice<Act>({ op: 'abort', session: 'home-1' }, 1),
      choice<Act>({ op: 'abort', session: 'task-1' }, 1),
      choice<Act>({ op: 'abort', session: 'task-2' }, 1),
      choice<Act>({ op: 'terminate', session: 'task-1' }, 1),
      choice<Act>({ op: 'terminate', session: 'task-3' }, 1),
    ];
  },
  act(w, action) {
    w.hosts.scheduler.send(action);
  },
  check(w) {
    const snap = w.snapshots.scheduler;
    expect(snap.hasRunningRun, 'hasRunningRun-matches-active').toEqual(snap.activeSessions.length > 0);
    expect(snap.hasHomeRun, 'hasHomeRun-matches-count').toEqual(snap.activeHomeCount > 0);
    expect(snap.hasTaskRun, 'hasTaskRun-matches-executing').toEqual(snap.activeExecutingTaskCount > 0);
    assert(snap.activeHomeCount <= 1, 'single-home-lane', `activeHomeCount=${snap.activeHomeCount}`);
    expect(snap.unexpectedTaskRejects, 'unbounded-distinct-task-concurrency').toEqual(0);
    expect(snap.armedBeforeReadyViolations, 'no-timer-before-ready').toEqual(0);
    expect(snap.armedAfterAbortViolations, 'no-timer-after-abort').toEqual(0);
    expect(snap.budgetOvershootViolations, 'remaining-timeout-budget-only').toEqual(0);
    for (const s of snap.activeSessions) {
      assert(Boolean(snap.runIds[s]), 'active-session-has-runId');
    }
  },
});
