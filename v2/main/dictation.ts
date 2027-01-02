import { randomUUID } from 'node:crypto';
import { setImmediate } from 'node:timers/promises';
import type { MacosHelperSupervisor } from '../../src/electron/macos-helper.ts';
import { previewLimit, type DictationState } from '../core/dictation.ts';
import type { createVoiceCombo, VoiceAction, VoiceCombo } from './voice-combo.ts';
import type { DeferCapture } from './voice-scenes.ts';

type Registration = { key: VoiceCombo; ready: boolean };
type Helper = Pick<MacosHelperSupervisor,
  'setVoiceHotkey' | 'getSpeechPermissions' | 'onAudioLevel' |
  'startAudioCapture' | 'stopAudioCapture' | 'cancelAudioCapture' | 'onNativeSttPartial' | 'onNativeSttFinal' | 'onNativeSttError'>;
type Ports = {
  allowed(freshScreen?: boolean): boolean;
  inputCaptions(): boolean;
  combo: ReturnType<typeof createVoiceCombo>;
  held(code: number): Promise<boolean>;
  interrupt(): void;
  prepare?(): Promise<void> | undefined;
  beginCapture(defer: DeferCapture): string | undefined;
  discardCapture(token: string): void;
  submit(text: string, captureToken?: string): void;
  changed(): void;
};
type Failure = Extract<DictationState, { phase: 'error' }>;
type Session = {
  id: string;
  phase: 'checking' | 'starting' | 'warming' | 'listening' | 'captured' | 'stopping' | 'recognizing' | 'submitting';
  final?: string;
  preview?: string;
  offPartial?: () => void;
  captureToken?: string;
};

function previewTail(text: string) {
  return text.trim().slice(-previewLimit).replace(/^[\uDC00-\uDFFF]/, '') || undefined;
}

function clearPreview(item: Session) {
  item.offPartial?.();
  item.offPartial = undefined;
  item.preview = undefined;
}

export function createDictation(helper: Helper, ports: Ports) {
  let closed = false;
  let registration: Registration | undefined;
  let off: (() => void)[] = [];
  let held: 'idle' | 'prepared' | 'pressed' = 'idle';
  let active: Session | undefined;
  let error: Failure | null = null;
  let commands = Promise.resolve();
  let needsCancel = false;
  let deadline: NodeJS.Timeout | undefined;
  let permissionTimer: NodeJS.Timeout | undefined;

  function state(): DictationState | null {
    if (!active) return error;
    const { id, phase } = active;
    if (phase === 'checking' || phase === 'starting' || phase === 'warming') return { id, phase: 'starting' };
    if (phase === 'listening' || phase === 'captured') {
      return active.preview ? { id, phase, preview: active.preview } : { id, phase };
    }
    return { id, phase: 'recognizing' };
  }

  function captionsChanged(enabled: boolean) {
    const item = active;
    if (!item) return;
    if (!enabled) return clearPreview(item);
    if (item.phase !== 'listening' || item.offPartial) return;
    const unsubscribe = helper.onNativeSttPartial(text => {
      if (item !== active || item.phase !== 'listening' || item.offPartial !== unsubscribe || !valid(item)) return;
      const preview = previewTail(text);
      if (preview === item.preview) return;
      item.preview = preview;
      ports.changed();
    });
    item.offPartial = unsubscribe;
  }

  async function discard() {
    if (!needsCancel) return;
    await helper.cancelAudioCapture();
    needsCancel = false;
  }

  function finish(reason?: Failure['reason']) {
    const previous = active;
    active = undefined;
    if (previous) clearPreview(previous);
    if (previous?.captureToken !== undefined) ports.discardCapture(previous.captureToken);
    clearTimeout(deadline);
    clearTimeout(permissionTimer);
    if (previous && held === 'pressed') held = 'idle';
    if (previous && previous.phase !== 'checking') {
      commands = commands.then(discard).catch(discard).catch(() => {});
    }
    error = reason ? { id: previous?.id ?? randomUUID(), phase: 'error', reason } : null;
    if (error) deadline = setTimeout(() => finish(), 4000);
    ports.changed();
  }

  function cancel(id?: string) {
    if (id !== undefined && id !== state()?.id) return;
    held = 'idle';
    if (active || error) finish();
  }

  function valid(item: Session, freshScreen = false) {
    if (active !== item) return false;
    if (ports.allowed(freshScreen)) return true;
    finish('denied');
    return false;
  }

  function watchPermissions(item: Session) {
    permissionTimer = setTimeout(async () => {
      if (!valid(item)) return;
      const permissions = await helper.getSpeechPermissions().catch(() => null);
      if (!valid(item)) return;
      if (!permissions) return finish('unavailable');
      const pending = item.phase === 'warming' && permissions.speechRecognition === 'not-determined';
      if (permissions.microphone !== 'granted' || (!pending && permissions.speechRecognition !== 'granted')) {
        return finish('denied');
      }
      watchPermissions(item);
    }, 1000);
  }

  async function submit(item: Session) {
    if (item.phase !== 'recognizing' || item.final === undefined) return;
    if (!item.final) return finish('empty');
    item.phase = 'submitting';
    const pending = ports.prepare?.();
    if (pending) {
      await pending;
      if (!valid(item)) return;
    }
    const permissions = await helper.getSpeechPermissions();
    if (!valid(item, true)) return;
    if (permissions.microphone !== 'granted' || permissions.speechRecognition !== 'granted') return finish('denied');
    try {
      ports.submit(item.final, item.captureToken);
      item.captureToken = undefined;
    } catch (error) {
      if (active === item) finish(error instanceof Error && error.message === 'permission' ? 'denied' : 'send');
      return;
    }
    if (active === item) finish();
  }

  function enqueue(item: Session, command: () => Promise<void>) {
    commands = commands.then(() => {
      if (item === active && (item.phase === 'stopping' || valid(item))) return command();
    }).catch(() => { if (active === item) finish('unavailable'); });
  }

  function start(key: VoiceCombo) {
    if (active || error) finish();
    held = 'pressed';
    const item: Session = { id: randomUUID(), phase: 'checking' };
    active = item;
    deadline = setTimeout(() => finish('timeout'), 60_000);
    ports.changed();
    enqueue(item, async () => {
      await discard();
      if (!valid(item)) return;
      const permissions = await helper.getSpeechPermissions();
      if (!valid(item)) return;
      if (permissions.microphone !== 'granted' ||
          (permissions.speechRecognition !== 'granted' && permissions.speechRecognition !== 'not-determined')) {
        return finish('denied');
      }
      const single = 'codes' in key && key.codes.length === 1;
      const heldDown = !single || await ports.held(key.codes[0]!);
      if (!valid(item, true)) return;
      if (!heldDown || !ports.combo.held()) return finish();
      // Another answer may have started during the 300 ms hold threshold.
      ports.interrupt();
      item.phase = 'starting';
      needsCancel = true;
      await helper.startAudioCapture({ mode: 'native_stt', locale: 'zh' });
      if (!valid(item)) return;
      watchPermissions(item);
      // The native start acknowledgement precedes permission prompts and audioEngine.start().
      item.phase = 'warming';
    });
  }

  function release(item: Session) {
    if (item.phase !== 'listening' && item.phase !== 'captured') return finish();
    item.phase = 'stopping';
    clearPreview(item);
    let preflight: Promise<void> | undefined;
    try {
      item.captureToken = ports.beginCapture(start => {
        preflight = setImmediate().then(() => {
          if (active === item && !start()) finish('denied');
        });
      });
    } catch (error) {
      if (error instanceof Error && error.message === 'permission') return finish('denied');
    }
    clearTimeout(deadline);
    deadline = setTimeout(() => finish('timeout'), 10_000);
    ports.changed();
    enqueue(item, async () => {
      await Promise.all([helper.stopAudioCapture(), preflight]);
      if (!valid(item)) return;
      item.phase = 'recognizing';
      await submit(item);
    });
  }

  function detach(keep?: VoiceCombo) {
    for (const unsubscribe of off) unsubscribe();
    off = [];
    ports.combo.reset(keep);
  }

  function listen(ticket: Registration) {
    const key = ticket.key;
    const current = () => !closed && registration === ticket && ticket.ready;
    function onAction(action: VoiceAction) {
      if (!current()) return;
      if (action === 'unavailable') {
        reset();
        return finish('shortcut');
      }
      if (action === 'cancel' || action === 'ptt_end') {
        const pressed = held === 'pressed';
        held = 'idle';
        if (pressed && active) {
          if (action === 'cancel') finish();
          else release(active);
        }
        return;
      }
      if (!ports.allowed()) return cancel();
      if (action === 'ptt_prepare' && held === 'idle') {
        held = 'prepared';
        ports.interrupt();
      } else if (action === 'ptt_start' && held === 'prepared') {
        start(key);
      }
    }
    off = [
      helper.onAudioLevel(() => {
        if (current() && active?.phase === 'warming' && valid(active)) {
          active.phase = 'listening';
          captionsChanged(ports.inputCaptions());
          ports.changed();
        }
      }),
      helper.onNativeSttFinal(text => {
        const item = active;
        if (!current() || !item || item.phase === 'checking' || item.phase === 'starting' || item.final !== undefined) return;
        if (item.phase !== 'stopping' && !valid(item)) return;
        item.final = text.trim();
        if (item.phase === 'warming' || item.phase === 'listening') {
          if (!item.final) return finish('empty');
          item.phase = 'captured';
          clearPreview(item);
          if (ports.inputCaptions()) item.preview = previewTail(item.final);
          ports.changed();
        }
        if (item.phase === 'recognizing') enqueue(item, () => submit(item));
      }),
      helper.onNativeSttError(({ code, message }) => {
        if (!current() || !active || active.phase === 'checking') return;
        if (code === 'capture_failed' && message === 'No speech detected') return finish();
        finish(code === 'native_offline_unavailable' ? 'offline' : code === 'capture_failed' ? 'unavailable' : 'denied');
      }),
    ];
    return onAction;
  }

  function reset() {
    cancel();
    if (!registration) return ports.combo.reset();
    registration = undefined;
    detach();
    commands = commands.then(async () => {
      await helper.setVoiceHotkey({ key: 'none', holdMs: 300 });
    }).catch(() => {});
  }

  return {
    state, cancel, reset, captionsChanged,
    close() {
      if (closed) return;
      closed = true;
      reset();
    },
    enable(key: VoiceCombo) {
      if (closed || registration?.key.accelerator === key.accelerator) return;
      if (!ports.allowed()) return reset();
      const ticket = { key, ready: false };
      registration = ticket;
      detach(key);
      const onAction = listen(ticket);
      cancel();
      commands = commands.then(async () => {
        if (registration !== ticket) return;
        const disabled = await helper.setVoiceHotkey({ key: 'none', holdMs: 300 }).catch(() => null);
        if (registration !== ticket) return;
        if (!ports.allowed()) return reset();
        if (disabled?.key === 'none' && disabled.accessibility === 'granted' && !disabled.tapActive
          && ports.combo.bind(key, onAction)) {
          ticket.ready = true;
        } else {
          reset();
          finish('shortcut');
        }
      });
    },
  };
}
