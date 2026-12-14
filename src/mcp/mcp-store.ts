import { randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, rm, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import {
  MAX_ACTIVE_MCP_TOOLS,
  mcpProxyToolName,
  mcpServerSlug,
  mcpServerStatusSchema,
  mcpToolDefinitionSchema,
  mcpUpsertInputSchema,
  normalizeMcpHttpUrl,
  type McpRuntimeServer,
  type McpSafeStorage,
  type McpServerStatus,
  type McpServerView,
  type McpSnapshot,
  type McpToolDefinition,
  type McpUpsertInput,
} from './mcp-contract.ts';
import type { AgentMcpTool } from '../core/agent-contract.ts';
import { mcpFingerprint } from './mcp-fingerprint.ts';

const storedSecretBlockSchema = z.object({
  keys: z.array(z.string().min(1).max(100)).max(32),
  mode: z.enum(['safe_storage', 'file']),
  cipher: z.string().max(40000).optional(),
}).strict();

const storedTransportSchema = z.discriminatedUnion('transport', [
  z.object({
    transport: z.literal('stdio'), command: z.string().min(1).max(500),
    args: z.array(z.string().max(1000)).max(64), cwd: z.string().max(1000).nullable(),
  }).strict(),
  z.object({ transport: z.literal('http'), url: z.string().min(1).max(2048) }).strict(),
]);

const storedServerSchema = z.object({
  id: z.uuid(),
  name: z.string().min(1).max(80),
  slug: z.string().regex(/^[a-z0-9_]{1,40}$/),
  enabled: z.boolean(),
  status: mcpServerStatusSchema,
  error: z.string().max(1000).nullable(),
  transport: storedTransportSchema,
  env: storedSecretBlockSchema,
  headers: storedSecretBlockSchema,
  disabledTools: z.array(z.string().min(1).max(200)).max(200),
  trustedTools: z.array(mcpToolDefinitionSchema).max(200),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  trustedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
}).strict();
type StoredServer = z.infer<typeof storedServerSchema>;

const configFileSchema = z.object({ version: z.literal(1), servers: z.array(storedServerSchema).max(64) }).strict();
const credentialMapSchema = z.record(z.string(), z.object({
  env: z.record(z.string().max(100), z.string().max(8000)),
  headers: z.record(z.string().max(100), z.string().max(8000)),
}).strict());
const credentialFileSchema = z.object({ version: z.literal(1), servers: credentialMapSchema }).strict();

type Secrets = { env: Record<string, string>; headers: Record<string, string> };

function emptySecrets(): Secrets {
  return { env: {}, headers: {} };
}

function sortRecord(value: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(value).sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0)));
}

function cloneTools(tools: McpToolDefinition[]): McpToolDefinition[] {
  return tools.map(tool => ({
    name: tool.name,
    ...(tool.description === undefined ? {} : { description: tool.description }),
    inputSchema: tool.inputSchema,
    ...(tool.annotations === undefined ? {} : { annotations: { ...tool.annotations } }),
  }));
}

/**
 * Durable store of MCP Server definitions, trust state and cached tool lists.
 * Secrets are encrypted with host `safeStorage` when available; otherwise they live in a
 * separate `0o600` credential block so the main config never carries plaintext.
 */
export class McpConfigStore {
  readonly #file: string;
  readonly #credentialFile: string;
  readonly #safeStorage: McpSafeStorage;
  #servers: StoredServer[] = [];
  #secrets = new Map<string, Secrets>();
  #state: 'unloaded' | 'ready' | 'error' = 'unloaded';
  #loadError: string | null = null;
  #writes: Promise<unknown> = Promise.resolve();

  constructor(dataDirectory: string, safeStorage: McpSafeStorage) {
    this.#file = join(dataDirectory, 'mcp-servers.json');
    // Fallback plaintext credentials live under `data/pi/`: that root is already hard-blocked
    // for local file tools, commands and stdio sandboxes (PathBoundaryGuard / Seatbelt).
    this.#credentialFile = join(dataDirectory, 'pi', 'mcp-credentials.json');
    this.#safeStorage = safeStorage;
  }

  get configFile(): string { return this.#file; }

  /** Corrupt files are preserved untouched; the explicit error reaches the settings page. */
  async load(): Promise<void> {
    let raw: string;
    try {
      raw = await readFile(this.#file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.#servers = [];
        this.#secrets = new Map();
        this.#state = 'ready';
        this.#loadError = null;
        return;
      }
      this.#fail('MCP Server 配置读取失败，原文件已保留。');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw!);
    } catch {
      this.#fail('MCP Server 配置文件不是合法 JSON，原文件已保留。');
    }
    const config = configFileSchema.safeParse(parsed);
    if (!config.success) this.#fail('MCP Server 配置文件结构无效，原文件已保留。');
    const credentials = await this.#readCredentials();
    const secrets = new Map<string, Secrets>();
    for (const server of config.data!.servers) {
      secrets.set(server.id, await this.#decryptSecrets(server, credentials).catch(() => {
        this.#fail('MCP Server 凭据解密失败，配置文件已保留。');
        throw new Error('unreachable');
      }));
    }
    this.#servers = config.data!.servers;
    this.#secrets = secrets;
    this.#state = 'ready';
    this.#loadError = null;
  }

  #fail(message: string): never {
    this.#state = 'error';
    this.#loadError = message;
    this.#servers = [];
    this.#secrets = new Map();
    throw new UserError(message, 500);
  }

  #assertReady() {
    if (this.#state === 'ready') return;
    throw new UserError(this.#loadError ?? 'MCP Server 配置尚未加载。', 500);
  }

  /** Decrypted definitions for the connection pool; never serialized to the renderer. */
  runtimeServers(): McpRuntimeServer[] {
    if (this.#state !== 'ready') return [];
    return this.#servers.map(server => this.#runtime(server));
  }

  runtimeServer(serverId: string): McpRuntimeServer {
    this.#assertReady();
    const server = this.#servers.find(item => item.id === serverId);
    if (!server) throw new UserError('找不到该 MCP Server。', 404);
    return this.#runtime(server);
  }

  #runtime(server: StoredServer): McpRuntimeServer {
    const secrets = this.#secrets.get(server.id) ?? emptySecrets();
    return {
      id: server.id,
      name: server.name,
      slug: server.slug,
      enabled: server.enabled,
      status: server.status,
      transport: server.transport.transport === 'stdio'
        ? {
          transport: 'stdio', command: server.transport.command, args: [...server.transport.args],
          cwd: server.transport.cwd, env: { ...secrets.env },
        }
        : { transport: 'http', url: server.transport.url, headers: { ...secrets.headers } },
      trustedTools: cloneTools(server.trustedTools),
      disabledTools: [...server.disabledTools],
      fingerprint: server.fingerprint,
    };
  }

  /** Redacted renderer snapshot: key names and status only, never a plaintext credential. */
  snapshot(): McpSnapshot {
    const ready = this.#state === 'ready';
    let activeTools = 0;
    const servers: McpServerView[] = (ready ? this.#servers : []).map(server => {
      const trusted = server.status === 'trusted' && server.enabled;
      const tools = trusted ? server.trustedTools.map(tool => ({
        name: tool.name,
        description: tool.description ?? '',
        readOnly: tool.annotations?.readOnlyHint === true,
        destructive: tool.annotations?.destructiveHint === true,
        enabled: !server.disabledTools.includes(tool.name),
      })) : [];
      const count = tools.filter(tool => tool.enabled).length;
      activeTools += count;
      return {
        id: server.id,
        name: server.name,
        slug: server.slug,
        transport: server.transport.transport === 'stdio'
          ? { transport: 'stdio', command: server.transport.command, args: [...server.transport.args], cwd: server.transport.cwd }
          : { transport: 'http', url: server.transport.url },
        envKeys: server.env.keys.map(key => ({ key, hasValue: true })),
        headerKeys: server.headers.keys.map(key => ({ key, hasValue: true })),
        enabled: server.enabled,
        status: (server.status === 'trusted' && !server.enabled ? 'disabled' : server.status) as McpServerStatus,
        connected: false,
        error: server.error,
        fingerprint: server.fingerprint,
        trustedAt: server.trustedAt,
        tools,
      };
    });
    return {
      servers,
      activeTools,
      maxActiveTools: MAX_ACTIVE_MCP_TOOLS,
      limitReached: activeTools >= MAX_ACTIVE_MCP_TOOLS,
      configError: this.#loadError,
    };
  }

  /**
   * Zero-cold-start tool list: cached trusted tools only, capped globally so a noisy server can
   * never push the model past `MAX_ACTIVE_MCP_TOOLS`.
   */
  trustedTools(): AgentMcpTool[] {
    if (this.#state !== 'ready') return [];
    const tools: AgentMcpTool[] = [];
    for (const server of this.#servers) {
      if (!server.enabled || server.status !== 'trusted') continue;
      for (const tool of server.trustedTools) {
        if (server.disabledTools.includes(tool.name)) continue;
        if (tools.length >= MAX_ACTIVE_MCP_TOOLS) return tools;
        const source = tool.description?.trim() ? `：${tool.description.trim().slice(0, 1200)}` : '';
        tools.push({
          name: mcpProxyToolName(server.slug, tool.name),
          description: `MCP Server「${server.name}」工具 ${tool.name}${source}`.slice(0, 4000),
          parameters: tool.inputSchema,
        });
      }
    }
    return tools;
  }

  /** Resolves a proxy tool call back to its server + cached definition (host-owned identity). */
  resolveProxyTool(proxyName: string): { server: McpRuntimeServer; tool: McpToolDefinition } | null {
    if (this.#state !== 'ready') return null;
    for (const server of this.#servers) {
      if (!server.enabled || server.status !== 'trusted') continue;
      for (const tool of server.trustedTools) {
        if (server.disabledTools.includes(tool.name)) continue;
        if (mcpProxyToolName(server.slug, tool.name) === proxyName) {
          return { server: this.#runtime(server), tool: cloneTools([tool])[0]! };
        }
      }
    }
    return null;
  }

  upsert(input: McpUpsertInput): Promise<McpServerView> {
    return this.#serialize(async () => {
      this.#assertReady();
      const transport = input.transport.transport === 'stdio'
        ? {
          transport: 'stdio' as const, command: input.transport.command,
          args: [...(input.transport.args ?? [])],
          cwd: input.transport.cwd ?? null,
        }
        : { transport: 'http' as const, url: normalizeMcpHttpUrl(input.transport.url) };
      const existing = input.serverId ? this.#servers.find(server => server.id === input.serverId) : undefined;
      if (input.serverId && !existing) throw new UserError('找不到该 MCP Server。', 404);
      const id = existing?.id ?? randomUUID();
      const now = new Date().toISOString();
      const currentSecrets = this.#secrets.get(id) ?? emptySecrets();
      const nextSecrets: Secrets = {
        env: input.env === undefined ? currentSecrets.env : sortRecord(input.env),
        headers: input.headers === undefined ? currentSecrets.headers : sortRecord(input.headers),
      };
      if (transport.transport === 'stdio') nextSecrets.headers = {};
      else nextSecrets.env = {};
      const changed = !existing || existing.name !== input.name || JSON.stringify({
        transport: existing.transport, env: currentSecrets.env, headers: currentSecrets.headers,
      }) !== JSON.stringify({ transport: storedTransportFor(transport), env: nextSecrets.env, headers: nextSecrets.headers });
      const next: StoredServer = {
        id,
        name: input.name,
        slug: existing?.slug ?? this.#uniqueSlug(input.name, existing?.id),
        enabled: existing?.enabled ?? false,
        // Any configuration change invalidates the cached trust fingerprint and tool list.
        status: existing ? (changed ? (existing.status === 'trusted' ? 'retrust_required' : existing.status) : existing.status) : 'unverified',
        error: existing?.error ?? null,
        transport: storedTransportFor(transport),
        env: secretBlockFor(nextSecrets.env),
        headers: secretBlockFor(nextSecrets.headers),
        disabledTools: existing?.disabledTools ?? [],
        trustedTools: changed ? [] : (existing?.trustedTools ?? []),
        fingerprint: changed ? null : (existing?.fingerprint ?? null),
        trustedAt: changed ? null : (existing?.trustedAt ?? null),
        createdAt: existing?.createdAt ?? now,
        updatedAt: now,
      };
      this.#secrets.set(id, nextSecrets);
      this.#servers = existing ? this.#servers.map(server => server.id === id ? next : server) : [...this.#servers, next];
      await this.#persist();
      return this.snapshot().servers.find(server => server.id === id)!;
    });
  }

  /** Standard `{ "mcpServers": { … } }` snippet import; every server starts `unverified`. */
  importJson(text: string): Promise<string[]> {
    return this.#serialize(async () => {
      this.#assertReady();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        throw new UserError('无法解析 mcpServers JSON，请检查格式。', 400);
      }
      const entries = mcpServersEntries(parsed);
      const ids: string[] = [];
      const errors: string[] = [];
      for (const [name, value] of entries) {
        try {
          const parsedInput = mcpUpsertInputSchema.parse({
            name, transport: importTransport(value),
            ...(value.env === undefined ? {} : { env: importSecrets(value).env }),
            ...(value.headers === undefined ? {} : { headers: importSecrets(value).headers }),
          });
          const id = randomUUID();
          const now = new Date().toISOString();
          const nextSecrets = parsedInput.transport.transport === 'stdio'
            ? { env: sortRecord(parsedInput.env ?? {}), headers: {} }
            : { env: {}, headers: sortRecord(parsedInput.headers ?? {}) };
          this.#servers.push({
            id, name: name.trim().slice(0, 80), slug: this.#uniqueSlug(name), enabled: false,
            status: 'unverified', error: null, transport: storedTransportFor(parsedInput.transport),
            env: secretBlockFor(nextSecrets.env), headers: secretBlockFor(nextSecrets.headers),
            disabledTools: [], trustedTools: [], fingerprint: null, trustedAt: null,
            createdAt: now, updatedAt: now,
          });
          this.#secrets.set(id, nextSecrets);
          ids.push(id);
        } catch (error) {
          errors.push(`${name}（${error instanceof Error ? error.message : '配置无效'}）`);
        }
      }
      if (errors.length) {
        // Nothing is imported when the snippet contains an invalid entry: no partial trust surface.
        for (const id of ids) {
          this.#servers = this.#servers.filter(server => server.id !== id);
          this.#secrets.delete(id);
        }
        throw new UserError(`无法导入以下 MCP Server：${errors.join('；')}`, 400);
      }
      if (!ids.length) throw new UserError('mcpServers JSON 中没有可导入的服务。', 400);
      await this.#persist();
      return ids;
    });
  }

  delete(serverId: string): Promise<void> {
    return this.#serialize(async () => {
      this.#assertReady();
      if (!this.#servers.some(server => server.id === serverId)) throw new UserError('找不到该 MCP Server。', 404);
      this.#servers = this.#servers.filter(server => server.id !== serverId);
      this.#secrets.delete(serverId);
      await this.#persist();
    });
  }

  setEnabled(serverId: string, enabled: boolean): Promise<void> {
    return this.#serialize(async () => {
      this.#assertReady();
      const server = this.#require(serverId);
      if (enabled) {
        if (server.status !== 'trusted') {
          throw new UserError('请先测试连接并信任该 MCP Server，再启用。', 409);
        }
        const others = this.#servers
          .filter(item => item.id !== serverId)
          .reduce((count, item) => count + this.#activeToolCountFor(item), 0);
        const incoming = server.trustedTools.filter(tool => !server.disabledTools.includes(tool.name)).length;
        if (others + incoming > MAX_ACTIVE_MCP_TOOLS) {
          throw new UserError(`活跃 MCP 工具最多 ${MAX_ACTIVE_MCP_TOOLS} 个，请先关闭多余的服务或工具。`, 409);
        }
      }
      server.enabled = enabled;
      server.updatedAt = new Date().toISOString();
      await this.#persist();
    });
  }

  setToolEnabled(serverId: string, toolName: string, enabled: boolean): Promise<void> {
    return this.#serialize(async () => {
      this.#assertReady();
      const server = this.#require(serverId);
      if (!server.trustedTools.some(tool => tool.name === toolName)) throw new UserError('该工具不在已信任清单中。', 404);
      const disabled = new Set(server.disabledTools);
      if (enabled) {
        if (disabled.has(toolName)) {
          const prospective = this.#servers.reduce((count, item) => count + (item.id === serverId
            ? item.trustedTools.filter(tool => tool.name === toolName || !disabled.has(tool.name)).length
            : this.#activeToolCountFor(item)), 0);
          if (prospective > MAX_ACTIVE_MCP_TOOLS) throw new UserError(`活跃 MCP 工具最多 ${MAX_ACTIVE_MCP_TOOLS} 个，请先关闭多余的服务或工具。`, 409);
          disabled.delete(toolName);
        }
      } else {
        disabled.add(toolName);
      }
      server.disabledTools = [...disabled];
      server.updatedAt = new Date().toISOString();
      await this.#persist();
    });
  }

  /** Caches the live tool list + fingerprint after the user explicitly trusts this server. */
  trust(serverId: string, fingerprint: string, tools: McpToolDefinition[]): Promise<void> {
    return this.#serialize(async () => {
      this.#assertReady();
      const server = this.#require(serverId);
      const incoming = tools.filter(tool => !server.disabledTools.includes(tool.name)).length;
      const others = this.#servers
        .filter(item => item.id !== serverId)
        .reduce((count, item) => count + this.#activeToolCountFor(item), 0);
      if (others + incoming > MAX_ACTIVE_MCP_TOOLS) {
        throw new UserError(`活跃 MCP 工具最多 ${MAX_ACTIVE_MCP_TOOLS} 个，请先关闭多余的服务或工具。`, 409);
      }
      server.trustedTools = cloneTools(tools);
      server.fingerprint = fingerprint;
      server.status = 'trusted';
      server.error = null;
      server.trustedAt = new Date().toISOString();
      server.updatedAt = server.trustedAt;
      await this.#persist();
    });
  }

  /** Live drift between cached and discovered tools: block the server until the user re-trusts. */
  markRetrust(serverId: string): Promise<void> {
    return this.#serialize(async () => {
      this.#assertReady();
      const server = this.#require(serverId);
      server.status = 'retrust_required';
      server.fingerprint = null;
      server.trustedTools = [];
      server.trustedAt = null;
      server.error = null;
      server.updatedAt = new Date().toISOString();
      await this.#persist();
    });
  }

  markError(serverId: string, message: string): Promise<void> {
    return this.#serialize(async () => {
      if (this.#state !== 'ready') return;
      const server = this.#servers.find(item => item.id === serverId);
      if (!server) return;
      server.status = 'error';
      server.error = message.slice(0, 1000);
      server.updatedAt = new Date().toISOString();
      await this.#persist();
    });
  }

  #require(serverId: string): StoredServer {
    const server = this.#servers.find(item => item.id === serverId);
    if (!server) throw new UserError('找不到该 MCP Server。', 404);
    return server;
  }

  #activeToolCountFor(server: StoredServer): number {
    if (!server.enabled || server.status !== 'trusted') return 0;
    return server.trustedTools.filter(tool => !server.disabledTools.includes(tool.name)).length;
  }

  #uniqueSlug(name: string, exceptId?: string): string {
    const base = mcpServerSlug(name);
    const used = new Set(this.#servers.filter(server => server.id !== exceptId).map(server => server.slug));
    if (!used.has(base)) return base;
    for (let index = 2; index < 100; index++) {
      const candidate = `${base.slice(0, 37)}_${index}`;
      if (!used.has(candidate)) return candidate;
    }
    throw new UserError('MCP Server 名称重复过多，请换一个名称。', 409);
  }

  /** Serializes read-modify-write so concurrent IPC mutations cannot clobber each other. */
  #serialize<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.#writes.catch(() => {}).then(async () => {
      // Persist can fail after the in-memory store has been mutated (and after secrets/blocks are
      // rewritten). Roll the whole mutation back so a failed write never leaves a phantom server.
      const servers = structuredClone(this.#servers);
      const secrets = new Map([...this.#secrets].map(([id, value]) => [id, {
        env: { ...value.env }, headers: { ...value.headers },
      }]));
      try {
        return await operation();
      } catch (error) {
        this.#servers = servers;
        this.#secrets = secrets;
        throw error;
      }
    });
    this.#writes = next;
    return next;
  }

  async #readCredentials(): Promise<Map<string, Secrets>> {
    let raw: string;
    try {
      raw = await readFile(this.#credentialFile, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return new Map();
      this.#fail('MCP Server 凭据文件读取失败，原文件已保留。');
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw!);
    } catch {
      this.#fail('MCP Server 凭据文件不是合法 JSON，原文件已保留。');
    }
    const file = credentialFileSchema.safeParse(parsed);
    if (!file.success) this.#fail('MCP Server 凭据文件结构无效，原文件已保留。');
    return new Map(Object.entries(file.data!.servers).map(([id, value]) => [id, {
      env: { ...value.env }, headers: { ...value.headers },
    }]));
  }

  async #decryptSecrets(server: StoredServer, credentials: Map<string, Secrets>): Promise<Secrets> {
    const secrets = emptySecrets();
    for (const kind of ['env', 'headers'] as const) {
      const block = server[kind];
      if (!block.keys.length) continue;
      if (block.mode === 'file') {
        const stored = credentials.get(server.id)?.[kind] ?? {};
        for (const key of block.keys) secrets[kind][key] = stored[key] ?? '';
        continue;
      }
      if (!block.cipher || !this.#safeStorage.isEncryptionAvailable()) {
        throw new Error('encrypted credentials unavailable');
      }
      const parsed = z.record(z.string().max(100), z.string().max(8000))
        .parse(JSON.parse(this.#safeStorage.decryptString(Buffer.from(block.cipher, 'base64'))));
      for (const key of block.keys) secrets[kind][key] = parsed[key] ?? '';
    }
    return secrets;
  }

  #encryptionAvailable(): boolean {
    try { return this.#safeStorage.isEncryptionAvailable(); } catch { return false; }
  }

  async #persist(): Promise<void> {
    const encrypt = this.#encryptionAvailable();
    const credentials: Record<string, Secrets> = {};
    for (const server of this.#servers) {
      const secrets = this.#secrets.get(server.id) ?? emptySecrets();
      const observable = sortRecord(Object.fromEntries(
        Object.entries(secrets.env).filter(([key]) => server.env.keys.includes(key)),
      ));
      const headers = sortRecord(Object.fromEntries(
        Object.entries(secrets.headers).filter(([key]) => server.headers.keys.includes(key)),
      ));
      if (encrypt) {
        server.env.cipher = Object.keys(observable).length
          ? this.#safeStorage.encryptString(JSON.stringify(observable)).toString('base64') : undefined;
        server.env.mode = 'safe_storage';
        server.headers.cipher = Object.keys(headers).length
          ? this.#safeStorage.encryptString(JSON.stringify(headers)).toString('base64') : undefined;
        server.headers.mode = 'safe_storage';
      } else {
        server.env.mode = 'file';
        server.headers.mode = 'file';
        delete server.env.cipher;
        delete server.headers.cipher;
        if (Object.keys(observable).length || Object.keys(headers).length) {
          credentials[server.id] = { env: observable, headers };
        }
      }
    }
    await this.#writeAtomic(this.#file, `${JSON.stringify({ version: 1, servers: this.#servers }, null, 2)}\n`);
    if (encrypt) {
      // A stale plaintext credential block would undermine the encrypted write.
      await rm(this.#credentialFile, { force: true }).catch(() => {});
      return;
    }
    await this.#writeAtomic(this.#credentialFile, `${JSON.stringify({ version: 1, servers: credentials }, null, 2)}\n`);
  }

  async #writeAtomic(file: string, content: string) {
    await mkdir(dirname(file), { recursive: true, mode: 0o700 });
    const temporary = `${file}.${randomUUID()}.tmp`;
    await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
    try {
      await rename(temporary, file);
    } catch (renameError) {
      await unlink(temporary).catch(() => {});
      throw renameError;
    }
  }
}

function secretBlockFor(values: Record<string, string>): StoredServer['env'] {
  const keys = Object.keys(values).sort();
  return { keys, mode: 'safe_storage' };
}

function storedTransportFor(transport: StoredTransportInput): StoredServer['transport'] {
  return transport.transport === 'stdio'
    ? {
      transport: 'stdio', command: transport.command, args: [...(transport.args ?? [])],
      cwd: transport.cwd ?? null,
    }
    : { transport: 'http', url: transport.url };
}

type StoredTransportInput =
  | { transport: 'stdio'; command: string; args?: string[]; cwd?: string | null }
  | { transport: 'http'; url: string };

function importTransport(value: Record<string, unknown>): McpUpsertInput['transport'] {
  if (typeof value.url === 'string') return { transport: 'http', url: value.url };
  if (typeof value.command !== 'string' || !value.command.trim()) {
    throw new UserError('缺少 command 或 url。', 400);
  }
  const args = value.args === undefined ? [] : z.array(z.string().max(1000)).max(64).parse(value.args);
  const cwd = typeof value.cwd === 'string' && value.cwd ? value.cwd : undefined;
  return { transport: 'stdio', command: value.command, args, ...(cwd ? { cwd } : {}) };
}

function importSecrets(value: Record<string, unknown>): Secrets {
  const record = (input: unknown) => input === undefined ? {}
    : z.record(z.string().max(100), z.string().max(8000)).parse(input);
  return { env: record(value.env), headers: record(value.headers) };
}

function mcpServersEntries(parsed: unknown): Array<[string, Record<string, unknown>]> {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new UserError('mcpServers JSON 需要是一个对象。', 400);
  }
  const container = (parsed as { mcpServers?: unknown }).mcpServers ?? parsed;
  if (!container || typeof container !== 'object' || Array.isArray(container)) {
    throw new UserError('mcpServers JSON 需要包含 mcpServers 对象。', 400);
  }
  const entries: Array<[string, Record<string, unknown>]> = [];
  for (const [name, value] of Object.entries(container as Record<string, unknown>)) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new UserError(`MCP Server「${name}」的配置必须是对象。`, 400);
    }
    entries.push([name, value as Record<string, unknown>]);
  }
  if (!entries.length) throw new UserError('mcpServers JSON 中没有可导入的服务。', 400);
  return entries;
}

// Fingerprint helper is part of the store's trust contract; re-exported for callers that cache.
export { mcpFingerprint };
