import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ProactiveSourceAdapter, ProactiveSourcePollResult } from '../core/proactivity-source.ts';
import type { McpProactiveSourceConfig, ProactivitySettings } from '../core/proactivity-settings.ts';
import { effectiveSourceToggles } from '../core/proactivity-settings.ts';
import { UserError } from '../storage/domain.ts';
import type { McpRuntimeServer, McpToolDefinition } from './mcp-contract.ts';
import { canonicalJson } from './mcp-fingerprint.ts';
import { McpDriftError } from './mcp-pool.ts';
import type { McpCallInput, McpToolCallResult } from './mcp-pool.ts';

/** Minimum poll interval; the settings schema enforces the same floor. */
const MIN_POLL_MINUTES = 15;
const MAX_SUMMARY_CHARS = 2000;
const STATE_KEY_PREFIX = 'proactivity:mcp-source:';

const sourceStateSchema = z.object({
  contentHash: z.string().regex(/^[a-f0-9]{64}$/),
  polledAt: z.iso.datetime(),
}).strict();
type SourceState = z.infer<typeof sourceStateSchema>;

/** Narrow trust/store seam; satisfied by `McpConfigStore`. */
export type McpProactiveSourceStorePort = {
  runtimeServers(): McpRuntimeServer[];
  markRetrust(serverId: string): Promise<void>;
};

/** Narrow pool seam; only the trust-verified one-shot call is reachable from polling. */
export type McpProactiveSourcePoolPort = {
  call(input: McpCallInput): Promise<McpToolCallResult>;
};

/** `cognition_meta` watermark seam: one strict JSON key per source, no new tables. */
export type McpProactiveSourceMetaPort = {
  getMeta<T>(key: string, schema: z.ZodType<T>): T | null;
  setMeta(key: string, value: unknown, nowIso?: string): void;
};

export type McpProactiveSourceDeps = {
  store: McpProactiveSourceStorePort;
  pool: McpProactiveSourcePoolPort;
  meta: McpProactiveSourceMetaPort;
  settings: () => ProactivitySettings;
  /** Persists `mcpSource.enabled = false`; the host writes `data/proactivity-settings.json`. */
  pauseSource(sourceId: string): Promise<void>;
  logger?: { warn(event: string, detail?: Record<string, unknown>): void };
};

/** Same shape as `CommitmentEvidence`; kept local so `src/mcp/` stays independently testable. */
export type McpSourceSnapshotEvidence = {
  readable: boolean;
  summary?: string;
  reason?: string;
  fingerprint?: string;
};

/** The one read-only predicate shared by settings validation, polling and drift revalidation. */
export function isReadOnlyMcpTool(tool: Pick<McpToolDefinition, 'annotations'>): boolean {
  return tool.annotations?.readOnlyHint === true && tool.annotations?.destructiveHint !== true;
}

type BindingCheck =
  | { ok: true; server: McpRuntimeServer; tool: McpToolDefinition }
  | { ok: false; status: 400 | 403; reason: string; pausedDrift: boolean };

/**
 * Recomputes trust + read-only eligibility from the cached trusted definitions. Never connects.
 * `pausedDrift` means the server is (or became) untrusted/has a changed tool surface, so polling
 * must also disable the binding instead of silently retrying against a weakened trust boundary.
 */
function checkBinding(servers: readonly McpRuntimeServer[], binding: McpProactiveSourceConfig): BindingCheck {
  const server = servers.find(item => item.id === binding.serverId);
  if (!server) {
    return { ok: false, status: 400, pausedDrift: false, reason: '绑定的 MCP Server 不存在。' };
  }
  if (!server.enabled) {
    return { ok: false, status: 403, pausedDrift: false, reason: '绑定的 MCP Server 未启用。' };
  }
  if (server.status !== 'trusted') {
    return {
      ok: false, status: 403,
      pausedDrift: server.status === 'retrust_required' || server.status === 'unverified',
      reason: `绑定的 MCP Server 需要重新信任（${server.status}）。`,
    };
  }
  const tool = server.trustedTools.find(item => item.name === binding.toolName);
  if (!tool) {
    return { ok: false, status: 403, pausedDrift: true, reason: '该工具不在已信任清单中。' };
  }
  if (server.disabledTools.includes(tool.name)) {
    return { ok: false, status: 403, pausedDrift: true, reason: '该工具已被停用。' };
  }
  if (!isReadOnlyMcpTool(tool)) {
    return {
      ok: false, status: 403, pausedDrift: true,
      reason: '只读信号源只能绑定声明只读（readOnlyHint=true 且非破坏性）的工具。',
    };
  }
  return { ok: true, server, tool };
}

/** Throws `UserError` 400 (invalid binding) or 403 (untrusted or write-capable). */
export function validateProactiveSourceBinding(input: {
  store: Pick<McpProactiveSourceStorePort, 'runtimeServers'>;
  binding: McpProactiveSourceConfig;
}): { server: McpRuntimeServer; tool: McpToolDefinition } {
  const check = checkBinding(input.store.runtimeServers(), input.binding);
  if (!check.ok) throw new UserError(check.reason, check.status);
  return { server: check.server, tool: check.tool };
}

function bindingNeedsValidation(previous: McpProactiveSourceConfig, next: McpProactiveSourceConfig): boolean {
  return previous.serverId !== next.serverId
    || previous.toolName !== next.toolName
    || canonicalJson(previous.arguments) !== canonicalJson(next.arguments)
    // Re-enabling a paused source is a new polling intent and must re-pass the trust gate.
    || (!previous.enabled && next.enabled);
}

/**
 * Host save-time gate for `proactivity:settings:update`: only bindings whose target changed (new
 * id, server, tool or arguments) are revalidated, so a server that temporarily lost trust cannot
 * block unrelated edits while a newly added write-capable binding is always rejected.
 */
export function validateProactiveSourceBindings(input: {
  store: Pick<McpProactiveSourceStorePort, 'runtimeServers'>;
  current: readonly McpProactiveSourceConfig[];
  next: readonly McpProactiveSourceConfig[];
}): void {
  const ids = new Set<string>();
  for (const binding of input.next) {
    if (ids.has(binding.id)) throw new UserError('信号源绑定 id 不能重复。', 400);
    ids.add(binding.id);
  }
  const currentById = new Map(input.current.map(binding => [binding.id, binding]));
  const servers = input.store.runtimeServers();
  for (const binding of input.next) {
    const previous = currentById.get(binding.id);
    if (previous && !bindingNeedsValidation(previous, binding)) continue;
    const check = checkBinding(servers, binding);
    if (!check.ok) throw new UserError(check.reason, check.status);
  }
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function slice(text: string, max: number): string {
  return text.length <= max ? text : text.slice(0, Math.max(0, max - 1)) + '…';
}

function stateKey(sourceId: string): string {
  return `${STATE_KEY_PREFIX}${sourceId}`;
}

/**
 * Read-only MCP external signal source (Tier A default off). Every poll revalidates the binding
 * against cached trust, throttles per binding, hashes the canonical payload so an unchanged
 * response costs zero gate evaluations, and turns `McpDriftError` into a persisted pause plus
 * `markRetrust` — never a silent retry.
 */
export class McpProactiveSourceAdapter implements ProactiveSourceAdapter {
  readonly id = 'external_mcp';
  readonly sourceKind = 'external_mcp';
  readonly #deps: McpProactiveSourceDeps;
  /** In-process pause guard; the durable pause lands in `data/proactivity-settings.json`. */
  readonly #paused = new Set<string>();
  readonly #lastAttempt = new Map<string, number>();

  constructor(deps: McpProactiveSourceDeps) {
    this.#deps = deps;
  }

  async poll(input: { now: Date; signal: AbortSignal }): Promise<ProactiveSourcePollResult[]> {
    const settings = this.#deps.settings();
    if (!effectiveSourceToggles(settings).externalMcp) return [];
    const results: ProactiveSourcePollResult[] = [];
    for (const binding of settings.mcpSources) {
      input.signal.throwIfAborted();
      if (!binding.enabled || this.#paused.has(binding.id)) continue;
      const intervalMs = Math.max(MIN_POLL_MINUTES, binding.pollIntervalMinutes) * 60_000;
      const state = this.#readState(binding.id);
      const lastAttempt = Math.max(
        this.#lastAttempt.get(binding.id) ?? 0,
        state ? Date.parse(state.polledAt) : 0,
      );
      if (input.now.getTime() - lastAttempt < intervalMs) continue;
      this.#lastAttempt.set(binding.id, input.now.getTime());

      const check = checkBinding(this.#deps.store.runtimeServers(), binding);
      if (!check.ok) {
        if (check.pausedDrift) {
          results.push(await this.#pauseOnDrift(binding, binding.serverId, check.reason));
        } else {
          results.push({ kind: 'unavailable', sourceId: binding.id, reason: check.reason });
        }
        continue;
      }
      results.push(await this.#fetch(binding, check.server, check.tool, input));
    }
    return results;
  }

  /**
   * `Commitment.entityRefs` marker `mcp:<sourceId>` is resolved here through the exact same
   * validation/fetch path as polling, but without the throttle and without advancing the dedup
   * watermark. Any failure is explicitly unreadable, never a silent "resolved".
   */
  async readSnapshot(sourceId: string, signal: AbortSignal): Promise<McpSourceSnapshotEvidence> {
    const settings = this.#deps.settings();
    const binding = settings.mcpSources.find(item => item.id === sourceId);
    if (!binding) return { readable: false, reason: '守约绑定的外部只读信号源已不存在。' };
    if (!binding.enabled) return { readable: false, reason: '该外部只读信号源已被暂停。' };
    const check = checkBinding(this.#deps.store.runtimeServers(), binding);
    if (!check.ok) {
      if (check.pausedDrift) await this.#pauseOnDrift(binding, binding.serverId, check.reason);
      return { readable: false, reason: check.reason };
    }
    const fetched = await this.#call(binding, check.server, signal);
    if (fetched.kind === 'drift') {
      await this.#pauseOnDrift(binding, check.server.id, fetched.reason);
      return { readable: false, reason: fetched.reason };
    }
    if (fetched.kind !== 'ok') return { readable: false, reason: fetched.reason };
    return {
      readable: true,
      summary: fetched.summary,
      fingerprint: `mcp:${binding.id}:${fetched.contentHash}`,
    };
  }

  async #fetch(
    binding: McpProactiveSourceConfig,
    server: McpRuntimeServer,
    _tool: McpToolDefinition,
    input: { now: Date; signal: AbortSignal },
  ): Promise<ProactiveSourcePollResult> {
    const fetched = await this.#call(binding, server, input.signal);
    if (fetched.kind === 'drift') {
      return this.#pauseOnDrift(binding, server.id, fetched.reason);
    }
    if (fetched.kind !== 'ok') {
      return { kind: 'unavailable', sourceId: binding.id, reason: fetched.reason };
    }
    const previous = this.#readState(binding.id)?.contentHash;
    this.#writeState(binding.id, { contentHash: fetched.contentHash, polledAt: input.now.toISOString() });
    if (previous === fetched.contentHash) {
      return { kind: 'unchanged', sourceId: binding.id, contentHash: fetched.contentHash };
    }
    return {
      kind: 'facts',
      sourceId: binding.id,
      category: binding.category,
      label: binding.label,
      summary: fetched.summary,
      contentHash: fetched.contentHash,
    };
  }

  /** One trust-verified call; maps drift, abort and transport errors to explicit outcomes. */
  async #call(
    binding: McpProactiveSourceConfig,
    server: McpRuntimeServer,
    signal: AbortSignal,
  ): Promise<
    | { kind: 'ok'; contentHash: string; summary: string }
    | { kind: 'drift'; reason: string }
    | { kind: 'unavailable'; reason: string }
  > {
    const expectedFingerprint = server.fingerprint;
    if (!expectedFingerprint) {
      return { kind: 'drift', reason: '该 MCP Server 的信任指纹已失效，请重新测试并信任。' };
    }
    let result: McpToolCallResult;
    try {
      result = await this.#deps.pool.call({
        server,
        toolName: binding.toolName,
        arguments: binding.arguments,
        expectedFingerprint,
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      if (error instanceof McpDriftError) {
        return { kind: 'drift', reason: 'MCP Server 的工具清单与已信任指纹不一致，已暂停该信号源。' };
      }
      return { kind: 'unavailable', reason: slice(`MCP 信号源读取失败：${errorMessage(error)}`, 1000) };
    }
    if (result.isError) {
      return { kind: 'unavailable', reason: `MCP 工具「${binding.toolName}」返回错误。` };
    }
    const payload = result.structuredContent === undefined ? result.content : result.structuredContent;
    const canonical = canonicalJson(payload);
    return {
      kind: 'ok',
      contentHash: createHash('sha256').update(canonical).digest('hex'),
      summary: slice(canonical, MAX_SUMMARY_CHARS),
    };
  }

  async #pauseOnDrift(
    binding: McpProactiveSourceConfig,
    serverId: string,
    reason: string,
  ): Promise<ProactiveSourcePollResult> {
    this.#paused.add(binding.id);
    try {
      await this.#deps.store.markRetrust(serverId);
    } catch (error) {
      this.#deps.logger?.warn('proactivity.mcp-source.retrust.failed', {
        sourceId: binding.id, serverId, errorName: error instanceof Error ? error.name : typeof error,
      });
    }
    try {
      await this.#deps.pauseSource(binding.id);
    } catch (error) {
      this.#deps.logger?.warn('proactivity.mcp-source.pause.failed', {
        sourceId: binding.id, serverId, errorName: error instanceof Error ? error.name : typeof error,
      });
    }
    return { kind: 'paused_drift', sourceId: binding.id, serverId, reason };
  }

  #readState(sourceId: string): SourceState | null {
    return this.#deps.meta.getMeta(stateKey(sourceId), sourceStateSchema);
  }

  /** Watermark write is best-effort: a failed watermark must never swallow a real fact. */
  #writeState(sourceId: string, state: SourceState): void {
    try {
      this.#deps.meta.setMeta(stateKey(sourceId), state, state.polledAt);
    } catch (error) {
      this.#deps.logger?.warn('proactivity.mcp-source.state.failed', {
        sourceId, errorName: error instanceof Error ? error.name : typeof error,
      });
    }
  }
}
