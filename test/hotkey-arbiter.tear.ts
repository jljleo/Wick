import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { HotkeyArbiter, type EscapeLayerId } from '../src/electron/hotkey-arbiter.ts';
import type { CompanionHotkey } from '../src/electron/window-topology.ts';
import type { VoiceHotkey } from '../src/voice/voice-contract.ts';

type Act =
  | { op: 'set_companion'; hotkey: CompanionHotkey }
  | { op: 'set_voice'; hotkey: VoiceHotkey }
  | { op: 'set_escape'; layer: EscapeLayerId; active: boolean }
  | { op: 'trigger_escape' }
  | { op: 'set_desktop_stop'; active: boolean }
  | { op: 'trigger_desktop_stop' }
  | { op: 'set_os_blocked'; key: string; blocked: boolean }
  | { op: 'dispose' };

type Reply = { ok: boolean; op: Act['op']; info?: string };

interface Snap {
  registeredKeys: string[];
  helperKey: string;
  escapeConsumedBy: EscapeLayerId | null;
  desktopStopFired: number;
  companionWanted: CompanionHotkey;
  voiceWanted: VoiceHotkey;
  activeEscapeLayers: EscapeLayerId[];
  desktopStopActive: boolean;
  desktopStopAccelerator: string | null;
}

class Harness {
  osRegistered = new Map<string, () => void>();
  osBlocked = new Set<string>();
  helperKey = 'none';
  escapeConsumedBy: EscapeLayerId | null = null;
  desktopStopFired = 0;
  companionWanted: CompanionHotkey = 'disabled';
  voiceWanted: VoiceHotkey = 'disabled';
  activeEscapeLayers = new Set<EscapeLayerId>();
  desktopStopActive = false;
  desktopStopAccelerator: string | null = null;
  arbiter: HotkeyArbiter;

  constructor() {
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
      setHelperVoiceHotkey: async ({ key }) => {
        await Promise.resolve();
        this.helperKey = key;
      },
    });
  }

  async apply(action: Act): Promise<Reply> {
    if (action.op === 'set_companion') {
      this.companionWanted = action.hotkey;
      const res = this.arbiter.setCompanionHotkey(action.hotkey, () => {});
      return { ok: true, op: action.op, info: `${res.registered}:${res.conflict}` };
    }
    if (action.op === 'set_voice') {
      this.voiceWanted = action.hotkey;
      const res = await this.arbiter.setVoiceHotkey(action.hotkey, () => {});
      return { ok: true, op: action.op, info: `${res.registered}:${res.conflict}` };
    }
    if (action.op === 'set_escape') {
      this.escapeConsumedBy = null;
      if (action.active) {
        this.activeEscapeLayers.add(action.layer);
        this.arbiter.setEscapeLayer(action.layer, true, () => {
          this.escapeConsumedBy = action.layer;
        });
      } else {
        this.activeEscapeLayers.delete(action.layer);
        this.arbiter.setEscapeLayer(action.layer, false);
      }
      return { ok: true, op: action.op };
    }
    if (action.op === 'trigger_escape') {
      this.escapeConsumedBy = null;
      this.osRegistered.get('Escape')?.();
      return { ok: true, op: action.op, info: this.escapeConsumedBy ?? 'none' };
    }
    if (action.op === 'set_desktop_stop') {
      this.desktopStopActive = action.active;
      const res = this.arbiter.setDesktopControlActive(action.active, () => {
        this.desktopStopActive = false;
        this.desktopStopAccelerator = null;
        this.desktopStopFired += 1;
      });
      this.desktopStopAccelerator = res.activeAccelerator;
      return { ok: true, op: action.op, info: res.activeAccelerator ?? 'none' };
    }
    if (action.op === 'trigger_desktop_stop') {
      if (this.desktopStopAccelerator) {
        this.osRegistered.get(this.desktopStopAccelerator)?.();
      }
      return { ok: true, op: action.op };
    }
    if (action.op === 'set_os_blocked') {
      if (action.blocked) this.osBlocked.add(action.key);
      else this.osBlocked.delete(action.key);
      return { ok: true, op: action.op };
    }
    this.arbiter.dispose();
    this.activeEscapeLayers.clear();
    this.desktopStopActive = false;
    this.desktopStopAccelerator = null;
    this.companionWanted = 'disabled';
    this.voiceWanted = 'disabled';
    await Promise.resolve();
    return { ok: true, op: action.op };
  }

  snapshot(): Snap {
    return {
      registeredKeys: [...this.osRegistered.keys()].sort(),
      helperKey: this.helperKey,
      escapeConsumedBy: this.escapeConsumedBy,
      desktopStopFired: this.desktopStopFired,
      companionWanted: this.companionWanted,
      voiceWanted: this.voiceWanted,
      activeEscapeLayers: [...this.activeEscapeLayers].sort(),
      desktopStopActive: this.desktopStopActive,
      desktopStopAccelerator: this.desktopStopAccelerator,
    };
  }
}

const arbiterHost = host<Harness, Act, Reply, Snap>({
  open: () => new Harness(),
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
});

export default test<Act, Record<string, never>, { arbiter: typeof arbiterHost }>({
  id: 'hotkey-arbiter-priority-and-cleanup',
  maxSteps: 16,
  concurrency: 2,
  hosts: { arbiter: arbiterHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: 'set_companion', hotkey: 'Alt+Space' }, 2),
      choice<Act>({ op: 'set_companion', hotkey: 'CommandOrControl+Shift+Space' }, 2),
      choice<Act>({ op: 'set_companion', hotkey: 'disabled' }, 2),
      choice<Act>({ op: 'set_voice', hotkey: 'RightOption' }, 2),
      choice<Act>({ op: 'set_voice', hotkey: 'Alt+Shift+V' }, 2),
      choice<Act>({ op: 'set_voice', hotkey: 'disabled' }, 2),
      choice<Act>({ op: 'set_escape', layer: 'annotation_overlay', active: true }, 2),
      choice<Act>({ op: 'set_escape', layer: 'annotation_overlay', active: false }, 2),
      choice<Act>({ op: 'set_escape', layer: 'voice_capture', active: true }, 2),
      choice<Act>({ op: 'set_escape', layer: 'voice_capture', active: false }, 2),
      choice<Act>({ op: 'trigger_escape' }, 2),
      choice<Act>({ op: 'set_desktop_stop', active: true }, 2),
      choice<Act>({ op: 'set_desktop_stop', active: false }, 2),
      choice<Act>({ op: 'trigger_desktop_stop' }, 2),
      choice<Act>({ op: 'set_os_blocked', key: 'Option+Esc', blocked: true }, 1),
      choice<Act>({ op: 'set_os_blocked', key: 'Option+Esc', blocked: false }, 1),
      choice<Act>({ op: 'dispose' }, 1),
    ];
  },
  act(w, action) {
    w.hosts.arbiter.send(action);
  },
  check(w) {
    const snap = w.snapshots.arbiter;
    // 1. Escape is registered iff at least one escape layer is active (unless blocked by OS, which we don't block).
    const hasEscape = snap.registeredKeys.includes('Escape');
    expect(hasEscape, 'escape-matches-layers').toEqual(snap.activeEscapeLayers.length > 0);
    // 2. When desktopStop is inactive, neither Option+Esc nor CommandOrControl+Shift+Escape may remain registered.
    if (!snap.desktopStopActive) {
      assert(!snap.registeredKeys.includes('Option+Esc'), 'no-leaked-option-esc');
      assert(!snap.registeredKeys.includes('CommandOrControl+Shift+Escape'), 'no-leaked-fallback-esc');
    }
    // 3. When both escape layers are active and escape fires, annotation_overlay must win over voice_capture.
    if (snap.activeEscapeLayers.includes('annotation_overlay') && snap.escapeConsumedBy !== null) {
      expect(snap.escapeConsumedBy, 'annotation-overlay-wins-escape').toEqual('annotation_overlay');
    }
  },
});
