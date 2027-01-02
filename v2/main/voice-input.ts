import { randomUUID } from 'node:crypto';
import { activeDictation } from '../core/dictation.ts';
import { voiceBinding } from '../core/voice-shortcut.ts';
import type { createVoiceCombo } from './voice-combo.ts';
import type { ModelStatus } from '../core/model.ts';
import type { HomeHost } from './home-host.ts';
import type { ModelHost } from './model-host.ts';
import { createDictation } from './dictation.ts';

type Ports = {
  home(): HomeHost | undefined;
  model(): ModelHost | undefined;
  status(): Promise<ModelStatus>;
  prepare(): Promise<void>;
  allowed(freshScreen: boolean): boolean;
  held(code: number): Promise<boolean>;
  combo: ReturnType<typeof createVoiceCombo>;
  interrupt(): void;
  changed(): void;
};

export function createVoiceInput(helper: Parameters<typeof createDictation>[0], ports: Ports) {
  let locked = true;
  let closed = false;
  let generation = 0;
  let configured = false;
  let targetRevision = 0;
  function allowed(freshScreen = false) {
    return !closed && !locked && configured && ports.allowed(freshScreen) && ports.home()?.state().blocked === null;
  }
  const input = createDictation(helper, {
    allowed, held: ports.held, combo: ports.combo, interrupt: ports.interrupt, changed: ports.changed,
    inputCaptions: () => ports.home()?.state().preferences.inputCaptions ?? false,
    prepare: () => ports.model() ? undefined : ports.prepare(),
    beginCapture: defer => ports.home()?.beginCapture(defer),
    discardCapture: token => ports.home()?.discardCapture(token),
    submit(text, captureToken) {
      const home = ports.home();
      if (!home || !allowed() || ports.model()?.snapshot().status !== 'ready') throw new Error('unavailable');
      home.submit({ operationId: randomUUID(), text }, 'voice', captureToken);
    },
  });

  function configure(status: ModelStatus) {
    const next = ports.model()?.targetRevision ?? 0;
    if (targetRevision !== next) input.cancel();
    targetRevision = next;
    configured = status === 'ready';
    shortcutChanged();
  }

  function shortcutChanged() {
    if (closed || locked || !configured) return input.reset();
    const key = ports.home()?.readPreferences()?.voiceKey;
    const binding = key && voiceBinding(key);
    if (!binding) return input.reset();
    input.enable(binding);
  }

  return {
    state: input.state,
    shortcutChanged,
    captionsChanged: input.captionsChanged,
    active: () => !!activeDictation(input.state()),
    cancel: input.cancel,
    surface(value: boolean) {
      if (closed || locked === value) return;
      locked = value;
      const current = ++generation;
      if (locked) input.reset();
      else void ports.status().then(status => {
        if (current === generation) configure(status);
      });
    },
    modelChanged(status: ModelStatus) {
      if (closed || locked) return;
      generation++;
      configure(status);
    },
    close() {
      if (closed) return;
      closed = true;
      generation++;
      input.close();
    },
  };
}
