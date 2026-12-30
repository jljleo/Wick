import type { Playback } from '../core/voice.ts';

export function playbackEscape(
  shortcut: Pick<Electron.GlobalShortcut, 'register' | 'unregister'>,
  interrupt: () => void,
  unavailable: (value: boolean) => void,
) {
  let state: 'idle' | 'registered' | 'unavailable' = 'idle';
  return (playback: Playback | null, focused: boolean) => {
    if (playback?.phase !== 'playing' || focused) {
      if (state === 'registered') shortcut.unregister('Escape');
      if (state === 'unavailable') unavailable(false);
      state = 'idle';
    } else if (state === 'idle') {
      state = shortcut.register('Escape', interrupt) ? 'registered' : 'unavailable';
      if (state === 'unavailable') unavailable(true);
    }
  };
}
