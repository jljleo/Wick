import type { ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';

type Accelerator = { accelerator: string; code: number; modifiers: number };
export type VoiceCombo = Accelerator | { accelerator: string; codes: number[] };
export type VoiceAction = 'ptt_prepare' | 'ptt_start' | 'ptt_end' | 'cancel' | 'unavailable';
type Binding = Accelerator & { event?: (action: VoiceAction) => void };

export function createVoiceCombo(
  shortcut: Pick<Electron.GlobalShortcut, 'register' | 'unregister'>,
  watch: (args: string[]) => ChildProcess,
) {
  let current: Binding | undefined;
  let press: { child: ChildProcess; held: boolean; cancelled: boolean } | undefined;
  type Monitor = {
    name: string;
    child: ChildProcess;
    held: boolean;
    ready: ReturnType<typeof Promise.withResolvers<boolean>>;
    timer: NodeJS.Timeout;
    event?: (action: VoiceAction) => void;
  };
  let modifiers: Monitor | undefined;
  function reset(keep?: VoiceCombo) {
    const monitor = modifiers;
    if (monitor && !monitor.event && keep?.accelerator === monitor.name) return;
    if (monitor) {
      modifiers = undefined;
      clearTimeout(monitor.timer);
      monitor.ready.resolve(false);
      monitor.child.kill();
    }
    const old = current;
    if (old && !old.event && keep?.accelerator === old.accelerator) return;
    current = undefined;
    const previous = press;
    press = undefined;
    previous?.child.kill();
    if (old) shortcut.unregister(old.accelerator);
  }

  function start(binding: Binding) {
    const event = binding.event;
    if (current !== binding || !event || press) return;
    let child: ChildProcess;
    try { child = watch(['--watch-voice-key', String(binding.code), String(binding.modifiers), String(Date.now())]); }
    catch { return; }
    const item = { child, held: false, cancelled: false };
    press = item;
    const finish = (released: boolean) => {
      if (press !== item) return;
      press = undefined;
      if (!item.cancelled) event(released && item.held ? 'ptt_end' : 'cancel');
    };
    child.once('error', () => finish(false));
    child.once('close', () => finish(false));
    event('ptt_prepare');
    if (!child.stdout) { child.kill(); return finish(false); }
    const lines = createInterface({ input: child.stdout });
    lines.on('error', () => finish(false));
    lines.on('line', line => {
      if (press !== item || item.cancelled) return;
      if (line === 'cancel') {
        item.cancelled = true;
        item.held = false;
        event('cancel');
      } else if (!item.held && line === 'held') {
        item.held = true;
        event('ptt_start');
      } else finish(line === 'released');
    });
  }

  function monitorModifiers(combo: Extract<VoiceCombo, { codes: number[] }>) {
    reset(combo);
    if (modifiers) return modifiers;
    let child: ChildProcess;
    const mode = combo.codes.length === 1 ? '--watch-voice-modifier' : '--watch-voice-modifiers';
    try { child = watch([mode, ...combo.codes.map(String)]); }
    catch { return; }
    const item: Monitor = {
      name: combo.accelerator, child, held: false,
      ready: Promise.withResolvers<boolean>(), timer: setTimeout(failed, 3000),
    };
    modifiers = item;
    function failed() {
      if (modifiers !== item) return;
      reset();
      item.event?.('unavailable');
    }
    child.once('error', failed);
    child.once('close', failed);
    if (!child.stdout || !child.stdin) { reset(); return; }
    child.stdin.on('error', failed);
    const lines = createInterface({ input: child.stdout });
    lines.on('error', failed);
    lines.on('line', line => {
      if (modifiers !== item) return;
      if (line === 'ready') {
        clearTimeout(item.timer);
        item.ready.resolve(true);
        return;
      }
      if (!item.event) return failed();
      item.held = line === 'held';
      switch (line) {
        case 'prepare': return item.event('ptt_prepare');
        case 'held': return item.event('ptt_start');
        case 'released': return item.event('ptt_end');
        case 'cancel': return item.event('cancel');
        default: failed();
      }
    });
    return item;
  }

  function reserve(combo: Accelerator) {
    reset(combo);
    if (current) return current;
    const binding: Binding = { ...combo };
    try {
      if (!shortcut.register(combo.accelerator, () => start(binding))) return;
    } catch { return; }
    current = binding;
    return binding;
  }

  return {
    reset,
    held: () => !!press?.held || !!modifiers?.held,
    reserve(combo: VoiceCombo) {
      if (!('codes' in combo)) return !!reserve(combo);
      const item = monitorModifiers(combo);
      return item ? item.ready.promise.then(ok => ok && modifiers === item) : Promise.resolve(false);
    },
    bind(combo: VoiceCombo, event: (action: VoiceAction) => void) {
      if ('codes' in combo) {
        const item = monitorModifiers(combo);
        if (!item) return false;
        item.event = event;
        item.child.stdin!.end('arm\n');
        return true;
      }
      const binding = reserve(combo);
      if (!binding) return false;
      binding.event = event;
      return true;
    },
  };
}
