import { isDeepStrictEqual } from 'node:util';
import type { Message } from '@earendil-works/pi-ai';
import {
  convertToLlm, DEFAULT_COMPACTION_SETTINGS, estimateTokens, type AgentSession, type SessionManager,
} from '@earendil-works/pi-coding-agent';
import { estimate, limits } from '../core/budget.ts';
import { assistantContent, screenToolName, toolResult, type HomeModel, type Transcript } from '../core/home-protocol.ts';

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
    const source = entry === undefined ? {} : { entry };
    if (m.role === 'assistant') {
      const only = m.content[0];
      if (m.content.length === 1 && only?.type === 'text' && !only.textSignature) {
        result.push({ role: m.role, text: only.text, ...source });
      } else {
        result.push({ role: m.role, content: assistantContent.parse(m.content), api: m.api, model: m.model, ...source });
      }
    } else if (m.role === 'toolResult') {
      if (m.toolName !== screenToolName) throw new Error('invalid');
      const parsed = toolResult.parse({ content: m.content, isError: m.isError });
      result.push({ role: m.role, toolName: m.toolName, toolCallId: m.toolCallId, ...parsed, ...source });
    } else if (m.role === 'user') {
      const text = typeof m.content === 'string' ? m.content : m.content.map(block => {
        if (block.type !== 'text') throw new Error('invalid');
        return block.text;
      }).join('');
      result.push({ role: m.role, text, ...source });
    } else throw new Error('invalid');
  }
  return result;
}
