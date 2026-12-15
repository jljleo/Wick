import { UserError } from '../storage/domain.ts';
import type { AgentEvent } from '../storage/domain.ts';
import type { AgentStoredEvent, AgentTurn, PromptImage } from './agent-contract.ts';
import { PathPrefixLockManager, type PathLockManager, type PathLockMode, type PathLockRequest } from '../local/path-lock.ts';

export type { PathLockManager, PathLockMode, PathLockRequest };

export type CapabilitySession = {
  sessionId: string;
  directory: string;
  /** Workspace Task that owns this session; host-only staging may omit it. */
  taskId?: string;
};

export type CapabilityRunRole = 'home' | 'task';

export type CapabilityRun = {
  session: CapabilitySession;
  runId: string;
  /** Workspace Task that owns the session; optional for host-only attachment staging. */
  taskId?: string;
  /** Role of the Run; local file tools need it to enforce the Home read-only boundary. */
  role?: CapabilityRunRole;
  /** Local file Context ids explicitly attached to this message. */
  fileContextIds?: string[];
  signal: AbortSignal;
  /** Still the executing Run of this session: a failing action may persist its terminal evidence. */
  active: () => boolean;
};

export type CapabilityError = { code: string; message: string };
export type CapabilityPreparedAttachments = {
  images: PromptImage[];
  /** Persisted by the host once the Run's delivery is settled, never before. */
  event: AgentEvent | null;
  /** Every contributing adapter's event, in registration order. */
  events?: AgentEvent[];
  ephemeral: boolean;
  consumedIds: string[];
};
export type CapabilityRunSettlement = { status: 'succeeded' | 'failed' | 'cancelled'; outcomeUncertain: boolean };
export type CapabilityOutcome = {
  /** Standardized event persisted by the host for this action. */
  event: AgentEvent | null;
  data?: unknown;
  error?: CapabilityError;
};

/**
 * One pluggable capability. Every host-enforced gate (action execution, context prompt,
 * artifact ownership, unconfirmed side effects, session cleanup) lives behind this interface.
 */
export interface CapabilityAdapter {
  readonly id: string;
  execute(run: CapabilityRun, payload: unknown): Promise<CapabilityOutcome>;
  /** Returns null when the context belongs to another capability. */
  formatContextPrompt(context: unknown): string | null;
  /** Null when the event belongs to another capability. */
  resolveArtifactPath(input: { session: CapabilitySession; event: AgentStoredEvent; path: string }): Promise<string | null>;
  captureMilestone(run: CapabilityRun, reason: 'delivery' | 'user_input'): Promise<AgentEvent | null>;
  isOutcomeUncertain(run: AgentTurn | null | undefined, events: AgentStoredEvent[] | undefined): boolean;
  /** Optional dynamic per-turn runtime context line injected into the latest user message. */
  runtimeContext?(sessionId: string, role: CapabilityRunRole): Promise<string | null> | string | null;
  /** Whether an event emitted after run abort still carries terminal external-action evidence worth persisting. */
  preservesEventOnAbort?(event: AgentEvent): boolean;
  /** Optional post-run lifecycle hook called before generic session cleanup. */
  onRunSettled?(sessionId: string, outcome: CapabilityRunSettlement): Promise<void>;
  cleanupSession(sessionId: string): Promise<void>;
  /** Optional user-attachment staging; null when the ids belong to another capability. */
  prepareRunAttachments?(
    run: CapabilityRun,
    attachmentIds: string[],
    options?: { ephemeral?: boolean },
  ): Promise<CapabilityPreparedAttachments | null>;
  /** Settlement of prepared attachments: the returned event is persisted for a succeeded Run. */
  commitRunAttachments?(runId: string): AgentEvent | null | Promise<AgentEvent | null>;
  rollbackRunAttachments?(runId: string): Promise<void>;
  shutdown?(): Promise<void> | void;
}

/** Capability registry shared by task orchestration, storage projections and Pi sessions. */
export class CapabilityHub {
  #adapters = new Map<string, CapabilityAdapter>();
  readonly pathLocks: PathLockManager;

  constructor(options: { pathLocks?: PathLockManager } = {}) {
    this.pathLocks = options.pathLocks ?? new PathPrefixLockManager();
  }

  register(adapter: CapabilityAdapter) {
    if (this.#adapters.has(adapter.id)) throw new UserError(`能力 ${adapter.id} 已注册。`, 409);
    this.#adapters.set(adapter.id, adapter);
    return this;
  }

  /** Typed lookup for capability-owned user gestures that no Run owns (e.g. staging images). */
  adapter<T extends CapabilityAdapter>(id: string): T | null {
    return (this.#adapters.get(id) as T | undefined) ?? null;
  }

  async prepareRunAttachments(
    run: CapabilityRun,
    attachmentIds: string[],
    options?: { ephemeral?: boolean },
  ): Promise<CapabilityPreparedAttachments | null> {
    // Every adapter may contribute (screen images + future local-file Context in the same Run);
    // an adapter returns null when the ids belong to another capability.
    const images: PromptImage[] = [];
    const events: AgentEvent[] = [];
    const consumedIds: string[] = [];
    const contributed: CapabilityPreparedAttachments[] = [];
    for (const adapter of this.#adapters.values()) {
      if (!adapter.prepareRunAttachments) continue;
      const prepared = await adapter.prepareRunAttachments(run, attachmentIds, options);
      if (!prepared) continue;
      contributed.push(prepared);
      images.push(...prepared.images);
      if (prepared.event) events.push(prepared.event);
      events.push(...(prepared.events ?? []).filter(event => event !== prepared.event));
      consumedIds.push(...prepared.consumedIds);
    }
    if (!contributed.length) return null;
    return {
      images,
      event: events[0] ?? null,
      events,
      // If any contributor forces an in-memory-only Run, no attachment may be persisted.
      ephemeral: contributed.some(prepared => prepared.ephemeral),
      consumedIds: [...new Set(consumedIds)],
    };
  }

  async commitRunAttachments(runId: string): Promise<AgentEvent[]> {
    const events: AgentEvent[] = [];
    for (const adapter of this.#adapters.values()) {
      const event = await adapter.commitRunAttachments?.(runId);
      if (event) events.push(event);
    }
    return events;
  }

  async rollbackRunAttachments(runId: string): Promise<void> {
    const results = await Promise.allSettled(
      [...this.#adapters.values()].map(async adapter => adapter.rollbackRunAttachments?.(runId)),
    );
    const failed = results.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  }

  async shutdown(): Promise<void> {
    const results = await Promise.allSettled([...this.#adapters.values()].map(async adapter => adapter.shutdown?.()));
    const failed = results.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  }

  async execute(run: CapabilityRun, capability: string, payload: unknown): Promise<CapabilityOutcome> {
    const adapter = this.#adapters.get(capability);
    if (!adapter) throw new UserError('不支持的外部能力。', 400);
    return adapter.execute(run, payload);
  }

  formatContextPrompt(context: unknown): string | null {
    // Aggregate every matching adapter instead of the first hit: browser target and explicit
    // local-file Context must coexist in one Run.
    const segments: string[] = [];
    for (const adapter of this.#adapters.values()) {
      const prompt = adapter.formatContextPrompt(context);
      if (prompt) segments.push(prompt);
    }
    if (!segments.length) return null;
    // Single-segment output stays byte-identical; composite output gets one separating newline
    // when an adapter did not already terminate its segment.
    return segments.reduce((combined, segment) => !combined
      ? segment
      : combined.endsWith('\n') ? combined + segment : `${combined}\n${segment}`, '');
  }

  async resolveArtifactPath(input: { session: CapabilitySession; event: AgentStoredEvent; path: string }) {
    for (const adapter of this.#adapters.values()) {
      const file = await adapter.resolveArtifactPath(input);
      if (file) return file;
    }
    throw new UserError('该产物未登记在当前任务事件中。', 403);
  }

  async captureMilestone(run: CapabilityRun, reason: 'delivery' | 'user_input') {
    const events: AgentEvent[] = [];
    for (const adapter of this.#adapters.values()) {
      const event = await adapter.captureMilestone(run, reason);
      if (event) events.push(event);
    }
    return events;
  }

  isOutcomeUncertain(run: AgentTurn | null | undefined, events: AgentStoredEvent[] | undefined): boolean {
    for (const adapter of this.#adapters.values()) {
      if (adapter.isOutcomeUncertain(run, events)) return true;
    }
    return false;
  }

  async collectRuntimeContext(sessionId: string, role: CapabilityRunRole): Promise<string[]> {
    const lines: string[] = [];
    for (const adapter of this.#adapters.values()) {
      const line = await adapter.runtimeContext?.(sessionId, role);
      if (line?.trim()) lines.push(line.trim());
    }
    return lines;
  }

  preservesEventOnAbort(event: AgentEvent): boolean {
    for (const adapter of this.#adapters.values()) {
      if (adapter.preservesEventOnAbort?.(event)) return true;
    }
    return false;
  }

  async onRunSettled(sessionId: string, outcome: CapabilityRunSettlement): Promise<void> {
    const results = await Promise.allSettled(
      [...this.#adapters.values()].map(adapter => adapter.onRunSettled?.(sessionId, outcome)),
    );
    const failed = results.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  }

  // Every adapter gets a release attempt; the first failure is rethrown so a leaked driver is never reported as success.
  async cleanupSession(sessionId: string) {
    const results = await Promise.allSettled([...this.#adapters.values()].map(adapter => adapter.cleanupSession(sessionId)));
    const failed = results.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
  }
}
