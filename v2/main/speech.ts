import { randomUUID } from 'node:crypto';
import timers from 'node:timers/promises';
import type { Preference, Preferences } from '../core/home.ts';
import { pronunciation, speechParts, type Pcm, type Playback, type Segment, type Surface } from '../core/voice.ts';

type Ports = {
  preferences(): Preferences;
  allowed(): boolean;
  synthesize(text: string, signal: AbortSignal): Promise<Pcm>;
  play(ref: Segment, audio: Pcm, signal: AbortSignal, started: () => void): Promise<void>;
  changed(): void;
};
type Reading = {
  playback: Playback;
  controller: AbortController;
  vocal: boolean;
  parts: string[];
  current?: string;
  timeout?: NodeJS.Timeout;
};
export type Speech = ReturnType<typeof createSpeech>;

export function createSpeech(ports: Ports, renderMs = 3000) {
  let mode: Surface = 'locked';
  let active: Reading | undefined;
  let unavailable = false;
  let closed = false;

  function stop(id?: string) {
    if (id && id !== active?.playback.id) throw new Error('stale');
    if (!active) return;
    const old = active;
    active = undefined;
    clearTimeout(old.timeout);
    old.controller.abort();
    ports.changed();
  }

  function allowed() {
    return !closed && mode !== 'locked' && ports.allowed();
  }

  function valid(item: Reading) {
    if (active !== item) return false;
    if (allowed()) return true;
    stop();
    return false;
  }

  function caption(item: Reading) {
    item.playback.caption = mode === 'closed' && ports.preferences().captions ? item.current ?? null : null;
    ports.changed();
  }

  async function play(item: Reading) {
    const { parts, controller: { signal }, playback } = item;
    if (!item.vocal) {
      for (const [part, text] of parts.entries()) {
        if (part > 0 && !valid(item)) return;
        item.current = text;
        caption(item);
        await timers.setTimeout(Math.min(9000, Math.max(2200, text.length * 230)), undefined, { signal });
      }
      return;
    }
    const generate = (text: string) => ports.synthesize(pronunciation(text), signal).catch(() => undefined);
    let next = generate(parts[0]!);
    for (const [part, text] of parts.entries()) {
      if (active !== item) return;
      playback.phase = 'synthesizing';
      ports.changed();
      const audio = await next;
      if (!valid(item)) return;
      if (!audio) throw new Error('unavailable');
      const ref = { id: playback.id, answerId: playback.answerId, part };
      const output = ports.play(ref, audio, signal, () => {
        if (!valid(item)) return;
        playback.phase = 'playing';
        item.current = text;
        caption(item);
      });
      if (parts[part + 1] && valid(item)) next = generate(parts[part + 1]!);
      await output;
    }
  }

  function start(item: Reading) {
    if (item.playback.phase === 'waiting' && !valid(item)) return;
    clearTimeout(item.timeout);
    void play(item).catch(() => {
      if (active === item && !item.controller.signal.aborted) unavailable = true;
    }).finally(() => { if (active === item) stop(); });
  }

  function begin(answerId: string, text: string, manual: boolean) {
    stop();
    unavailable = false;
    if (closed || mode === 'locked') return;
    const prefs = ports.preferences();
    const vocal = manual || prefs.voice;
    if (!vocal && !(prefs.captions && mode === 'closed')) return;
    const parts = speechParts(text);
    if (!parts.length || !ports.allowed()) return;
    const wait = vocal && !manual && mode !== 'closed';
    const item: Reading = {
      playback: { id: randomUUID(), answerId, phase: wait ? 'waiting' : vocal ? 'synthesizing' : 'captions', caption: null },
      controller: new AbortController(), parts, vocal,
    };
    active = item;
    if (wait) {
      item.timeout = setTimeout(() => { if (active === item) stop(); }, renderMs);
      ports.changed();
    } else start(item);
  }

  return {
    state: () => ({ playback: active ? { ...active.playback } : null, unavailable }),
    published(answerId: string, text: string) { begin(answerId, text, false); },
    read(answerId: string, text: string) { begin(answerId, text, true); },
    stop,
    surface(value: Surface) {
      if (value === mode) return;
      mode = value;
      if (value === 'locked') { stop(); return; }
      if (!active) return;
      if (value === 'closed' && active.playback.phase === 'waiting') start(active);
      else if (value !== 'closed' && !active.vocal) stop();
      else caption(active);
    },
    presented(answerId: string, id: string) {
      if (active?.playback.phase === 'waiting' && active.playback.id === id && active.playback.answerId === answerId) start(active);
    },
    preference(key: Preference, value: boolean) {
      if (!active) return;
      if (!value && ((key === 'voice' && active.vocal) || (key === 'captions' && !active.vocal))) stop();
      else if (key === 'captions') caption(active);
    },
    close() { closed = true; stop(); },
  };
}
