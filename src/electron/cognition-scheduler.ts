import { UserError } from '../storage/domain.ts';
import type { CognitionSettings } from '../core/cognition-settings.ts';
import type {
  CognitionModule, DreamerProactiveCandidate, DreamRunReport, SystemPowerPort,
} from '../core/cognition-contract.ts';

export type CognitionIdleSchedulerDeps = {
  cognition: Pick<CognitionModule, 'consolidate'>;
  settings: () => CognitionSettings;
  power: Pick<SystemPowerPort, 'snapshot'>;
  hasActiveRun: () => boolean;
  intervalMs?: number;
  onError?: (error: unknown) => void;
  /** Forwarded only after a committed Dreamer pass so candidates never cost a second model call. */
  onCommitted?: (report: DreamRunReport, candidates: DreamerProactiveCandidate[]) => void;
};

/**
 * Idle-window gate for the Dreamer. Automatic runs need an awake Mac, a real idle/locked window,
 * no foreground Run, enough battery and a remaining daily budget; anything else defers quietly.
 * A new user send, `suspend`, or host shutdown aborts the in-flight run and drops draft writes.
 */
export class CognitionIdleScheduler {
  readonly #deps: CognitionIdleSchedulerDeps;
  readonly #intervalMs: number;
  #timer: ReturnType<typeof setInterval> | null = null;
  #abort: AbortController | null = null;
  #inFlight: Promise<DreamRunReport> | null = null;
  #running = false;
  #stopped = false;

  constructor(deps: CognitionIdleSchedulerDeps) {
    this.#deps = deps;
    this.#intervalMs = deps.intervalMs ?? 60_000;
  }

  start() {
    if (this.#timer || this.#stopped) return;
    this.#timer = setInterval(() => this.check(), this.#intervalMs);
  }

  /** One polling tick; exposed for deterministic tests. */
  check() {
    if (this.#stopped || this.#running || this.#inFlight) return;
    const settings = this.#deps.settings();
    if (!settings.enabled || !settings.dreamerEnabled) return;
    if (this.#deps.hasActiveRun()) return;
    const power = this.#deps.power.snapshot();
    if (power.suspended) return;
    if (power.onBattery && !settings.allowOnBattery) return;
    const idleReached = power.idleState === 'locked'
      || power.idleSeconds >= settings.idleThresholdMinutes * 60;
    if (!idleReached) return;
    void this.#launch(false).catch(error => this.#deps.onError?.(error));
  }

  /** 「现在整理」: skips idle/power/cap gates but refuses while a Run or another dream is active. */
  async triggerManual(): Promise<DreamRunReport> {
    if (this.#stopped) throw new UserError('应用正在退出，请稍后再试。', 409);
    if (this.#running || this.#inFlight || this.#deps.hasActiveRun()) {
      throw new UserError('当前有任务正在执行或整理中，请稍后再试。', 409);
    }
    return this.#launch(true);
  }

  /** Any new Home/Task send or user activity interrupts an in-flight idle consolidation. */
  notifyUserActive() {
    this.#abort?.abort();
  }

  notifySuspend() {
    this.#abort?.abort();
  }

  /** Idempotent teardown: clears the timer, aborts the run and waits for it to settle. */
  async stop(): Promise<void> {
    if (this.#stopped) {
      await this.#inFlight?.catch(() => {});
      return;
    }
    this.#stopped = true;
    if (this.#timer) {
      clearInterval(this.#timer);
      this.#timer = null;
    }
    this.#abort?.abort();
    await this.#inFlight?.catch(() => {});
  }

  #launch(manual: boolean): Promise<DreamRunReport> {
    this.#running = true;
    const controller = new AbortController();
    this.#abort = controller;
    const operation = this.#deps.cognition.consolidate(
      controller.signal, manual ? { manual: true } : undefined,
    );
    const settle = () => {
      this.#running = false;
      if (this.#abort === controller) this.#abort = null;
      this.#inFlight = null;
    };
    const tracked = operation.then(
      report => {
        settle();
        // Candidates ride the settled report; forwarding is local and never issues another prompt.
        if (report.status === 'committed' && report.proactiveCandidates?.length) {
          this.#deps.onCommitted?.(report, report.proactiveCandidates);
        }
        return report;
      },
      error => { settle(); throw error; },
    );
    this.#inFlight = tracked;
    return tracked;
  }
}
