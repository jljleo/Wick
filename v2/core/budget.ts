import type { HomeModel, ModelRequest, Transcript } from './home-protocol.ts';
import { handoffPrompt, wickPrompt } from './prompts.ts';

export const thinkingBudgets = { minimal: 1024, low: 1280, medium: 1536, high: 2048 };

type Window = Pick<HomeModel, 'contextWindow' | 'maxTokens'>;
export function limits({ contextWindow, maxTokens }: Window) {
  const capacity = contextWindow - maxTokens;
  return {
    trigger: Math.min(Math.ceil(contextWindow * 0.75), capacity),
    recent: Math.floor(contextWindow * 0.2),
    capacity,
  };
}

export function needsHandoff(model: Window, tokens: number) {
  return tokens >= limits(model).trigger;
}

export function tokensForBytes(bytes: number) { return Math.ceil(bytes / 3); }
function textTokens(text: string) { return tokensForBytes(Buffer.byteLength(text, 'utf8')); }
export function messageTokens(messages: Transcript) {
  return messages.reduce((total, message) => total + 6 + textTokens(message.text), 0);
}
type Purpose = ModelRequest['kind'];
type OutputBudget = Pick<HomeModel, 'clientOnlyLimit' | 'maxTokens'>;
export function instructions(kind: Purpose, model?: OutputBudget) {
  const prompt = kind === 'handoff' ? handoffPrompt : wickPrompt;
  if (!model?.clientOnlyLimit) return prompt;
  return prompt + '\n本次输出预算为 ' + model.maxTokens + ' 个 token，请在预算内给出完整结果。';
}
export function estimate(messages: Transcript, kind: Purpose, model?: OutputBudget) {
  return 12 + textTokens(instructions(kind, model)) + messageTokens(messages);
}
