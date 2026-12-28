import type { Api, Model } from '@earendil-works/pi-ai';
import type { ModelRuntime } from '@earendil-works/pi-coding-agent';
import type { AuthMethod, Failure, Level } from '../core/model.ts';
import { thinkingBudgets } from '../core/budget.ts';
import { newOpenCodeSession } from './inference.ts';
import { modelHttpError } from './http-error.ts';

const answerTokens = 128;

export async function probe(runtime: ModelRuntime, model: Model<Api>, level: Level | undefined, method: AuthMethod, parent: AbortSignal) {
  const limit = new AbortController();
  const signal = AbortSignal.any([parent, limit.signal]);
  signal.throwIfAborted();
  let sent = false;
  let status = 0;
  let failure: Failure | undefined;
  let refused = false;
  const baseUrl = model.provider === 'google-vertex' ? 'https://aiplatform.googleapis.com' : model.baseUrl;
  const endpoint = new URL(baseUrl);
  const compat = model.compat;
  const fallbacks = compat && 'allowedFallbackModels' in compat ? compat.allowedFallbackModels : undefined;
  const selected = { ...model, baseUrl, compat: fallbacks ? { ...compat, allowedFallbackModels: [] } : compat };
  const reasoning = level === 'off' ? undefined : level;
  const reserve = reasoning ? thinkingBudgets[reasoning === 'xhigh' || reasoning === 'max' ? 'high' : reasoning] : 0;
  const total = Math.min(model.maxTokens, answerTokens + reserve);
  const stream = runtime.streamSimple(selected, {
    messages: [{ role: 'user', content: 'Reply only with OK.', timestamp: Date.now() }],
  }, {
    maxTokens: total, thinkingBudgets, reasoning, sessionId: newOpenCodeSession(model.provider),
    signal, maxRetries: 0, cacheRetention: 'none', transport: 'sse', disableContinuation: true,
    onPayload: payload => {
      if (!payload || typeof payload !== 'object') return;
      // Pi guesses the OpenAI login type from the key prefix. ChatGPT rejects max_output_tokens.
      if (model.provider === 'openai' && method === 'api_key') {
        return { ...payload, max_output_tokens: total };
      }
      // Pi adds an explicit thinking budget on top of maxTokens. Count it only once.
      if ('thinking' in payload && payload.thinking && typeof payload.thinking === 'object' &&
          'budget_tokens' in payload.thinking && 'max_tokens' in payload && typeof payload.max_tokens === 'number') {
        if (total < answerTokens + 1024) throw new Error('unavailable');
        return { ...payload, max_tokens: total, thinking: { ...payload.thinking, budget_tokens: total - answerTokens } };
      }
      if ('config' in payload && payload.config && typeof payload.config === 'object' && 'thinkingConfig' in payload.config) {
        const thought = payload.config.thinkingConfig;
        if (thought && typeof thought === 'object' && 'thinkingBudget' in thought &&
            typeof thought.thinkingBudget === 'number' && thought.thinkingBudget > 0) {
          return { ...payload, config: { ...payload.config, maxOutputTokens: Math.min(model.maxTokens, answerTokens + thought.thinkingBudget) } };
        }
      }
    },
    fetch: async (input, init) => {
      signal.throwIfAborted();
      const url = new URL(input instanceof Request ? input.url : input);
      if (sent || url.protocol !== 'https:' || url.origin !== endpoint.origin) throw new Error('model');
      sent = true;
      const response = await fetch(input, { ...init, redirect: 'error', signal });
      status = response.status;
      if (status < 400) return response;
      const result = await modelHttpError(response, signal);
      failure = result.code;
      return result.response;
    },
    onResponse: response => { status = response.status; },
    onProviderStreamEvent: event => {
      if (!event || typeof event !== 'object') return;
      if ('type' in event && String(event.type).includes('refusal')) refused = true;
      if ('content_block' in event && event.content_block && typeof event.content_block === 'object' &&
          'type' in event.content_block && event.content_block.type === 'fallback') refused = true;
    },
  });
  let length = 0;
  for await (const event of stream) {
    if (event.type === 'text_delta') length += event.delta.length;
    if (length > 256 || (event.type === 'text_end' && event.content.length > 256)) limit.abort(new Error('model'));
  }
  const message = await stream.result();
  signal.throwIfAborted();
  if (status >= 400) throw new Error(failure ?? 'HTTP ' + status);
  if (!sent || !status) throw new Error(message.errorMessage ?? 'offline');
  if (fallbacks?.some(other => other.model === message.responseModel)) throw new Error('model');
  if (!refused && message.stopReason === 'length') throw new Error('truncated');
  if (refused || message.stopReason !== 'stop' || !message.content.some(c => c.type === 'text' && c.text.trim())) {
    throw new Error('model');
  }
}
