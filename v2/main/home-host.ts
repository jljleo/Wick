import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { estimate, limits } from '../core/budget.ts';
import { homeError, submit, type HomeError, type Preference, type Submission } from '../core/home.ts';
import type {
  HomeEvents, HomePort, ModelRequest, Prepared, CallModel, CallTool, Publication,
} from '../core/home-protocol.ts';
import type { HomeStore } from './home-store.ts';
import type { ModelHost } from './model-host.ts';
import type { ModelLease } from './model-service.ts';
import { createVoiceScenes, type DeferCapture, type WindowSource } from './voice-scenes.ts';

type Ports = {
  windows?: WindowSource;
  model(): ModelHost | undefined;
  open(events: HomeEvents): HomePort;
  changed(): void;
  accepted(): void;
  failed(runId: string): void;
  published(id: string, text: string): void;
  preference?(key: Preference, value: boolean): void;
};
type Run = {
  id: string;
  model: ModelLease;
  inputs: { id: string; text: string }[];
  started: boolean;
  revision?: number;
  last?: Pick<Publication, 'inputs' | 'text'>;
};
export type HomeHost = ReturnType<typeof createHome>;

export function createHome(store: HomeStore, ports: Ports) {
  let run: Run | undefined;
  const scenes = ports.windows && createVoiceScenes(ports.windows);
  let revision = ports.model()?.targetRevision;
  function syncTarget() {
    const next = ports.model()?.targetRevision;
    if (revision !== undefined && revision !== next) scenes?.clear();
    revision = next;
    return revision;
  }
  let blocked: HomeError | null = null;
  let closing = false;
  let port: HomePort | undefined;
  let preparing: Promise<void> | undefined;
  const pending = new Set<Promise<unknown>>();
  let storageFailure = false;

  function readPreferences() {
    try { return store.preferences(); }
    catch { return undefined; }
  }

  function preferences() {
    return readPreferences() ?? { voice: false, captions: false, inputCaptions: false, voiceKey: 'left_option' };
  }

  function finish(status: 'failed' | 'interrupted' | 'stopped', error: HomeError | null = null) {
    const current = run;
    if (!current) return;
    let saved = false;
    try {
      saved = store.finish(current.id, status, error);
      if (!saved) throw new Error('stale');
    } catch {
      blocked = 'storage';
      storageFailure = true;
    }
    run = undefined;
    current.model.cancel();
    if (!closing && !blocked) prepare();
    ports.changed();
    if (saved && status === 'failed') {
      try { ports.failed(current.id); }
      catch {}
    }
  }

  const call: CallModel = async (request, signal) => {
    const target = run;
    if (!target || closing || blocked || request.runId !== target.id ||
        request.inputs.some((ref, i) => ref.id !== target.inputs[i]?.id)) return { ok: false, error: 'stale' };
    const task = target.model.call(request, signal);
    pending.add(task);
    try {
      const result = await task;
      if (target === run && request.kind === 'answer' && result.ok && result.stopReason === 'stop') {
        target.last = { inputs: request.inputs, text: result.text };
      }
      return result;
    } finally { pending.delete(task); }
  };

  const tool: CallTool = async (request, signal) => {
    if (!run || closing || blocked || request.runId !== run.id) throw new Error('stale');
    const task = run.model.tool(request, signal);
    pending.add(task);
    try { return await task; }
    finally { pending.delete(task); }
  };

  function event(value: Parameters<HomeEvents['event']>[0]) {
    if (!run || closing || blocked) return;
    if (value.type === 'failure') {
      if (run.id === value.runId) finish('failed', value.error);
      return;
    }
    const { answer } = value;
    if (run.id !== answer.runId || answer.inputs.length !== run.inputs.length) return;
    if (!run.model.valid()) return finish('failed', 'reconnect');
    if (!run.last || run.last.text !== answer.text || !isDeepStrictEqual(run.last.inputs, answer.inputs)) {
      return finish('failed', 'storage');
    }
    let id;
    try {
      store.confirm(answer);
      id = store.publish(answer);
    }
    catch { return finish('failed', 'storage'); }
    if (!id) return;
    run.model.cancel();
    run = undefined;
    ports.changed();
    ports.published(id, answer.text);
  }

  function dispatch() {
    if (!port || !run || closing || blocked || run.started) return;
    if (!run.model.valid()) return finish('failed', 'reconnect');
    try {
      run.started = true;
      port.send({ type: 'start', runId: run.id, input: run.inputs[0]!, spec: run.model.spec });
      for (const input of run.inputs.slice(1)) port.send({ type: 'add', runId: run.id, input });
    } catch { finish('failed', 'storage'); }
  }

  function lost() {
    port = undefined;
    if (closing) return;
    if (run) finish('interrupted');
    else if (!preparing) prepare();
  }

  async function restore(canReplace: boolean): Promise<Prepared | undefined> {
    if (closing || blocked) return;
    const worker = port ??= ports.open({ call, tool, event, lost });
    const state = store.prepare();
    try {
      const result = await worker.prepare(state);
      if (worker !== port) throw new Error('interrupted');
      if (state.pending?.runId !== result.restored?.runId ||
          state.pending?.inputs.length !== result.restored?.inputs.length) throw new Error('recovery');
      store.restored(result);
      if (result.restored) scenes?.bind(result.restored.runId, result.restored.inputs);
      if (store.hasPending()) return restore(canReplace);
      return result;
    } catch (error) {
      if (canReplace && !port) return restore(false);
      throw error;
    }
  }

  function prepare() {
    if (preparing || closing || blocked) return;
    preparing = Promise.resolve().then(() => restore(true)).catch(() => {
      blocked = 'recovery';
      if (run) finish('failed', 'recovery');
    }).then(result => {
      preparing = undefined;
      if (!run) ports.changed();
      else if (result) dispatch();
    });
  }

  function bind(id: string) {
    const model = ports.model();
    if (!model) throw new Error('unavailable');
    const target = model.targetRevision;
    return model.bind(id, {
      scenes: scenes && (request => target === syncTarget() ? scenes.open(request) : undefined),
      sent(request: ModelRequest) {
        if (closing || blocked || id !== run?.id) throw new Error('stale');
        store.sent(request);
      },
      usage(request, usage) {
        try { store.usage(request, usage); }
        catch { storageFailure = true; throw new Error('storage'); }
      },
    });
  }

  function receive(raw: Submission, capture: boolean, token?: string) {
    const value = submit.safeParse(raw);
    if (!value.success) throw new Error('invalid');
    if (closing) throw new Error('closing');
    if (blocked) throw new Error(blocked);
    const input = value.data;
    const previous = store.received(input.operationId, input.text);
    if (previous) return previous;
    const id = run?.id ?? randomUUID();
    const target = syncTarget();
    if (token !== undefined && scenes && !scenes.hasCapture(token)) throw new Error('permission');
    const model = run?.model ?? bind(id);
    const turn = [...run?.inputs ?? [], input].map(m => ({ role: 'user' as const, text: m.text }));
    if (estimate(turn, 'answer', model.spec) > limits(model.spec).capacity) {
      if (!run) model.cancel();
      throw new Error('context');
    }
    let row;
    try { row = store.accept(input, id, model); }
    catch {
      if (!run) model.cancel();
      throw new Error('storage');
    }
    const saved = { id: row.id, text: row.text };
    if (capture && (!run || run.revision === target)) scenes?.attach(token, saved.id, id, row.seq);
    ports.accepted();
    if (!run) {
      run = { id, model, inputs: [saved], started: false, revision: target };
      prepare();
    } else {
      run.inputs.push(saved);
      if (run.started) {
        try { port?.send({ type: 'add', runId: id, input: saved }); }
        catch { finish('interrupted'); }
      }
    }
    ports.changed();
    return saved.id;
  }

  prepare();
  return {
    received: store.received,
    beginCapture(defer?: DeferCapture) {
      if (closing || blocked || !scenes) return;
      syncTarget();
      const token = scenes.begin(defer);
      if (token === undefined) throw new Error('permission');
      return token;
    },
    discardCapture(token: string) { scenes?.discard(token); },
    clearScenes() { scenes?.clear(); },
    submit(raw: Submission, source: 'voice' | 'text' | 'resend' = 'text', captureToken?: string) {
      try { return receive(raw, source !== 'resend', captureToken); }
      catch (error) {
        const code = homeError.safeParse(error instanceof Error ? error.message : '');
        throw new Error(code.success ? code.data : 'storage');
      } finally { if (captureToken) scenes?.discard(captureToken); }
    },
    stop(runId: string) {
      if (!run || run.id !== runId) throw new Error('stale');
      finish('stopped');
      if (blocked) throw new Error(blocked);
    },
    modelChanged() {
      syncTarget();
      if (run && !run.model.valid()) finish('failed', 'reconnect');
    },
    readPreferences,
    setVoiceKey(value: string) {
      store.setVoiceKey(value);
      ports.changed();
    },
    preference(key: Preference, value: boolean) {
      store.preference(key, value);
      ports.preference?.(key, value);
      ports.changed();
    },
    get running() { return run?.id ?? null; },
    state: () => ({ running: run?.id ?? null, blocked, preferences: preferences(), recovering: !!preparing && !run }),
    history: store.history, answer: store.answer, original: store.original,
    ready: async () => { await preparing; },
    async shutdown() {
      if (!closing) {
        closing = true;
        scenes?.clear();
        if (run) finish('stopped');
        await preparing;
        await port?.close();
        await Promise.allSettled(pending);
        store.close();
      }
      return { storageFailure };
    },
  };
}
