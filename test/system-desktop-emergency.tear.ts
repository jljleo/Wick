import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { DesktopCapability } from '../src/desktop/desktop-capability.ts';
import type { AgentEvent } from '../src/storage/domain.ts';
import type { AgentRecords } from '../src/storage/agent-store.ts';
import type { AgentStoredEvent } from '../src/core/agent-contract.ts';
import { InMemoryForegroundDesktopMutex } from '../src/desktop/desktop-mutex.ts';
import type { DesktopOsPort } from '../src/desktop/desktop-os-port.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';
import { InterventionCoordinator } from '../src/core/intervention-coordinator.ts';
import { HotkeyArbiter } from '../src/electron/hotkey-arbiter.ts';
import {
  DualWindowController,
  type CompanionPanelPort,
  type DisplayDescriptor,
  type MainWindowPort,
  type Rect,
} from '../src/electron/window-topology.ts';
import type { IslandSurface } from '../src/electron/island-machine.ts';

type SessionKey = 's1' | 's2';

type Act =
  | { op: 'observe'; session: SessionKey }
  | { op: 'click'; session: SessionKey; requiresApproval: boolean }
  | { op: 'type'; session: SessionKey }
  | { op: 'resolve_approval'; session: SessionKey; approved: boolean }
  | { op: 'trigger_stop_hotkey' }
  | { op: 'user_takeover' }
  | { op: 'release_hold'; session: SessionKey }
  | { op: 'settle_run'; session: SessionKey }
  | { op: 'stealth'; stealth: boolean }
  | { op: 'app_hidden'; hidden: boolean }
  | { op: 'main_focus'; focused: boolean }
  | { op: 'voice_active'; active: boolean }
  | { op: 'block_option_esc'; blocked: boolean };

type Reply = { ok: boolean; op: Act['op']; info?: string };

interface Snap {
  holderSession: string | null;
  sentinelOn: boolean;
  bannerActive: boolean;
  surface: IslandSurface;
  stealth: boolean;
  appHidden: boolean;
  panelVisible: boolean;
  ignoreMouseEvents: boolean | null;
  registeredKeys: string[];
  waitingApprovalSessions: string[];
  stopHotkeyLabel: string | null;
}

const DISPLAY: DisplayDescriptor = {
  id: 1,
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
  workArea: { x: 0, y: 38, width: 1512, height: 944 },
};

class CoupledDesktopSystem {
  mutex = new InMemoryForegroundDesktopMutex();
  coordinator: InterventionCoordinator;
  arbiter: HotkeyArbiter;
  topology: DualWindowController;
  desktop: DesktopCapability;

  events: AgentStoredEvent[] = [];
  pendingApprovalId = new Map<string, string>();
  osRegistered = new Map<string, () => void>();
  osBlocked = new Set<string>();
  sentinelOn = false;
  panelVisible = true;
  ignoreMouseEvents: boolean | null = null;
  bounds: Rect = { x: 0, y: 0, width: 640, height: 420 };
  appHidden = false;
  takeoverListeners = new Set<(event: { reason: 'key_down' | 'mouse_down' | 'mouse_move'; ts: number }) => void>();
  activeControllers = new Map<string, Set<AbortController>>();
  allControllers: AbortController[] = [];
  waitingApproval = new Set<string>();
  queuedSessions = new Set<string>();
  inFlightPromises: Promise<unknown>[] = [];
  stopHotkeyLabel: string | null = null;
  private runSeq = 0;

  constructor() {
    let seq = 0;
    const agents = {
      event: (agentId: string, runId: string | null, event: AgentEvent) => {
        seq += 1;
        this.events.push({ ...event, id: seq, agentId, runId, at: '2026-12-11T00:00:00.000Z' });
      },
      pending: (sessionIds?: string[]) => {
        const allow = sessionIds ? new Set(sessionIds) : null;
        const seen = new Set<string>();
        const pending: AgentStoredEvent[] = [];
        for (let i = this.events.length - 1; i >= 0; i -= 1) {
          const event = this.events[i]!;
          if (allow && !allow.has(event.agentId)) continue;
          const key = event.approval ? `approval:${event.agentId}:${event.approval.approvalId}` : null;
          if (!key || seen.has(key)) continue;
          seen.add(key);
          if (event.approval?.phase === 'requested') pending.push(event);
        }
        return pending.reverse();
      },
      transaction: <T>(fn: () => T) => fn(),
    } as unknown as AgentRecords;

    this.coordinator = new InterventionCoordinator({
      agents,
      active: () => ({ pause: () => {}, resume: () => {} }),
      taskTarget: () => {},
      assertWritable: () => {},
      hasExecuting: () => false,
      markAction: () => {},
      resume: () => () => {},
      onChange: () => {},
    });

    this.arbiter = new HotkeyArbiter({
      globalShortcut: {
        register: (acc, cb) => {
          if (this.osBlocked.has(acc) || this.osRegistered.has(acc)) return false;
          this.osRegistered.set(acc, cb);
          return true;
        },
        unregister: acc => {
          this.osRegistered.delete(acc);
        },
      },
      setHelperVoiceHotkey: async () => {},
    });

    this.topology = new DualWindowController({
      directory: '/tmp/walla-tear-system-desktop-unused',
      screen: {
        getPrimaryDisplay: () => DISPLAY,
        getDisplayMatching: () => DISPLAY,
        getDisplayAtCursor: () => DISPLAY,
        getAllDisplays: () => [DISPLAY],
        getCursorScreenPoint: () => ({ x: 756, y: 20 }),
      },
      shortcuts: {
        register: () => true,
        unregister: () => {},
      },
      now: () => 1_700_000_000_000,
    });

    const companion: CompanionPanelPort = {
      getBounds: () => ({ ...this.bounds }),
      setBounds: next => { this.bounds = { ...next }; },
      showInactive: () => { this.panelVisible = true; },
      show: () => { this.panelVisible = true; },
      focus: () => {},
      hide: () => { this.panelVisible = false; },
      isVisible: () => this.panelVisible,
      isDestroyed: () => false,
      setIgnoreMouseEvents: ignore => { this.ignoreMouseEvents = ignore; },
      sendEvent: () => {},
    };
    const main: MainWindowPort = {
      show: () => {},
      hide: () => {},
      focus: () => {},
      isMinimized: () => false,
      restore: () => {},
      isDestroyed: () => false,
      sendEvent: () => {},
    };
    this.topology.attachCompanion(companion);
    this.topology.attachMain(main);

    const port: DesktopOsPort = {
      getPermissions: async () => ({
        accessibility: 'granted',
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
      click: async () => { await Promise.resolve(); },
      type: async () => { await Promise.resolve(); return { method: 'cgevent' as const }; },
      scroll: async () => {},
      abortControl: async () => { await Promise.resolve(); },
      setTakeoverSentinel: async on => {
        await Promise.resolve();
        this.sentinelOn = on;
      },
      onUserTakeover: listener => {
        this.takeoverListeners.add(listener);
        return () => this.takeoverListeners.delete(listener);
      },
    };

    // Exact production wiring from src/electron/host-app.ts:
    // desktop.onChange -> updateDesktopControl -> HotkeyArbiter + DualWindowController
    this.desktop = new DesktopCapability({
      port,
      preferences: { load: async () => ({ version: 2 as const, autoContextEnabled: false, ephemeral: false, desktopControlEnabled: true }) },
      mutex: this.mutex,
      awaitApproval: async (run, req) => {
        const sid = run.session.sessionId;
        const approvalId = `00000000-0000-4000-8001-${String(this.runSeq).padStart(12, '0')}`;
        this.waitingApproval.add(sid);
        this.pendingApprovalId.set(sid, approvalId);
        try {
          return await this.coordinator.awaitApproval(
            { taskId: run.taskId ?? sid, sessionId: sid, runId: run.runId },
            {
              approvalId,
              capability: 'desktop_click',
              actionSummary: req.actionSummary,
              targetApp: req.targetApp,
              riskReason: req.riskReason,
            },
          );
        } finally {
          this.waitingApproval.delete(sid);
          if (this.pendingApprovalId.get(sid) === approvalId) this.pendingApprovalId.delete(sid);
        }
      },
      onChange: holder => {
        this.updateDesktopControl(holder ? {
          taskId: holder.taskId,
          targetApp: holder.targetApp,
          actionSummary: holder.actionSummary,
        } : null);
      },
    });

    port.onUserTakeover(() => {
      void this.emergencyStopDesktopControl('user_takeover');
    });
  }

  private updateDesktopControl(banner: { taskId: string; targetApp: string; actionSummary: string } | null): void {
    const stop = this.arbiter.setDesktopControlActive(banner !== null, () => {
      this.updateDesktopControl(null);
      void this.emergencyStopDesktopControl('hotkey');
    });
    this.stopHotkeyLabel = banner ? stop.label : null;
    this.topology.setDesktopControl(banner ? { ...banner, stopShortcutLabel: stop.label } : null);
  }

  private async emergencyStopDesktopControl(reason: 'hotkey' | 'user_takeover'): Promise<void> {
    const stopped = await this.desktop.emergencyStop(reason);
    if (stopped) {
      for (const ac of this.activeControllers.get(stopped.sessionId) ?? []) ac.abort();
      this.activeControllers.delete(stopped.sessionId);
      this.coordinator.cancelPending(stopped.sessionId);
    } else {
      this.updateDesktopControl(null);
    }
  }

  private makeRun(session: SessionKey): CapabilityRun {
    const ac = new AbortController();
    let set = this.activeControllers.get(session);
    if (!set) {
      set = new Set();
      this.activeControllers.set(session, set);
    }
    set.add(ac);
    this.allControllers.push(ac);
    return {
      session: { sessionId: session, directory: '/tmp' },
      taskId: `00000000-0000-4000-8000-${session === 's1' ? '000000000001' : '000000000002'}`,
      runId: `run-${++this.runSeq}`,
      role: 'home',
      signal: ac.signal,
      active: () => !ac.signal.aborted,
    };
  }

  async flush(): Promise<void> {
    for (let i = 0; i < 8; i += 1) await Promise.resolve();
  }

  private mutatingClaimedBy: string | null = null;

  async apply(action: Act): Promise<Reply> {
    if (action.op === 'observe') {
      if (this.waitingApproval.has(action.session) || this.queuedSessions.has(action.session)) return { ok: false, op: action.op, info: 'session_busy' };
      const run = this.makeRun(action.session);
      const out = await this.desktop.execute(run, { tool: 'desktop_observe', includeScreenshot: true });
      await this.flush();
      return { ok: !out.error, op: action.op, info: out.error?.code ?? 'ok' };
    }
    if (action.op === 'click') {
      if (this.waitingApproval.has(action.session) || this.queuedSessions.has(action.session)) return { ok: false, op: action.op, info: 'session_busy' };
      const run = this.makeRun(action.session);
      if (action.requiresApproval) {
        this.waitingApproval.add(action.session);
        const p = this.desktop.execute(run, { tool: 'desktop_click', x: 100, y: 100, requiresApproval: true })
          .catch(() => {})
          .finally(() => { this.waitingApproval.delete(action.session); });
        this.inFlightPromises.push(p);
        await this.flush();
        return { ok: true, op: action.op, info: 'approval_started' };
      }
      const holder = this.mutex.current()?.sessionId ?? this.mutatingClaimedBy;
      if (holder && holder !== action.session) {
        this.queuedSessions.add(action.session);
        const p = this.desktop.execute(run, { tool: 'desktop_click', x: 100, y: 100, requiresApproval: false })
          .catch(() => {})
          .finally(() => { this.queuedSessions.delete(action.session); });
        this.inFlightPromises.push(p);
        await this.flush();
        return { ok: true, op: action.op, info: 'queued_on_mutex' };
      }
      this.mutatingClaimedBy = action.session;
      try {
        const out = await this.desktop.execute(run, { tool: 'desktop_click', x: 100, y: 100, requiresApproval: false });
        await this.flush();
        return { ok: !out.error, op: action.op, info: out.error?.code ?? 'ok' };
      } finally {
        if (this.mutatingClaimedBy === action.session) this.mutatingClaimedBy = null;
      }
    }
    if (action.op === 'type') {
      if (this.waitingApproval.has(action.session) || this.queuedSessions.has(action.session)) return { ok: false, op: action.op, info: 'session_busy' };
      const run = this.makeRun(action.session);
      const holder = this.mutex.current()?.sessionId ?? this.mutatingClaimedBy;
      if (holder && holder !== action.session) {
        this.queuedSessions.add(action.session);
        const p = this.desktop.execute(run, { tool: 'desktop_type', text: 'hello' })
          .catch(() => {})
          .finally(() => { this.queuedSessions.delete(action.session); });
        this.inFlightPromises.push(p);
        await this.flush();
        return { ok: true, op: action.op, info: 'queued_on_mutex' };
      }
      this.mutatingClaimedBy = action.session;
      try {
        const out = await this.desktop.execute(run, { tool: 'desktop_type', text: 'hello' });
        await this.flush();
        return { ok: !out.error, op: action.op, info: out.error?.code ?? 'ok' };
      } finally {
        if (this.mutatingClaimedBy === action.session) this.mutatingClaimedBy = null;
      }
    }
    if (action.op === 'resolve_approval') {
      const approvalId = this.pendingApprovalId.get(action.session);
      if (!approvalId) return { ok: false, op: action.op, info: 'no_pending' };
      try {
        this.coordinator.answerApproval({
          taskId: `00000000-0000-4000-8000-${action.session === 's1' ? '000000000001' : '000000000002'}`,
          sessionId: action.session,
          approvalId,
          approved: action.approved,
        });
      } catch {
        return { ok: false, op: action.op, info: 'already_settled' };
      }
      await this.flush();
      return { ok: true, op: action.op };
    }
    if (action.op === 'trigger_stop_hotkey') {
      const key = this.osRegistered.has('Option+Esc')
        ? 'Option+Esc'
        : this.osRegistered.has('CommandOrControl+Shift+Escape')
          ? 'CommandOrControl+Shift+Escape'
          : null;
      if (key) this.osRegistered.get(key)?.();
      await this.flush();
      return { ok: key !== null, op: action.op, info: key ?? 'none' };
    }
    if (action.op === 'user_takeover') {
      for (const listener of this.takeoverListeners) listener({ reason: 'mouse_move', ts: 1_700_000_000_000 });
      await this.flush();
      return { ok: true, op: action.op };
    }
    if (action.op === 'release_hold') {
      await this.desktop.releaseHold(action.session);
      await this.flush();
      return { ok: true, op: action.op };
    }
    if (action.op === 'settle_run') {
      this.coordinator.cancelPending(action.session);
      await this.desktop.onRunSettled(action.session, { status: 'succeeded', outcomeUncertain: false });
      await this.flush();
      return { ok: true, op: action.op };
    }
    if (action.op === 'stealth') {
      await this.topology.setStealth(action.stealth);
      return { ok: true, op: action.op };
    }
    if (action.op === 'app_hidden') {
      this.appHidden = action.hidden;
      this.topology.setAppHidden(action.hidden);
      return { ok: true, op: action.op };
    }
    if (action.op === 'main_focus') {
      if (action.focused) this.topology.handleMainFocus();
      else this.topology.handleMainBlur();
      return { ok: true, op: action.op };
    }
    if (action.op === 'voice_active') {
      this.topology.setVoiceListeningActive(action.active);
      return { ok: true, op: action.op };
    }
    if (action.blocked) this.osBlocked.add('Option+Esc');
    else this.osBlocked.delete('Option+Esc');
    return { ok: true, op: action.op };
  }

  snapshot(): Snap {
    const t = this.topology.getState();
    return {
      holderSession: this.mutex.current()?.sessionId ?? null,
      sentinelOn: this.sentinelOn,
      bannerActive: t.desktopControl !== null,
      surface: t.surface,
      stealth: t.stealth,
      appHidden: this.appHidden,
      panelVisible: this.panelVisible,
      ignoreMouseEvents: this.ignoreMouseEvents,
      registeredKeys: [...this.osRegistered.keys()].sort(),
      waitingApprovalSessions: [...this.waitingApproval].sort(),
      stopHotkeyLabel: this.stopHotkeyLabel,
    };
  }

  async close(): Promise<void> {
    this.coordinator.cancelPending('s1');
    this.coordinator.cancelPending('s2');
    for (const ac of this.allControllers) ac.abort();
    await this.desktop.shutdown();
    this.arbiter.dispose();
    await this.topology.dispose();
    await Promise.allSettled(this.inFlightPromises);
  }
}

const systemHost = host<CoupledDesktopSystem, Act, Reply, Snap>({
  open: () => new CoupledDesktopSystem(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
  close: app => app.close(),
});

export default test<Act, Record<string, never>, { sys: typeof systemHost }>({
  id: 'system-desktop-emergency-coupled',
  maxSteps: 18,
  concurrency: 3,
  hosts: { sys: systemHost },
  state: () => ({}),
  choices(w): Choice<Act>[] {
    const waiting = new Set(w.snapshots.sys.waitingApprovalSessions);
    const list: Choice<Act>[] = [
      choice<Act>({ op: 'resolve_approval', session: 's1', approved: true }, 2),
      choice<Act>({ op: 'resolve_approval', session: 's1', approved: false }, 1),
      choice<Act>({ op: 'trigger_stop_hotkey' }, 3),
      choice<Act>({ op: 'user_takeover' }, 3),
      choice<Act>({ op: 'release_hold', session: 's1' }, 2),
      choice<Act>({ op: 'settle_run', session: 's1' }, 2),
      choice<Act>({ op: 'settle_run', session: 's2' }, 2),
      choice<Act>({ op: 'stealth', stealth: true }, 2),
      choice<Act>({ op: 'stealth', stealth: false }, 2),
      choice<Act>({ op: 'app_hidden', hidden: true }, 1),
      choice<Act>({ op: 'app_hidden', hidden: false }, 2),
      choice<Act>({ op: 'main_focus', focused: true }, 1),
      choice<Act>({ op: 'main_focus', focused: false }, 1),
      choice<Act>({ op: 'voice_active', active: true }, 1),
      choice<Act>({ op: 'voice_active', active: false }, 1),
      choice<Act>({ op: 'block_option_esc', blocked: true }, 1),
      choice<Act>({ op: 'block_option_esc', blocked: false }, 1),
    ];
    if (!waiting.has('s1')) {
      list.push(
        choice<Act>({ op: 'observe', session: 's1' }, 3),
        choice<Act>({ op: 'click', session: 's1', requiresApproval: false }, 3),
        choice<Act>({ op: 'click', session: 's1', requiresApproval: true }, 2),
        choice<Act>({ op: 'type', session: 's1' }, 2),
      );
    }
    if (!waiting.has('s2')) {
      list.push(
        choice<Act>({ op: 'observe', session: 's2' }, 2),
        choice<Act>({ op: 'click', session: 's2', requiresApproval: false }, 2),
      );
    }
    return list;
  },
  act(w, action) {
    w.hosts.sys.send(action);
  },
  check(w) {
    const s = w.snapshots.sys;
    const held = s.holderSession !== null;
    // 1. Mutex <-> Sentinel <-> Banner must converge cleanly across all 3 subsystems
    expect(s.sentinelOn, 'sentinel-matches-mutex').toEqual(held);
    expect(s.bannerActive, 'banner-matches-mutex').toEqual(held);

    // 2. Emergency stop hotkey must be armed iff banner is active (never leaked when idle)
    const stopArmed = s.registeredKeys.includes('Option+Esc') || s.registeredKeys.includes('CommandOrControl+Shift+Escape');
    expect(stopArmed, 'stop-hotkey-matches-banner').toEqual(s.bannerActive);

    // 3. When desktop control is active, emergency stop surface wins over stealth/voice/mainFocus
    if (s.bannerActive) {
      expect(s.surface, 'desktop-control-surface-priority').toEqual('desktop_control');
      expect(s.ignoreMouseEvents, 'desktop-control-clickable').toEqual(false);
      if (!s.appHidden) {
        expect(s.panelVisible, 'desktop-control-visible-unless-app-hidden').toEqual(true);
      }
    }

    // 4. App hidden always hides the companion panel
    if (s.appHidden) {
      expect(s.panelVisible, 'app-hidden-hides-panel').toEqual(false);
    }

    // 5. A session waiting for approval must NEVER hold the foreground desktop mutex
    if (s.holderSession !== null) {
      assert(
        !s.waitingApprovalSessions.includes(s.holderSession),
        'approval-waiter-must-not-hold-mutex',
        `session ${s.holderSession} is waiting for approval while still holding desktop mutex`,
      );
    }
  },
});
