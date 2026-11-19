import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { browserVersionSchema, browserRefSchema } from './browser-contract.ts';
import type { TaskBinding, TargetRequest } from './browser-contract.ts';
import type { BrowserExecutionRecords } from './browser-execution-store.ts';
import {
  CHROME_CDP_CAPABILITIES, ChromeCdpError, connectChromeCdp, parseChromeEndpoint,
} from './chrome-cdp-adapter.ts';
import type { ChromeAdapterCapabilities, ChromeCdpAdapter, ChromeTarget } from './chrome-cdp-adapter.ts';

const uuid = z.uuid();
const connectInputSchema = z.object({ endpoint: z.string(), profileAlias: browserRefSchema }).strict();
const bindInputSchema = z.object({ taskId: uuid, sessionId: uuid, targetRef: uuid }).strict();
const createInputSchema = z.object({ taskId: uuid, sessionId: uuid, requestId: uuid }).strict();
const cancelInputSchema = createInputSchema.extend({ expectedStateVersion: browserVersionSchema }).strict();
const disconnectInputSchema = z.object({
  reason: z.enum(['caller_closed', 'connection_lost', 'authorization_revoked', 'replaced']).default('caller_closed'),
}).strict();

export type ChromeAccessErrorCode =
  | 'invalid_configuration'
  | 'not_connected'
  | 'stale_generation'
  | 'target_unavailable'
  | 'binding_conflict'
  | 'request_not_found'
  | 'request_owner_mismatch'
  | 'invalidation_failed'
  | 'adapter_unavailable'
  | 'execution_revoked';

export class ChromeAccessError extends Error {
  readonly code: ChromeAccessErrorCode;
  constructor(code: ChromeAccessErrorCode) {
    super(code);
    this.name = 'ChromeAccessError';
    this.code = code;
  }
}

export type ChromeAccessFact = {
  at: string;
  status: 'waiting' | 'rejected' | 'disconnected';
  reason: 'invalid_configuration' | 'chrome_unavailable' | 'access_denied'
    | 'identity_mismatch' | 'capability_mismatch' | 'adapter_unavailable'
    | 'connection_lost' | 'authorization_revoked' | 'stale_generation'
    | 'invalidation_failed' | 'execution_revoked';
  taskPreserved: true;
  nextAction: string;
};

export type ChromeConnection = {
  connectionRef: string;
  connectionEpoch: number;
  profileAlias: string;
  browser: string;
  protocolVersion: '1.3';
  capabilities: ChromeAdapterCapabilities;
};

export type ChromeConnectResult =
  | { status: 'connected'; connection: ChromeConnection; releasePending: number }
  | { status: 'waiting' | 'rejected'; fact: ChromeAccessFact };

export type ChromeTargetListing = {
  connectionEpoch: number;
  access: 'metadata_only';
  targets: ChromeTarget[];
  capabilities: ChromeAdapterCapabilities;
};

type AdapterFactory = (input: { endpoint: string; signal?: AbortSignal }) => Promise<ChromeCdpAdapter>;
type LiveConnection = ChromeConnection & {
  adapter: ChromeCdpAdapter;
  unsubscribeLost?: () => void;
};
type PendingRelease = {
  adapter: ChromeCdpAdapter;
  attempt: Promise<void> | null;
};

const FACT_ACTION: Record<ChromeAccessFact['reason'], string> = {
  invalid_configuration: '使用单个本机 Chrome 调试 HTTP 地址并重新发起连接。',
  chrome_unavailable: '手动打开已授权的 Chrome 调试端点后再连接。',
  access_denied: '在 Chrome 中恢复调试授权后再连接。',
  identity_mismatch: '确认该调试端点属于受支持的 Chrome，再手动连接。',
  capability_mismatch: '升级或更换满足协议与能力要求的测试 Chrome，再手动连接。',
  adapter_unavailable: '保留任务并检查本地适配器；不要自动扫描其他端点。',
  connection_lost: '保留任务与历史绑定；重新获得授权后显式重新交付目标。',
  authorization_revoked: '保留任务与历史绑定；恢复用户授权后显式重新连接。',
  stale_generation: '丢弃旧代次结果，从当前连接状态重新核对。',
  invalidation_failed: '重新尝试断开并确认绑定失效；不要继续绑定或建页。',
  execution_revoked: '保留任务与目标事实；结束或恢复该执行资格前不要绑定或建页。',
};

function fact(
  status: ChromeAccessFact['status'],
  reason: ChromeAccessFact['reason'],
  at: string,
): ChromeAccessFact {
  return { at, status, reason, taskPreserved: true, nextAction: FACT_ACTION[reason] };
}

function connectFailure(error: unknown): { status: 'waiting' | 'rejected'; reason: ChromeAccessFact['reason'] } {
  if (!(error instanceof ChromeCdpError)) return { status: 'waiting', reason: 'adapter_unavailable' };
  switch (error.code) {
    case 'chrome_unavailable':
    case 'not_connected':
    case 'command_timeout':
    case 'connection_lost':
      return { status: 'waiting', reason: 'chrome_unavailable' };
    case 'access_denied': return { status: 'rejected', reason: 'access_denied' };
    case 'identity_mismatch': return { status: 'rejected', reason: 'identity_mismatch' };
    case 'capability_mismatch':
    case 'protocol_error': return { status: 'rejected', reason: 'capability_mismatch' };
    case 'invalid_endpoint': return { status: 'rejected', reason: 'invalid_configuration' };
    case 'command_rejected': return { status: 'waiting', reason: 'adapter_unavailable' };
  }
}

function fingerprint(connectionRef: string) {
  return createHash('sha256').update(JSON.stringify({
    operation: 'create', scope: 'task_page', url: 'about:blank', background: true, connectionRef,
  })).digest('hex');
}

export class ChromeAccess {
  readonly #store: BrowserExecutionRecords;
  readonly #factory: AdapterFactory;
  readonly #onFact?: (value: ChromeAccessFact) => void;
  readonly #now: () => Date;
  readonly #facts: ChromeAccessFact[] = [];
  readonly #releasing = new Map<string, PendingRelease>();
  readonly #creating = new Set<string>();
  #connection: LiveConnection | null = null;
  #generation = 0;
  #connectionEpoch = 0;
  #connecting = 0;
  #invalidating = false;

  constructor(input: {
    store: BrowserExecutionRecords;
    adapterFactory?: AdapterFactory;
    onFact?: (value: ChromeAccessFact) => void;
    now?: () => Date;
  }) {
    this.#store = input.store;
    this.#factory = input.adapterFactory
      ?? (options => connectChromeCdp({ endpoint: options.endpoint, signal: options.signal }));
    this.#onFact = input.onFact;
    this.#now = input.now ?? (() => new Date());
  }

  #record(value: ChromeAccessFact) {
    this.#facts.push(value);
    try { this.#onFact?.(value); } catch { /* Observation must not change access decisions. */ }
  }

  facts(): readonly ChromeAccessFact[] {
    return [...this.#facts];
  }

  #fail(status: 'waiting' | 'rejected', reason: ChromeAccessFact['reason']) {
    const value = fact(status, reason, this.#now().toISOString());
    this.#record(value);
    return { status, fact: value } as const;
  }

  #assertTargetMutation(input: { taskId: string; sessionId: string }) {
    if (this.#store.targetMutationAllowed(input)) return;
    this.#record(fact('rejected', 'execution_revoked', this.#now().toISOString()));
    throw new ChromeAccessError('execution_revoked');
  }

  #assertNotInvalidating() {
    if (!this.#invalidating) return;
    this.#record(fact('rejected', 'invalidation_failed', this.#now().toISOString()));
    throw new ChromeAccessError('invalidation_failed');
  }

  async #releasePending() {
    let failed = 0;
    for (const [connectionRef, release] of [...this.#releasing]) {
      const attempt = this.#releaseAttempt(release);
      try {
        await attempt;
        if (this.#releasing.get(connectionRef) === release) this.#releasing.delete(connectionRef);
      } catch {
        if (release.attempt === attempt) release.attempt = null;
        failed += 1;
      }
    }
    if (failed > 0) this.#record(fact('rejected', 'adapter_unavailable', this.#now().toISOString()));
    return failed;
  }

  #releaseAttempt(release: PendingRelease) {
    if (release.attempt) return release.attempt;
    try {
      release.attempt = release.adapter.disconnect();
    } catch (error) {
      release.attempt = Promise.reject(error);
    }
    return release.attempt;
  }

  #queueRelease(adapter: ChromeCdpAdapter) {
    const existing = this.#releasing.get(adapter.connectionRef);
    if (existing) return existing;
    const release = { adapter, attempt: null };
    this.#releasing.set(adapter.connectionRef, release);
    return release;
  }

  async #releaseUncommitted(adapter: ChromeCdpAdapter) {
    this.#queueRelease(adapter);
    return this.#releasePending();
  }

  async connect(raw: unknown): Promise<ChromeConnectResult> {
    this.#connecting += 1;
    try {
      return await this.#connect(raw);
    } finally {
      this.#connecting -= 1;
    }
  }

  async #connect(raw: unknown): Promise<ChromeConnectResult> {
    let input: z.infer<typeof connectInputSchema>;
    let endpoint: string;
    try {
      input = connectInputSchema.parse(raw);
      endpoint = parseChromeEndpoint(input.endpoint);
    } catch {
      return this.#fail('rejected', 'invalid_configuration');
    }
    if (this.#invalidating) return this.#fail('rejected', 'invalidation_failed');

    const attempt = ++this.#generation;
    const prior = this.#connection;

    let adapter: ChromeCdpAdapter;
    try {
      adapter = await this.#factory({ endpoint });
    } catch (error) {
      const failure = connectFailure(error);
      return this.#fail(failure.status, failure.reason);
    }
    if (attempt !== this.#generation) {
      await this.#releaseUncommitted(adapter);
      return this.#fail('rejected', 'stale_generation');
    }
    if (adapter.protocolVersion !== '1.3'
      || adapter.capabilities.targetList !== true
      || adapter.capabilities.backgroundCreate !== true
      || adapter.capabilities.pageContent !== false
      || adapter.capabilities.screenshot !== false
      || adapter.capabilities.pageControl !== false
      || adapter.capabilities.activation !== false) {
      await this.#releaseUncommitted(adapter);
      return this.#fail('rejected', 'capability_mismatch');
    }
    try {
      this.#store.invalidateBindingsExceptConnection({
        connectionRef: adapter.connectionRef,
        reason: 'connection_replaced',
      });
    } catch {
      await this.#releaseUncommitted(adapter);
      return this.#fail('rejected', 'adapter_unavailable');
    }
    const connection: LiveConnection = {
      adapter,
      connectionRef: adapter.connectionRef,
      connectionEpoch: ++this.#connectionEpoch,
      profileAlias: input.profileAlias,
      browser: adapter.browser,
      protocolVersion: adapter.protocolVersion,
      capabilities: CHROME_CDP_CAPABILITIES,
    };
    connection.unsubscribeLost = adapter.onConnectionLost?.(() => this.#handleConnectionLost(connection));
    this.#connection = connection;
    if (prior) {
      prior.unsubscribeLost?.();
      this.#queueRelease(prior.adapter);
    }
    const releasePending = await this.#releasePending();
    if (this.#connection !== connection) return this.#fail('rejected', 'stale_generation');
    return {
      status: 'connected',
      connection: {
        connectionRef: connection.connectionRef,
        connectionEpoch: connection.connectionEpoch,
        profileAlias: connection.profileAlias,
        browser: connection.browser,
        protocolVersion: connection.protocolVersion,
        capabilities: connection.capabilities,
      },
      releasePending,
    };
  }

  #connected() {
    if (this.#connecting > 0) throw new ChromeAccessError('stale_generation');
    if (this.#releasing.size > 0) throw new ChromeAccessError('adapter_unavailable');
    if (this.#invalidating) throw new ChromeAccessError('invalidation_failed');
    if (!this.#connection) throw new ChromeAccessError('not_connected');
    return this.#connection;
  }

  #handleConnectionLost(connection: LiveConnection) {
    if (this.#connection !== connection) return;
    void this.disconnect({ reason: 'connection_lost' }).catch(() => {});
  }

  async listTargets(): Promise<ChromeTargetListing> {
    const generation = this.#generation;
    const connection = this.#connected();
    let targets: ChromeTarget[];
    try {
      targets = await connection.adapter.listTargets();
    } catch (error) {
      if (this.#connection === connection) {
        const reason = error instanceof ChromeCdpError && error.code === 'access_denied'
          ? 'authorization_revoked'
          : 'connection_lost';
        try { await this.disconnect({ reason }); }
        catch { throw new ChromeAccessError('adapter_unavailable'); }
      }
      if (error instanceof ChromeCdpError && error.code === 'protocol_error') {
        throw new ChromeAccessError('adapter_unavailable');
      }
      throw new ChromeAccessError('not_connected');
    }
    if (this.#connection !== connection || this.#generation !== generation || this.#connecting > 0) {
      throw new ChromeAccessError('stale_generation');
    }
    return {
      connectionEpoch: connection.connectionEpoch,
      access: 'metadata_only',
      targets,
      capabilities: CHROME_CDP_CAPABILITIES,
    };
  }

  async bindTarget(raw: unknown): Promise<TaskBinding> {
    const input = bindInputSchema.parse(raw);
    this.#assertTargetMutation({ taskId: input.taskId, sessionId: input.sessionId });
    const generation = this.#generation;
    const connection = this.#connected();
    const listing = await this.listTargets();
    if (this.#generation !== generation || this.#connecting > 0
      || connection.connectionEpoch !== listing.connectionEpoch) {
      throw new ChromeAccessError('stale_generation');
    }
    if (!listing.targets.some(target => target.targetRef === input.targetRef)) {
      throw new ChromeAccessError('target_unavailable');
    }
    this.#assertTargetMutation({ taskId: input.taskId, sessionId: input.sessionId });
    const old = this.#store.binding(input.taskId);
    if (old && old.valid) {
      if (old.sessionId === input.sessionId && old.targetRef === input.targetRef
        && old.connectionRef === connection.connectionRef
        && old.connectionEpoch === connection.connectionEpoch) return old;
      throw new ChromeAccessError('binding_conflict');
    }
    const binding = this.#store.bindTarget({
      ...input,
      bindingRef: randomUUID(),
      connectionRef: connection.connectionRef,
      connectionEpoch: connection.connectionEpoch,
      bindingEpoch: old ? old.bindingEpoch + 1 : 1,
      profileAlias: connection.profileAlias,
      scope: 'task_page',
    });
    return binding;
  }

  async requestCreateTarget(raw: unknown): Promise<TargetRequest> {
    const input = createInputSchema.parse(raw);
    const before = this.#store.targetRequest(input.sessionId, input.requestId);
    if (before && before.taskId !== input.taskId) throw new ChromeAccessError('request_owner_mismatch');
    if (before && before.state !== 'pending') return before;
    this.#assertNotInvalidating();
    const key = this.#key(input);
    // shortcut: another live access instance looks like a crashed one; preserve pending as unknown.
    if (before && !this.#creating.has(key)) {
      return this.#store.recordTargetResult({
        sessionId: input.sessionId,
        requestId: input.requestId,
        expectedStateVersion: before.stateVersion,
        state: 'unknown',
        targetRef: null,
        cancelled: before.cancelled,
      });
    }
    this.#assertTargetMutation({ taskId: input.taskId, sessionId: input.sessionId });
    const connection = this.#connected();
    if (before && (before.connectionRef !== connection.connectionRef
      || before.connectionEpoch !== connection.connectionEpoch
      || before.profileAlias !== connection.profileAlias)) return before;
    const request = this.#store.registerTargetRequest({
      ...input,
      kind: 'create',
      connectionRef: connection.connectionRef,
      connectionEpoch: connection.connectionEpoch,
      profileAlias: connection.profileAlias,
      scope: 'task_page',
      payloadFingerprint: fingerprint(connection.connectionRef),
    });
    if (request.taskId !== input.taskId) throw new ChromeAccessError('request_owner_mismatch');
    if (request.state !== 'pending') return request;
    if (this.#creating.has(key)) return request;

    this.#creating.add(key);
    try {
      const result = await connection.adapter.createBackgroundTarget();
      // An old generation may finish this history row, but it is never bound or navigated here.
      return this.#finishCreate(input, result);
    } finally {
      this.#creating.delete(key);
    }
  }

  #finishCreate(input: z.infer<typeof createInputSchema>, result: Awaited<ReturnType<ChromeCdpAdapter['createBackgroundTarget']>>) {
    const current = this.#store.targetRequest(input.sessionId, input.requestId);
    if (!current) throw new ChromeAccessError('request_not_found');
    if (current.state !== 'pending') return current;
    if (result.outcome === 'known') {
      return this.#store.recordTargetResult({
        sessionId: input.sessionId,
        requestId: input.requestId,
        expectedStateVersion: current.stateVersion,
        state: 'known',
        targetRef: result.targetRef,
        cancelled: current.cancelled,
      });
    }
    return this.#store.recordTargetResult({
      sessionId: input.sessionId,
      requestId: input.requestId,
      expectedStateVersion: current.stateVersion,
      state: result.outcome === 'unknown' ? 'unknown' : 'rejected',
      targetRef: null,
      cancelled: current.cancelled,
    });
  }

  cancelTargetRequest(raw: unknown): TargetRequest {
    const input = cancelInputSchema.parse(raw);
    const request = this.#store.targetRequest(input.sessionId, input.requestId);
    if (!request) throw new ChromeAccessError('request_not_found');
    if (request.taskId !== input.taskId) throw new ChromeAccessError('request_owner_mismatch');
    return this.#store.cancelTargetRequest({
      sessionId: input.sessionId,
      requestId: input.requestId,
      expectedStateVersion: input.expectedStateVersion,
    });
  }

  async disconnect(raw: unknown = {}): Promise<{ invalidatedBindings: number }> {
    const input = disconnectInputSchema.parse(raw);
    const connection = this.#connection;
    this.#generation += 1;
    let invalidatedBindings = 0;
    if (connection) {
      this.#invalidating = true;
      try {
        invalidatedBindings = this.#store.invalidateBindingsForConnection({
          connectionRef: connection.connectionRef,
          reason: input.reason,
        });
      } catch {
        this.#record(fact('rejected', 'invalidation_failed', this.#now().toISOString()));
        throw new ChromeAccessError('invalidation_failed');
      }
      this.#invalidating = false;
      connection.unsubscribeLost?.();
      this.#connection = null;
      this.#queueRelease(connection.adapter);
    }
    if (connection) {
      this.#record(fact(
        input.reason === 'authorization_revoked' ? 'rejected' : 'disconnected',
        input.reason === 'authorization_revoked' ? 'authorization_revoked' : 'connection_lost',
        this.#now().toISOString(),
      ));
    }
    const releaseFailures = await this.#releasePending();
    if (releaseFailures > 0) throw new ChromeAccessError('adapter_unavailable');
    return { invalidatedBindings };
  }

  #key(input: { sessionId: string; requestId: string }) {
    return `${input.sessionId}:${input.requestId}`;
  }
}
