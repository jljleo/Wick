import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { UserError } from '../storage/domain.ts';
import {
  DEFAULT_BRIDGE_PORT,
  extensionMessageSchema,
  focusBrowserTabInputSchema,
  respondBrowserPairingInputSchema,
  revokeBrowserPairingInputSchema,
  validateHttpUrl,
  type ActiveBrowserTabContext,
  type BrowserBridgeInfo,
  type BrowserCdpEvent,
  type BrowserTab,
  type BrowserTabDetachedEvent,
  type BrowserTabUpsertedEvent,
  type BrowserTreeSnapshot,
  type ExtensionMessage,
  type HostCommand,
} from './browser-bridge-contract.ts';
import { LoopbackWsServer, type LoopbackWsConnection } from './loopback-ws.ts';

const MAX_TABS_PER_BROWSER = 500;
const extensionOriginSchema = z.string().regex(/^chrome-extension:\/\/[a-z0-9-]+$/i);
const bridgeConfigSchema = z.object({
  version: z.literal(2),
  browsers: z.record(z.string().trim().min(1).max(120), z.object({
    browserName: z.string().trim().min(1).max(60),
    token: z.string().length(32),
    extensionOrigin: extensionOriginSchema.optional(),
    approvedAt: z.number().int().nonnegative(),
  }).strict()),
}).strict();
const legacyBridgeConfigSchema = z.object({ pairingToken: z.string().trim().min(16).max(128) }).strict();
const openTabResultSchema = z.object({ tabId: z.number().int().positive() });

type BridgeConfig = z.infer<typeof bridgeConfigSchema>;
const emptyBridgeConfig = (): BridgeConfig => ({ version: 2, browsers: {} });

type RequestCommandPayload =
  | { type: 'focus_tab'; tabId: number }
  | { type: 'open_tab'; url: string; background?: boolean; groupTitle?: string }
  | { type: 'close_tab'; tabId: number }
  | { type: 'debugger_attach'; tabId: number }
  | { type: 'debugger_detach'; tabId: number }
  | { type: 'debugger_send'; tabId: number; method: string; params?: unknown; sessionId?: string };

interface PendingRequest {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface BrowserSession {
  browserId: string;
  browserName: string;
  connectedAt: number;
  focusedWindowId?: number;
  conn: LoopbackWsConnection;
  tabs: Map<number, BrowserTab>;
  attachedTabs: Set<number>;
  pending: Map<string, PendingRequest>;
}

interface PendingPairing {
  requestId: string;
  browserId: string;
  browserName: string;
  verificationCode: string;
  createdAt: number;
  expiresAt: number;
  conn: LoopbackWsConnection;
  timer: ReturnType<typeof setTimeout>;
}

export interface BrowserBridgeServerOptions {
  directory: string;
  extensionPath: string;
  port?: number;
  authTimeoutMs?: number;
  requestTimeoutMs?: number;
  heartbeatIntervalMs?: number;
  detachTimeoutMs?: number;
  pairTimeoutMs?: number;
  rejectionCooldownMs?: number;
}

async function writeBridgeConfig(directory: string, config: BridgeConfig): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, `.bridge-${randomUUID()}.json`);
  try {
    await writeFile(temporary, `${JSON.stringify(config, null, 2)}\n`, { flag: 'wx', mode: 0o600 });
    await rename(temporary, join(directory, 'bridge.json'));
  } finally {
    await unlink(temporary).catch(() => {});
  }
}

async function loadBridgeConfig(directory: string): Promise<BridgeConfig> {
  const file = join(directory, 'bridge.json');
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT')) throw error;
    const config = emptyBridgeConfig();
    await writeBridgeConfig(directory, config);
    return config;
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new UserError('桥接配对配置文件无效，原文件已保留。', 500);
  }
  const parsed = bridgeConfigSchema.safeParse(json);
  if (parsed.success) return parsed.data;
  if (!legacyBridgeConfigSchema.safeParse(json).success) {
    throw new UserError('桥接配对配置文件无效，原文件已保留。', 500);
  }
  const migrated = emptyBridgeConfig();
  await writeBridgeConfig(directory, migrated);
  return migrated;
}

function tokensMatch(expected: string, actual: string): boolean {
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(actual, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function rejectPending(pending: Map<string, PendingRequest>, message: string, status: number) {
  for (const request of pending.values()) {
    clearTimeout(request.timer);
    request.reject(new UserError(message, status));
  }
  pending.clear();
}

export class BrowserBridgeServer {
  private readonly directory: string;
  private readonly extensionPath: string;
  private readonly authTimeoutMs: number;
  private readonly requestTimeoutMs: number;
  private readonly detachTimeoutMs: number;
  private readonly pairTimeoutMs: number;
  private readonly rejectionCooldownMs: number;
  private readonly wsServer: LoopbackWsServer;
  private readonly browsers = new Map<string, BrowserSession>();
  private readonly pendingPairings = new Map<string, PendingPairing>();
  private readonly rejectedUntil = new Map<string, number>();
  private readonly unauthenticatedTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly cdpListeners = new Set<(event: BrowserCdpEvent) => void>();
  private readonly detachListeners = new Set<(event: BrowserTabDetachedEvent) => void>();
  private readonly tabUpsertListeners = new Set<(event: BrowserTabUpsertedEvent) => void>();
  private readonly changeListeners = new Set<() => void>();
  private config: BridgeConfig = emptyBridgeConfig();
  private configMutation: Promise<void> = Promise.resolve();
  private running = false;
  private error: string | null = null;
  private startingPromise: Promise<number> | null = null;
  private closingPromise: Promise<void> | null = null;

  constructor(options: BrowserBridgeServerOptions) {
    this.directory = options.directory;
    this.extensionPath = options.extensionPath;
    this.authTimeoutMs = options.authTimeoutMs ?? 5000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 35000;
    this.detachTimeoutMs = options.detachTimeoutMs ?? 500;
    this.pairTimeoutMs = options.pairTimeoutMs ?? 60000;
    this.rejectionCooldownMs = options.rejectionCooldownMs ?? 5000;
    this.wsServer = new LoopbackWsServer({
      port: options.port ?? DEFAULT_BRIDGE_PORT,
      heartbeatIntervalMs: options.heartbeatIntervalMs,
      onConnection: conn => this.handleConnection(conn),
    });
  }

  async start(): Promise<number> {
    if (this.running && this.wsServer.port !== null) return this.wsServer.port;
    if (this.startingPromise) return this.startingPromise;
    this.startingPromise = (async () => {
      try {
        this.config = await loadBridgeConfig(this.directory);
        const port = await this.wsServer.start();
        this.running = true;
        this.error = null;
        return port;
      } catch (error) {
        this.running = false;
        this.error = error instanceof Error ? error.message : String(error);
        throw error;
      }
    })().finally(() => {
      this.startingPromise = null;
    });
    return this.startingPromise;
  }

  getTree(): BrowserTreeSnapshot {
    return {
      running: this.running,
      port: this.wsServer.port,
      error: this.error,
      pendingPairings: [...this.pendingPairings.values()]
        .sort((a, b) => a.createdAt - b.createdAt || a.requestId.localeCompare(b.requestId))
        .map(({ requestId, browserId, browserName, verificationCode, createdAt, expiresAt }) => ({
          requestId, browserId, browserName, verificationCode, createdAt, expiresAt,
        })),
      browsers: [...this.browsers.values()]
        .sort((a, b) => a.connectedAt - b.connectedAt || a.browserId.localeCompare(b.browserId))
        .map(session => ({
          browserId: session.browserId,
          browserName: session.browserName,
          connectedAt: session.connectedAt,
          ...(session.focusedWindowId !== undefined ? { focusedWindowId: session.focusedWindowId } : {}),
          tabs: [...session.tabs.values()]
            .sort((a, b) => a.windowId - b.windowId || a.tabId - b.tabId)
            .map(tab => ({ ...tab })),
        })),
    };
  }

  getBridgeInfo(): BrowserBridgeInfo {
    return {
      running: this.running,
      port: this.wsServer.port,
      error: this.error,
      extensionPath: this.extensionPath,
      pairedBrowsers: Object.entries(this.config.browsers)
        .map(([browserId, entry]) => ({
          browserId, browserName: entry.browserName, approvedAt: entry.approvedAt, connected: this.browsers.has(browserId),
        }))
        .sort((a, b) => a.approvedAt - b.approvedAt || a.browserId.localeCompare(b.browserId)),
    };
  }

  private updateConfig(mutate: (current: BridgeConfig) => BridgeConfig): Promise<BridgeConfig> {
    const mutation = this.configMutation.then(async () => {
      const next = mutate(this.config);
      await writeBridgeConfig(this.directory, next);
      this.config = next;
      return next;
    });
    this.configMutation = mutation.then(() => {}, () => {});
    return mutation;
  }

  async respondPairing(requestId: string, approved: boolean): Promise<void> {
    const parsed = respondBrowserPairingInputSchema.safeParse({ requestId, approved });
    if (!parsed.success) throw new UserError('浏览器授权请求参数无效。', 400);
    const pending = this.pendingPairings.get(parsed.data.requestId);
    if (!pending) throw new UserError('浏览器授权请求不存在或已失效。', 404);
    if (!parsed.data.approved) {
      this.finishPairing(pending, 'denied', 4003);
      this.rejectedUntil.set(pending.browserId, Date.now() + this.rejectionCooldownMs);
      return;
    }
    const token = randomBytes(24).toString('base64url');
    const previousCredential = this.config.browsers[pending.browserId];
    // 先取走待审批记录再落盘：关闭或断线期间完成的写入必须回滚，否则会留下无人使用的永久凭证。
    this.clearPendingPairing(pending);
    await this.updateConfig(current => ({
      version: 2,
      browsers: {
        ...current.browsers,
        [pending.browserId]: {
          browserName: pending.browserName,
          token,
          ...(pending.conn.origin !== undefined ? { extensionOrigin: pending.conn.origin } : {}),
          approvedAt: Date.now(),
        },
      },
    }));
    const connLost = !pending.conn.isOpen();
    if (this.closingPromise || connLost) {
      await this.updateConfig(current => {
        const browsers = { ...current.browsers };
        if (previousCredential) browsers[pending.browserId] = previousCredential;
        else delete browsers[pending.browserId];
        return { version: 2, browsers };
      }).catch(() => {});
      throw connLost
        ? new UserError('浏览器连接已断开，请重新发起配对。', 409)
        : new UserError('浏览器桥接正在关闭，请重新发起配对。', 503);
    }
    this.activateSession(pending.conn, pending.browserId, pending.browserName);
    this.sendCommand(pending.conn, {
      type: 'pair_approved',
      browserId: pending.browserId,
      pairingToken: token,
    });
  }

  async revokePairing(browserId: string): Promise<void> {
    const parsed = revokeBrowserPairingInputSchema.safeParse({ browserId });
    if (!parsed.success) throw new UserError('浏览器授权参数无效。', 400);
    const id = parsed.data.browserId;
    const session = this.browsers.get(id);
    const pending = [...this.pendingPairings.values()].find(item => item.browserId === id);
    if (!Object.hasOwn(this.config.browsers, id) && !session && !pending) throw new UserError('目标浏览器尚未授权。', 404);
    if (session) await this.detachSession(session);
    await this.updateConfig(current => {
      const next: BridgeConfig = { version: 2, browsers: { ...current.browsers } };
      delete next.browsers[id];
      return next;
    });
    for (const current of this.pendingPairings.values()) {
      if (current.browserId !== id) continue;
      this.clearPendingPairing(current);
      current.conn.close(4001, 'Pairing revoked');
    }
    this.browsers.get(id)?.conn.close(4001, 'Pairing revoked');
  }

  async focusTab(browserId: string, tabId: number): Promise<void> {
    const parsed = focusBrowserTabInputSchema.safeParse({ browserId, tabId });
    if (!parsed.success) throw new UserError('标签页参数无效。', 400);
    const session = this.requireSession(parsed.data.browserId);
    this.requireTab(session, parsed.data.tabId);
    await this.sendRequest(session, { type: 'focus_tab', tabId: parsed.data.tabId });
  }

  async openTab(browserId: string, rawUrl: string, options?: { background?: boolean; groupTitle?: string }): Promise<{ tabId: number }> {
    const url = validateHttpUrl(rawUrl.trim());
    const session = this.requireSession(browserId.trim());
    const groupTitle = options?.groupTitle?.trim().slice(0, 64);
    const result = await this.sendRequest(session, {
      type: 'open_tab', url,
      ...(options?.background !== undefined ? { background: options.background } : {}),
      ...(groupTitle ? { groupTitle } : {}),
    });
    const parsed = openTabResultSchema.safeParse(result);
    if (!parsed.success) throw new UserError('浏览器扩展未返回有效的标签页编号。', 502);
    return { tabId: parsed.data.tabId };
  }

  async closeTab(browserId: string, tabId: number): Promise<void> {
    const parsed = focusBrowserTabInputSchema.safeParse({ browserId, tabId });
    if (!parsed.success) throw new UserError('标签页参数无效。', 400);
    const session = this.requireSession(parsed.data.browserId);
    await this.sendRequest(session, { type: 'close_tab', tabId: parsed.data.tabId });
  }

  getActiveForegroundTab(): ActiveBrowserTabContext | null {
    const valid = (tab: BrowserTab) => {
      if (!tab.active) return false;
      try {
        const url = new URL(tab.url);
        return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
      } catch {
        return false;
      }
    };
    const sessions = [...this.browsers.values()];
    const toContext = (session: BrowserSession, tab: BrowserTab): ActiveBrowserTabContext => ({
      browserId: session.browserId,
      browserName: session.browserName,
      tabId: tab.tabId,
      title: tab.title,
      url: tab.url,
    });
    for (const session of sessions) {
      if (session.focusedWindowId === undefined) continue;
      const tab = [...session.tabs.values()].find(item => item.windowId === session.focusedWindowId && valid(item));
      if (tab) return toContext(session, tab);
    }
    for (const session of sessions) {
      const tab = [...session.tabs.values()].find(valid);
      if (tab) return toContext(session, tab);
    }
    return null;
  }

  async attachDebugger(browserId: string, tabId: number): Promise<void> {
    const session = this.requireSession(browserId);
    this.requireTab(session, tabId);
    if (session.attachedTabs.has(tabId)) return;
    await this.sendRequest(session, { type: 'debugger_attach', tabId });
    const tab = session.tabs.get(tabId);
    if (this.closingPromise || !tab) {
      void this.sendRequest(session, { type: 'debugger_detach', tabId }, this.detachTimeoutMs).catch(() => {});
      throw new UserError(
        this.closingPromise ? '浏览器桥接服务正在关闭。' : '目标标签页已关闭。',
        this.closingPromise ? 503 : 404,
      );
    }
    session.attachedTabs.add(tabId);
    tab.debuggerAttached = true;
  }

  async sendCdpCommand(browserId: string, tabId: number, method: string, params?: unknown, sessionId?: string, timeoutMs?: number): Promise<unknown> {
    const trimmed = method.trim();
    if (!trimmed || trimmed.length > 200) throw new UserError('无效的调试命令。', 400);
    const session = this.requireSession(browserId);
    if (!session.attachedTabs.has(tabId)) throw new UserError('目标标签页尚未附加调试会话。', 409);
    const payload: RequestCommandPayload = {
      type: 'debugger_send', tabId, method: trimmed,
      ...(params !== undefined ? { params } : {}),
      ...(sessionId !== undefined ? { sessionId } : {}),
    };
    return this.sendRequest(session, payload, timeoutMs);
  }

  async detachDebugger(browserId: string, tabId: number): Promise<void> {
    const session = this.browsers.get(browserId);
    if (!session || !session.attachedTabs.has(tabId)) return;
    try {
      await this.sendRequest(session, { type: 'debugger_detach', tabId }, this.detachTimeoutMs);
    } finally {
      this.clearAttached(session, tabId);
    }
  }

  onCdpEvent(listener: (event: BrowserCdpEvent) => void): () => void {
    this.cdpListeners.add(listener);
    return () => { this.cdpListeners.delete(listener); };
  }

  onTabDetached(listener: (event: BrowserTabDetachedEvent) => void): () => void {
    this.detachListeners.add(listener);
    return () => { this.detachListeners.delete(listener); };
  }

  onTabUpserted(listener: (event: BrowserTabUpsertedEvent) => void): () => void {
    this.tabUpsertListeners.add(listener);
    return () => { this.tabUpsertListeners.delete(listener); };
  }

  onChange(listener: () => void): () => void {
    this.changeListeners.add(listener);
    return () => { this.changeListeners.delete(listener); };
  }

  private changed() {
    for (const listener of [...this.changeListeners]) {
      try { listener(); } catch { /* Isolate listener errors. */ }
    }
  }

  async detachAll(): Promise<void> {
    await Promise.allSettled([...this.browsers.values()].map(session => this.detachSession(session)));
  }

  private async detachSession(session: BrowserSession): Promise<void> {
    const tasks = [...session.attachedTabs].map(tabId =>
      this.sendRequest(session, { type: 'debugger_detach', tabId }, this.detachTimeoutMs)
        .then(() => {})
        .catch(() => {})
        .finally(() => this.clearAttached(session, tabId)),
    );
    if (tasks.length > 0) await Promise.allSettled(tasks);
  }

  private clearPendingPairing(pending: PendingPairing) {
    clearTimeout(pending.timer);
    if (this.pendingPairings.get(pending.requestId) === pending) { this.pendingPairings.delete(pending.requestId); this.changed(); }
  }

  private finishPairing(pending: PendingPairing, reason: 'denied' | 'expired' | 'busy', code: number) {
    // 过期/替换同样进入冷却，避免扩展在 4004/4000 之后立刻重连刷配对。
    if (code === 4004) this.rejectedUntil.set(pending.browserId, Date.now() + this.rejectionCooldownMs);
    this.clearPendingPairing(pending);
    this.sendCommand(pending.conn, { type: 'pair_rejected', reason });
    pending.conn.close(code, `Pairing ${reason}`);
  }

  private activateSession(conn: LoopbackWsConnection, browserId: string, browserName: string): BrowserSession {
    const previous = this.browsers.get(browserId);
    const session: BrowserSession = {
      browserId,
      browserName,
      connectedAt: Date.now(),
      conn,
      tabs: new Map(),
      attachedTabs: new Set(),
      pending: new Map(),
    };
    this.browsers.set(browserId, session);
    this.changed();
    if (previous) {
      rejectPending(previous.pending, '浏览器扩展已重新连接。', 503);
      const replacedTabs = [...previous.attachedTabs];
      previous.attachedTabs.clear();
      previous.conn.close(4000, 'Replaced by new connection');
      for (const tabId of replacedTabs) {
        this.emitTabDetached({ browserId: previous.browserId, tabId, reason: 'replaced' });
      }
    }
    return session;
  }

  async close(): Promise<void> {
    if (this.closingPromise) return this.closingPromise;
    this.closingPromise = (async () => {
      try { await this.startingPromise; } catch { /* Startup failed; continue cleanup. */ }
      try {
        await this.detachAll();
        for (const timer of this.unauthenticatedTimers) clearTimeout(timer);
        this.unauthenticatedTimers.clear();
        for (const pending of this.pendingPairings.values()) clearTimeout(pending.timer);
        this.pendingPairings.clear();
        this.rejectedUntil.clear();
        for (const session of this.browsers.values()) {
          rejectPending(session.pending, '浏览器桥接服务正在关闭。', 503);
        }
        this.browsers.clear();
        await this.wsServer.close();
        this.running = false;
      } finally {
        this.closingPromise = null;
      }
    })();
    return this.closingPromise;
  }

  private clearAttached(session: BrowserSession, tabId: number) {
    session.attachedTabs.delete(tabId);
    const tab = session.tabs.get(tabId);
    if (tab) tab.debuggerAttached = false;
  }

  private emitTabDetached(event: BrowserTabDetachedEvent) {
    for (const listener of [...this.detachListeners]) {
      try { listener(event); } catch { /* Isolate listener errors. */ }
    }
  }

  private emitTabUpserted(event: BrowserTabUpsertedEvent) {
    for (const listener of [...this.tabUpsertListeners]) {
      try {
        listener({ browserId: event.browserId, tab: { ...event.tab }, created: event.created });
      } catch { /* Isolate listener errors. */ }
    }
  }

  private requireSession(browserId: string): BrowserSession {
    if (this.closingPromise) throw new UserError('浏览器桥接服务正在关闭。', 503);
    const session = this.browsers.get(browserId);
    if (!session) throw new UserError('目标浏览器尚未连接。', 404);
    return session;
  }

  private requireTab(session: BrowserSession, tabId: number): BrowserTab {
    const tab = session.tabs.get(tabId);
    if (!tab) throw new UserError('目标标签页不存在或已关闭。', 404);
    return tab;
  }

  private sendCommand(conn: LoopbackWsConnection, command: HostCommand) {
    conn.sendText(JSON.stringify(command));
  }

  private sendRequest(session: BrowserSession, payload: RequestCommandPayload, timeoutMs = this.requestTimeoutMs): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => {
        session.pending.delete(id);
        reject(new UserError('浏览器扩展响应超时。', 504));
      }, timeoutMs);
      timer.unref();
      session.pending.set(id, { resolve, reject, timer });
      this.sendCommand(session.conn, { ...payload, id });
    });
  }

  private handleConnection(conn: LoopbackWsConnection) {
    if (this.closingPromise) {
      conn.close(1001, 'Server shutting down');
      return;
    }
    let session: BrowserSession | null = null;
    const pendingRequestIds = new Set<string>();
    const authTimer = setTimeout(() => {
      this.unauthenticatedTimers.delete(authTimer);
      conn.close(4002, 'Authentication timeout');
    }, this.authTimeoutMs);
    authTimer.unref();
    this.unauthenticatedTimers.add(authTimer);
    const clearAuthTimer = () => {
      clearTimeout(authTimer);
      this.unauthenticatedTimers.delete(authTimer);
    };

    conn.onClose(() => {
      clearAuthTimer();
      session ??= [...this.browsers.values()].find(item => item.conn === conn) ?? null;
      for (const requestId of pendingRequestIds) {
        const pending = this.pendingPairings.get(requestId);
        if (pending?.conn === conn) this.clearPendingPairing(pending);
      }
      pendingRequestIds.clear();
      if (!session) return;
      rejectPending(session.pending, '浏览器扩展连接已断开。', 503);
      const detachedTabs = [...session.attachedTabs];
      session.attachedTabs.clear();
      if (this.browsers.get(session.browserId) === session) { this.browsers.delete(session.browserId); this.changed(); }
      for (const tabId of detachedTabs) {
        this.emitTabDetached({ browserId: session.browserId, tabId, reason: 'disconnected' });
      }
    });

    conn.onMessage(text => {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        conn.close(1008, 'Invalid JSON');
        return;
      }
      const parsed = extensionMessageSchema.safeParse(raw);
      if (!parsed.success) {
        conn.close(1008, 'Invalid message schema');
        return;
      }
      const message = parsed.data;
      session ??= [...this.browsers.values()].find(item => item.conn === conn) ?? null;
      if (!session) {
        clearAuthTimer();
        if (message.type === 'pair_request') {
          const deniedUntil = this.rejectedUntil.get(message.browserId) ?? 0;
          if (deniedUntil > Date.now()) {
            this.sendCommand(conn, { type: 'pair_rejected', reason: 'busy' });
            conn.close(4008, 'Pairing cooldown');
            return;
          }
          const previous = [...this.pendingPairings.values()]
            .find(item => item.browserId === message.browserId || item.conn === conn);
          if (previous) {
            pendingRequestIds.delete(previous.requestId);
            this.clearPendingPairing(previous);
            // 同一连接重复请求只替换记录；换了连接才需要关闭旧连接。
            if (previous.conn !== conn) {
              previous.conn.close(4000, 'Replaced by new pairing request');
              this.rejectedUntil.set(previous.browserId, Date.now() + this.rejectionCooldownMs);
            }
          }
          if (this.pendingPairings.size >= 5) {
            this.sendCommand(conn, { type: 'pair_rejected', reason: 'busy' });
            conn.close(4008, 'Too many pending pairings');
            return;
          }
          const createdAt = Date.now();
          const requestId = randomUUID();
          const pending: PendingPairing = {
            requestId,
            browserId: message.browserId,
            browserName: message.browserName,
            verificationCode: randomInt(10000).toString().padStart(4, '0'),
            createdAt,
            expiresAt: createdAt + this.pairTimeoutMs,
            conn,
            timer: setTimeout(() => {
              const current = this.pendingPairings.get(requestId);
              if (current) this.finishPairing(current, 'expired', 4004);
            }, this.pairTimeoutMs),
          };
          pending.timer.unref();
          this.pendingPairings.set(requestId, pending);
          this.changed();
          pendingRequestIds.add(requestId);
          this.sendCommand(conn, {
            type: 'pair_pending', requestId,
            verificationCode: pending.verificationCode,
            expiresAt: pending.expiresAt,
          });
          return;
        }
        if (message.type !== 'hello') { conn.close(4002, 'Expected hello handshake'); return; }
        const credential = Object.hasOwn(this.config.browsers, message.browserId)
          ? this.config.browsers[message.browserId]
          : undefined;
        if (!credential || !tokensMatch(credential.token, message.pairingToken)
          || conn.origin !== credential.extensionOrigin) {
          conn.close(4001, 'Invalid pairing token');
          return;
        }
        session = this.activateSession(conn, message.browserId, message.browserName);
        this.sendCommand(conn, { type: 'welcome', browserId: message.browserId });
        return;
      }
      this.handleAuthenticatedMessage(session, message);
    });
  }

  private handleAuthenticatedMessage(session: BrowserSession, message: ExtensionMessage) {
    if (message.type === 'hello' || message.type === 'pair_request') {
      session.conn.close(1008, 'Unexpected duplicate handshake');
      return;
    }
    if (message.type === 'heartbeat') return;
    if (message.type === 'tabs_snapshot') {
      if (message.focusedWindowId !== undefined) session.focusedWindowId = message.focusedWindowId;
      const nextTabs = new Map<number, BrowserTab>();
      for (const tab of message.tabs) {
        nextTabs.set(tab.tabId, { ...tab, debuggerAttached: session.attachedTabs.has(tab.tabId) });
      }
      const detachedTabs: number[] = [];
      for (const attachedId of [...session.attachedTabs]) {
        if (!nextTabs.has(attachedId)) {
          session.attachedTabs.delete(attachedId);
          detachedTabs.push(attachedId);
        }
      }
      session.tabs = nextTabs;
      this.changed();
      for (const tabId of detachedTabs) {
        this.emitTabDetached({ browserId: session.browserId, tabId, reason: 'tab_removed' });
      }
      return;
    }
    if (message.type === 'window_focused') {
      session.focusedWindowId = message.windowId;
      this.changed();
      return;
    }
    if (message.type === 'tab_upserted') {
      const existingTab = session.tabs.get(message.tab.tabId);
      const existed = existingTab !== undefined;
      if (!existed && session.tabs.size >= MAX_TABS_PER_BROWSER) return;
      if (message.tab.active) {
        for (const existing of session.tabs.values()) {
          if (existing.windowId === message.tab.windowId && existing.tabId !== message.tab.tabId) existing.active = false;
        }
      }
      const { openerTabId: incomingOpenerTabId, ...restTab } = message.tab;
      const openerTabId = incomingOpenerTabId ?? existingTab?.openerTabId;
      const nextTab: BrowserTab = {
        ...restTab,
        ...(openerTabId !== undefined ? { openerTabId } : {}),
        debuggerAttached: session.attachedTabs.has(message.tab.tabId),
      };
      session.tabs.set(message.tab.tabId, nextTab);
      this.changed();
      this.emitTabUpserted({ browserId: session.browserId, tab: { ...nextTab }, created: !existed });
      return;
    }
    if (message.type === 'tab_removed') {
      session.tabs.delete(message.tabId);
      this.changed();
      if (session.attachedTabs.delete(message.tabId)) {
        this.emitTabDetached({ browserId: session.browserId, tabId: message.tabId, reason: 'tab_removed' });
      }
      return;
    }
    if (message.type === 'response') {
      const request = session.pending.get(message.id);
      if (!request) return;
      session.pending.delete(message.id);
      clearTimeout(request.timer);
      if (message.ok) request.resolve(message.result);
      else request.reject(new UserError(message.error || '浏览器扩展命令执行失败。', 502));
      return;
    }
    if (message.type === 'cdp_detached') {
      const wasAttached = session.attachedTabs.has(message.tabId);
      this.clearAttached(session, message.tabId);
      if (wasAttached) {
        this.emitTabDetached({ browserId: session.browserId, tabId: message.tabId, reason: message.reason ?? 'detached' });
      }
      return;
    }
    const event: BrowserCdpEvent = {
      browserId: session.browserId,
      tabId: message.tabId,
      ...(message.sessionId !== undefined ? { sessionId: message.sessionId } : {}),
      method: message.method,
      ...(message.params !== undefined ? { params: message.params } : {}),
    };
    for (const listener of [...this.cdpListeners]) {
      try { listener(event); } catch { /* Isolate listener errors. */ }
    }
  }
}
