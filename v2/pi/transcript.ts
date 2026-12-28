import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { CURRENT_SESSION_VERSION, SessionManager, type SessionEntry } from '@earendil-works/pi-coding-agent';
import { delivery, publication, rollback, type Checkpoint, type Prepare, type Publication, type Rollback } from '../core/home-protocol.ts';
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
    if (!['message', 'model_change', 'thinking_level_change', 'custom', 'compaction', 'usage'].includes(e.type)) invalid();
    if (e.type === 'message' && !['user', 'assistant', 'system'].includes(e.message?.role)) invalid();
    if (e.type === 'compaction' && (typeof e.summary !== 'string' || !e.summary.trim() ||
        (e.firstKeptEntryId !== e.id && !seen.has(e.firstKeptEntryId)))) invalid();
    if (e.type === 'custom') {
      if (e.customType === 'wick.delivery') delivery.parse(e.data);
      else if (e.customType === 'wick.restore') rollback.parse(e.data);
      else invalid();
    }
    seen.add(e.id);
  }
  const manager = SessionManager.open(path, root);
  if (manager.getEntryCount() !== entries.length || manager.getSessionId() !== home) invalid();
  return manager;
}

export function position(manager: SessionManager): Checkpoint {
  const file = manager.getSessionFile();
  if (!file || !existsSync(file)) return { kind: 'unwritten' };
  const entry = manager.getLeafId();
  return entry ? { kind: 'leaf', entry } : { kind: 'empty' };
}

export function recoverBranch(manager: SessionManager, pending: Rollback) {
  const { runId, before } = pending;
  const leaf = before.kind === 'leaf' ? before.entry : null;
  const branch = manager.getBranch();
  const index = leaf ? branch.findIndex(e => e.id === leaf) : -1;
  if (leaf && index === -1) invalid();
  if (branch.slice(0, index + 1).some(e => e.type === 'custom' && e.customType === 'wick.delivery' &&
      delivery.parse(e.data).runId === runId)) invalid();
  const found = manager.getEntries().filter(e => e.type === 'custom' && e.customType === 'wick.restore' &&
    rollback.parse(e.data).runId === runId);
  if (found.length) {
    const record = found[0]!;
    if (found.length !== 1 || record.type !== 'custom' || record.parentId !== leaf ||
        !isDeepStrictEqual(record.data, pending) || manager.getLeafId() !== record.id) invalid();
    return record.id;
  }
  if (position(manager).kind === 'unwritten') {
    if (before.kind !== 'unwritten') invalid();
    return null;
  }
  const tail = branch.slice(index + 1);
  let started = false;
  for (const e of tail) {
    if (e.type === 'custom') {
      if (e.customType !== 'wick.delivery' || delivery.parse(e.data).runId !== runId) invalid();
      started = true;
    }
    if (!started && (e.type === 'compaction' || (e.type === 'message' && e.message.role !== 'system'))) invalid();
  }
  if (leaf) manager.branch(leaf);
  else manager.resetLeaf();
  const id = manager.appendCustomEntry('wick.restore', pending);
  const disk = openTranscript(manager.getCwd(), manager.getSessionId(), true);
  if (disk.getLeafId() !== id || disk.getEntry(id)?.parentId !== leaf) invalid();
  return id;
}

function deliveryRunId(entry: SessionEntry) {
  if (entry.type !== 'custom' || entry.customType !== 'wick.delivery') return undefined;
  const raw = entry.data;
  return typeof raw === 'object' && raw !== null && 'runId' in raw && typeof raw.runId === 'string' ? raw.runId : undefined;
}

export function inputBindings(branch: SessionEntry[], runId: string) {
  const pending: string[] = [];
  const inputs: { id: string; entry: string }[] = [];
  const seen = new Set<string>();
  for (const e of branch) {
    if (seen.size && e.type === 'custom' && e.customType === 'wick.restore') break;
    if (e.type === 'custom' && e.customType === 'wick.delivery') {
      if (!seen.size && deliveryRunId(e) !== undefined && deliveryRunId(e) !== runId) continue;
      const marker = delivery.parse(e.data);
      if (marker.runId !== runId) {
        if (seen.size) break;
        continue;
      }
      if (seen.has(marker.id)) invalid();
      seen.add(marker.id);
      pending.push(marker.id);
    } else if (seen.size && e.type === 'message' && e.message.role === 'user') {
      const id = pending.shift();
      if (!id) invalid();
      inputs.push({ id, entry: e.id });
    }
  }
  return inputs;
}

export function verifyPublished(branch: SessionEntry[], published: Prepare['published']) {
  let index = 0, marked = 0, consumed = 0;
  let awaitingReply = false;
  const starts = new Map<string, number>();
  let previousBoundary = 0;
  for (const e of branch) {
    const answer = published[index];
    if (e.type === 'custom' && e.customType === 'wick.delivery') {
      const ref = delivery.parse(e.data);
      if (marked === 0) starts.set(e.id, index);
      if (!answer || answer.runId !== ref.runId || answer.inputs[marked++]?.id !== ref.id) invalid();
    }
    if (e.type === 'compaction') {
      const boundary = starts.get(e.firstKeptEntryId);
      if (!answer || !consumed || boundary === undefined || boundary <= previousBoundary ||
          !isDeepStrictEqual(e.details, { runId: answer.runId })) invalid();
      previousBoundary = boundary;
    }
    if (e.type !== 'message' || e.message.role === 'system') continue;
    if (!answer || !marked) invalid();
    const m = e.message;
    if (m.role !== 'user' && m.role !== 'assistant') invalid();
    const text = typeof m.content === 'string' ? m.content : m.content.map(c => c.type === 'text' ? c.text : '').join('');
    if (m.role === 'user') {
      if (consumed >= marked || answer.inputs[consumed]?.entry !== e.id || text !== answer.users[consumed]) invalid();
      consumed++;
      awaitingReply = true;
      continue;
    }
    if (!awaitingReply || m.stopReason !== 'stop' || !text.trim()) invalid();
    awaitingReply = false;
    if (e.id !== answer.entry) continue;
    if (consumed !== answer.inputs.length || text.trim() !== answer.text) invalid();
    index++;
    marked = consumed = 0;
  }
  if (index !== published.length) invalid();
}

function publicationFromBranch(branch: SessionEntry[], runId: string) {
  const last = branch.findLast(e => e.type === 'message');
  if (last?.type !== 'message' || last.message.role !== 'assistant' || last.message.stopReason !== 'stop') invalid();
  const text = assistantText(last.message.content);
  return { last, result: publication.parse({ runId, entry: last.id, text, inputs: inputBindings(branch, runId) }) };
}

function parseJsonLine(line: string) {
  try { return JSON.parse(line); }
  catch { invalid(); }
}

function verifyTailOnDisk(root: string, home: string, expected: SessionEntry[], answer: Publication): boolean {
  const serialized = expected.map(entry => JSON.stringify(entry));
  const budget = Math.max(64 * 1024, serialized.reduce((sum, s) => sum + Buffer.byteLength(s) + 1, 0) + 16 * 1024);
  const { lines, truncatedHead } = readSessionTail(root, home, budget, 'recovery');
  if (!truncatedHead) {
    if (lines.length < expected.length + 1) invalid();
    const header = parseJsonLine(lines[0]!);
    if (header?.type !== 'session' || header.id !== home || header.cwd !== root || header.version !== CURRENT_SESSION_VERSION) invalid();
  } else if (lines.length < expected.length) {
    return false;
  }
  const tail = lines.slice(lines.length - expected.length).map(parseJsonLine);
  for (let i = 0; i < expected.length; i++) {
    if (!isDeepStrictEqual(tail[i], JSON.parse(serialized[i]!))) invalid();
  }
  const finalEntry = tail.at(-1);
  const m = finalEntry?.message;
  if (finalEntry?.type !== 'message' || finalEntry.id !== answer.entry || m?.role !== 'assistant' ||
      m.stopReason !== 'stop' || assistantText(m.content).trim() !== answer.text) invalid();
  return true;
}

export function diskAnswer(manager: SessionManager, runId: string) {
  const branch = manager.getBranch();
  const { last, result } = publicationFromBranch(branch, runId);
  const firstIdx = branch.findIndex(e => deliveryRunId(e) === runId);
  const expected = firstIdx >= 0 ? branch.slice(firstIdx) : [];
  if (expected.length > 0 && expected.at(-1)?.id === last.id &&
      verifyTailOnDisk(manager.getCwd(), manager.getSessionId(), expected, result)) {
    return result;
  }
  const disk = openTranscript(manager.getCwd(), manager.getSessionId(), true);
  return publicationFromBranch(disk.getBranch(), runId).result;
}
