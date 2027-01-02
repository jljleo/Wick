import { escapeTarget, type EscapeTarget, type HomeState } from '../core/home.ts';

export function backgroundEscape(ports: {
  input: { cancel(id: string): void } | undefined;
  speech: { stop(id: string): void };
  focused(): boolean;
  ready(): boolean;
  stopExecution(id: string): void;
}) {
  return (target: EscapeTarget) => {
    if (ports.focused() || !ports.ready()) return;
    if (target.kind === 'dictation') return ports.input?.cancel(target.id);
    if (target.kind === 'playback') return ports.speech.stop(target.id);
    ports.stopExecution(target.id);
  };
}

export function globalEscape(
  shortcut: Pick<Electron.GlobalShortcut, 'register' | 'unregister'>,
  interrupt: (target: EscapeTarget) => void,
  unavailable: (value: boolean) => void,
) {
  let current: { target: EscapeTarget; retry?: NodeJS.Timeout } | undefined;

  function bind(target: EscapeTarget | undefined, delay = 100) {
    const previous = current;
    current = undefined;
    if (previous?.retry) clearTimeout(previous.retry);
    else if (previous) shortcut.unregister('Escape');

    if (target) {
      const binding = { target };
      const registered = shortcut.register('Escape', () => {
        if (current === binding) interrupt(target);
      });
      if (registered) current = binding;
      else {
        const retry = setTimeout(() => {
          if (current?.retry === retry) bind(target, Math.min(delay * 2, 2000));
        }, delay);
        current = { target, retry };
      }
    }
    if (!!current?.retry !== !!previous?.retry) unavailable(!!current?.retry);
  }

  return (state: Pick<HomeState, 'dictation' | 'speech' | 'running'> | undefined, focused: boolean) => {
    const next = focused ? undefined : escapeTarget(state);
    const owner = current?.target;
    if (owner?.kind === next?.kind && owner?.id === next?.id) return;
    bind(next);
  };
}
