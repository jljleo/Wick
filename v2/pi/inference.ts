import { randomUUID } from 'node:crypto';
import type { Api, Context, Message, Model, Usage } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import { assistantContent, type HomeModel, type ModelRequest, type Tokens } from '../core/home-protocol.ts';
import { instructions, thinkingBudgets, tokensForBytes } from '../core/budget.ts';
import { failedResponseUsage, finalText, unfinishedOutput } from './response.ts';
import type { AuthMethod, Failure, Selection } from '../core/model.ts';
import { maxRequestBytes, type WindowRun, type SceneAccess } from './voice-windows.ts';
import { modelHttpError } from './http-error.ts';

export function newOpenCodeSession(providerId: string) {
  if (providerId === 'opencode-go' || providerId === 'opencode') return randomUUID();
}

export function describeModel(choice: Selection, model: Model<Api>, method: AuthMethod, vision?: true): HomeModel {
  const { api, contextWindow, cost, compat } = model;
  const adaptive = !!(compat && 'forceAdaptiveThinking' in compat && compat.forceAdaptiveThinking);
  const maxTokens = Math.min(4096, model.maxTokens, Math.max(1, Math.floor(contextWindow / 4)));
  const clientOnlyLimit = model.provider === 'openai' && method === 'oauth' ? true : undefined;
  return { ...choice, api, contextWindow, maxTokens, cost, adaptive, clientOnlyLimit, vision };
}

function history(request: ModelRequest, model: Model<Api>, spec: HomeModel): Message[] {
  return request.messages.map(message => {
    if (message.role === 'user') return { role: 'user', content: message.text, timestamp: 0 };
    if (message.role === 'toolResult') {
      const { toolCallId, toolName, content, isError } = message;
      return { role: 'toolResult', toolCallId, toolName, content, isError, timestamp: 0 };
    }
    const api = 'content' in message ? message.api : undefined;
    const source = 'content' in message ? message.model : undefined;
    const same = api === model.api && source === spec.providerId + '/' + spec.modelId;
    const origin = same ? { api: model.api, provider: model.provider, model: model.id }
      : { api: api ?? 'other', provider: 'other', model: source ?? 'other' };
    return {
      role: 'assistant', content: 'text' in message ? [{ type: 'text', text: message.text }] : message.content,
      ...origin, timestamp: 0,
      stopReason: 'content' in message && message.content.some(c => c.type === 'toolCall') ? 'toolUse' : 'stop',
      usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    };
  });
}

function withoutTools(messages: Message[]): Message[] {
  const plain: Message[] = [];
  for (const message of messages) {
    if (message.role === 'assistant' && message.content.some(block => block.type === 'toolCall')) {
      const content = message.content.flatMap(block =>
        block.type === 'text' && block.text.trim() ? [{ type: 'text' as const, text: block.text }] : []);
      if (content.length) plain.push({ ...message, content, stopReason: 'stop' });
    } else if (message.role === 'toolResult' || message.role === 'user') {
      const previous = plain.at(-1);
      const blocks = typeof message.content === 'string' ? [{ type: 'text' as const, text: message.content }] : message.content;
      if (previous?.role === 'user' && Array.isArray(previous.content)) previous.content.push(...blocks);
      else plain.push({ role: 'user', content: [...blocks], timestamp: message.timestamp });
    } else plain.push(message);
  }
  return plain;
}

type InferenceOptions = {
  sessionId?: string;
  signal: AbortSignal;
  beforeSend(continuation: boolean): void;
  record(usage: Tokens): void;
  windows?: WindowRun;
  access?: SceneAccess;
};

export async function infer(runtime: ModelRuntime, model: Model<Api>, spec: HomeModel, method: AuthMethod,
  request: ModelRequest, { sessionId, signal, beforeSend, record, windows, access }: InferenceOptions) {
  const base = { systemPrompt: instructions(request.kind, spec), messages: history(request, model, spec) };
  const view = request.kind === 'answer' ? await windows?.project(access, request, base) : undefined;
  const context: Context = view?.context ?? base;
  if (!context.tools?.length && context.messages.some(m => m.role === 'toolResult' ||
      (m.role === 'assistant' && m.content.some(c => c.type === 'toolCall')))) {
    context.messages = withoutTools(context.messages);
  }
  const result = await generate(runtime, model, spec, method, sessionId, context, request.kind === 'handoff',
    signal, () => {
      view?.check();
      beforeSend(view?.continuation ?? false);
    }, record);
  const { stopReason, usage } = result;
  if (stopReason === 'toolUse' && view) {
    const content = assistantContent.parse(result.content);
    view.begin(content);
    return { ok: true, stopReason, content, usage } as const;
  }
  if (stopReason !== 'stop') throw new Error('model');
  const text = finalText(result);
  if (!text) throw new Error('model');
  return { ok: true, stopReason, text, usage } as const;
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
  let dispatchError: unknown;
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
      try {
        if (typeof init?.body === 'string' && Buffer.byteLength(init.body) > maxRequestBytes) throw new Error('context');
        beforeSend();
      } catch (error) {
        dispatchError = error;
        throw error;
      }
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
    if (dispatchError) throw dispatchError;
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
