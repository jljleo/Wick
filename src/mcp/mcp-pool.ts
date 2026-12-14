import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { UserError } from '../storage/domain.ts';
import { canonicalJson, mcpFingerprint } from './mcp-fingerprint.ts';
import {
  mcpToolDefinitionSchema,
  type McpRuntimeServer,
  type McpToolDefinition,
} from './mcp-contract.ts';

/** Raised when a live server disagrees with the fingerprint the user trusted. */
export class McpDriftError extends Error {
  readonly fingerprint: string;
  constructor(fingerprint: string) {
    super('MCP Server 的工具清单与已信任指纹不一致，本次调用已阻断。');
    this.name = 'McpDriftError';
    this.fingerprint = fingerprint;
  }
}

export type McpClock = { now(): number };
export type McpPoolLogger = { warn(event: string, detail?: Record<string, unknown>): void };

type Connection = {
  serverId: string;
  client: Client;
  configKey: string;
  fingerprint: string;
  tools: McpToolDefinition[];
  pid: number | null;
  lastUsedAt: number;
};

export type McpCallInput = {
  server: McpRuntimeServer;
  toolName: string;
  arguments: Record<string, unknown>;
  expectedFingerprint: string;
  signal?: AbortSignal;
};

export type McpToolCallResult = { content: unknown; structuredContent?: unknown; isError: boolean };

/** A connection whose live tool surface already matched the trusted fingerprint. */
export type McpVerifiedConnection = {
  readonly serverId: string;
  readonly fingerprint: string;
  callTool(input: { toolName: string; arguments: Record<string, unknown>; signal?: AbortSignal }): Promise<McpToolCallResult>;
};

const CONNECT_TIMEOUT_MS = 20_000;
const HOST_ENV_KEYS = ['PATH', 'HOME', 'LANG', 'LC_ALL', 'LC_CTYPE', 'TMPDIR'] as const;

/** Only the minimal system variables plus the user's explicit env; host secrets never leak. */
export function mcpStdioEnvironment(extra: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const key of HOST_ENV_KEYS) {
    const value = process.env[key];
    if (value !== undefined) env[key] = value;
  }
  return { ...env, ...extra };
}

export function mcpConfigKey(server: McpRuntimeServer): string {
  return canonicalJson(server.transport.transport === 'stdio'
    ? { transport: 'stdio', command: server.transport.command, args: server.transport.args, cwd: server.transport.cwd }
    : { transport: 'http', url: server.transport.url });
}

function normalizeTools(raw: Awaited<ReturnType<Client['listTools']>>['tools']): McpToolDefinition[] {
  return raw.map(tool => mcpToolDefinitionSchema.parse({
    name: tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    inputSchema: tool.inputSchema as Record<string, unknown>,
    ...(tool.annotations === undefined ? {} : {
      annotations: {
        ...(tool.annotations.title === undefined ? {} : { title: tool.annotations.title }),
        ...(tool.annotations.readOnlyHint === undefined ? {} : { readOnlyHint: tool.annotations.readOnlyHint }),
        ...(tool.annotations.destructiveHint === undefined ? {} : { destructiveHint: tool.annotations.destructiveHint }),
        ...(tool.annotations.idempotentHint === undefined ? {} : { idempotentHint: tool.annotations.idempotentHint }),
      },
    }),
  }));
}

/**
 * Main-process global lazy pool. One live connection per server is shared by every Task; a
 * connection only exists after a real tool call (zero cold start), is verified against the
 * trusted fingerprint at connect time and is reaped after the idle window.
 */
export class McpPool {
  readonly #clock: McpClock;
  readonly #idleMs: number;
  readonly #logger: McpPoolLogger | undefined;
  #entries = new Map<string, Connection>();
  #connecting = new Map<string, Promise<Connection>>();
  #reaper: ReturnType<typeof setInterval> | null = null;
  /** Bumped on `closeAll`; in-flight connects from an older generation must not register. */
  #generation = 0;
  /** Per-server close tokens; `close(id)` invalidates a connect that was already in flight. */
  #epochs = new Map<string, number>();

  constructor(input: { clock?: McpClock; idleMs?: number; logger?: McpPoolLogger } = {}) {
    this.#clock = input.clock ?? { now: () => Date.now() };
    this.#idleMs = input.idleMs ?? 10 * 60_000;
    this.#logger = input.logger;
  }

  isConnected(serverId: string): boolean {
    return this.#entries.has(serverId);
  }

  /** Live child-process ids for the stdio fixture assertions; HTTP transports report none. */
  activePids(): number[] {
    return [...this.#entries.values()].flatMap(entry => (entry.pid === null ? [] : [entry.pid]));
  }

  connectedCount(): number {
    return this.#entries.size;
  }

  /** One-off discovery connection; always closed before returning. */
  async preview(server: McpRuntimeServer): Promise<{ tools: McpToolDefinition[]; fingerprint: string; latencyMs: number }> {
    const startedAt = this.#clock.now();
    const connection = await this.#open(server);
    try {
      return {
        tools: connection.tools,
        fingerprint: connection.fingerprint,
        latencyMs: this.#clock.now() - startedAt,
      };
    } finally {
      await connection.client.close().catch(() => {});
    }
  }

  /**
   * Establishes (or reuses) the single-flight connection and verifies the live `listTools()`
   * fingerprint before anything else happens. Callers may wait for human approval afterwards and
   * still execute on this verified identity; a drifted server is closed and throws `McpDriftError`.
   */
  async ensure(server: McpRuntimeServer, expectedFingerprint: string): Promise<McpVerifiedConnection> {
    const connection = await this.#connect(server, expectedFingerprint);
    return {
      serverId: connection.serverId,
      fingerprint: connection.fingerprint,
      callTool: async input => {
        // Approval or queueing can outlive the entry (disable, config change, idle reap): never
        // execute on a stale identity. Reconnecting re-runs the live fingerprint check.
        const current = this.#entries.get(server.id);
        const live = current && current.fingerprint === expectedFingerprint
          ? current
          : await this.#connect(server, expectedFingerprint);
        if (live.fingerprint !== expectedFingerprint) throw new McpDriftError(live.fingerprint);
        live.lastUsedAt = this.#clock.now();
        return this.#callTool(live, input);
      },
    };
  }

  /** Shared call entry point: verify trust first, then execute exactly one tool. */
  async call(input: McpCallInput): Promise<McpToolCallResult> {
    const connection = await this.ensure(input.server, input.expectedFingerprint);
    return connection.callTool({
      toolName: input.toolName,
      arguments: input.arguments,
      ...(input.signal ? { signal: input.signal } : {}),
    });
  }

  async #callTool(
    connection: Connection,
    input: { toolName: string; arguments: Record<string, unknown>; signal?: AbortSignal },
  ): Promise<McpToolCallResult> {
    const result = await connection.client.callTool(
      { name: input.toolName, arguments: input.arguments },
      undefined,
      input.signal ? { signal: input.signal } : undefined,
    );
    return {
      content: result.content,
      ...(result.structuredContent === undefined ? {} : { structuredContent: result.structuredContent }),
      isError: result.isError === true,
    };
  }

  async close(serverId: string): Promise<void> {
    this.#bumpEpoch(serverId);
    const pending = this.#connecting.get(serverId);
    if (pending) await pending.catch(() => {});
    const entry = this.#entries.get(serverId);
    this.#entries.delete(serverId);
    if (entry) await entry.client.close().catch(() => {});
  }

  async closeAll(): Promise<void> {
    this.#generation += 1;
    for (const serverId of [...this.#entries.keys(), ...this.#connecting.keys()]) this.#bumpEpoch(serverId);
    await Promise.allSettled([...this.#connecting.values()]);
    const entries = [...this.#entries.values()];
    this.#entries.clear();
    await Promise.allSettled(entries.map(entry => entry.client.close()));
  }

  /** Injectable-clock idle reap: one call after advancing the clock proves the leak-free window. */
  async reapIdle(now = this.#clock.now()): Promise<string[]> {
    const reaped: string[] = [];
    for (const [serverId, entry] of this.#entries) {
      if (now - entry.lastUsedAt < this.#idleMs) continue;
      this.#entries.delete(serverId);
      await entry.client.close().catch(() => {});
      reaped.push(serverId);
    }
    return reaped;
  }

  startIdleReaper(intervalMs = 60_000): void {
    if (this.#reaper) return;
    const timer = setInterval(() => { void this.reapIdle(); }, intervalMs);
    timer.unref?.();
    this.#reaper = timer;
  }

  stopIdleReaper(): void {
    if (!this.#reaper) return;
    clearInterval(this.#reaper);
    this.#reaper = null;
  }

  #connect(server: McpRuntimeServer, expectedFingerprint: string): Promise<Connection> {
    const configKey = mcpConfigKey(server);
    const existing = this.#entries.get(server.id);
    if (existing && existing.configKey === configKey) {
      if (existing.fingerprint !== expectedFingerprint) return this.#reconnect(server, expectedFingerprint);
      existing.lastUsedAt = this.#clock.now();
      return Promise.resolve(existing);
    }
    return this.#reconnect(server, expectedFingerprint);
  }

  async #reconnect(server: McpRuntimeServer, expectedFingerprint: string): Promise<Connection> {
    const generation = this.#generation;
    const epoch = this.#epoch(server.id);
    // Followers join the single-flight promise and share its outcome. A failed leader must reject
    // every waiter with the same error instead of each waiter starting a serial retry of its own.
    for (;;) {
      const pending = this.#connecting.get(server.id);
      if (!pending) break;
      const entry = await pending;
      this.#assertCurrent(server.id, generation, epoch);
      if (entry.configKey === mcpConfigKey(server) && entry.fingerprint === expectedFingerprint) return entry;
    }
    this.#assertCurrent(server.id, generation, epoch);
    const promise = (async () => {
      const opened = await this.#open(server);
      // A close/closeAll may have landed while the child was starting; never resurrect it.
      if (this.#generation !== generation || this.#epoch(server.id) !== epoch) {
        await opened.client.close().catch(() => {});
        throw new UserError('MCP 连接已关闭，请重试。', 503);
      }
      const connection: Connection = { ...opened, lastUsedAt: this.#clock.now() };
      if (connection.fingerprint !== expectedFingerprint) {
        // Rug Pull guard: close before the caller can ever reach `callTool`.
        await connection.client.close().catch(() => {});
        throw new McpDriftError(connection.fingerprint);
      }
      const existing = this.#entries.get(server.id);
      this.#entries.delete(server.id);
      if (existing) await existing.client.close().catch(() => {});
      this.#entries.set(server.id, connection);
      return connection;
    })().finally(() => { this.#connecting.delete(server.id); });
    this.#connecting.set(server.id, promise);
    return promise;
  }

  #epoch(serverId: string): number {
    return this.#epochs.get(serverId) ?? 0;
  }

  #bumpEpoch(serverId: string): void {
    this.#epochs.set(serverId, this.#epoch(serverId) + 1);
  }

  #assertCurrent(serverId: string, generation: number, epoch: number): void {
    if (this.#generation !== generation || this.#epoch(serverId) !== epoch) {
      throw new UserError('MCP 连接已关闭，请重试。', 503);
    }
  }

  async #open(server: McpRuntimeServer): Promise<Omit<Connection, 'lastUsedAt'>> {
    const discovered = await this.#discover(server);
    const fingerprint = mcpFingerprint({ transport: server.transport, tools: discovered.tools });
    return {
      serverId: server.id,
      client: discovered.client,
      configKey: mcpConfigKey(server),
      fingerprint,
      tools: discovered.tools,
      pid: discovered.pid,
    };
  }

  async #discover(server: McpRuntimeServer): Promise<{ client: Client; tools: McpToolDefinition[]; pid: number | null }> {
    const timeout = AbortSignal.timeout(CONNECT_TIMEOUT_MS);
    if (server.transport.transport === 'stdio') {
      const transport = server.transport;
      const attempt = await this.#attempt(server, () => new StdioClientTransport({
        command: transport.command,
        args: transport.args,
        ...(transport.cwd ? { cwd: transport.cwd } : {}),
        env: mcpStdioEnvironment(transport.env),
        stderr: 'ignore',
      }), timeout);
      return attempt;
    }
    const url = new URL(server.transport.url);
    const headers = server.transport.headers;
    const hasHeaders = Object.keys(headers).length > 0;
    try {
      return await this.#attempt(server, () => new StreamableHTTPClientTransport(url, {
        ...(hasHeaders ? { requestInit: { headers } } : {}),
      }), timeout);
    } catch (error) {
      // Older servers only speak the legacy SSE endpoint; keep a single retry, never a loop.
      this.#logger?.warn('mcp.connect.streamable_failed', {
        serverId: server.id, errorName: error instanceof Error ? error.name : typeof error,
      });
      return this.#attempt(server, () => new SSEClientTransport(url, {
        ...(hasHeaders ? { requestInit: { headers } } : {}),
      }), timeout);
    }
  }

  async #attempt(
    server: McpRuntimeServer,
    createTransport: () => StdioClientTransport | StreamableHTTPClientTransport | SSEClientTransport,
    timeout: AbortSignal,
  ): Promise<{ client: Client; tools: McpToolDefinition[]; pid: number | null }> {
    const client = new Client({ name: 'WALLA', version: '0.1.0' });
    const transport = createTransport();
    try {
      await client.connect(transport, { signal: timeout });
      const listed = await client.listTools(undefined, { signal: timeout });
      return {
        client,
        tools: normalizeTools(listed.tools),
        pid: transport instanceof StdioClientTransport ? transport.pid : null,
      };
    } catch (error) {
      await client.close().catch(() => {});
      throw new UserError(`MCP Server「${server.name}」连接失败：${this.#safeMessage(server, error)}`, 502);
    }
  }

  #safeMessage(server: McpRuntimeServer, error: unknown): string {
    let message = error instanceof Error ? error.message : String(error);
    const secrets = server.transport.transport === 'stdio'
      ? Object.values(server.transport.env) : Object.values(server.transport.headers);
    for (const secret of secrets) {
      if (secret.length >= 4) message = message.split(secret).join('***');
    }
    return message.replace(/\s+/g, ' ').slice(0, 300);
  }
}
