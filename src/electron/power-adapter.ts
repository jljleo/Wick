import type { SystemPowerPort, SystemPowerSnapshot } from '../core/cognition-contract.ts';

/** The narrow slice of Electron `powerMonitor` this adapter needs; tests inject a deterministic fake. */
export type PowerMonitorPort = {
  getSystemIdleTime(): number;
  getSystemIdleState(thresholdSeconds: number): 'active' | 'idle' | 'locked' | 'unknown';
  isOnBatteryPower(): boolean;
  on(event: string, listener: () => void): void;
  removeListener(event: string, listener: () => void): void;
};

const DEFAULT_IDLE_THRESHOLD_SECONDS = 60;

/**
 * macOS sleep/lock adapter. It only *observes* power state: WALLA never wakes a Mac or fights
 * lid-close sleep with `powerSaveBlocker`; missed windows simply defer to the next idle period.
 */
export class ElectronPowerAdapter implements SystemPowerPort {
  readonly #listeners = new Set<(reason: 'suspend' | 'user_active') => void>();
  readonly #subscriptions: Array<{ event: string; listener: () => void }> = [];
  #monitor: PowerMonitorPort | null;
  #suspended = false;
  #locked = false;
  #disposed = false;

  constructor(input: { monitor?: PowerMonitorPort | null }) {
    this.#monitor = input.monitor ?? null;
    if (!this.#monitor) return;
    this.#subscribe('suspend', () => {
      this.#suspended = true;
      this.#emit('suspend');
    });
    this.#subscribe('resume', () => {
      this.#suspended = false;
      this.#emit('user_active');
    });
    this.#subscribe('shutdown', () => {
      this.#suspended = true;
      this.#emit('suspend');
    });
    this.#subscribe('lock-screen', () => { this.#locked = true; });
    this.#subscribe('unlock-screen', () => {
      this.#locked = false;
      this.#emit('user_active');
    });
    this.#subscribe('user-did-become-active', () => this.#emit('user_active'));
  }

  #subscribe(event: string, listener: () => void) {
    try {
      this.#monitor?.on(event, listener);
      this.#subscriptions.push({ event, listener });
    } catch {
      // Older Electron or non-macOS hosts may not emit every event; observation degrades quietly.
    }
  }

  #emit(reason: 'suspend' | 'user_active') {
    if (this.#disposed) return;
    for (const listener of [...this.#listeners]) listener(reason);
  }

  snapshot(): SystemPowerSnapshot {
    if (!this.#monitor) {
      return { idleSeconds: 0, idleState: 'unknown', onBattery: false, suspended: false };
    }
    let idleSeconds = 0;
    let onBattery = false;
    let reported: SystemPowerSnapshot['idleState'] = 'unknown';
    try { idleSeconds = Math.max(0, Math.floor(this.#monitor.getSystemIdleTime())); } catch { /* unknown */ }
    try { onBattery = this.#monitor.isOnBatteryPower(); } catch { /* default to AC (no battery gate). */ }
    try { reported = this.#monitor.getSystemIdleState(DEFAULT_IDLE_THRESHOLD_SECONDS); } catch { /* unknown */ }
    const idleState: SystemPowerSnapshot['idleState'] = this.#locked || reported === 'locked'
      ? 'locked'
      : idleSeconds >= DEFAULT_IDLE_THRESHOLD_SECONDS ? 'idle' : 'active';
    return { idleSeconds, idleState, onBattery, suspended: this.#suspended };
  }

  onInterrupt(listener: (reason: 'suspend' | 'user_active') => void): () => void {
    this.#listeners.add(listener);
    return () => { this.#listeners.delete(listener); };
  }

  dispose() {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#listeners.clear();
    for (const { event, listener } of this.#subscriptions) {
      try { this.#monitor?.removeListener(event, listener); } catch { /* already gone */ }
    }
    this.#subscriptions.length = 0;
    this.#monitor = null;
  }
}
