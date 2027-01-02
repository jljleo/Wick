import { choice, expect, host, test } from '@anomaly/tear/mbt';
import { randomUUID } from 'node:crypto';
import { globalEscape } from '../main/playback-escape.ts';
import { createSpeech } from '../main/speech.ts';
import type { Pcm } from '../core/voice.ts';

type Action = 'publish' | 'read' | 'present' | 'collapse' | 'conflict' | 'expand' | 'stop' | 'late' | 'audio' | 'end';
type State = {
  open: boolean; busy: boolean; phase: 'waiting' | 'synthesizing' | 'playing' | null;
  ticket: number; synthesis: number; starts: number;
};
const sound: Pcm = { rate: 44100, samples: new Float32Array([0, 1]) };

function fixture() {
  const answer = randomUUID();
  const ids: string[] = [];
  const voices: { id: string; gate: PromiseWithResolvers<Pcm>; signal: AbortSignal }[] = [];
  const plays: { id: string; gate: PromiseWithResolvers<void>; signal: AbortSignal; start(): void }[] = [];
  let open = true;
  let busy = false;
  let unavailable = false;
  let press: (() => void) | undefined;
  let retired: (() => void) | undefined;
  const sync = globalEscape({
    register(_key, callback) {
      if (press) throw new Error('duplicate shortcut');
      if (busy) { retired = callback; return false; }
      press = callback;
      return true;
    },
    unregister() {
      if (!press) throw new Error('unowned shortcut');
      retired = press;
      press = undefined;
    },
  }, target => speech.stop(target.id), value => { unavailable = value; });
  function changed() {
    sync({ speech: speech.state(), running: null }, open);
  }
  const speech = createSpeech({
    allowed: () => true, preferences: () => ({ voice: true, captions: true, inputCaptions: false, voiceKey: 'left_option' }), changed,
    synthesize(_text, signal) {
      const gate = Promise.withResolvers<Pcm>();
      voices.push({ id: speech.state().playback!.id, signal, gate });
      return gate.promise;
    },
    play(ref, _pcm, signal, start) {
      const gate = Promise.withResolvers<void>();
      plays.push({ id: ref.id, start, gate, signal });
      start();
      return gate.promise;
    },
  });
  speech.surface('pinned');
  return {
    async apply(action: Action) {
      const id = speech.state().playback?.id;
      switch (action) {
        case 'publish':
        case 'read':
          if (action === 'read') speech.read(answer, '同一个回答。');
          else speech.published(answer, '同一个回答。');
          ids.push(speech.state().playback!.id);
          break;
        case 'present': speech.presented(answer, id!); break;
        case 'expand': busy = false; open = true; speech.surface('pinned'); changed(); break;
        case 'conflict':
        case 'collapse': busy = action === 'conflict'; open = false; speech.surface('closed'); changed(); break;
        case 'stop': if (open) speech.stop(id); else press!(); break;
        case 'audio': voices.at(-1)!.gate.resolve(sound); break;
        case 'end': plays.at(-1)!.gate.resolve(); break;
        case 'late':
          retired?.();
          for (const old of ids) if (old !== id) speech.presented(answer, old);
          for (const item of voices) if (item.id !== id) item.gate.resolve(sound);
          for (const item of plays) if (item.id !== id) { item.start(); item.gate.resolve(); }
          break;
      }
      await new Promise<void>(resolve => setImmediate(resolve));
    },
    observe(): State {
      const live = speech.state().playback;
      if (!!press !== (!open && !!live && !busy)) throw new Error('shortcut ownership');
      if (unavailable !== (busy && !!live)) throw new Error('shortcut conflict');
      if (live?.phase === 'captions' || speech.state().unavailable || new Set(ids).size !== ids.length) throw new Error('playback');
      if (live && (live.id !== ids.at(-1) || live.answerId !== answer)) throw new Error('owner');
      if (live && live.caption !== (!open && live.phase === 'playing' ? '同一个回答。' : null)) throw new Error('caption');
      for (const item of [...voices, ...plays]) if (item.signal.aborted !== (item.id !== live?.id)) throw new Error('late');
      return { open, busy, phase: live?.phase ?? null, ticket: ids.length, synthesis: voices.length, starts: plays.length };
    },
    close() { speech.close(); },
  };
}

const model = host<ReturnType<typeof fixture>, Action, void, State>({
  open: fixture, act: (app, action) => app.apply(action), observe: app => app.observe(), close: app => app.close(),
});
export default test<Action, State, { model: typeof model }>({
  id: 'v2-speech', hosts: { model }, maxSteps: 24,
  state: () => ({ open: true, busy: false, phase: null, ticket: 0, synthesis: 0, starts: 0 }),
  choices({ state: s }) {
    const options: Action[] = ['publish', 'read', s.open ? 'collapse' : 'expand'];
    if (s.open) options.push('conflict');
    if (s.ticket > 0) options.push('late');
    if (s.phase && !s.busy) options.push('stop');
    if (s.phase) options.push(s.phase === 'waiting' ? 'present' : s.phase === 'synthesizing' ? 'audio' : 'end');
    return options.map(a => choice(a));
  },
  act({ hosts, state: s }, action) {
    hosts.model.send(action);
    if (action === 'expand') { s.open = true; s.busy = false; }
    if (action === 'conflict') { s.open = false; s.busy = true; }
    if (action === 'collapse') s.open = false;
    if (action === 'read' || action === 'publish') {
      s.ticket++;
      s.phase = 'waiting';
    }
    if (s.phase === 'waiting' && (!s.open || action === 'read' || action === 'present')) {
      s.synthesis++;
      s.phase = 'synthesizing';
    }
    if (action === 'audio') { s.starts++; s.phase = 'playing'; }
    if (action === 'stop' || action === 'end') s.phase = null;
  },
  check(w) { expect(w.snapshots.model, 'only-latest-playback-can-start').toEqual({ ...w.state }); },
});
