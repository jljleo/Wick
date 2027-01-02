import { isDeepStrictEqual } from 'node:util';
import type { Message } from '@earendil-works/pi-ai';
import {
  convertToLlm, DEFAULT_COMPACTION_SETTINGS, estimateTokens, type AgentSession, type SessionManager,
} from '@earendil-works/pi-coding-agent';
import { estimate, limits } from '../core/budget.ts';
import type { HomeModel, Transcript } from '../core/home-protocol.ts';

export function compactionSettings({ contextWindow }: HomeModel) {
  const defaults = DEFAULT_COMPACTION_SETTINGS;
  return {
    enabled: true,
    reserveTokens: Math.min(defaults.reserveTokens, Math.floor(contextWindow / 4)),
    // Pi estimates four characters per token. Leave room for Chinese text in small windows.
    keepRecentTokens: Math.max(1, Math.min(defaults.keepRecentTokens, Math.floor(contextWindow / 20))),
  };
}

export async function compactIfNeeded(session: AgentSession, model: HomeModel, text: string) {
  const current: Transcript = [{ role: 'user', text }];
  const { capacity } = limits(model);
  if (estimate(current, 'answer', model) > capacity) throw new Error('context');
  const messages = session.messages;
  const history = visibleMessages(convertToLlm(messages));
  if (estimate(history.concat(current), 'answer', model) <= capacity) return;
  const last = messages.at(-1);
  if (last?.role === 'custom' && last.customType === 'wick.outcome' && estimate(history, 'answer', model) > capacity) {
    let start = messages.length - 1;
    while (messages[start - 1]?.role === 'user') start--;
    const keepRecentTokens = messages.slice(start).reduce((sum, m) => sum + estimateTokens(m), 0);
    session.settingsManager.applyOverrides({ compaction: { keepRecentTokens } });
  } else if (history.length === 2 && last?.role === 'assistant') {
    session.settingsManager.applyOverrides({ compaction: { keepRecentTokens: Math.max(1, estimateTokens(last)) } });
  }
  await session.compact();
}

export function answerMessages(manager: SessionManager, context: Message[]): Transcript {
  const projection = manager.buildSessionProjection();
  if (!isDeepStrictEqual(convertToLlm(projection.messages), context)) throw new Error('storage');
  return projection.entries.flatMap(({ sourceEntry, messages }) => {
    if (!messages.length) return [];
    const entry = sourceEntry.type === 'message' || sourceEntry.type === 'custom_message' ? sourceEntry.id : undefined;
    return visibleMessages(convertToLlm(messages), entry);
  });
}

export function visibleMessages(messages: Message[], entry?: string): Transcript {
  const result: Transcript = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role !== 'user' && m.role !== 'assistant') throw new Error('invalid');
    const text = typeof m.content === 'string' ? m.content :
      m.content.map(c => c.type === 'text' ? c.text : '').join('');
    result.push(entry === undefined ? { role: m.role, text } : { role: m.role, text, entry });
  }
  return result;
}
