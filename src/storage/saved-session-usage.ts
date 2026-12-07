// Read persisted SDK session metering without loading the Pi runtime into Electron's
// ESM main process. SDK-backed validation still occurs when a session is actually opened.
import { readFile, realpath, lstat } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { z } from 'zod';
import { usageEntrySchema } from './workspace-contract.ts';
import type { UsageEntry } from './workspace-contract.ts';

// Shared Pi v3 JSONL schema: the main process reads persisted metering without the SDK,
// and the Pi session worker rejects damaged histories before the SDK can skip lines.
const text = z.object({ type: z.literal('text'), text: z.string() });
const image = z.object({ type: z.literal('image'), data: z.string(), mimeType: z.string() });
const thinking = z.object({ type: z.literal('thinking'), thinking: z.string() });
const tool = z.object({ type: z.literal('toolCall'), id: z.string(), name: z.string(), arguments: z.record(z.string(), z.unknown()) });
const usage = z.object({
  input: z.number().finite(), output: z.number().finite(),
  cacheRead: z.number().finite(), cacheWrite: z.number().finite(),
  cacheWrite1h: z.number().finite().optional(), reasoning: z.number().finite().optional(),
  totalTokens: z.number().finite(),
  cost: z.object({ input:z.number().finite(), output:z.number().finite(), cacheRead:z.number().finite(),
    cacheWrite:z.number().finite(), total:z.number().finite() }),
});
const message = z.discriminatedUnion('role', [
  z.object({ role: z.literal('system'), content: z.union([z.string(), z.array(text)]), timestamp: z.number().finite() }),
  z.object({ role: z.literal('user'), content: z.union([z.string(), z.array(z.discriminatedUnion('type',[text,image]))]), timestamp: z.number().finite() }),
  z.object({ role: z.literal('assistant'), content: z.array(z.discriminatedUnion('type',[text,thinking,tool])),
    api:z.string(), provider:z.string(), model:z.string(), usage,
    stopReason: z.enum(['pending','stop','length','toolUse','error','aborted','deferred']), timestamp:z.number().finite() }),
  z.object({ role:z.literal('toolResult'), toolCallId:z.string(), toolName:z.string(),
    content:z.array(z.discriminatedUnion('type',[text,image])), isError:z.boolean(), timestamp:z.number().finite() }),
]);
const entryBase = z.object({id:z.string().min(1),parentId:z.string().min(1).nullable(),timestamp:z.iso.datetime()});
const content = z.union([z.string(), z.array(z.discriminatedUnion('type',[text,image]))]);
// All 11 Pi v3 SessionEntry variants (dist/core/session-manager.d.ts). Extension payloads stay
// opaque: the host validates identity, metering and tree structure, not extension internals.
const entry = z.discriminatedUnion('type', [
  entryBase.extend({type:z.literal('message'),message}),
  entryBase.extend({type:z.literal('usage'),kind:z.string().min(1),provider:z.string().min(1),model:z.string().min(1),usage,note:z.string().optional()}),
  entryBase.extend({type:z.literal('model_change'),provider:z.string().min(1),modelId:z.string().min(1)}),
  entryBase.extend({type:z.literal('thinking_level_change'),thinkingLevel:z.enum(['off','minimal','low','medium','high','xhigh','max'])}),
  entryBase.extend({type:z.literal('session_info'),name:z.string().optional()}),
  entryBase.extend({type:z.literal('custom'),customType:z.string().min(1),data:z.unknown().optional()}),
  entryBase.extend({type:z.literal('compaction'),summary:z.string(),firstKeptEntryId:z.string().min(1),
    tokensBefore:z.number().finite(),details:z.unknown().optional(),usage:usage.optional(),
    fromHook:z.boolean().optional(),systemMessage:z.unknown().optional()}),
  entryBase.extend({type:z.literal('branch_summary'),fromId:z.string().min(1),summary:z.string(),
    details:z.unknown().optional(),usage:usage.optional(),fromHook:z.boolean().optional()}),
  entryBase.extend({type:z.literal('custom_message'),customType:z.string().min(1),content,
    details:z.unknown().optional(),display:z.boolean()}),
  entryBase.extend({type:z.literal('context_edit'),targetId:z.string().min(1),
    replacement:z.object({content:z.unknown()}).nullable()}),
  entryBase.extend({type:z.literal('label'),targetId:z.string().min(1),label:z.string().optional()}),
]);
const header = z.object({type:z.literal('session'),version:z.literal(3),id:z.uuid(),timestamp:z.iso.datetime(),cwd:z.string().min(1)});
export const sessionHeaderSchema = header;
export const sessionEntrySchema = entry;
export type ValidatedSessionEntry = z.infer<typeof sessionEntrySchema>;

export async function readValidatedSessionEntries(input: {
  agentId: string;
  cwd: string;
  sessionDirectory: string;
  sessionFile: string;
}): Promise<ValidatedSessionEntry[]> {
  // File identity must remain unchanged; malformed data is never silently migrated.
  const directory = resolve(input.sessionDirectory);
  const file = resolve(input.sessionFile);
  const folderInfo = await lstat(directory);
  if (!folderInfo.isDirectory() || folderInfo.isSymbolicLink() || dirname(file) !== directory) {
    throw Error('invalid session directory');
  }
  const info = await lstat(file);
  if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) throw Error('invalid session file');
  if (dirname(await realpath(file)) !== await realpath(directory)) throw Error('foreign session file');
  const raw = await readFile(file, 'utf8');
  const lines = raw.split('\n');
  if (lines.at(-1) === '') lines.pop();
  const current = sessionHeaderSchema.parse(JSON.parse(lines.shift() ?? ''));
  if (current.id !== input.agentId || await realpath(current.cwd) !== await realpath(input.cwd)) {
    throw Error('foreign session');
  }
  const ids = new Set<string>();
  const entries: ValidatedSessionEntry[] = [];
  for (const line of lines) {
    const next = sessionEntrySchema.parse(JSON.parse(line));
    if (ids.has(next.id) || (next.parentId !== null && !ids.has(next.parentId))) {
      throw Error('invalid session tree');
    }
    ids.add(next.id);
    entries.push(next);
  }
  return entries;
}

export async function readSavedSessionUsage(input: {
  agentId: string;
  cwd: string;
  sessionDirectory: string;
  sessionFile: string;
}): Promise<UsageEntry[]> {
  const entries = await readValidatedSessionEntries(input);
  const result: UsageEntry[] = [];
  // Compaction / branch_summary entries bill their own summary call against the model in force.
  let attribution = { provider: '', model: '' };
  for (const next of entries) {
    if (next.type === 'model_change') { attribution = { provider: next.provider, model: next.modelId }; continue; }
    const billed = next.type === 'usage' ? { usage: next.usage, provider: next.provider, model: next.model }
      : next.type === 'message' && next.message.role === 'assistant'
        ? { usage: next.message.usage, provider: next.message.provider || attribution.provider, model: next.message.model || attribution.model }
      : (next.type === 'compaction' || next.type === 'branch_summary') && next.usage ? { usage: next.usage, ...attribution }
      : null;
    if (!billed || !billed.provider || !billed.model) continue;
    const { input: inputTokens, output, cacheRead, cacheWrite, totalTokens } = billed.usage;
    result.push(usageEntrySchema.parse({
      entryId: next.id,
      timestamp: next.timestamp,
      provider: billed.provider,
      model: billed.model,
      input: inputTokens,
      output,
      cacheRead,
      cacheWrite,
      totalTokens,
    }));
  }
  return result;
}
