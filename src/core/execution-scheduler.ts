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

/**
 * Single authority for Run serialization, resident process recycling and the one
 * `timeoutMinutes` clock. Nothing is executing when no Run is registered, so an
 * idle cached worker never locks model configuration.
 */
export class ExecutionScheduler {
  #deps: ExecutionSchedulerDeps;
  #active = new Map<string, ActiveRun>();
  #idleTimers = new Map<string, ReturnType<typeof setTimeout>>();

  constructor(deps: ExecutionSchedulerDeps) {
    this.#deps = deps;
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

  hasTaskSlot(): boolean {
    return !this.hasTaskRun();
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
    if (input.lane === 'home' ? this.hasHomeRun() : this.hasTaskRun()) {
      throw new UserError('已有另一项任务正在执行，请等待或先停止。', 409);
    }
    const resident = this.#deps.resident(input.sessionId);
    this.#clearIdle(input.sessionId);
    const controller = new AbortController();
    const deadline = new AbortController();
    let timedOut = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const pause = () => { if (timer) { clearTimeout(timer); timer = null; } };
    const resume = () => {
      pause();
      if (this.#deps.isSessionWaiting(input.sessionId)) return;
      timer = setTimeout(() => {
        timedOut = true;
        deadline.abort();
      }, this.#deps.settings().timeoutMinutes * 60_000);
      timer.unref();
    };
    const signal = AbortSignal.any([controller.signal, deadline.signal]);
    resume();
    const { onEvent, onPeerAction } = input.handlers(signal);
    const result = Promise.resolve().then(async () => {
      await resident.ready;
      signal.throwIfAborted();
      const runtimeContext = typeof input.runtimeContext === 'function'
        ? await input.runtimeContext() : input.runtimeContext;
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
    const timer = setTimeout(() => {
      this.#idleTimers.delete(sessionId);
      if (this.#active.has(sessionId)) return;
      void this.#deps.recycleResident(sessionId).catch(() => {});
    }, this.#deps.idleMs ?? 10 * 60_000);
    timer.unref();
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
    if (timer) clearTimeout(timer);
    this.#idleTimers.delete(sessionId);
  }
}
