// Read persisted SDK session metering without loading the Pi runtime into Electron's
// ESM main process. SDK-backed validation still occurs when a session is actually opened.
import { lstat, open, realpath } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { z } from 'zod';
import { usageEntrySchema } from './workspace-contract.ts';
import type { UsageEntry } from './workspace-contract.ts';

// Shared Pi v3 JSONL schema: the main process reads persisted metering without the SDK,
// and the Pi session worker rejects damaged histories before the SDK can skip lines.
const text = z.object({ type: z.literal('text'), text: z.string() });
const image = z.object({ type: z.literal('image'), data: z.string(), mimeType: z.string() });
const thinking = z.object({ type: z.literal('thinking'), thinking: z.string() });
const tool = z.object({ type: z.literal('toolCall'), id: z.string(), name: z.string(), arguments: z.record(z.string(), z.unknown()) });
const nonNegative = z.number().finite().nonnegative();
const usage = z.object({
  input: nonNegative, output: nonNegative,
  cacheRead: nonNegative, cacheWrite: nonNegative,
  cacheWrite1h: nonNegative.optional(), reasoning: nonNegative.optional(),
  totalTokens: nonNegative,
  cost: z.object({
    input: nonNegative, output: nonNegative, cacheRead: nonNegative,
    cacheWrite: nonNegative, total: nonNegative,
  }),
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

type SessionFileInput = {
  agentId: string;
  cwd: string;
  sessionDirectory: string;
  sessionFile: string;
};

async function streamValidatedSessionEntries(
  input: SessionFileInput,
  onEntry: (entry: ValidatedSessionEntry) => void,
): Promise<void> {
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

  const realCwd = await realpath(input.cwd);
  const handle = await open(file, 'r');
  try {
    const chunkSize = 1024 * 1024;
    const buffer = Buffer.allocUnsafe(chunkSize);
    const decoder = new StringDecoder('utf8');
    let carry = '';
    let headerChecked = false;
    const ids = new Set<string>();

    const processLine = async (rawLine: string) => {
      const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
      if (!headerChecked) {
        headerChecked = true;
        const current = sessionHeaderSchema.parse(JSON.parse(line));
        if (current.id !== input.agentId || await realpath(current.cwd) !== realCwd) {
          throw Error('foreign session');
        }
        return;
      }
      if (!line) return;
      const next = sessionEntrySchema.parse(JSON.parse(line));
      if (ids.has(next.id) || (next.parentId !== null && !ids.has(next.parentId))) {
        throw Error('invalid session tree');
      }
      ids.add(next.id);
      onEntry(next);
    };

    while (true) {
      const { bytesRead } = await handle.read(buffer, 0, chunkSize, null);
      const textChunk = bytesRead > 0 ? decoder.write(buffer.subarray(0, bytesRead)) : decoder.end();
      if (textChunk.length > 0) {
        let start = 0;
        let nl = textChunk.indexOf('\n');
        while (nl !== -1) {
          const line = carry ? `${carry}${textChunk.slice(start, nl)}` : textChunk.slice(start, nl);
          carry = '';
          await processLine(line);
          start = nl + 1;
          nl = textChunk.indexOf('\n', start);
        }
        carry += textChunk.slice(start);
      }
      if (bytesRead === 0) break;
    }
    if (!headerChecked || carry.length > 0) {
      await processLine(carry);
    }
  } finally {
    await handle.close();
  }
}

export async function validateSavedSessionFile(input: SessionFileInput): Promise<void> {
  await streamValidatedSessionEntries(input, () => {});
}

export async function readValidatedSessionEntries(input: SessionFileInput): Promise<ValidatedSessionEntry[]> {
  const entries: ValidatedSessionEntry[] = [];
  await streamValidatedSessionEntries(input, next => { entries.push(next); });
  return entries;
}

export async function readSavedSessionUsage(input: SessionFileInput): Promise<UsageEntry[]> {
  const result: UsageEntry[] = [];
  // Compaction / branch_summary entries bill their own summary call against the model in force.
  let attribution = { provider: '', model: '' };
  await streamValidatedSessionEntries(input, next => {
    if (next.type === 'model_change') {
      attribution = { provider: next.provider, model: next.modelId };
      return;
    }
    if (next.type === 'message' && next.message.role === 'assistant' && next.message.provider && next.message.model) {
      attribution = { provider: next.message.provider, model: next.message.model };
    }
    const billed = next.type === 'usage' ? { usage: next.usage, provider: next.provider, model: next.model }
      : next.type === 'message' && next.message.role === 'assistant'
        ? { usage: next.message.usage, provider: next.message.provider || attribution.provider, model: next.message.model || attribution.model }
      : (next.type === 'compaction' || next.type === 'branch_summary') && next.usage ? { usage: next.usage, ...attribution }
      : null;
    if (!billed || !billed.provider || !billed.model) return;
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
  });
  return result;
}
