import { randomUUID } from 'node:crypto';
import type { Api, Context, Message, Model, Usage } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { type HomeModel, type ModelRequest, type Tokens } from '../core/home-protocol.ts';
import { instructions, thinkingBudgets, tokensForBytes } from '../core/budget.ts';
import { failedResponseUsage, finalText, unfinishedOutput } from './response.ts';
import type { AuthMethod, Failure, Selection } from '../core/model.ts';
import { maxRequestBytes, windowContext, type SceneAccess } from './voice-windows.ts';
import { modelHttpError } from './http-error.ts';

export function newOpenCodeSession(providerId: string) {
  if (providerId === 'opencode-go' || providerId === 'opencode') return randomUUID();
}

export function describeModel(choice: Selection, model: Model<Api>, method: AuthMethod): HomeModel {
  const { api, contextWindow, cost, compat } = model;
  const adaptive = !!(compat && 'forceAdaptiveThinking' in compat && compat.forceAdaptiveThinking);
  const maxTokens = Math.min(4096, model.maxTokens, Math.max(1, Math.floor(contextWindow / 4)));
  const clientOnlyLimit = model.provider === 'openai' && method === 'oauth' ? true : undefined;
  return { ...choice, api, contextWindow, maxTokens, cost, adaptive, clientOnlyLimit };
}

function history(request: ModelRequest, model: Model<Api>): Message[] {
  return request.messages.map(({ role, text }) => role === 'user' ? { role, content: text, timestamp: 0 } : {
    role, content: [{ type: 'text', text }], api: model.api, provider: model.provider, model: model.id, timestamp: 0,
    stopReason: 'stop', usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  });
}

export async function infer(runtime: ModelRuntime, model: Model<Api>, spec: HomeModel, method: AuthMethod, sessionId: string | undefined,
  request: ModelRequest, parent: AbortSignal, beforeSend: (followUp: boolean) => void,
  record: (usage: Tokens, followUp: boolean) => void, scenes?: SceneAccess) {
  const base = { systemPrompt: instructions(request.kind, spec), messages: history(request, model) };
  const windows = scenes && request.kind === 'answer' && model.input.includes('image')
    ? await windowContext(scenes, request, spec, base) : undefined;
  const run = (context: Context, ids: string[], followUp: boolean) =>
    generate(runtime, model, spec, method, sessionId, context, request.kind === 'handoff', parent, () => {
      windows?.check(ids);
      beforeSend(followUp);
    }, usage => record(usage, followUp));
  let result = await run(windows?.initial ?? base, windows?.previous ?? [], false);
  let viewed;
  if (windows && result.stopReason === 'toolUse') {
    const { context, exchange, attached } = await windows.followUp(result);
    result = await run(context, attached, true);
    if (exchange.ids.length) viewed = exchange;
  }
  const text = finalText(result);
  if (!text || result.stopReason !== 'stop') throw new Error('model');
  if (viewed) scenes?.stage(viewed);
  return { ok: true, text, usage: result.usage } as const;
}

async function generate(runtime: ModelRuntime, model: Model<Api>, spec: HomeModel, method: AuthMethod,
  sessionId: string | undefined, context: Context, summary: boolean, parent: AbortSignal,
  beforeSend: () => void, record: (usage: Tokens) => void) {
  const limit = spec.clientOnlyLimit ? new AbortController() : undefined;
  const signal = limit ? AbortSignal.any([parent, limit.signal]) : parent;
  signal.throwIfAborted();
  const { maxTokens } = spec;
  const { compat } = model;
  const fallbacks = compat && 'allowedFallbackModels' in compat ? compat.allowedFallbackModels : undefined;
  const baseUrl = model.provider === 'google-vertex' ? 'https://aiplatform.googleapis.com' : model.baseUrl;
  const selected = { ...model, baseUrl, compat: fallbacks ? { ...compat, allowedFallbackModels: [] } : compat };
  const origin = new URL(baseUrl).origin;
  let sent = false;
  let status = 0;
  let failure: Failure | undefined;
  let invalid = false;
  let measured: Usage | undefined;
  function remember(usage: Usage) {
    if (usage.totalTokens || usage.input || usage.output || usage.cacheRead || usage.cacheWrite || usage.cost.total) measured = usage;
  }
  const stream = runtime.streamSimple(selected, context, {
    signal, sessionId, maxTokens, thinkingBudgets, maxRetries: 0, transport: 'sse', disableContinuation: true,
    cacheRetention: summary ? 'none' : 'short',
    reasoning: spec.thinkingLevel === 'off' ? undefined : spec.thinkingLevel,
    onPayload: payload => {
      if (!payload || typeof payload !== 'object') return;
      if (model.provider === 'openai' && method === 'api_key') return { ...payload, max_output_tokens: maxTokens };
      if ('max_tokens' in payload && 'thinking' in payload && payload.thinking && typeof payload.thinking === 'object' &&
          'budget_tokens' in payload.thinking && typeof payload.thinking.budget_tokens === 'number') {
        if (maxTokens <= 1024) throw new Error('unavailable');
        return { ...payload, max_tokens: maxTokens,
          thinking: { ...payload.thinking, budget_tokens: Math.min(payload.thinking.budget_tokens, Math.max(1024, maxTokens - 512)) } };
      }
      if ('config' in payload && payload.config && typeof payload.config === 'object' && 'maxOutputTokens' in payload.config) {
        const thought = 'thinkingConfig' in payload.config && payload.config.thinkingConfig;
        if (thought && typeof thought === 'object' && 'thinkingBudget' in thought &&
            typeof thought.thinkingBudget === 'number' && thought.thinkingBudget >= maxTokens) {
          if (maxTokens <= 128) throw new Error('unavailable');
          return { ...payload, config: { ...payload.config, maxOutputTokens: maxTokens,
            thinkingConfig: { ...thought, thinkingBudget: maxTokens - 128 } } };
        }
        return { ...payload, config: { ...payload.config, maxOutputTokens: maxTokens } };
      }
    },
    fetch: async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (sent || url.protocol !== 'https:' || url.origin !== origin) throw new Error('model');
      signal.throwIfAborted();
      if (typeof init?.body === 'string' && Buffer.byteLength(init.body) > maxRequestBytes) throw new Error('context');
      beforeSend();
      signal.throwIfAborted();
      sent = true;
      const response = await fetch(input, { ...init, redirect: 'error', signal });
      status = response.status;
      if (status < 400) return response;
      const result = await modelHttpError(response, signal);
      failure = result.code;
      return result.response;
    },
    onProviderStreamEvent: event => {
      if (!event || typeof event !== 'object') return;
      if ('type' in event && event.type === 'response.failed' && 'response' in event) {
        const usage = failedResponseUsage(event.response, model);
        if (usage) remember(usage);
      }
      if (unfinishedOutput(event) || ('type' in event && String(event.type).includes('refusal'))) invalid = true;
      if ('content_block' in event && event.content_block && typeof event.content_block === 'object' &&
          'type' in event.content_block && event.content_block.type === 'fallback') invalid = true;
    },
  });
  let bytes = 0;
  try {
    for await (const event of stream) {
      if ('partial' in event) remember(event.partial.usage);
      else if (event.type === 'done') remember(event.message.usage);
      else if (event.type === 'error') remember(event.error.usage);
      if (limit && (event.type === 'text_delta' || event.type === 'thinking_delta')) {
        bytes += Buffer.byteLength(event.delta, 'utf8');
        if (tokensForBytes(bytes) > maxTokens) limit.abort(new Error('truncated'));
      }
    }
    const result = await stream.result();
    remember(result.usage);
    signal.throwIfAborted();
    if (status >= 400) throw new Error(failure ?? 'HTTP ' + status);
    if (!sent || !status) throw new Error(result.errorMessage ?? 'offline');
    if (invalid || fallbacks?.some(f => f.model === result.responseModel)) throw new Error('model');
    if (limit) {
      const size = result.content.reduce((sum, block) => sum + Buffer.byteLength(
        block.type === 'text' ? block.text : block.type === 'thinking' ? block.thinking : ''), 0);
      if (tokensForBytes(size) > maxTokens) throw new Error('truncated');
    }
    if (result.stopReason === 'length' || (measured?.output ?? 0) > maxTokens) throw new Error('truncated');
    return result;
  } finally {
    if (sent && measured) record(measured);
  }
}
