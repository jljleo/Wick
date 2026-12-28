import { randomUUID } from 'node:crypto';
import type { Message } from '@earendil-works/pi-ai';
import type { SessionManager } from '@earendil-works/pi-coding-agent';
import { estimate, limits, messageTokens, needsHandoff } from '../core/budget.ts';
import { delivery, type CallModel, type HomeModel, type Transcript } from '../core/home-protocol.ts';
import { inputBindings } from './transcript.ts';

type Turn = { id: string; first: string; entries: { id: string; message: Message }[] };

export function visibleMessages(messages: Message[]): Transcript {
  const result: Transcript = [];
  for (const m of messages) {
    if (m.role === 'system') continue;
    if (m.role !== 'user' && m.role !== 'assistant') throw new Error('invalid');
    const text = typeof m.content === 'string' ? m.content :
      m.content.map(c => c.type === 'text' ? c.text : '').join('');
    result.push({ role: m.role, text });
  }
  return result;
}

function conversation(manager: SessionManager, runId: string) {
  const entries = manager.buildContextEntries();
  const previous = entries[0]?.type === 'compaction' ? entries[0].summary : '';
  const turns: Turn[] = [];
  let current: Turn | undefined;
  for (const e of entries) {
    if (e.type === 'custom' && e.customType === 'wick.delivery') {
      const { runId: id } = delivery.parse(e.data);
      if (current?.id !== id) {
        current = { id, first: e.id, entries: [] };
        turns.push(current);
      }
    } else if (e.type === 'message' && e.message.role !== 'system') {
      if (!current || (e.message.role !== 'user' && e.message.role !== 'assistant')) throw new Error('storage');
      current.entries.push({ id: e.id, message: e.message });
    }
  }
  if (current?.id !== runId || !current.entries.length) throw new Error('storage');
  return { previous, turns };
}

function messages(turns: Turn[], summary = ''): Message[] {
  const result: Message[] = [];
  if (summary) result.push({ role: 'user', content: '此前对话的交接摘要（仅作背景）\n' + summary, timestamp: 0 });
  for (const turn of turns) for (const { message } of turn.entries) result.push(message);
  return result;
}

function handoffInput(previous: string, past: Turn[]): Transcript {
  const rows = past.map(turn => turn.entries.map(({ id, message }, index) => {
    const role = message.role === 'user' ? '用户' : index === turn.entries.length - 1 ? '最终回答' : '未发布候选';
    return { id, role, text: visibleMessages([message])[0]!.text };
  }));
  return [{ role: 'user', text: JSON.stringify({ previous, turns: rows }) }];
}

export async function prepareContext(manager: SessionManager, runId: string, model: HomeModel, call: CallModel, signal: AbortSignal) {
  signal.throwIfAborted();
  const { turns, previous } = conversation(manager, runId);
  const original = messages(turns, previous);
  const tokens = estimate(visibleMessages(original), 'answer', model);
  if (!needsHandoff(model, tokens)) return original;

  const { capacity, recent } = limits(model);
  let start = turns.length - 1;
  let budget = recent;
  while (start > 0) {
    const size = messageTokens(visibleMessages(messages([turns[start - 1]!])));
    if (size > budget) break;
    budget -= size;
    start--;
  }
  const kept = turns.slice(start);
  if (estimate(visibleMessages(messages(kept)), 'answer', model) > capacity) throw new Error('context');
  if (!start) {
    if (tokens > capacity) throw new Error('context');
    return original;
  }

  const summary = handoffInput(previous, turns.slice(0, start));
  if (estimate(summary, 'handoff', model) > capacity) throw new Error('context');
  const result = await call({
    kind: 'handoff', requestId: randomUUID(), runId, messages: summary, inputs: inputBindings(manager.getBranch(), runId),
  }, signal);
  signal.throwIfAborted();
  if (!result.ok || !result.text.trim()) {
    if (!result.ok && !['truncated', 'model', 'missing-session', 'bad-request', 'model-not-found'].includes(result.error)) {
      throw new Error(result.error);
    }
    if (tokens > capacity) throw new Error('context');
    return original;
  }

  const updated = messages(kept, result.text);
  if (estimate(visibleMessages(updated), 'answer', model) > capacity) throw new Error('context');
  manager.appendCompaction(result.text, kept[0]!.first, tokens, { runId }, true, result.usage);
  return updated;
}
