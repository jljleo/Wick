/**
 * One normalized outcome of polling a `ProactiveSourceAdapter`. Only `facts` may reach
 * `ProactivityModule.evaluateTrigger`; `unchanged` exists so content-hash dedup is observable and
 * provably costs zero model calls.
 */
export type ProactiveSourcePollResult =
  | { kind: 'unchanged'; sourceId: string; contentHash: string }
  | { kind: 'facts'; sourceId: string; category: string; label: string; summary: string; contentHash: string }
  | { kind: 'paused_drift'; sourceId: string; serverId: string; reason: string }
  | { kind: 'unavailable'; sourceId: string; reason: string };

export interface ProactiveSourceAdapter {
  poll(input: { now: Date; signal: AbortSignal }): Promise<ProactiveSourcePollResult[]>;
}

/** Deterministic `Commitment.entityRefs` marker for a configured read-only MCP signal source. */
export const MCP_SOURCE_REF_PREFIX = 'mcp:';

export function mcpSourceRef(sourceId: string): string {
  return `${MCP_SOURCE_REF_PREFIX}${sourceId}`;
}

export function parseMcpSourceRef(ref: string): string | null {
  if (!ref.startsWith(MCP_SOURCE_REF_PREFIX)) return null;
  const sourceId = ref.slice(MCP_SOURCE_REF_PREFIX.length).trim();
  return sourceId.length ? sourceId : null;
}
