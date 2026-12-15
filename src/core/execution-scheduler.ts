import { UserError } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import type { PeerAction, PeerResult } from './agent-contract.ts';
import type { AgentProcess } from './agent-contract.ts';
import type { PiSettings } from '../pi/pi-contract.ts';

export type ScheduledRun = {
  runId: string;
  signal: AbortSignal;
  /** True when this Run was stopped by the authoritative deadline. */
  timedOut: () => boolean;
  /** Raw resident run; the host wraps delivery and failure bookkeeping around it. */
  result: Promise<{ text: string }>;
  done: Promise<void>;
  pause: () => void;
  resume: () => void;
  /** Host-declared end of the Run: releases the mutex and re-arms idle recycling. */
  settle: () => void;
};

export type ResidentProcess = { ready: Promise<unknown>; run: AgentProcess['run'] };

export type ExecutionSchedulerClock = {
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (timer: ReturnType<typeof setTimeout>) => void;
};

export type ExecutionSchedulerDeps = {
  settings: () => PiSettings;
  /** Blocking human intervention: the single timeout never counts that wait. */
  isSessionWaiting: (sessionId: string) => boolean;
  /** Ensure (or reuse) a resident session process; throws when it cannot start. */
  resident: (sessionId: string) => ResidentProcess;
  /** Close one resident process and record its exit. */
  releaseResident: (sessionId: string) => Promise<void>;
  /** Idle recycling shares the host's exit bookkeeping. */
  recycleResident: (sessionId: string) => Promise<void>;
  residentIds: () => string[];
  idleMs?: number;
  clock?: ExecutionSchedulerClock;
};

export type ExecutionLane = 'home' | 'task';

type ActiveRun = {
  runId: string;
  lane: ExecutionLane;
  sessionId: string;
  controller: AbortController;
  pause: () => void;
  resume: () => void;
  timedOut: () => boolean;
  done: Promise<void>;
};

const DEFAULT_CLOCK: ExecutionSchedulerClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: timer => clearTimeout(timer),
};

/**
 * Single authority for per-session Run concurrency, resident idle recycling and
 * the remaining-budget `timeoutMinutes` clock. Home owns one foreground lane;
 * distinct background Task sessions run concurrently without a global task slot.
 */
export class ExecutionScheduler {
  #deps: ExecutionSchedulerDeps;
  #clock: ExecutionSchedulerClock;
  #active = new Map<string, ActiveRun>();
  #idleTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(deps: ExecutionSchedulerDeps) {
    this.#deps = deps;
    this.#clock = deps.clock ?? DEFAULT_CLOCK;
  }

  hasRunningRun(): boolean {
    return this.#active.size > 0;
  }

  hasHomeRun(): boolean {
    return [...this.#active.values()].some(active => active.lane === 'home');
  }

  hasTaskRun(): boolean {
    return [...this.#active.values()].some(active => active.lane === 'task'
      && !this.#deps.isSessionWaiting(active.sessionId));
  }

  runId(sessionId: string): string | undefined {
    return this.#active.get(sessionId)?.runId;
  }

  runHandle(sessionId: string): { runId: string; pause: () => void; resume: () => void } | undefined {
    return this.#active.get(sessionId);
  }

  abort(sessionId: string) {
    this.#active.get(sessionId)?.controller.abort();
  }

  async wait(sessionId: string) {
    await this.#active.get(sessionId)?.done;
  }

  start(input: {
    sessionId: string;
    lane: ExecutionLane;
    runId: string;
    text: string;
    runtimeContext?: string | (() => Promise<string | undefined>);
    contextPrompt?: string;
    handlers: (signal: AbortSignal) => {
      onEvent: (event: AgentEvent) => void;
      onPeerAction: (action: PeerAction) => Promise<PeerResult>;
    };
  }): ScheduledRun {
    if (input.lane === 'home' && this.hasHomeRun()) {
      throw new UserError('专属对话正在执行中，请等待完成或先停止。', 409);
    }
    if (this.#active.has(input.sessionId) || this.#deps.isSessionWaiting(input.sessionId)) {
      throw new UserError('当前任务正在执行或等待处理，请完成后重试。', 409);
    }
    const resident = this.#deps.resident(input.sessionId);
    // Validate settings eagerly at dispatch without arming the deadline timer before resident.ready.
    this.#deps.settings();
    this.#clearIdle(input.sessionId);
    const controller = new AbortController();
    const deadline = new AbortController();
    const signal = AbortSignal.any([controller.signal, deadline.signal]);
    let timedOut = false;
    let ready = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let activeSince: number | null = null;
    let elapsedMs = 0;

    const pause = () => {
      if (activeSince !== null) {
        elapsedMs += Math.max(0, this.#clock.now() - activeSince);
        activeSince = null;
      }
      if (timer) {
        this.#clock.clearTimeout(timer);
        timer = null;
      }
    };
    const resume = () => {
      pause();
      if (!ready || signal.aborted || this.#deps.isSessionWaiting(input.sessionId)) return;
      const totalMs = this.#deps.settings().timeoutMinutes * 60_000;
      const remainingMs = Math.max(1, totalMs - elapsedMs);
      activeSince = this.#clock.now();
      timer = this.#clock.setTimeout(() => {
        timer = null;
        if (activeSince !== null) {
          elapsedMs += Math.max(0, this.#clock.now() - activeSince);
          activeSince = null;
        }
        if (signal.aborted) return;
        timedOut = true;
        deadline.abort();
      }, remainingMs);
      timer.unref?.();
    };
    signal.addEventListener('abort', pause, { once: true });

    const { onEvent, onPeerAction } = input.handlers(signal);
    const result = Promise.resolve().then(async () => {
      await resident.ready;
      signal.throwIfAborted();
      ready = true;
      resume();
      const runtimeContext = typeof input.runtimeContext === 'function'
        ? await input.runtimeContext() : input.runtimeContext;
      signal.throwIfAborted();
      return resident.run({ id: input.runId, text: input.text, contextPrompt: input.contextPrompt,
        runtimeContext,
        maxTurns: this.#deps.settings().maxTurns, signal, onEvent, onPeerAction });
    });
    let resolveDone!: () => void;
    const done = new Promise<void>(resolve => { resolveDone = resolve; });
    const active: ActiveRun = {
      runId: input.runId, lane: input.lane, sessionId: input.sessionId,
      controller, pause, resume, timedOut: () => timedOut, done,
    };
    this.#active.set(input.sessionId, active);
    const settle = () => {
      if (this.#active.get(input.sessionId) !== active) return;
      pause();
      controller.abort();
      this.#active.delete(input.sessionId);
      resolveDone();
      if (this.#deps.residentIds().includes(input.sessionId)) this.recycleIdle(input.sessionId);
    };
    return { runId: input.runId, signal, timedOut: () => timedOut, result, done, pause, resume, settle };
  }

  /** Remaining work in a Run keeps its cached process; an idle one is released after `idleMs`. */
  recycleIdle(sessionId: string) {
    this.#clearIdle(sessionId);
    if (this.#active.has(sessionId)) return;
    const timer = this.#clock.setTimeout(() => {
      this.#idleTimers.delete(sessionId);
      if (this.#active.has(sessionId)) return;
      void this.#deps.recycleResident(sessionId).catch(() => {});
    }, this.#deps.idleMs ?? 10 * 60_000);
    timer.unref?.();
    this.#idleTimers.set(sessionId, timer);
  }

  async terminateSession(sessionId: string) {
    this.#clearIdle(sessionId);
    await this.#deps.releaseResident(sessionId);
  }

  async shutdown() {
    for (const sessionId of this.#idleTimers.keys()) this.#clearIdle(sessionId);
    await Promise.all([...this.#active.values()].map(active => active.done));
  }

  #clearIdle(sessionId: string) {
    const timer = this.#idleTimers.get(sessionId);
    if (timer) this.#clock.clearTimeout(timer);
    this.#idleTimers.delete(sessionId);
  }
}
