import type { DictationHotkey, RecordedVoiceHotkey, VoiceHotkey } from '../voice/voice-contract.ts';
import type { CompanionHotkey } from './window-topology.ts';
import type { HelperHotkeyInput, HelperVoiceHotkeyResult } from './macos-helper-contract.ts';

export type EscapeLayerId = 'annotation_overlay' | 'voice_capture';

/** Order matters: the first active layer consumes Escape. */
const ESCAPE_PRIORITY: EscapeLayerId[] = ['annotation_overlay', 'voice_capture'];

const DESKTOP_STOP_PREFERRED = { accelerator: 'Option+Esc', label: '⌥Esc' } as const;
const DESKTOP_STOP_FALLBACK = { accelerator: 'CommandOrControl+Shift+Escape', label: '⌘⇧Esc' } as const;
export const DESKTOP_STOP_LABEL = '点击急停';
const VOICE_GLOBAL_KEYS = new Set(['Alt+Shift+V', 'CommandOrControl+Shift+V']);

export type HotkeyArbiterPorts = {
  globalShortcut: {
    register(accelerator: string, callback: () => void): boolean;
    unregister(accelerator: string): void;
  };
  setHelperVoiceHotkey(input: HelperHotkeyInput): Promise<HelperVoiceHotkeyResult | void>;
};

export interface HotkeyArbiterApi {
  setCompanionHotkey(hotkey: CompanionHotkey, onTrigger: () => void): { registered: boolean; conflict: boolean };
  /** Adapter for `DualWindowController`, so companion summon registration goes through this single owner. */
  shortcutsPort(): { register(accelerator: string, callback: () => void): boolean; unregister(accelerator: string): void };
  setVoiceHotkey(hotkey: VoiceHotkey, onTrigger: () => void, recorded?: RecordedVoiceHotkey, dictationKey?: DictationHotkey): Promise<{ registered: boolean; conflict: boolean; tapActive?: boolean; accessibility?: string; helperFailed?: boolean }>;
  setEscapeLayer(layer: EscapeLayerId, active: boolean, onEscape?: () => void): void;
  setDesktopControlActive(active: boolean, onEmergencyStop?: () => void): { activeAccelerator: string | null; label: string };
  dispose(): void;
}

function helperKeyFor(hotkey: VoiceHotkey, recorded?: RecordedVoiceHotkey): 'right_option' | 'left_option' | 'fn' | 'custom' | 'none' {
  return hotkey === 'RightOption' ? 'right_option'
    : hotkey === 'LeftOption' ? 'left_option'
      : hotkey === 'Fn' ? 'fn'
        : hotkey === 'Custom' && recorded?.modifier ? 'custom' : 'none';
}

/**
 * Single owner of every global shortcut and Swift Helper hotkey binding.
 * Priority: desktop-control emergency stop > layered Escape > voice > companion summon.
 */
export class HotkeyArbiter implements HotkeyArbiterApi {
  readonly #ports: HotkeyArbiterPorts;
  /** Accelerators this arbiter currently owns, so self-collisions are detected before the OS rejects them. */
  readonly #owned = new Set<string>();
  readonly #escapeLayers = new Map<EscapeLayerId, () => void>();
  #companionAccelerator: string | null = null;
  #voiceAccelerator: string | null = null;
  #desktopStop: string | null = null;

  constructor(ports: HotkeyArbiterPorts) {
    this.#ports = ports;
  }

  #release(accelerator: string | null) {
    if (!accelerator) return;
    this.#owned.delete(accelerator);
    try { this.#ports.globalShortcut.unregister(accelerator); } catch { /* Platform shutdown. */ }
  }

  #claim(accelerator: string, callback: () => void): boolean {
    if (this.#owned.has(accelerator)) return false;
    let registered = false;
    try { registered = this.#ports.globalShortcut.register(accelerator, callback); } catch { registered = false; }
    if (registered) this.#owned.add(accelerator);
    return registered;
  }

  setCompanionHotkey(hotkey: CompanionHotkey, onTrigger: () => void) {
    this.#release(this.#companionAccelerator);
    this.#companionAccelerator = null;
    if (hotkey === 'disabled') return { registered: false, conflict: false };
    if (!this.#claim(hotkey, onTrigger)) return { registered: false, conflict: true };
    this.#companionAccelerator = hotkey;
    return { registered: true, conflict: false };
  }

  shortcutsPort() {
    return {
      register: (accelerator: string, callback: () => void) => this.setCompanionHotkey(accelerator as CompanionHotkey, callback).registered,
      unregister: (accelerator: string) => {
        if (this.#companionAccelerator === accelerator) this.#companionAccelerator = null;
        this.#release(accelerator);
      },
    };
  }

  async setVoiceHotkey(hotkey: VoiceHotkey, onTrigger: () => void, recorded?: RecordedVoiceHotkey, dictationKey?: DictationHotkey) {
    this.#release(this.#voiceAccelerator);
    this.#voiceAccelerator = null;
    const accelerator = VOICE_GLOBAL_KEYS.has(hotkey)
      ? hotkey
      : hotkey === 'Custom' && !recorded?.modifier ? recorded?.accelerator ?? null : null;
    const registered = accelerator ? this.#claim(accelerator, onTrigger) : true;
    if (registered) this.#voiceAccelerator = accelerator;
    const helperKey = helperKeyFor(hotkey, recorded);
    let helperFailed = false;
    const helperResult = await this.#ports.setHelperVoiceHotkey({
      key: helperKey,
      ...(dictationKey && dictationKey !== 'disabled' ? { dictationKey } : {}),
      holdMs: 300,
      ...(helperKey === 'custom' && recorded?.keyCode !== undefined ? { keyCode: recorded.keyCode, modifier: recorded.modifier } : {}),
    }).catch(() => {
      helperFailed = true;
      return undefined;
    });
    return {
      registered,
      conflict: accelerator !== null && !registered,
      ...(helperResult ? { tapActive: helperResult.tapActive, accessibility: helperResult.accessibility } : {}),
      ...(helperFailed ? { helperFailed: true } : {}),
    };
  }

  setEscapeLayer(layer: EscapeLayerId, active: boolean, onEscape?: () => void) {
    if (active && onEscape) this.#escapeLayers.set(layer, onEscape);
    else this.#escapeLayers.delete(layer);
    this.#syncEscape();
  }

  #syncEscape() {
    if (this.#escapeLayers.size === 0) {
      this.#release(this.#owned.has('Escape') ? 'Escape' : null);
      return;
    }
    if (this.#owned.has('Escape')) return;
    this.#claim('Escape', () => this.#consumeEscape());
  }

  #consumeEscape() {
    for (const layer of ESCAPE_PRIORITY) {
      const callback = this.#escapeLayers.get(layer);
      if (callback) { callback(); return; }
    }
  }

  setDesktopControlActive(active: boolean, onEmergencyStop?: () => void) {
    this.#release(this.#desktopStop);
    this.#desktopStop = null;
    if (!active) return { activeAccelerator: null, label: DESKTOP_STOP_LABEL };
    const stop = () => {
      this.setDesktopControlActive(false);
      onEmergencyStop?.();
    };
    for (const candidate of [DESKTOP_STOP_PREFERRED, DESKTOP_STOP_FALLBACK]) {
      if (!this.#claim(candidate.accelerator, stop)) continue;
      this.#desktopStop = candidate.accelerator;
      return { activeAccelerator: candidate.accelerator, label: candidate.label };
    }
    return { activeAccelerator: null, label: DESKTOP_STOP_LABEL };
  }

  dispose() {
    for (const accelerator of [...this.#owned]) this.#release(accelerator);
    this.#escapeLayers.clear();
    this.#companionAccelerator = null;
    this.#voiceAccelerator = null;
    this.#desktopStop = null;
    void this.#ports.setHelperVoiceHotkey({ key: 'none', holdMs: 300 }).catch(() => {});
  }
}
