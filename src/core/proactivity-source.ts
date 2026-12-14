import {
  effectiveSourceToggles, type ProactivitySettings,
} from './proactivity-settings.ts';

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

/**
 * Shared adapter port for the two Stage C sources. The internal adapter never emits typed triggers
 * (Workbench, the scheduler tick and the unlock sweep stay authoritative); the read-only MCP
 * adapter lives in `src/mcp/` so no SDK type ever reaches this Electron-free module.
 */
export interface ProactiveSourceAdapter {
  readonly id: string;
  readonly sourceKind: 'internal' | 'external_mcp';
  poll(input: { now: Date; signal: AbortSignal }): Promise<ProactiveSourcePollResult[]>;
}

export const INTERNAL_PROACTIVE_SOURCE_ID = 'internal';

export type InternalProactiveTriggerKind = 'TaskSettled' | 'CommitmentDue' | 'SystemUnlocked';

/**
 * Internal source adapter (Tier A default): the single place that declares whether an internal
 * source may fire. `poll()` is deliberately inert — `TaskSettled`, `CommitmentDue` and
 * `SystemUnlocked` already arrive as typed triggers, so emitting them here as well would double
 * every gate evaluation and every Offer.
 */
export class InternalProactiveSourceAdapter implements ProactiveSourceAdapter {
  readonly id = INTERNAL_PROACTIVE_SOURCE_ID;
  readonly sourceKind = 'internal';
  readonly #settings: () => ProactivitySettings;

  constructor(settings: () => ProactivitySettings) {
    this.#settings = settings;
  }

  /** Source-toggle/eligibility verdict for one authoritative typed trigger. */
  accepts(kind: InternalProactiveTriggerKind): boolean {
    const settings = this.#settings();
    if (!settings.enabled) return false;
    // The unlock sweep is deterministic cleanup, not a toggleable signal source.
    if (kind === 'SystemUnlocked') return true;
    const toggles = effectiveSourceToggles(settings);
    return kind === 'TaskSettled' ? toggles.internalTasks : toggles.commitments;
  }

  async poll(_input: { now: Date; signal: AbortSignal }): Promise<ProactiveSourcePollResult[]> {
    return [];
  }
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
