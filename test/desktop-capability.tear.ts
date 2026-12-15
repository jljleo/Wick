import { choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { DesktopCapability } from '../src/desktop/desktop-capability.ts';
import { InMemoryForegroundDesktopMutex } from '../src/desktop/desktop-mutex.ts';
import type { DesktopOsPort } from '../src/desktop/desktop-os-port.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';
import type { AgentStoredEvent } from '../src/core/agent-contract.ts';

type SessionKey = 's1' | 's2';

type Act =
  | { op: 'observe'; session: SessionKey; withScreenshot: boolean }
  | { op: 'click'; session: SessionKey; requiresApproval: boolean }
  | { op: 'type'; session: SessionKey }
  | { op: 'emergency_stop' }
  | { op: 'release_hold'; session: SessionKey }
  | { op: 'settle_run'; session: SessionKey }
  | { op: 'set_enabled'; enabled: boolean }
  | { op: 'set_accessibility'; granted: boolean }
  | { op: 'set_approval_policy'; approve: boolean }
  | { op: 'set_sentinel_ok'; ok: boolean };

type Reply = { ok: boolean; op: Act['op']; info?: string };

interface Snap {
  holderSession: string | null;
  sentinelOn: boolean;
  enabled: boolean;
  mutatingCallsWhileDisabled: number;
  falseUncertainOnPreExec: number;
}

class Harness {
  mutex = new InMemoryForegroundDesktopMutex();
  capability: DesktopCapability;
  enabled = true;
  accessibilityGranted = true;
  approveNext = true;
  sentinelOk = true;
  sentinelOn = false;
  mutatingCallsWhileDisabled = 0;
  falseUncertainOnPreExec = 0;
  private runSeq = 0;

  constructor() {
    const port: DesktopOsPort = {
      getPermissions: async () => ({
        accessibility: this.accessibilityGranted ? 'granted' : 'denied',
        screenRecording: 'granted',
        inputMonitoring: 'granted',
      }),
      openAccessibilitySettings: async () => {},
      getFrontmostContext: async () => ({ pid: 100, appName: 'Notes', bundleId: 'com.apple.Notes', windowTitle: 'Note', selectedText: null }),
      observeAx: async () => ({
        pid: 100,
        appName: 'Notes',
        bundleId: 'com.apple.Notes',
        windowTitle: 'Note',
        logicalBounds: { x: 0, y: 0, width: 800, height: 600 },
        elements: [],
      }),
      captureScreen: async () => ({
        mimeType: 'image/jpeg',
        dataBase64: 'AAAA',
        imageWidth: 800,
        imageHeight: 600,
        logicalBounds: { x: 0, y: 0, width: 800, height: 600 },
        scaleFactor: 2,
        appName: 'Notes',
        bundleId: 'com.apple.Notes',
        windowTitle: 'Note',
        windowId: 1,
      }),
      openTarget: async () => ({ opened: true, appName: 'Notes' }),
      performAxAction: async () => {},
      click: async () => {},
      type: async () => ({ method: 'cgevent' as const }),
      scroll: async () => {},
      abortControl: async () => {},
      setTakeoverSentinel: async on => {
        await Promise.resolve();
        if (on && !this.sentinelOk) throw new Error('sentinel unavailable');
        this.sentinelOn = on;
      },
      onUserTakeover: () => () => {},
    };

    this.capability = new DesktopCapability({
      port,
      preferences: { load: async () => ({ version: 2 as const, autoContextEnabled: false, ephemeral: false, desktopControlEnabled: this.enabled }) },
      mutex: this.mutex,
      awaitApproval: async () => ({ approved: this.approveNext }),
    });
  }

  private makeRun(session: SessionKey): CapabilityRun {
    return {
      session: { sessionId: session, directory: '/tmp' },
      taskId: `task-${session}`,
      runId: `run-${++this.runSeq}`,
      role: 'home',
      signal: new AbortController().signal,
      active: () => true,
    };
  }

  async flushSentinel(): Promise<void> {
    for (let i = 0; i < 6; i += 1) await Promise.resolve();
  }

  async apply(action: Act): Promise<Reply> {
    if (action.op === 'set_enabled') {
      this.enabled = action.enabled;
      return { ok: true, op: action.op };
    }
    if (action.op === 'set_accessibility') {
      this.accessibilityGranted = action.granted;
      return { ok: true, op: action.op };
    }
    if (action.op === 'set_approval_policy') {
      this.approveNext = action.approve;
      return { ok: true, op: action.op };
    }
    if (action.op === 'set_sentinel_ok') {
      this.sentinelOk = action.ok;
      return { ok: true, op: action.op };
    }
    if (action.op === 'emergency_stop') {
      await this.capability.emergencyStop('hotkey');
      await this.flushSentinel();
      return { ok: true, op: action.op };
    }
    if (action.op === 'release_hold') {
      await this.capability.releaseHold(action.session);
      await this.flushSentinel();
      return { ok: true, op: action.op };
    }
    if (action.op === 'settle_run') {
      await this.capability.onRunSettled(action.session, { status: 'succeeded', outcomeUncertain: false });
      await this.flushSentinel();
      return { ok: true, op: action.op };
    }
    const wasDisabledAtStart = !this.enabled;
    const run = this.makeRun(action.session);
    const payload = action.op === 'observe'
      ? { tool: 'desktop_observe', includeScreenshot: action.withScreenshot }
      : action.op === 'click'
        ? { tool: 'desktop_click', x: 100, y: 100, requiresApproval: action.requiresApproval }
        : { tool: 'desktop_type', text: 'hi' };
    const outcome = await this.capability.execute(run, payload);
    if (wasDisabledAtStart && !this.enabled && !outcome.error) this.mutatingCallsWhileDisabled += 1;
    await this.flushSentinel();
    if (outcome.error && ['permission_denied', 'approval_rejected', 'observation_required', 'desktop_control_disabled'].includes(outcome.error.code) && outcome.event) {
      const stored: AgentStoredEvent = { ...outcome.event, id: 1, agentId: action.session, runId: run.runId, at: '2026-12-11T00:00:00.000Z' };
      const uncertain = this.capability.isOutcomeUncertain(
        { id: run.runId, status: 'failed' } as unknown as Parameters<DesktopCapability['isOutcomeUncertain']>[0],
        [stored],
      );
      if (uncertain) this.falseUncertainOnPreExec += 1;
    }
    return { ok: !outcome.error, op: action.op, info: outcome.error?.code ?? 'ok' };
  }

  snapshot(): Snap {
    return {
      holderSession: this.mutex.current()?.sessionId ?? null,
      sentinelOn: this.sentinelOn,
      enabled: this.enabled,
      mutatingCallsWhileDisabled: this.mutatingCallsWhileDisabled,
      falseUncertainOnPreExec: this.falseUncertainOnPreExec,
    };
  }
}

const desktopHost = host<Harness, Act, Reply, Snap>({
  open: () => new Harness(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
});

export default test<Act, Record<string, never>, { desktop: typeof desktopHost }>({
  id: 'desktop-capability-safety-and-sentinel',
  maxSteps: 14,
  concurrency: 2,
  hosts: { desktop: desktopHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: 'observe', session: 's1', withScreenshot: true }, 3),
      choice<Act>({ op: 'observe', session: 's1', withScreenshot: false }, 1),
      choice<Act>({ op: 'click', session: 's1', requiresApproval: false }, 3),
      choice<Act>({ op: 'click', session: 's1', requiresApproval: true }, 2),
      choice<Act>({ op: 'type', session: 's1' }, 2),
      choice<Act>({ op: 'emergency_stop' }, 2),
      choice<Act>({ op: 'release_hold', session: 's1' }, 2),
      choice<Act>({ op: 'settle_run', session: 's1' }, 2),
      choice<Act>({ op: 'set_enabled', enabled: true }, 2),
      choice<Act>({ op: 'set_enabled', enabled: false }, 1),
      choice<Act>({ op: 'set_accessibility', granted: true }, 2),
      choice<Act>({ op: 'set_accessibility', granted: false }, 1),
      choice<Act>({ op: 'set_approval_policy', approve: true }, 2),
      choice<Act>({ op: 'set_approval_policy', approve: false }, 1),
      choice<Act>({ op: 'set_sentinel_ok', ok: true }, 2),
      choice<Act>({ op: 'set_sentinel_ok', ok: false }, 1),
    ];
  },
  act(w, action) {
    w.hosts.desktop.send(action);
  },
  check(w) {
    const snap = w.snapshots.desktop;
    // 1. Sentinel state must match mutex ownership (never left ON when no holder, never OFF when held)
    expect(snap.sentinelOn, 'sentinel-matches-mutex-holder').toEqual(snap.holderSession !== null);
    // 2. Disabled desktopControl must NEVER execute any mutating OS call
    expect(snap.mutatingCallsWhileDisabled, 'disabled-blocks-mutating-calls').toEqual(0);
    // 3. Pre-execution failures must NEVER trip the uncertain-outcome review gate
    expect(snap.falseUncertainOnPreExec, 'pre-exec-never-uncertain').toEqual(0);
  },
});
