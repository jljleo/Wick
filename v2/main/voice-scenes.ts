import { randomUUID } from 'node:crypto';
import type { ModelRequest } from '../core/home-protocol.ts';
import { foldExchange, trimHistory, type SceneAccess, type ViewedExchange } from '../pi/voice-windows.ts';

export type WindowSource = {
  allowed(freshScreen: boolean): boolean;
  capture(valid: () => boolean): Promise<string | undefined>;
};
export type DeferCapture = (start: () => boolean) => void;

type Frame = { state: 'pending'; done: PromiseWithResolvers<void> } | { state: 'ready'; data: string } |
  { state: 'unavailable' | 'evicted' };
type Capture = { frame: Frame };
type Shot = Capture & { id: string; runId: string; code: string; entry?: string; marker?: string };
type Draft = { runId: string; history: ViewedExchange[] };

function settle(capture: Capture, frame: Frame) {
  if (capture.frame.state === 'pending') capture.frame.done.resolve();
  capture.frame = frame;
}

export function createVoiceScenes(source: WindowSource) {
  const temporary = new Map<string, Capture>();
  const shots = new Map<string, Shot>();
  const released = new Set<string>();
  let history: ViewedExchange[] = [];
  let draft: Draft | undefined;
  let epoch = 0;

  function clear() {
    epoch++;
    for (const item of [...temporary.values(), ...shots.values()]) settle(item, { state: 'evicted' });
    temporary.clear();
    shots.clear();
    released.clear();
    history = [];
    draft = undefined;
  }

  function permitted(freshScreen = true) {
    if (source.allowed(freshScreen)) return true;
    clear();
    return false;
  }

  function begin(defer?: DeferCapture) {
    const token = randomUUID();
    const capture: Capture = { frame: { state: 'pending', done: Promise.withResolvers<void>() } };
    temporary.set(token, capture);
    const valid = () => capture.frame.state === 'pending' && permitted(false);
    async function captureFrame() {
      let data;
      try { data = await source.capture(valid); } catch {}
      if (capture.frame.state === 'pending' && permitted()) settle(capture, data && data.length <= 2 * 1024 * 1024
        ? { state: 'ready', data } : { state: 'unavailable' });
    }
    function start() {
      if (capture.frame.state !== 'pending' || !permitted()) return false;
      void captureFrame();
      return true;
    }
    if (defer) defer(start);
    else if (!start()) return;
    return token;
  }

  function discard(token: string) {
    const item = temporary.get(token);
    if (item) settle(item, { state: 'evicted' });
    temporary.delete(token);
  }

  function attach(token: string | undefined, id: string, runId: string, seq: number) {
    const capture = token && temporary.get(token);
    if (token) temporary.delete(token);
    const item: Capture = capture || { frame: { state: 'unavailable' } };
    const shot = Object.assign(item, { id, runId, code: 'S' + seq });
    shots.set(id, shot);
    const live = [...shots.values()].filter(s => s.frame.state !== 'evicted');
    if (live.length <= 32) return;
    const oldest = live[0]!;
    oldest.marker ??= marker(oldest);
    settle(oldest, { state: 'evicted' });
    for (const exchange of [...history, ...draft?.history ?? []]) {
      if (exchange.ids.includes(oldest.code)) foldExchange(exchange);
    }
  }

  function marker(shot: Shot) {
    return '[屏幕截图 ' + shot.code + (shot.frame.state === 'unavailable' ? ' 不可用' : '') + ']';
  }

  function bind(runId: string, refs: { id: string; entry: string | null }[]) {
    for (const ref of refs) {
      const shot = shots.get(ref.id);
      if (shot && shot.runId === runId && ref.entry) shot.entry = ref.entry;
    }
  }

  function publish(runId: string) {
    if (draft?.runId !== runId) return;
    history = draft.history;
    draft = undefined;
    trimHistory(history);
  }

  function abort(runId: string) {
    if (draft?.runId === runId) draft = undefined;
  }

  function open(request: ModelRequest): SceneAccess | undefined {
    if (request.kind !== 'answer') return;
    const entry = request.inputs.at(-1)?.entry;
    if (!entry) return;
    permitted();
    const generation = epoch;
    bind(request.runId, request.inputs);
    const entries = new Set(request.messages.filter(m => m.role === 'user' && m.entry).map(m => m.entry));
    const retained = (row: ViewedExchange) => entries.has(row.afterUserEntryId);
    history = history.filter(retained);
    if (draft?.runId !== request.runId) {
      draft = { runId: request.runId, history: history.map(row => ({ ...row })) };
    } else {
      draft.history = draft.history.filter(retained);
    }
    const working = draft.history;
    const current = new Set(request.inputs.map(ref => ref.id));
    const available = new Map<string, Shot>();
    const labels = new Map<string, Shot>();
    for (const shot of shots.values()) {
      if (shot.runId === request.runId && !current.has(shot.id)) continue;
      if (shot.entry && entries.has(shot.entry)) labels.set(shot.entry, shot);
      else if (shot.entry && shot.frame.state === 'evicted') {
        released.add(shot.code);
        shots.delete(shot.id);
        continue;
      }
      available.set(shot.code, shot);
    }
    const ready = (code: string) => generation === epoch && available.get(code)?.frame.state === 'ready';
    const valid = (code: string) => ready(code) && permitted(false);
    const authorized = (ids: string[]) => ids.every(ready) && permitted();
    return {
      entry,
      history: working,
      async markers() {
        await Promise.all([...labels.values()].map(s => s.frame.state === 'pending' ? s.frame.done.promise : undefined));
        const result = new Map<string, string>();
        if (generation === epoch) for (const [key, shot] of labels) result.set(key, shot.marker ??= marker(shot));
        return result;
      },
      valid,
      authorized,
      async read(code) {
        const item = available.get(code);
        if (item?.frame.state === 'pending') await item.frame.done.promise;
        if (item?.frame.state === 'ready' && valid(code)) return item.frame.data;
      },
      released: code => generation === epoch && (released.has(code) || available.get(code)?.frame.state === 'evicted'),
      stage(exchange) {
        if (draft?.history === working && entries.has(entry) && exchange.afterUserEntryId === entry && authorized(exchange.ids)) {
          working.push(exchange);
        }
      },
    };
  }
  return { clear, begin, hasCapture: (token: string) => temporary.has(token), discard, attach, bind, open, publish, abort };
}
