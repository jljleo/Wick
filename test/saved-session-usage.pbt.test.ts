import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkProperty, gen, type Gen } from '@anomaly/tear/pbt';
import { readSavedSessionUsage, validateSavedSessionFile } from '../src/storage/saved-session-usage.ts';

type EntrySpec =
  | { kind: 'model_change'; provider: string; modelId: string }
  | { kind: 'assistant'; provider: string; model: string; input: number; output: number; cacheRead: number; cacheWrite: number }
  | { kind: 'compaction'; input: number; output: number }
  | { kind: 'usage'; provider: string; model: string; input: number; output: number };

const providerGen = gen.constantFrom('openai', 'anthropic', 'google');
const modelGen = gen.constantFrom('gpt-5', 'claude-4', 'gemini-3');
const tokenGen = gen.int({ min: 0, max: 50000 });

const entrySpecGen: Gen<EntrySpec> = gen.oneOf(
  gen.record({
    kind: gen.constant('model_change' as const),
    provider: providerGen,
    modelId: modelGen,
  }),
  gen.record({
    kind: gen.constant('assistant' as const),
    provider: providerGen,
    model: modelGen,
    input: tokenGen,
    output: tokenGen,
    cacheRead: tokenGen,
    cacheWrite: tokenGen,
  }),
  gen.record({
    kind: gen.constant('compaction' as const),
    input: tokenGen,
    output: tokenGen,
  }),
  gen.record({
    kind: gen.constant('usage' as const),
    provider: providerGen,
    model: modelGen,
    input: tokenGen,
    output: tokenGen,
  }),
);

const sessionGen = gen.record({
  crlf: gen.bool(),
  trailingNewline: gen.bool(),
  entries: gen.array(entrySpecGen, { minLength: 1, maxLength: 12 }),
});

const AGENT_ID = '00000000-0000-4000-8000-000000000001';
const TS = '2026-12-11T00:00:00.000Z';

function buildJsonl(entries: EntrySpec[], crlf: boolean, trailingNewline: boolean): string {
  const sep = crlf ? '\r\n' : '\n';
  const lines: string[] = [
    JSON.stringify({ type: 'session', version: 3, id: AGENT_ID, timestamp: TS, cwd: tmpdir() }),
  ];
  let parentId: string | null = null;
  for (let i = 0; i < entries.length; i += 1) {
    const id = `e-${i + 1}`;
    const spec = entries[i]!;
    if (spec.kind === 'model_change') {
      lines.push(JSON.stringify({ type: 'model_change', id, parentId, timestamp: TS, provider: spec.provider, modelId: spec.modelId }));
    } else if (spec.kind === 'assistant') {
      const totalTokens = spec.input + spec.output + spec.cacheRead + spec.cacheWrite;
      lines.push(JSON.stringify({
        type: 'message', id, parentId, timestamp: TS,
        message: {
          role: 'assistant',
          content: [{ type: 'text', text: 'ok' }],
          api: 'responses',
          provider: spec.provider,
          model: spec.model,
          usage: {
            input: spec.input, output: spec.output, cacheRead: spec.cacheRead, cacheWrite: spec.cacheWrite, totalTokens,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
          },
          stopReason: 'stop',
          timestamp: 1700000000000 + i,
        },
      }));
    } else if (spec.kind === 'compaction') {
      const totalTokens = spec.input + spec.output;
      lines.push(JSON.stringify({
        type: 'compaction', id, parentId, timestamp: TS,
        summary: 'summary', firstKeptEntryId: id, tokensBefore: 1000,
        usage: {
          input: spec.input, output: spec.output, cacheRead: 0, cacheWrite: 0, totalTokens,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      }));
    } else {
      const totalTokens = spec.input + spec.output;
      lines.push(JSON.stringify({
        type: 'usage', id, parentId, timestamp: TS,
        kind: 'turn', provider: spec.provider, model: spec.model,
        usage: {
          input: spec.input, output: spec.output, cacheRead: 0, cacheWrite: 0, totalTokens,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
      }));
    }
    parentId = id;
  }
  return lines.join(sep) + (trailingNewline ? sep : '');
}

describe('saved-session-usage property-based invariants', () => {
  it('streams LF/CRLF JSONL consistently and attributes compaction to active provider/model', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'walla-usage-pbt-'));
    try {
      await checkProperty(
        { maxRuns: 80 },
        sessionGen,
        async ({ crlf, trailingNewline, entries }) => {
          const file = join(dir, 'session.jsonl');
          writeFileSync(file, buildJsonl(entries, crlf, trailingNewline), 'utf8');
          const records = await readSavedSessionUsage({
            agentId: AGENT_ID,
            cwd: tmpdir(),
            sessionDirectory: dir,
            sessionFile: file,
          });

          let activeProvider = '';
          let activeModel = '';
          const expected: Array<{ entryId: string; provider: string; model: string; totalTokens: number }> = [];
          for (let i = 0; i < entries.length; i += 1) {
            const spec = entries[i]!;
            const entryId = `e-${i + 1}`;
            if (spec.kind === 'model_change') {
              activeProvider = spec.provider;
              activeModel = spec.modelId;
            } else if (spec.kind === 'assistant') {
              activeProvider = spec.provider;
              activeModel = spec.model;
              expected.push({
                entryId,
                provider: spec.provider,
                model: spec.model,
                totalTokens: spec.input + spec.output + spec.cacheRead + spec.cacheWrite,
              });
            } else if (spec.kind === 'compaction') {
              if (activeProvider && activeModel) {
                expected.push({ entryId, provider: activeProvider, model: activeModel, totalTokens: spec.input + spec.output });
              }
            } else {
              expected.push({ entryId, provider: spec.provider, model: spec.model, totalTokens: spec.input + spec.output });
            }
          }

          assert.equal(records.length, expected.length);
          for (let i = 0; i < expected.length; i += 1) {
            assert.equal(records[i]!.entryId, expected[i]!.entryId);
            assert.equal(records[i]!.provider, expected[i]!.provider);
            assert.equal(records[i]!.model, expected[i]!.model);
            assert.equal(records[i]!.totalTokens, expected[i]!.totalTokens);
            assert.ok(records[i]!.totalTokens >= 0);
          }
        },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects duplicate entry IDs and broken parentId references', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'walla-usage-bad-pbt-'));
    try {
      await checkProperty(
        { maxRuns: 40 },
        gen.constantFrom('dup_id', 'bad_parent'),
        async mode => {
          const file = join(dir, 'bad.jsonl');
          const header = JSON.stringify({ type: 'session', version: 3, id: AGENT_ID, timestamp: TS, cwd: tmpdir() });
          const e1 = JSON.stringify({ type: 'model_change', id: 'e-1', parentId: null, timestamp: TS, provider: 'openai', modelId: 'gpt-5' });
          const e2 = mode === 'dup_id'
            ? JSON.stringify({ type: 'model_change', id: 'e-1', parentId: 'e-1', timestamp: TS, provider: 'openai', modelId: 'gpt-5' })
            : JSON.stringify({ type: 'model_change', id: 'e-2', parentId: 'missing-parent', timestamp: TS, provider: 'openai', modelId: 'gpt-5' });
          writeFileSync(file, `${header}\n${e1}\n${e2}\n`, 'utf8');
          await assert.rejects(() => validateSavedSessionFile({
            agentId: AGENT_ID,
            cwd: tmpdir(),
            sessionDirectory: dir,
            sessionFile: file,
          }), /invalid session tree/);
        },
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
