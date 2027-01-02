import type { HomeModel, ModelRequest, Transcript } from './home-protocol.ts';
import { summaryInstruction, wickPrompt } from './prompts.ts';

export const thinkingBudgets = { minimal: 1024, low: 1280, medium: 1536, high: 2048 };

type Window = Pick<HomeModel, 'contextWindow' | 'maxTokens'>;
export function limits({ contextWindow, maxTokens }: Window) {
  return { capacity: contextWindow - maxTokens };
}

export function tokensForBytes(bytes: number) { return Math.ceil(bytes / 3); }
function textTokens(text: string) { return tokensForBytes(Buffer.byteLength(text, 'utf8')); }
function messageTokens(messages: Transcript) {
  return messages.reduce((total, message) => total + 6 + textTokens('text' in message ? message.text : JSON.stringify(message)), 0);
}
type Purpose = ModelRequest['kind'];
export function instructions(kind: Purpose) {
  return kind === 'handoff' ? summaryInstruction : wickPrompt;
}
export function estimate(messages: Transcript, kind: Purpose) {
  return 12 + textTokens(instructions(kind)) + messageTokens(messages);
}
