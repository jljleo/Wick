import { createWindowRun, type SceneAccess } from '../pi/voice-windows.ts';
import { failure, type Failure } from '../core/model.ts';
import { estimate, limits } from '../core/budget.ts';
import { homeModel, type ModelRequest, type ModelReply, type ToolRequest, type Tokens } from '../core/home-protocol.ts';
import { describeModel, infer } from '../pi/inference.ts';
import type { openModels } from './models.ts';

export function reason(error: unknown, fallback: Failure): Failure {
  for (let e = error, i = 0; e instanceof Error && i < 6; e = e.cause, i++) {
    const known = failure.safeParse(e.message);
    if (known.success) return known.data;
    if (e.message === 'corrupt' || /Credential store modify failed/.test(e.message)) return 'storage';
    if (e.name === 'TimeoutError' || /timed? ?out|code expired/i.test(e.message)) return 'timeout';
    if (e.message === 'HTTP 401') return 'reconnect';
    if (/\b403\b|access_denied|authorization .*denied/.test(e.message)) return 'denied';
    if (/\b429\b/.test(e.message)) return 'limited';
    if (/fetch failed|network|ENOTFOUND|ECONN/i.test(e.message)) return 'offline';
  }
  return fallback;
}

type Effects = {
  scenes?(request: ModelRequest): SceneAccess | undefined;
  sent(request: ModelRequest): void;
  usage(request: ModelRequest, usage: Tokens): void;
  changed(): void;
};

export type ModelLease = ReturnType<typeof bindHomeModel>;

export function bindHomeModel(models: Awaited<ReturnType<typeof openModels>>, runId: string, effects: Effects) {
  const { selection, status, providers } = models.snapshot();
  const { directory } = models;
  const method = providers.find(p => p.id === selection?.providerId)?.method;
  if (status !== 'ready' || !selection || !method) throw new Error(status === 'reconnect' ? 'reconnect' : 'unavailable');
  const id = selection.providerId;
  const version = directory.version(id);
  if (!version || directory.normalize(selection).thinkingLevel !== selection.thinkingLevel) throw new Error('unavailable');
  const model = directory.model(selection);
  const vision = effects.scenes && model.input.includes('image') ? true : undefined;
  const spec = homeModel.parse(describeModel(selection, model, method, vision));
  const windows = spec.vision ? createWindowRun(spec) : undefined;
  const sessionId = models.homeSessionId(id, version);
  const lifetime = new AbortController();
  const requests = new Set<string>();

  function valid() {
    if (lifetime.signal.aborted || directory.version(id) !== version) return false;
    try { return directory.model(selection!).id === model.id; }
    catch { return false; }
  }

  async function call(request: ModelRequest, parent: AbortSignal): Promise<ModelReply> {
    if (request.kind !== 'answer' && request.kind !== 'handoff') return { ok: false, error: 'stale' };
    const signal = AbortSignal.any([parent, lifetime.signal, AbortSignal.timeout(120_000)]);
    function guard() {
      signal.throwIfAborted();
      if (!valid() || request.runId !== runId) throw new Error('stale');
    }
    try {
      guard();
      if (requests.has(request.requestId)) throw new Error('stale');
      requests.add(request.requestId);
      if (estimate(request.messages, request.kind, spec) > limits(spec).capacity) return { ok: false, error: 'context' };
      await models.verify();
      guard();
      const result = await directory.use(id, async runtime => {
        guard();
        return infer(runtime, model, spec, method!, request, {
          sessionId, signal, windows,
          access: windows && request.kind === 'answer' ? effects.scenes?.(request) : undefined,
          beforeSend(continuation) {
            guard();
            if (!continuation) effects.sent(request);
          },
          record: usage => effects.usage(request, usage),
        });
      });
      guard();
      return result;
    } catch (error) {
      const code = signal.aborted && signal.reason?.name !== 'TimeoutError' ? 'cancelled'
        : reason(signal.aborted ? signal.reason : error, 'model');
      if (code === 'reconnect' && version && directory.version(id) === version) {
        await directory.report(id, version, 'reconnect').catch(() => {});
        effects.changed();
      }
      return { ok: false, error: code };
    }
  }

  return {
    spec, version, selection, call, valid,
    async tool(request: ToolRequest, signal: AbortSignal) {
      if (!valid() || !windows || request.runId !== runId) throw new Error('stale');
      return windows.execute(request, AbortSignal.any([lifetime.signal, signal]));
    },
    cancel() { lifetime.abort(); },
  };
}
