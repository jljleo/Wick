import { link, mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { UserError } from './domain.ts';
import {
  DEFAULT_BRIDGE_PORT,
  extensionMessageSchema,
  focusBrowserTabInputSchema,
  validateHttpUrl,
  type BrowserBridgeInfo,
  type BrowserCdpEvent,
  type BrowserTab,
  type BrowserTabDetachedEvent,
  type BrowserTreeSnapshot,
  type ExtensionMessage,
  type HostCommand,
} from './browser-bridge-contract.ts';
import { LoopbackWsServer, type LoopbackWsConnection } from './loopback-ws.ts';

const MAX_TABS_PER_BROWSER = 500;
const bridgeConfigSchema = z.object({ pairingToken: z.string().trim().min(16).max(128) }).strict();
const openTabResultSchema = z.object({ tabId: z.number().int().positive() });

type RequestCommandPayload =
  | { type: 'focus_tab'; tabId: number }
  | { type: 'open_tab'; url: string }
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
  conn: LoopbackWsConnection;
  tabs: Map<number, BrowserTab>;
  attachedTabs: Set<number>;
  pending: Map<string, PendingRequest>;
}

export interface BrowserBridgeServerOptions {
  directory: string;
  extensionPath: string;
  port?: number;
  authTimeoutMs?: number;
  requestTimeoutMs?: number;
  detachTimeoutMs?: number;
}

async function readPersistedToken(file: string): Promise<string | null> {
  let raw: string;
  try {
    raw = await readFile(file, 'utf8');
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return null;
    throw error;
  }
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(raw);
  } catch {
    throw new UserError('桥接配对配置文件无效，原文件已保留。', 500);
  }
  const parsed = bridgeConfigSchema.safeParse(parsedJson);
  if (!parsed.success) throw new UserError('桥接配对配置文件无效，原文件已保留。', 500);
  return parsed.data.pairingToken;
}

export async function loadOrCreateBridgeToken(directory: string): Promise<string> {
  const file = join(directory, 'bridge.json');
  const existing = await readPersistedToken(file);
  if (existing) return existing;

  await mkdir(directory, { recursive: true, mode: 0o700 });
  const temporary = join(directory, `.bridge-${randomUUID()}.json`);
  const content = `${JSON.stringify({ pairingToken: randomBytes(18).toString('base64url') }, null, 2)}\n`;
  await writeFile(temporary, content, { flag: 'wx', mode: 0o600 });
  try {
    await link(temporary, file);
  } catch (error) {
    if (!(error && typeof error === 'object' && 'code' in error && error.code === 'EEXIST')) throw error;
  } finally {
    await unlink(temporary);
  }
  const persisted = await readPersistedToken(file);
  if (!persisted) throw new UserError('无法读取桥接配对配置文件。', 500);
  return persisted;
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
  private readonly wsServer: LoopbackWsServer;
  private readonly browsers = new Map<string, BrowserSession>();
  private readonly unauthenticatedTimers = new Set<ReturnType<typeof setTimeout>>();
  private readonly cdpListeners = new Set<(event: BrowserCdpEvent) => void>();
  private readonly detachListeners = new Set<(event: BrowserTabDetachedEvent) => void>();
  private pairingToken = '';
  private running = false;
  private error: string | null = null;
  private startingPromise: Promise<number> | null = null;
  private closingPromise: Promise<void> | null = null;

  constructor(options: BrowserBridgeServerOptions) {
    this.directory = options.directory;
    this.extensionPath = options.extensionPath;
    this.authTimeoutMs = options.authTimeoutMs ?? 5000;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 10000;
    this.detachTimeoutMs = options.detachTimeoutMs ?? 500;
    this.wsServer = new LoopbackWsServer({
      port: options.port ?? DEFAULT_BRIDGE_PORT,
      onConnection: conn => this.handleConnection(conn),
    });
  }

  async start(): Promise<number> {
    if (this.running && this.wsServer.port !== null) return this.wsServer.port;
    if (this.startingPromise) return this.startingPromise;
    this.startingPromise = (async () => {
      try {
        this.pairingToken = await loadOrCreateBridgeToken(this.directory);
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
      browsers: [...this.browsers.values()]
        .sort((a, b) => a.connectedAt - b.connectedAt || a.browserId.localeCompare(b.browserId))
        .map(session => ({
          browserId: session.browserId,
          browserName: session.browserName,
          connectedAt: session.connectedAt,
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
      pairingToken: this.pairingToken,
      extensionPath: this.extensionPath,
    };
  }

  async focusTab(browserId: string, tabId: number): Promise<void> {
    const parsed = focusBrowserTabInputSchema.safeParse({ browserId, tabId });
    if (!parsed.success) throw new UserError('标签页参数无效。', 400);
    const session = this.requireSession(parsed.data.browserId);
    this.requireTab(session, parsed.data.tabId);
    await this.sendRequest(session, { type: 'focus_tab', tabId: parsed.data.tabId });
  }

  async openTab(browserId: string, rawUrl: string): Promise<{ tabId: number }> {
    const url = validateHttpUrl(rawUrl.trim());
    const session = this.requireSession(browserId.trim());
    const result = await this.sendRequest(session, { type: 'open_tab', url });
    const parsed = openTabResultSchema.safeParse(result);
    if (!parsed.success) throw new UserError('浏览器扩展未返回有效的标签页编号。', 502);
    return { tabId: parsed.data.tabId };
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

  async sendCdpCommand(browserId: string, tabId: number, method: string, params?: unknown, sessionId?: string): Promise<unknown> {
    const trimmed = method.trim();
    if (!trimmed || trimmed.length > 200) throw new UserError('无效的调试命令。', 400);
    const session = this.requireSession(browserId);
    if (!session.attachedTabs.has(tabId)) throw new UserError('目标标签页尚未附加调试会话。', 409);
    const payload: RequestCommandPayload = {
      type: 'debugger_send', tabId, method: trimmed,
      ...(params !== undefined ? { params } : {}),
      ...(sessionId !== undefined ? { sessionId } : {}),
    };
    return this.sendRequest(session, payload);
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

  async detachAll(): Promise<void> {
    const tasks: Array<Promise<void>> = [];
    for (const session of this.browsers.values()) {
      for (const tabId of [...session.attachedTabs]) {
        tasks.push(
          this.sendRequest(session, { type: 'debugger_detach', tabId }, this.detachTimeoutMs)
            .then(() => {})
            .catch(() => {})
            .finally(() => this.clearAttached(session, tabId)),
        );
      }
    }
    if (tasks.length > 0) await Promise.allSettled(tasks);
  }

  async close(): Promise<void> {
    if (this.closingPromise) return this.closingPromise;
    this.closingPromise = (async () => {
      try { await this.startingPromise; } catch { /* Startup failed; continue cleanup. */ }
      try {
        await this.detachAll();
        for (const timer of this.unauthenticatedTimers) clearTimeout(timer);
        this.unauthenticatedTimers.clear();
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
    const authTimer = setTimeout(() => {
      this.unauthenticatedTimers.delete(authTimer);
      conn.close(4001, 'Authentication timeout');
    }, this.authTimeoutMs);
    authTimer.unref();
    this.unauthenticatedTimers.add(authTimer);
    const clearAuthTimer = () => {
      clearTimeout(authTimer);
      this.unauthenticatedTimers.delete(authTimer);
    };

    conn.onClose(() => {
      clearAuthTimer();
      if (!session) return;
      rejectPending(session.pending, '浏览器扩展连接已断开。', 503);
      const detachedTabs = [...session.attachedTabs];
      session.attachedTabs.clear();
      if (this.browsers.get(session.browserId) === session) this.browsers.delete(session.browserId);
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
      if (!session) {
        clearAuthTimer();
        if (message.type !== 'hello') { conn.close(4001, 'Expected hello handshake'); return; }
        if (!tokensMatch(this.pairingToken, message.pairingToken)) { conn.close(4001, 'Invalid pairing token'); return; }
        const previous = this.browsers.get(message.browserId);
        session = {
          browserId: message.browserId,
          browserName: message.browserName,
          connectedAt: Date.now(),
          conn,
          tabs: new Map(),
          attachedTabs: new Set(),
          pending: new Map(),
        };
        this.browsers.set(message.browserId, session);
        if (previous) {
          rejectPending(previous.pending, '浏览器扩展已重新连接。', 503);
          const replacedTabs = [...previous.attachedTabs];
          previous.attachedTabs.clear();
          previous.conn.close(4000, 'Replaced by new connection');
          for (const tabId of replacedTabs) {
            this.emitTabDetached({ browserId: previous.browserId, tabId, reason: 'replaced' });
          }
        }
        this.sendCommand(conn, { type: 'welcome', browserId: message.browserId });
        return;
      }
      this.handleAuthenticatedMessage(session, message);
    });
  }

  private handleAuthenticatedMessage(session: BrowserSession, message: ExtensionMessage) {
    if (message.type === 'hello') {
      session.conn.close(1008, 'Unexpected duplicate hello');
      return;
    }
    if (message.type === 'tabs_snapshot') {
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
      for (const tabId of detachedTabs) {
        this.emitTabDetached({ browserId: session.browserId, tabId, reason: 'tab_removed' });
      }
      return;
    }
    if (message.type === 'tab_upserted') {
      if (!session.tabs.has(message.tab.tabId) && session.tabs.size >= MAX_TABS_PER_BROWSER) return;
      if (message.tab.active) {
        for (const existing of session.tabs.values()) {
          if (existing.windowId === message.tab.windowId && existing.tabId !== message.tab.tabId) existing.active = false;
        }
      }
      session.tabs.set(message.tab.tabId, { ...message.tab, debuggerAttached: session.attachedTabs.has(message.tab.tabId) });
      return;
    }
    if (message.type === 'tab_removed') {
      session.tabs.delete(message.tabId);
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
