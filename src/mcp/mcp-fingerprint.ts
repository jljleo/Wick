import { createHash } from 'node:crypto';
import type { McpToolDefinition } from './mcp-contract.ts';

type FingerprintTransport =
  | { transport: 'stdio'; command: string; args: string[]; cwd?: string | null }
  | { transport: 'http'; url: string };

/**
 * Deterministic JSON: object keys are sorted recursively, arrays keep their order and
 * `undefined` object fields are dropped so optional transport fields hash identically to
 * their absent form.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(item => canonicalJson(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, item]) => item !== undefined)
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
  return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`).join(',')}}`;
}

/** Normalized transport identity; secret env/headers are excluded so token rotation keeps trust. */
export function canonicalTransport(transport: FingerprintTransport): Record<string, unknown> {
  return transport.transport === 'stdio'
    ? { transport: 'stdio', command: transport.command, args: transport.args ?? [], cwd: transport.cwd ?? null }
    : { transport: 'http', url: transport.url };
}

function canonicalTool(tool: McpToolDefinition) {
  return {
    name: tool.name,
    description: tool.description ?? '',
    inputSchema: tool.inputSchema,
    annotations: {
      title: tool.annotations?.title ?? null,
      readOnlyHint: tool.annotations?.readOnlyHint ?? null,
      destructiveHint: tool.annotations?.destructiveHint ?? null,
      idempotentHint: tool.annotations?.idempotentHint ?? null,
    },
  };
}

/**
 * Trust fingerprint over the normalized configuration plus every discovered tool definition
 * (name, description, input schema and trust-relevant annotations). Any drift breaks trust.
 */
export function mcpFingerprint(input: { transport: FingerprintTransport; tools: McpToolDefinition[] }): string {
  const tools = [...input.tools]
    .map(canonicalTool)
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
  return createHash('sha256').update(canonicalJson({ transport: canonicalTransport(input.transport), tools })).digest('hex');
}
