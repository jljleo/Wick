import type { ClockPort, SystemPowerPort } from '../core/cognition-contract.ts';
import type { DreamerProactiveCandidate } from '../core/cognition-contract.ts';
import type {
  CommitmentRecord, EvaluateTriggerResult, ProactivityModule, ProactivityTrigger, TaskSettledTrigger,
} from '../core/proactivity-contract.ts';
import type { CommitmentEvidence } from '../core/proactivity-evidence.ts';
import {
  InternalProactiveSourceAdapter, type ProactiveSourceAdapter,
} from '../core/proactivity-source.ts';
import type { ProactivitySettings } from '../core/proactivity-settings.ts';
import type { Store } from '../storage/store.ts';
import type { TaskOutcomeSnapshot } from '../storage/workspace-contract.ts';

export type ProactivitySchedulerDeps = {
  proactivity: Pick<ProactivityModule, 'evaluateTrigger'>;
  store: Pick<Store, 'proactivity'>;
  power: Pick<SystemPowerPort, 'snapshot'>;
  settings: () => ProactivitySettings;
  clock: ClockPort;
  /** External signal sources polled from the 30s tick; the internal source is host-authoritative. */
  sources?: ProactiveSourceAdapter[];
  /** Deterministic read-only collection bound to the shared PathBoundaryGuard. */
  readEvidence: (commitment: CommitmentRecord, signal: AbortSignal) => Promise<CommitmentEvidence>;
  /** The Stage B read-only task projection, reused for `TaskSettled` triggers. */
  readTaskOutcome: (taskId: string) => TaskOutcomeSnapshot;
  /** Home is not a background Task: its settled runs never become `TaskSettled` offers. */
  isTaskEligible?: (taskId: string) => boolean;
  intervalMs?: number;
  onEvaluated?: (result: EvaluateTriggerResult) => void;
  onError?: (error: unknown) => void;
};

type Job = { label: string; run: (signal: AbortSignal) => Promise<void> };

const DEFAULT_INTERVAL_MS = 30_000;

/**
 * Host-side proactivity loop. One lightweight 30s tick queries the indexed due-Commitment view and
 * does nothing when no window is open. Every evaluation (due Commitment, `TaskSettled`,
 * `DreamerCandidates`, `SystemUnlocked`) is serialised through a single queue so SQLite writes never
 * race. `suspend`/`shutdown` abort the in-flight model call immediately and leave pending
 * Commitment rows untouched for wake/restart recovery.
 */
export class ProactivityScheduler {
  readonly #deps: ProactivitySchedulerDeps;
  readonly #intervalMs: number;
  /** Sole declarer of internal-source eligibility; its `poll()` never re-emits typed triggers. */
  readonly #internal: InternalProactiveSourceAdapter;
  #timer: ReturnType<typeof setInterval> | null = null;
  #jobs: Job[] = [];
  #drainPromise: Promise<void> | null = null;
  #abort: AbortController | null = null;
  #suspended = false;
  #stopped = false;

  constructor(deps: ProactivitySchedulerDeps) {
    this.#deps = deps;
    this.#intervalMs = deps.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.#internal = new InternalProactiveSourceAdapter(deps.settings);
  }

  start(): void {
    if (this.#timer || this.#stopped) return;
    this.#timer = setInterval(() => {
      void this.tick().catch(error => this.#deps.onError?.(error));
    }, this.#intervalMs);
    // Startup deterministic sweep: zero model calls, expires missed windows and withdraws stale offers.
    void this.notifyUnlock().catch(error => this.#deps.onError?.(error));
  }

  /** One lightweight polling tick; zero external connections when nothing is due/enabled. */
  async tick(): Promise<void> {
    if (this.#stopped || this.#suspended) return;
    if (!this.#deps.settings().enabled) return;
    const now = this.#deps.clock.now();
    const nowIso = now.toISOString();
    if (this.#internal.accepts('CommitmentDue')) {
      const due = this.#deps.store.proactivity.listDueCommitments(nowIso);
      for (const commitment of due) {
        this.#enqueue(`commitment:${commitment.id}`, async signal => {
          const evidence = await this.#deps.readEvidence(commitment, signal);
          signal.throwIfAborted();
          await this.#evaluate({ kind: 'CommitmentDue', commitmentId: commitment.id, evidence }, signal);
        });
      }
    }
    // Typed internal triggers stay authoritative: never poll the internal source a second time.
    for (const source of this.#deps.sources ?? []) {
      if (source.sourceKind === 'internal') continue;
      this.#enqueue(`source:${source.id}`, signal => this.#pollSource(source, now, signal));
    }
    await this.#drainPromise;
  }

  /** Zero-model `SystemUnlocked` sweep on startup and on every `unlock` power event. */
  async notifyUnlock(): Promise<void> {
    if (this.#stopped) return;
    this.#suspended = false;
    if (!this.#deps.settings().enabled) return;
    this.#enqueue('system-unlock', async signal => {
      await this.#evaluate({ kind: 'SystemUnlocked' }, signal);
    });
    await this.#drainPromise;
  }

  notifyTaskSettled(taskId: string, runId: string): void {
    if (this.#stopped || this.#suspended) return;
    if (!this.#internal.accepts('TaskSettled')) return;
    if (this.#deps.isTaskEligible && !this.#deps.isTaskEligible(taskId)) return;
    let outcome: TaskOutcomeSnapshot;
    try {
      outcome = this.#deps.readTaskOutcome(taskId);
    } catch (error) {
      this.#deps.onError?.(error);
      return;
    }
    const trigger: TaskSettledTrigger = {
      kind: 'TaskSettled',
      taskId,
      runId,
      title: outcome.title,
      status: outcome.status,
      outcomeSummary: outcome.outcomeSummary,
      pendingReason: outcome.pendingReason,
      // The settled run is the evidence identity: a later run invalidates any bound offer.
      evidenceFingerprint: `task:${taskId}:${runId}:${outcome.latestRunId ?? 'none'}`,
    };
    this.#enqueue(`task:${taskId}`, signal => this.#evaluate(trigger, signal).then(() => {}));
  }

  /** Forwarded by `CognitionIdleScheduler` after a committed Dreamer pass; no second model call. */
  notifyDreamerCandidates(candidates: DreamerProactiveCandidate[]): void {
    if (this.#stopped || this.#suspended) return;
    if (!candidates.length || !this.#deps.settings().enabled) return;
    const trigger: ProactivityTrigger = {
      kind: 'DreamerCandidates',
      candidates: candidates.slice(0, 3).map(candidate => ({
        category: candidate.category,
        title: candidate.title,
        reason: candidate.reason,
        ...(candidate.evidenceRef ? { evidenceRef: candidate.evidenceRef } : {}),
        fingerprint: candidate.fingerprint,
      })),
    };
    this.#enqueue('dreamer-candidates', signal => this.#evaluate(trigger, signal).then(() => {}));
  }

  /** Aborts the in-flight gate call and drops queued work; pending Commitment rows stay untouched. */
  notifySuspend(): void {
    this.#suspended = true;
    this.#jobs = [];
    this.#abort?.abort();
  }

  /** Idempotent teardown: clears the timer, aborts and waits for the in-flight evaluation. */
  async stop(): Promise<void> {
    this.#stopped = true;
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    this.#jobs = [];
    this.#abort?.abort();
    await this.#drainPromise?.catch(() => {});
  }

  /** Serialises one external poll and its `ExternalFacts` evaluations on the shared queue. */
  async #pollSource(source: ProactiveSourceAdapter, now: Date, signal: AbortSignal): Promise<void> {
    const results = await source.poll({ now, signal });
    signal.throwIfAborted();
    for (const result of results) {
      signal.throwIfAborted();
      if (result.kind !== 'facts') continue;
      await this.#evaluate({
        kind: 'ExternalFacts',
        sourceId: result.sourceId,
        category: result.category,
        label: result.label,
        summary: result.summary,
        fingerprint: result.contentHash,
      }, signal);
    }
  }

  #enqueue(label: string, run: (signal: AbortSignal) => Promise<void>): void {
    if (this.#stopped) return;
    this.#jobs.push({ label, run });
    this.#ensureDrain();
  }

  #ensureDrain(): Promise<void> {
    this.#drainPromise ??= (async () => {
      try {
        while (!this.#stopped) {
          const job = this.#jobs.shift();
          if (!job) break;
          const controller = new AbortController();
          this.#abort = controller;
          try {
            await job.run(controller.signal);
          } catch (error) {
            // Abort is expected on suspend/shutdown; never surface it as a product failure.
            if (!controller.signal.aborted) this.#deps.onError?.(error);
          } finally {
            if (this.#abort === controller) this.#abort = null;
          }
        }
      } finally {
        this.#drainPromise = null;
        if (this.#jobs.length && !this.#stopped) this.#ensureDrain();
      }
    })();
    return this.#drainPromise;
  }

  async #evaluate(trigger: ProactivityTrigger, signal: AbortSignal): Promise<EvaluateTriggerResult> {
    const result = await this.#deps.proactivity.evaluateTrigger(trigger, signal);
    this.#deps.onEvaluated?.(result);
    return result;
  }
}
