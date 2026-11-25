import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { BrowserBridgeServer } from './browser-bridge.ts';
import { LoopbackWsServer, type LoopbackWsConnection } from './loopback-ws.ts';

type RelayBridge = Pick<BrowserBridgeServer, 'attachDebugger' | 'detachDebugger' | 'sendCdpCommand' | 'onCdpEvent'>
  & { onTabDetached?: BrowserBridgeServer['onTabDetached'] };

type PendingCommand = z.infer<typeof commandSchema> & {
  connection: LoopbackWsConnection;
};

const commandSchema = z.object({
  id: z.number().int().nonnegative(),
  method: z.string().min(1).max(200),
  params: z.record(z.string(), z.unknown()).optional(),
  sessionId: z.string().min(1).max(200).optional(),
}).strict();
const targetInfoSchema = z.object({
  targetInfo: z.object({ targetId: z.string().min(1), type: z.literal('page'), title: z.string(), url: z.string() }).passthrough(),
});

export class CdpRelay {
  private readonly path = `/${randomBytes(24).toString('hex')}`;
  private readonly sessionId = `relay-${randomBytes(16).toString('hex')}`;
  private readonly browserSessionId = `browser-${randomBytes(16).toString('hex')}`;
  private readonly children = new Set<string>();
  private screencastSession: string | undefined;
  private readonly server: LoopbackWsServer;
  private connection: LoopbackWsConnection | null = null;
  private unsubscribe: (() => void) | null = null;
  private unsubscribeDetach: (() => void) | null = null;
  private attached = false;
  private starting: Promise<string> | null = null;
  private closing: Promise<void> | null = null;
  private streamHandling: Promise<void> | undefined;
  private commandHandling: Promise<void> | undefined;
  private readonly pending = new Map<number, PendingCommand>();
  private targetInfo: z.infer<typeof targetInfoSchema>['targetInfo'] | null = null;
  private readonly bridge: RelayBridge;
  private readonly browserId: string;
  private readonly tabId: number;

  constructor(bridge: RelayBridge, browserId: string, tabId: number) {
    this.bridge = bridge;
    this.browserId = browserId;
    this.tabId = tabId;
    this.server = new LoopbackWsServer({
      port: 0, path: this.path, isOriginAllowed: origin => origin === undefined,
      onConnection: connection => this.connect(connection),
    });
  }

  start(): Promise<string> {
    if (this.closing) return Promise.reject(new Error('CDP relay is closing'));
    if (this.starting) return this.starting;
    this.starting = (async () => {
      try {
        await this.bridge.attachDebugger(this.browserId, this.tabId);
        this.attached = true;
        this.targetInfo = targetInfoSchema.parse(await this.bridge.sendCdpCommand(this.browserId, this.tabId, 'Target.getTargetInfo')).targetInfo;
        this.unsubscribe = this.bridge.onCdpEvent(event => {
          if (event.browserId !== this.browserId || event.tabId !== this.tabId || !this.connection) return;
          const params = event.params as { sessionId?: unknown } | undefined;
          if (event.method === 'Target.attachedToTarget' && typeof params?.sessionId === 'string') this.children.add(params.sessionId);
          if (event.method === 'Target.detachedFromTarget' && typeof params?.sessionId === 'string') this.children.delete(params.sessionId);
          const isScreencastEvent = event.method === 'Page.screencastFrame' || event.method === 'Page.screencastVisibilityChanged';
          const activeScreencast = this.screencastSession && this.children.has(this.screencastSession) ? this.screencastSession : undefined;
          if (isScreencastEvent && !activeScreencast) return;
          const sessionId = isScreencastEvent ? activeScreencast! : event.sessionId ?? this.sessionId;
          this.send(this.connection, { method: event.method, params: event.params ?? {}, sessionId });
        });
        this.unsubscribeDetach = this.bridge.onTabDetached?.(event => {
          if (event.browserId !== this.browserId || event.tabId !== this.tabId) return;
          this.attached = false;
          this.children.clear();
          this.screencastSession = undefined;
          const connection = this.connection;
          if (connection) this.closeConnection(connection, 1001, 'Debugger detached');
        }) ?? null;
        const port = await this.server.start();
        if (!this.attached) {
          await this.server.close();
          throw new Error('目标标签页调试会话已断开。');
        }
        return `ws://127.0.0.1:${port}${this.path}`;
      } catch (error) {
        this.unsubscribe?.();
        this.unsubscribe = null;
        this.unsubscribeDetach?.();
        this.unsubscribeDetach = null;
        if (this.attached) {
          this.attached = false;
          await this.bridge.detachDebugger(this.browserId, this.tabId);
        }
        throw error;
      }
    })();
    return this.starting;
  }

  isConnected(): boolean {
    return this.attached && !this.closing;
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.closing = (async () => {
      try { await this.starting; } catch { /* Startup already cleaned up. */ }
      this.unsubscribe?.();
      this.unsubscribe = null;
      this.unsubscribeDetach?.();
      this.unsubscribeDetach = null;
      await this.server.close();
      this.connection = null;
      if (this.attached) {
        this.attached = false;
        await this.bridge.detachDebugger(this.browserId, this.tabId);
      }
    })();
    return this.closing;
  }

  private connect(connection: LoopbackWsConnection): void {
    if (!this.attached) {
      connection.close(1008, 'Debugger detached');
      return;
    }
    if (this.connection) {
      connection.close(1008, 'Relay already connected');
      return;
    }
    this.connection = connection;
    connection.onClose(() => { this.closeConnection(connection, 1001, 'Connection closed'); });
    connection.onMessage(text => {
      let raw: unknown;
      try {
        raw = JSON.parse(text);
      } catch {
        this.closeConnection(connection, 1008, 'Invalid CDP command');
        return;
      }
      const parsed = commandSchema.safeParse(raw);
      if (!parsed.success) {
        this.closeConnection(connection, 1008, 'Invalid CDP command');
        return;
      }
      const command: PendingCommand = { ...parsed.data, connection };
      this.pending.set(command.id, command);
      if (this.isStreamLifecycle(command.method)) {
        this.streamHandling = (this.streamHandling ?? Promise.resolve())
          .then(() => this.handleMessage(command), () => this.handleMessage(command));
      } else if ((command.method === 'Runtime.callFunctionOn' || command.method === 'Runtime.evaluate')
        && command.params?.awaitPromise === true) {
        void (this.commandHandling ?? Promise.resolve())
          .then(() => this.handleMessage(command), () => this.handleMessage(command));
      } else {
        this.commandHandling = (this.commandHandling ?? Promise.resolve())
          .then(() => this.handleMessage(command), () => this.handleMessage(command));
      }
    });
  }

  private send(connection: LoopbackWsConnection, message: unknown): void {
    connection.sendText(JSON.stringify(message));
  }

  private closeConnection(connection: LoopbackWsConnection, code: number, reason: string): void {
    if (this.connection === connection) {
      this.connection = null;
      this.children.clear();
      this.screencastSession = undefined;
    }
    for (const [id, command] of this.pending) {
      if (command.connection !== connection) continue;
      this.send(connection, { id, ...(command.sessionId ? { sessionId: command.sessionId } : {}),
        error: { code: -32000, message: reason } });
      this.pending.delete(id);
    }
    connection.close(code, reason);
  }

  private isStreamLifecycle(method: string): boolean {
    return method === 'Target.attachToTarget' || method === 'Target.detachFromTarget'
      || method === 'Page.startScreencast' || method === 'Page.stopScreencast'
      || method === 'Page.screencastFrameAck';
  }

  private async handleMessage(command: PendingCommand): Promise<void> {
    const { id, method, params, sessionId, connection } = command;
    if (!this.pending.has(id)) return;
    try {
      if (['Browser.close', 'Target.closeTarget', 'Target.createTarget', 'Page.close'].includes(method)) {
        throw new Error('Command is not supported by the single-tab relay');
      }
      let result: unknown;
      if (!sessionId && method === 'Browser.getVersion') {
        result = { protocolVersion: '1.3', product: 'Chrome/Extension-Bridge', revision: '', userAgent: 'CDP-Bridge' };
      } else if (!sessionId && method === 'Browser.setDownloadBehavior') {
        result = {};
      } else if (!sessionId && method === 'Target.setAutoAttach') {
        result = {};
        if (params?.autoAttach === true) {
          this.send(connection, { method: 'Target.attachedToTarget', params: {
            sessionId: this.sessionId, targetInfo: { ...this.targetInfo, attached: true }, waitingForDebugger: false,
          } });
        }
      } else if (!sessionId && method === 'Target.getTargetInfo') {
        result = {};
      } else if (!sessionId && method === 'Target.attachToBrowserTarget') {
        result = { sessionId: this.browserSessionId };
      } else if (method === 'Target.attachToTarget') {
        if (params?.targetId !== this.targetInfo?.targetId || params?.flatten !== true) {
          throw new Error('Only the connected tab can be attached');
        }
        const childSessionId = `screencast-${randomBytes(16).toString('hex')}`;
        this.children.add(childSessionId);
        this.screencastSession = childSessionId;
        result = { sessionId: childSessionId };
      } else if (method === 'Target.detachFromTarget') {
        const childSessionId = params?.sessionId;
        if (typeof childSessionId !== 'string') throw new Error('Missing CDP session');
        if (!this.children.has(childSessionId)) throw new Error('Unknown CDP session');
        this.children.delete(childSessionId);
        if (this.screencastSession === childSessionId) this.screencastSession = undefined;
        result = {};
      } else {
        const childSessionId = sessionId && sessionId !== this.sessionId ? sessionId : undefined;
        if (childSessionId && !this.children.has(childSessionId)) throw new Error('Unknown CDP session');
        result = await this.bridge.sendCdpCommand(this.browserId, this.tabId, method, params,
          childSessionId?.startsWith('screencast-') ? undefined : childSessionId);
      }
      if (this.pending.has(id)) {
        this.send(connection, { id, ...(sessionId ? { sessionId } : {}), result: result ?? {} });
      }
    } catch (error) {
      if (this.pending.has(id)) {
        this.send(connection, { id, ...(sessionId ? { sessionId } : {}), error: { code: -32000, message: error instanceof Error ? error.message : 'CDP command failed' } });
      }
    } finally {
      this.pending.delete(id);
    }
  }
}
