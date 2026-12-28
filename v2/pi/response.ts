import { calculateCost, type Api, type AssistantMessage, type Model, type Usage } from '@earendil-works/pi-ai';
import { z } from 'zod';

const signature = z.object({ v: z.literal(1), id: z.string(), phase: z.enum(['commentary', 'final_answer']).optional() });

function unfinished(item: unknown) {
  return !!item && typeof item === 'object' && 'type' in item && item.type === 'message' &&
    'status' in item && item.status !== 'completed';
}

export function unfinishedOutput(event: object) {
  if (!('type' in event)) return false;
  if (event.type === 'response.output_item.done') return 'item' in event && unfinished(event.item);
  if (event.type !== 'response.completed' || !('response' in event)) return false;
  const response = event.response;
  return !!response && typeof response === 'object' && 'output' in response &&
    Array.isArray(response.output) && response.output.some(unfinished);
}

export function finalText(message: AssistantMessage) {
  if (message.rawStopReason === 'pause_turn' || message.rawStopReason === 'in_progress' ||
      message.rawStopReason === 'queued') throw new Error('model');
  const blocks = message.content.filter(c => c.type === 'text').map(c => {
    if (!message.api.endsWith('-responses')) return { text: c.text };
    if (!c.textSignature) throw new Error('model');
    return { text: c.text, phase: signature.parse(JSON.parse(c.textSignature)).phase };
  });
  const phased = blocks.some(block => block.phase !== undefined);
  return blocks.filter(block => !phased || block.phase === 'final_answer').map(block => block.text).join('').trim();
}

const count = z.int().nonnegative().nullish();
const failed = z.object({
  usage: z.object({
    input_tokens: count, output_tokens: count, total_tokens: count,
    input_tokens_details: z.object({ cached_tokens: count, cache_write_tokens: count }).nullish(),
    output_tokens_details: z.object({ reasoning_tokens: count }).nullish(),
  }),
});

export function failedResponseUsage(response: unknown, model: Model<Api>) {
  const result = failed.safeParse(response);
  if (!result.success) return;
  const raw = result.data.usage;
  const cacheRead = raw.input_tokens_details?.cached_tokens ?? 0;
  const cacheWrite = raw.input_tokens_details?.cache_write_tokens ?? 0;
  const input = Math.max(0, (raw.input_tokens ?? 0) - cacheRead - cacheWrite);
  const output = raw.output_tokens ?? 0;
  const usage: Usage = {
    input, output, cacheRead, cacheWrite, reasoning: raw.output_tokens_details?.reasoning_tokens ?? 0,
    totalTokens: raw.total_tokens ?? input + output + cacheRead + cacheWrite,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  calculateCost(model, usage);
  return usage;
}
