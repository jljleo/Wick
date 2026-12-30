import { mkdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { CURRENT_SESSION_VERSION, SessionManager, type SessionEntry } from '@earendil-works/pi-coding-agent';
import { delivery, publication, type PendingRun } from '../core/home-protocol.ts';
import { assistantText, readSessionTail, sessionFile } from './session-file.ts';

function invalid(): never { throw new Error('recovery'); }

export function openTranscript(root: string, home: string, required: boolean) {
  mkdirSync(root, { recursive: true, mode: 0o700 });
  const path = sessionFile(root, home);
  if (!path) return required ? invalid() : SessionManager.create(root, root, { id: home });
  const raw = readFileSync(path, 'utf8');
  if (!raw.endsWith('\n')) invalid();
  const [header, ...entries] = raw.slice(0, -1).split('\n').map(line => JSON.parse(line));
  if (header?.type !== 'session' || header.id !== home || header.cwd !== root || header.version !== CURRENT_SESSION_VERSION) invalid();
  const seen = new Set<string>();
  for (const e of entries) {
    if (!e || typeof e.id !== 'string' || !e.id || seen.has(e.id) || (e.parentId !== null && !seen.has(e.parentId))) invalid();
    if (!['message', 'model_change', 'thinking_level_change', 'custom', 'compaction', 'usage', 'custom_message', 'context_edit'].includes(e.type)) invalid();
    if (e.type === 'message' && !['user', 'assistant', 'system'].includes(e.message?.role)) invalid();
    if (e.type === 'compaction' && (typeof e.summary !== 'string' || !e.summary.trim() ||
        (e.firstKeptEntryId !== e.id && !seen.has(e.firstKeptEntryId)))) invalid();
    if (e.type === 'custom') {
      if (e.customType === 'wick.delivery') delivery.parse(e.data);
      else if (e.customType !== 'wick.restore') invalid();
    }
    seen.add(e.id);
  }
  const manager = SessionManager.open(path, root);
  if (manager.getEntryCount() !== entries.length || manager.getSessionId() !== home) invalid();
  return manager;
}

const outcome = {
  stopped: '本轮执行已停止', interrupted: '本轮执行已中断', failed: '本轮执行失败',
};

export function recoverInputs(manager: SessionManager, pending: PendingRun) {
  const { runId, status, inputs } = pending;
  const entries = runEntries(manager, runId);
  const marked = entries.filter(e => e.type === 'custom' && e.customType === 'wick.delivery');
  if (marked.some((e, i) => e.type !== 'custom' || delivery.parse(e.data).id !== inputs[i]?.id)) invalid();
  const bound = inputBindings(entries, runId);
  const last = entries.at(-1);
  if (last?.type === 'custom_message' && last.customType === 'wick.outcome') {
    if (bound.length !== inputs.length || last.content !== outcome[status]) invalid();
    return { runId, inputs: bound, marker: last.id };
  }
  const omitted = new Set(entries.flatMap(e => e.type === 'context_edit' && e.replacement === null ? [e.targetId] : []));
  for (const e of entries) {
    if (e.type === 'message' && e.message.role === 'assistant' && !omitted.has(e.id)) manager.appendContextEdit(e.id, null);
  }
  for (let i = bound.length; i < inputs.length; i++) {
    const { id, text } = inputs[i]!;
    if (i >= marked.length) manager.appendCustomEntry('wick.delivery', { runId, id });
    const entry = manager.appendMessage({ role: 'user', content: text, timestamp: Date.now() });
    bound.push({ id, entry });
  }
  const marker = manager.appendCustomMessageEntry('wick.outcome', outcome[status], false, { runId });
  return { runId, inputs: bound, marker };
}

function deliveryRunId(entry: SessionEntry) {
  if (entry.type !== 'custom' || entry.customType !== 'wick.delivery') return undefined;
  const raw = entry.data;
  return typeof raw === 'object' && raw !== null && 'runId' in raw && typeof raw.runId === 'string' ? raw.runId : undefined;
}

export function runEntries(manager: SessionManager, runId: string) {
  const entries: SessionEntry[] = [];
  let start = -1;
  let entry = manager.getLeafEntry();
  while (entry) {
    const owner = deliveryRunId(entry);
    if (owner && owner !== runId) break;
    if (owner) start = entries.length;
    entries.push(entry);
    entry = entry.parentId ? manager.getEntry(entry.parentId) : undefined;
  }
  return entries.slice(0, start + 1).reverse();
}

export function inputBindings(branch: SessionEntry[], runId: string) {
  const pending: string[] = [];
  const inputs: { id: string; entry: string }[] = [];
  for (const e of branch) {
    if (e.type === 'custom' && e.customType === 'wick.delivery') {
      const ref = delivery.parse(e.data);
      if (ref.runId === runId) pending.push(ref.id);
    } else if (pending.length && e.type === 'message' && e.message.role === 'user') {
      inputs.push({ id: pending.shift()!, entry: e.id });
    }
  }
  return inputs;
}

function parseJsonLine(line: string) {
  try { return JSON.parse(line); }
  catch { invalid(); }
}

export function diskAnswer(manager: SessionManager, runId: string) {
  const entries = runEntries(manager, runId);
  const last = entries.findLast(e => e.type === 'message');
  if (last?.type !== 'message' || last.message.role !== 'assistant' || last.message.stopReason !== 'stop') invalid();
  const serialized = entries.map(e => JSON.stringify(e));
  const budget = serialized.reduce((sum, line) => sum + Buffer.byteLength(line) + 1, 16384);
  const { lines, truncatedHead } = readSessionTail(manager.getCwd(), manager.getSessionId(), budget, 'recovery');
  if (!truncatedHead) {
    const header = parseJsonLine(lines[0]!);
    if (header?.type !== 'session' || header.id !== manager.getSessionId() ||
        header.cwd !== manager.getCwd() || header.version !== CURRENT_SESSION_VERSION) invalid();
  }
  if (!isDeepStrictEqual(lines.slice(-entries.length), serialized)) invalid();
  return publication.parse({ runId, entry: last.id, text: assistantText(last.message.content), inputs: inputBindings(entries, runId) });
}
