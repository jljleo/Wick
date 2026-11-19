import { randomUUID } from 'node:crypto';
import { z } from 'zod';

const endpointSchema = z.string().trim().min(1).max(2048);
const versionSchema = z.object({
  Browser: z.string().max(200),
  'Protocol-Version': z.string().max(20),
  webSocketDebuggerUrl: z.string().max(4096),
}).passthrough();
const targetSchema = z.object({
  id: z.string().min(1).max(128),
  type: z.string().max(64),
  title: z.string().max(4096).default(''),
  url: z.string().max(8192).default(''),
}).passthrough();
const targetListSchema = z.array(targetSchema).max(2000).refine(
  targets => new Set(targets.map(target => target.id)).size === targets.length,
  'Expected unique CDP target IDs',
);
const protocolSchema = z.object({
  domains: z.array(z.object({
    domain: z.string(),
    commands: z.array(z.object({
      name: z.string(),
      parameters: z.array(z.object({ name: z.string() }).passthrough()).optional(),
    }).passthrough()).default([]),
  }).passthrough()),
}).passthrough();

export type ChromeCdpErrorCode =
  | 'invalid_endpoint'
  | 'chrome_unavailable'
  | 'access_denied'
  | 'identity_mismatch'
  | 'capability_mismatch'
  | 'not_connected'
  | 'command_timeout'
  | 'command_rejected'
  | 'connection_lost'
  | 'protocol_error';

export class ChromeCdpError extends Error {
  readonly code: ChromeCdpErrorCode;
  constructor(code: ChromeCdpErrorCode, options?: ErrorOptions) {
    super(code, options);
    this.name = 'ChromeCdpError';
    this.code = code;
  }
}

export type ChromeTarget = {
  targetRef: string;
  type: 'page';
  title: string;
  url: string;
};

export const CHROME_CDP_CAPABILITIES = Object.freeze({
  targetList: true,
  backgroundCreate: true,
  pageContent: false,
  screenshot: false,
  pageControl: false,
  activation: false,
} as const);

export type ChromeAdapterCapabilities = typeof CHROME_CDP_CAPABILITIES;

export type ChromeCreateResult =
  | { outcome: 'known'; targetRef: string }
  | { outcome: 'not_sent' | 'rejected' | 'unknown'; code: string };

export type CdpSocket = {
  send(data: string): void;
  close(): void;
  addEventListener(type: 'message', listener: (event: { data: unknown }) => void): void;
  addEventListener(type: 'close' | 'error', listener: () => void): void;
};

type FetchLike = (
  input: string | URL | Request,
  init?: { signal?: AbortSignal; redirect?: 'error' },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export type ChromeCdpAdapter = {
  readonly connectionRef: string;
  readonly browser: string;
  readonly protocolVersion: '1.3';
  readonly capabilities: ChromeAdapterCapabilities;
  listTargets(): Promise<ChromeTarget[]>;
  createBackgroundTarget(): Promise<ChromeCreateResult>;
  onConnectionLost?(listener: () => void): () => void;
  disconnect(): Promise<void>;
};

export type ChromeCdpConnectInput = {
  endpoint: unknown;
  fetch?: FetchLike;
  openSocket?: (url: string) => Promise<CdpSocket>;
  requestTimeoutMs?: number;
  commandTimeoutMs?: number;
  signal?: AbortSignal;
};

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]']);

export function parseChromeEndpoint(raw: unknown): string {
  let value: string;
  try { value = endpointSchema.parse(raw); }
  catch { throw new ChromeCdpError('invalid_endpoint'); }
  let url: URL;
  try { url = new URL(value); }
  catch { throw new ChromeCdpError('invalid_endpoint'); }
  if (url.protocol !== 'http:' || url.username || url.password || url.search || url.hash
    || (url.pathname !== '/' && url.pathname !== '') || !url.port || !LOOPBACK_HOSTS.has(url.hostname)) {
    throw new ChromeCdpError('invalid_endpoint');
  }
  return url.origin;
}

function socketUrlMatches(raw: string, endpoint: string) {
  let socket: URL;
  const http = new URL(endpoint);
  try { socket = new URL(raw); }
  catch { return false; }
  return socket.protocol === 'ws:' && socket.host === http.host
    && !socket.username && !socket.password && !socket.search && !socket.hash
    && /^\/devtools\/browser\/[A-Za-z0-9._-]+$/.test(socket.pathname);
}

function browserVersion(raw: string) {
  const match = /^Chrome\/(\d{1,4}(?:\.\d{1,6}){1,3})$/.exec(raw);
  if (!match) throw new ChromeCdpError('identity_mismatch');
  return match[0];
}

function cleanMetadata(value: string, max: number) {
  return value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, max);
}

function responseText(data: unknown): string | null {
  if (typeof data === 'string') return data;
  if (data instanceof ArrayBuffer) return new TextDecoder().decode(data);
  if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
  return null;
}

async function defaultOpenSocket(url: string): Promise<CdpSocket> {
  const socket = new WebSocket(url);
  await new Promise<void>((resolve, reject) => {
    socket.addEventListener('open', () => resolve(), { once: true });
    socket.addEventListener('error', () => reject(new ChromeCdpError('chrome_unavailable')), { once: true });
  });
  return socket;
}

function openSocketWithTimeout(
  openSocket: (url: string) => Promise<CdpSocket>,
  url: string,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<CdpSocket> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error?: ChromeCdpError, socket?: CdpSocket) => {
      if (settled) {
        if (socket) socket.close();
        return;
      }
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error);
      else if (socket) resolve(socket);
    };
    const abort = () => finish(new ChromeCdpError('chrome_unavailable'));
    const timer = setTimeout(() => finish(new ChromeCdpError('chrome_unavailable')), timeoutMs);
    if (signal?.aborted) return finish(new ChromeCdpError('chrome_unavailable'));
    signal?.addEventListener('abort', abort, { once: true });
    openSocket(url).then(socket => finish(undefined, socket), error => finish(
      error instanceof ChromeCdpError ? error : new ChromeCdpError('chrome_unavailable', { cause: error }),
    ));
  });
}

type Pending = {
  resolve: (value: unknown) => void;
  reject: (error: ChromeCdpError) => void;
  timer: ReturnType<typeof setTimeout>;
};
type ListedTarget = { metadata: ChromeTarget; creation: 'unclaimed' | 'claimed' | 'ambiguous' };

class ChromeCdpClient implements ChromeCdpAdapter {
  readonly connectionRef = randomUUID();
  readonly browser: string;
  readonly protocolVersion = '1.3' as const;
  readonly capabilities = CHROME_CDP_CAPABILITIES;
  readonly #endpoint: string;
  readonly #fetch: FetchLike;
  readonly #socket: CdpSocket;
  readonly #requestTimeoutMs: number;
  readonly #commandTimeoutMs: number;
  #targets = new Map<string, ListedTarget>();
  readonly #pending = new Map<number, Pending>();
  #sequence = 0;
  #listing: Promise<unknown> = Promise.resolve();
  #closed = false;
  #released = false;
  readonly #lostListeners = new Set<() => void>();

  constructor(input: {
    endpoint: string; browser: string; socket: CdpSocket; fetch: FetchLike;
    requestTimeoutMs: number; commandTimeoutMs: number; targets: z.infer<typeof targetListSchema>;
  }) {
    this.#endpoint = input.endpoint;
    this.browser = input.browser;
    this.#socket = input.socket;
    this.#fetch = input.fetch;
    this.#requestTimeoutMs = input.requestTimeoutMs;
    this.#commandTimeoutMs = input.commandTimeoutMs;
    this.#replaceTargets(input.targets);
    this.#socket.addEventListener('message', event => this.#message(event.data));
    this.#socket.addEventListener('close', () => this.#lost());
    this.#socket.addEventListener('error', () => this.#lost());
  }

  async #json(path: string, signal?: AbortSignal) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.#requestTimeoutMs);
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    try {
      if (signal?.aborted) throw new ChromeCdpError('chrome_unavailable');
      const response = await this.#fetch(new URL(path, `${this.#endpoint}/`), {
        signal: controller.signal,
        redirect: 'error',
      });
      if (!response.ok) {
        if (response.status === 401 || response.status === 403) throw new ChromeCdpError('access_denied');
        if (response.status === 404) throw new ChromeCdpError('capability_mismatch');
        throw new ChromeCdpError('chrome_unavailable');
      }
      try { return await response.json(); }
      catch (error) { throw new ChromeCdpError('protocol_error', { cause: error }); }
    } catch (error) {
      if (error instanceof ChromeCdpError) throw error;
      throw new ChromeCdpError('chrome_unavailable', { cause: error });
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
    }
  }

  listTargets(): Promise<ChromeTarget[]> {
    return this.#queueListing(async () => [...(await this.#refreshTargets()).values()]
      .filter(entry => entry.creation !== 'ambiguous')
      .map(entry => ({ ...entry.metadata })));
  }

  #queueListing<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.#listing.then(operation);
    this.#listing = next.then(() => undefined, () => undefined);
    return next;
  }

  async #refreshTargets() {
    if (this.#closed) throw new ChromeCdpError('not_connected');
    let raw: z.infer<typeof targetListSchema>;
    try { raw = targetListSchema.parse(await this.#json('json/list')); }
    catch (error) {
      if (error instanceof ChromeCdpError) throw error;
      throw new ChromeCdpError('protocol_error', { cause: error });
    }
    if (this.#closed) throw new ChromeCdpError('connection_lost');
    return this.#replaceTargets(raw);
  }

  #replaceTargets(raw: z.infer<typeof targetListSchema>) {
    const targets = new Map<string, ListedTarget>();
    for (const target of raw) {
      if (target.type !== 'page') continue;
      const existing = this.#targets.get(target.id);
      targets.set(target.id, {
        metadata: {
          targetRef: existing?.metadata.targetRef ?? randomUUID(),
          type: 'page',
          title: cleanMetadata(target.title, 4096),
          url: cleanMetadata(target.url, 8192),
        },
        creation: existing?.creation ?? 'unclaimed',
      });
    }
    this.#targets = targets;
    return targets;
  }

  async createBackgroundTarget(): Promise<ChromeCreateResult> {
    if (this.#closed) return { outcome: 'not_sent', code: 'not_connected' };
    const beforeSend = this.#targets;
    let result: unknown;
    try {
      result = await this.#command('Target.createTarget', { url: 'about:blank', background: true });
    } catch (error) {
      if (error instanceof ChromeCdpError) {
        if (error.code === 'not_connected') return { outcome: 'not_sent', code: error.code };
        if (error.code === 'command_rejected') return { outcome: 'rejected', code: error.code };
        return { outcome: 'unknown', code: error.code };
      }
      return { outcome: 'unknown', code: 'protocol_error' };
    }
    const targetId = z.object({ targetId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) })
      .passthrough().safeParse(result);
    if (!targetId.success) return { outcome: 'unknown', code: 'protocol_error' };
    const id = targetId.data.targetId;
    try {
      return await this.#queueListing<ChromeCreateResult>(async () => {
        const observed = (await this.#refreshTargets()).get(id);
        if (!observed) return { outcome: 'unknown', code: 'target_not_listed' };
        const { targetRef } = observed.metadata;
        if (beforeSend.get(id)?.metadata.targetRef === targetRef) observed.creation = 'ambiguous';
        if (observed.creation !== 'unclaimed') {
          return { outcome: 'unknown', code: 'target_identity_ambiguous' };
        }
        observed.creation = 'claimed';
        return { outcome: 'known', targetRef };
      });
    } catch (error) {
      if (error instanceof ChromeCdpError) return { outcome: 'unknown', code: error.code };
      return { outcome: 'unknown', code: 'protocol_error' };
    }
  }

  #command(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (this.#closed) return Promise.reject(new ChromeCdpError('not_connected'));
    const id = ++this.#sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new ChromeCdpError('command_timeout'));
      }, this.#commandTimeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      try {
        this.#socket.send(JSON.stringify({ id, method, params }));
      } catch (error) {
        clearTimeout(timer);
        this.#pending.delete(id);
        reject(new ChromeCdpError('connection_lost', { cause: error }));
      }
    });
  }

  #message(data: unknown) {
    const text = responseText(data);
    if (text === null) return;
    let message: unknown;
    try { message = JSON.parse(text); }
    catch { return; }
    const parsed = z.object({
      id: z.number().int().positive(),
      result: z.unknown().optional(),
      error: z.object({ code: z.number(), message: z.string().max(2000) }).passthrough().optional(),
    }).passthrough().safeParse(message);
    if (!parsed.success) return;
    const pending = this.#pending.get(parsed.data.id);
    if (!pending) return;
    this.#pending.delete(parsed.data.id);
    clearTimeout(pending.timer);
    if (parsed.data.error) pending.reject(new ChromeCdpError('command_rejected'));
    else pending.resolve(parsed.data.result);
  }

  #lost() {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#socket.close();
      this.#released = true;
    } catch { /* The transport is already gone. */ }
    for (const listener of this.#lostListeners) {
      try { listener(); } catch { /* Observation must not change loss handling. */ }
    }
    this.#lostListeners.clear();
    for (const [id, pending] of this.#pending) {
      this.#pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(new ChromeCdpError('connection_lost'));
    }
  }

  onConnectionLost(listener: () => void) {
    this.#lostListeners.add(listener);
    return () => { this.#lostListeners.delete(listener); };
  }

  async disconnect() {
    if (this.#released) return;
    this.#closed = true;
    for (const [id, pending] of this.#pending) {
      this.#pending.delete(id);
      clearTimeout(pending.timer);
      pending.reject(new ChromeCdpError('connection_lost'));
    }
    try {
      this.#socket.close();
      this.#released = true;
    } catch (error) {
      throw new ChromeCdpError('connection_lost', { cause: error });
    }
  }
}

export async function connectChromeCdp(input: ChromeCdpConnectInput): Promise<ChromeCdpAdapter> {
  const endpoint = parseChromeEndpoint(input.endpoint);
  const fetchImpl = input.fetch ?? globalThis.fetch;
  const openSocket = input.openSocket ?? defaultOpenSocket;
  const requestTimeoutMs = input.requestTimeoutMs ?? 5000;
  const commandTimeoutMs = input.commandTimeoutMs ?? 5000;
  const controller = new AbortController();
  const abort = () => controller.abort();
  input.signal?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(), requestTimeoutMs);
  try {
    if (input.signal?.aborted) throw new ChromeCdpError('chrome_unavailable');
    const versionResponse = await fetchImpl(new URL('json/version', `${endpoint}/`), {
      signal: controller.signal,
      redirect: 'error',
    });
    if (!versionResponse.ok) {
      if (versionResponse.status === 401 || versionResponse.status === 403) throw new ChromeCdpError('access_denied');
      throw new ChromeCdpError(versionResponse.status === 404 ? 'capability_mismatch' : 'chrome_unavailable');
    }
    const version = versionSchema.safeParse(await versionResponse.json().catch(() => null));
    if (!version.success) throw new ChromeCdpError('protocol_error');
    const browser = browserVersion(version.data.Browser);
    if (version.data['Protocol-Version'] !== '1.3') throw new ChromeCdpError('capability_mismatch');
    if (!socketUrlMatches(version.data.webSocketDebuggerUrl, endpoint)) throw new ChromeCdpError('identity_mismatch');
    const listed = await fetchImpl(new URL('json/list', `${endpoint}/`), {
      signal: controller.signal,
      redirect: 'error',
    });
    if (!listed.ok) {
      if (listed.status === 401 || listed.status === 403) throw new ChromeCdpError('access_denied');
      throw new ChromeCdpError(listed.status === 404 ? 'capability_mismatch' : 'chrome_unavailable');
    }
    const targets = targetListSchema.safeParse(await listed.json().catch(() => null));
    if (!targets.success) throw new ChromeCdpError('protocol_error');
    const protocolResponse = await fetchImpl(new URL('json/protocol', `${endpoint}/`), {
      signal: controller.signal,
      redirect: 'error',
    });
    if (!protocolResponse.ok) {
      if (protocolResponse.status === 401 || protocolResponse.status === 403) throw new ChromeCdpError('access_denied');
      throw new ChromeCdpError('capability_mismatch');
    }
    const protocol = protocolSchema.safeParse(await protocolResponse.json().catch(() => null));
    const backgroundCreate = protocol.success && protocol.data.domains.some(domain =>
      domain.domain === 'Target' && domain.commands.some(command =>
        command.name === 'createTarget' && command.parameters?.some(parameter => parameter.name === 'background')));
    if (!backgroundCreate) throw new ChromeCdpError('capability_mismatch');
    const socket = await openSocketWithTimeout(openSocket, version.data.webSocketDebuggerUrl, requestTimeoutMs, controller.signal);
    if (controller.signal.aborted) {
      socket.close();
      throw new ChromeCdpError('chrome_unavailable');
    }
    return new ChromeCdpClient({
      endpoint,
      browser,
      socket,
      fetch: fetchImpl,
      requestTimeoutMs,
      commandTimeoutMs,
      targets: targets.data,
    });
  } catch (error) {
    if (error instanceof ChromeCdpError) throw error;
    throw new ChromeCdpError('chrome_unavailable', { cause: error });
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort', abort);
  }
}
