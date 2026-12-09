import http from 'node:http';
import type net from 'node:net';
import { createHash } from 'node:crypto';
import { UserError } from '../storage/domain.ts';
import { BRIDGE_WS_PATH, DEFAULT_BRIDGE_PORT, MAX_BRIDGE_PAYLOAD_BYTES } from './browser-bridge-contract.ts';

const WS_MAGIC_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const WIRE_FORBIDDEN_CLOSE_CODES = new Set([1004, 1005, 1006, 1015]);

function isValidWireCloseCode(code: number): boolean {
  return (code >= 1000 && code <= 1014 && !WIRE_FORBIDDEN_CLOSE_CODES.has(code))
    || (code >= 3000 && code <= 4999);
}

export function computeWsAcceptKey(key: string): string {
  return createHash('sha1').update(`${key}${WS_MAGIC_GUID}`).digest('base64');
}

export function encodeWsFrame(opcode: number, payload: Buffer): Buffer {
  const head = 0x80 | (opcode & 0x0f);
  const len = payload.length;
  if (len < 126) return Buffer.concat([Buffer.from([head, len]), payload]);
  if (len < 65536) {
    const header = Buffer.alloc(4);
    header.writeUInt8(head, 0);
    header.writeUInt8(126, 1);
    header.writeUInt16BE(len, 2);
    return Buffer.concat([header, payload]);
  }
  const header = Buffer.alloc(10);
  header.writeUInt8(head, 0);
  header.writeUInt8(127, 1);
  header.writeBigUInt64BE(BigInt(len), 2);
  return Buffer.concat([header, payload]);
}

export interface LoopbackWsConnection {
  readonly origin?: string;
  /** False once the socket is gone; callers must not register work on a closed peer. */
  isOpen(): boolean;
  sendText(text: string): void;
  close(code?: number, reason?: string): void;
  onMessage(handler: (text: string) => void): void;
  onClose(handler: (code: number, reason: string) => void): void;
}

export interface LoopbackWsServerOptions {
  port?: number;
  path?: string;
  maxPayloadBytes?: number;
  heartbeatIntervalMs?: number;
  isOriginAllowed?: (origin: string | undefined) => boolean;
  onConnection: (conn: LoopbackWsConnection) => void;
}

function httpReject(socket: net.Socket, status: number, label: string) {
  if (!socket.destroyed && socket.writable) {
    socket.end(`HTTP/1.1 ${status} ${label}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }
}

function truncateUtf8(text: string, maxBytes: number): Buffer {
  let used = 0;
  let endIndex = 0;
  for (const ch of text) {
    const byteLen = Buffer.byteLength(ch, 'utf8');
    if (used + byteLen > maxBytes) break;
    used += byteLen;
    endIndex += ch.length;
  }
  return Buffer.from(text.slice(0, endIndex), 'utf8');
}

function closeFramePayload(code: number, reason: string): Buffer {
  const safeCode = isValidWireCloseCode(code) ? code : 1000;
  const reasonBuf = truncateUtf8(reason, 123);
  const payload = Buffer.alloc(2 + reasonBuf.length);
  payload.writeUInt16BE(safeCode, 0);
  reasonBuf.copy(payload, 2);
  return payload;
}

function defaultOriginAllowed(origin: string | undefined): boolean {
  return origin === undefined || /^chrome-extension:\/\/[a-z0-9-]+$/i.test(origin);
}

export class LoopbackWsServer {
  private readonly requestedPort: number;
  private readonly path: string;
  private readonly maxPayloadBytes: number;
  private readonly heartbeatIntervalMs: number;
  private readonly isOriginAllowed: (origin: string | undefined) => boolean;
  private readonly onConnection: (conn: LoopbackWsConnection) => void;
  private readonly connections = new Set<{
    close: (code?: number, reason?: string) => void;
    destroy: () => void;
    heartbeat: () => void;
  }>();
  private server: http.Server | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private boundPort: number | null = null;
  private startingPromise: Promise<number> | null = null;
  private closingPromise: Promise<void> | null = null;

  constructor(options: LoopbackWsServerOptions) {
    this.requestedPort = options.port ?? DEFAULT_BRIDGE_PORT;
    this.path = options.path ?? BRIDGE_WS_PATH;
    this.maxPayloadBytes = options.maxPayloadBytes ?? MAX_BRIDGE_PAYLOAD_BYTES;
    this.heartbeatIntervalMs = options.heartbeatIntervalMs ?? 20_000;
    this.isOriginAllowed = options.isOriginAllowed ?? defaultOriginAllowed;
    this.onConnection = options.onConnection;
  }

  get port(): number | null {
    return this.boundPort;
  }

  async start(): Promise<number> {
    if (this.boundPort !== null) return this.boundPort;
    if (this.startingPromise) return this.startingPromise;
    const server = http.createServer((_req, res) => {
      res.writeHead(426, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Upgrade Required');
    });
    server.on('upgrade', (req, socket: net.Socket, head) => this.handleUpgrade(req, socket, head));
    this.startingPromise = new Promise<number>((resolve, reject) => {
      const onStartupError = (error: NodeJS.ErrnoException) => {
        this.server = null;
        this.boundPort = null;
        if (error.code === 'EADDRINUSE') {
          reject(new UserError(`浏览器桥接端口 ${this.requestedPort} 已被占用，可设置 GOALLEAD_BRIDGE_PORT 更改端口。`, 409));
          return;
        }
        reject(error);
      };
      server.once('error', onStartupError);
      server.listen(this.requestedPort, '127.0.0.1', () => {
        server.off('error', onStartupError);
        server.on('error', () => {});
        const address = server.address();
        if (!address || typeof address === 'string') {
          server.close();
          reject(new Error('无法解析桥接服务监听端口。'));
          return;
        }
        this.server = server;
        this.boundPort = address.port;
        if (this.heartbeatIntervalMs > 0) {
          this.heartbeatTimer = setInterval(() => {
            for (const entry of [...this.connections]) entry.heartbeat();
          }, this.heartbeatIntervalMs);
          this.heartbeatTimer.unref?.();
        }
        resolve(address.port);
      });
    }).finally(() => {
      this.startingPromise = null;
    });
    return this.startingPromise;
  }

  async close(): Promise<void> {
    if (this.closingPromise) return this.closingPromise;
    this.closingPromise = (async () => {
      try { await this.startingPromise; } catch { /* Start failed; proceed with cleanup. */ }
      try {
        if (this.heartbeatTimer) {
          clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        const server = this.server;
        this.server = null;
        this.boundPort = null;
        for (const entry of [...this.connections]) entry.close(1001, 'Server shutting down');
        if (this.connections.size > 0) await new Promise(resolve => setTimeout(resolve, 20));
        for (const entry of [...this.connections]) entry.destroy();
        if (!server) return;
        await new Promise<void>(resolve => server.close(() => resolve()));
      } finally {
        this.closingPromise = null;
      }
    })();
    return this.closingPromise;
  }

  private handleUpgrade(req: http.IncomingMessage, socket: net.Socket, head: Buffer) {
    const onUpgradeError = () => { socket.destroy(); };
    socket.on('error', onUpgradeError);
    if (req.method !== 'GET') {
      httpReject(socket, 405, 'Method Not Allowed');
      return;
    }
    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    } catch {
      httpReject(socket, 400, 'Bad Request');
      return;
    }
    if (pathname !== this.path) {
      httpReject(socket, 404, 'Not Found');
      return;
    }
    if (!this.isOriginAllowed(req.headers.origin)) {
      httpReject(socket, 403, 'Forbidden');
      return;
    }
    const keyHeader = req.headers['sec-websocket-key'];
    const key = Array.isArray(keyHeader) ? keyHeader[0] : keyHeader;
    if (req.headers.upgrade?.toLowerCase() !== 'websocket' || req.headers['sec-websocket-version'] !== '13' || !key?.trim()) {
      httpReject(socket, 400, 'Bad Request');
      return;
    }
    socket.setNoDelay(true);
    socket.write([
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${computeWsAcceptKey(key.trim())}`,
      '', '',
    ].join('\r\n'));
    this.attachSocket(socket, head, onUpgradeError, req.headers.origin);
  }

  private attachSocket(socket: net.Socket, head: Buffer, onUpgradeError: () => void, origin?: string) {
    let chunks: Buffer[] = [];
    let bufferedBytes = 0;
    let fragmentChunks: Buffer[] = [];
    let fragmentTotal = 0;
    let inFragment = false;
    let closeSent = false;
    let closeEmitted = false;
    let closeCode = 1006;
    let closeReason = 'Socket closed';
    let destroyTimer: ReturnType<typeof setTimeout> | null = null;
    let messageHandler: ((text: string) => void) | null = null;
    let closeHandler: ((code: number, reason: string) => void) | null = null;
    let lastSeenAt = Date.now();
    const utf8 = new TextDecoder('utf-8', { fatal: true });

    const clearBuffers = () => {
      chunks = [];
      bufferedBytes = 0;
      fragmentChunks = [];
      fragmentTotal = 0;
      inFragment = false;
    };

    const emitClose = (code: number, reason: string) => {
      if (closeEmitted) return;
      closeEmitted = true;
      // 收到对端关闭帧不代表 TCP 已结束：保留销毁计时器并在 socket 真正 close 时再摘除跟踪，
      // 否则半关闭连接会让 close() 永久等待。
      clearBuffers();
      closeHandler?.(code, reason);
    };

    const sendClose = (code?: number, reason = '') => {
      if (closeSent) return;
      closeSent = true;
      closeCode = code ?? 1005;
      closeReason = reason;
      clearBuffers();
      if (!socket.destroyed && socket.writable) {
        const framePayload = code === undefined ? Buffer.alloc(0) : closeFramePayload(code, reason);
        socket.write(encodeWsFrame(0x8, framePayload));
        socket.end();
        destroyTimer = setTimeout(() => {
          if (!socket.destroyed) socket.destroy();
        }, 200);
        destroyTimer.unref();
      }
    };

    const fail = (code: number, reason: string) => {
      sendClose(code, reason);
      emitClose(code, reason);
    };

    const decodeUtf8 = (buf: Buffer): string | null => {
      try {
        return utf8.decode(buf);
      } catch {
        fail(1007, 'Invalid UTF-8');
        return null;
      }
    };

    const readByteAt = (targetIndex: number): number => {
      let offset = 0;
      for (const chunk of chunks) {
        if (targetIndex < offset + chunk.length) return chunk.readUInt8(targetIndex - offset);
        offset += chunk.length;
      }
      throw new RangeError('Byte offset out of bounds');
    };

    const readUInt16At = (start: number): number => (readByteAt(start) << 8) | readByteAt(start + 1);

    const readBigUInt64At = (start: number): bigint => {
      let value = 0n;
      for (let i = 0; i < 8; i++) value = (value << 8n) | BigInt(readByteAt(start + i));
      return value;
    };

    const processBuffer = () => {
      while (!closeSent && bufferedBytes >= 2) {
        const b0 = readByteAt(0);
        const b1 = readByteAt(1);
        const fin = (b0 & 0x80) !== 0;
        const opcode = b0 & 0x0f;
        if ((b0 & 0x70) !== 0) { fail(1002, 'RSV unsupported'); return; }
        if ((b1 & 0x80) === 0) { fail(1002, 'Client frame must be masked'); return; }
        let len = b1 & 0x7f;
        let offset = 2;
        if (len === 126) {
          if (bufferedBytes < 4) return;
          len = readUInt16At(2);
          offset = 4;
        } else if (len === 127) {
          if (bufferedBytes < 10) return;
          const len64 = readBigUInt64At(2);
          if (len64 > BigInt(this.maxPayloadBytes)) { fail(1009, 'Payload too large'); return; }
          len = Number(len64);
          offset = 10;
        }
        if (opcode >= 0x8 && (!fin || len > 125)) { fail(1002, 'Invalid control frame'); return; }
        if (len > this.maxPayloadBytes) { fail(1009, 'Payload too large'); return; }
        // 分片累计长度可在帧头阶段判定，避免为超限消息继续缓冲 payload 或等待对端发送。
        if (opcode === 0x0 && inFragment && fragmentTotal + len > this.maxPayloadBytes) { fail(1009, 'Payload too large'); return; }
        const totalFrameBytes = offset + 4 + len;
        if (bufferedBytes < totalFrameBytes) return;

        const joined = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, bufferedBytes);
        const remaining = joined.subarray(totalFrameBytes);
        chunks = remaining.length > 0 ? [remaining] : [];
        bufferedBytes = remaining.length;

        const mask = joined.subarray(offset, offset + 4);
        const raw = joined.subarray(offset + 4, totalFrameBytes);
        const payload = Buffer.allocUnsafe(len);
        for (let i = 0; i < len; i++) payload.writeUInt8(raw.readUInt8(i) ^ mask.readUInt8(i & 3), i);

        if (opcode === 0x8) {
          if (payload.length === 0) {
            sendClose(undefined, '');
            emitClose(1005, '');
            return;
          }
          if (payload.length === 1) { fail(1002, 'Invalid close frame'); return; }
          const code = payload.readUInt16BE(0);
          if (!isValidWireCloseCode(code)) { fail(1002, 'Invalid close code'); return; }
          let reason = '';
          if (payload.length > 2) {
            const decoded = decodeUtf8(payload.subarray(2));
            if (decoded === null) return;
            reason = decoded;
          }
          sendClose(code, reason);
          emitClose(code, reason);
          return;
        }
        if (opcode === 0x9) {
          if (!socket.destroyed && socket.writable) socket.write(encodeWsFrame(0xA, payload));
          continue;
        }
        if (opcode === 0xA) continue;
        if (opcode === 0x2) { fail(1003, 'Binary frames unsupported'); return; }
        if (opcode === 0x1) {
          if (inFragment) { fail(1002, 'Unexpected text frame during fragmentation'); return; }
          if (fin) {
            const text = decodeUtf8(payload);
            if (text !== null) messageHandler?.(text);
          } else {
            inFragment = true;
            fragmentChunks = [payload];
            fragmentTotal = payload.length;
          }
          continue;
        }
        if (opcode === 0x0) {
          if (!inFragment) { fail(1002, 'Unexpected continuation frame'); return; }
          fragmentTotal += payload.length;
          if (fragmentTotal > this.maxPayloadBytes) { fail(1009, 'Payload too large'); return; }
          fragmentChunks.push(payload);
          if (fin) {
            const combined = Buffer.concat(fragmentChunks);
            fragmentChunks = [];
            fragmentTotal = 0;
            inFragment = false;
            const text = decodeUtf8(combined);
            if (text !== null) messageHandler?.(text);
          }
          continue;
        }
        fail(1002, 'Unsupported opcode');
        return;
      }
    };

    const conn: LoopbackWsConnection = {
      ...(origin !== undefined ? { origin } : {}),
      isOpen: () => !socket.destroyed && !closeSent && socket.writable,
      sendText(text) {
        if (!closeSent && !socket.destroyed && socket.writable) {
          socket.write(encodeWsFrame(0x1, Buffer.from(text, 'utf8')));
        }
      },
      close: sendClose,
      onMessage(handler) { messageHandler = handler; },
      onClose(handler) { closeHandler = handler; },
    };
    const tracker = {
      close: (code?: number, reason?: string) => sendClose(code, reason),
      destroy: () => socket.destroy(),
      // Ping on each tick; a peer that stays silent for two intervals is half-open (e.g. sleep/wake).
      heartbeat: () => {
        if (closeSent || socket.destroyed) return;
        if (Date.now() - lastSeenAt > this.heartbeatIntervalMs * 2) {
          fail(1001, 'Heartbeat timeout');
          socket.destroy();
          emitClose(1001, 'Heartbeat timeout');
          return;
        }
        socket.write(encodeWsFrame(0x9, Buffer.alloc(0)));
      },
    };
    this.connections.add(tracker);

    socket.on('data', (chunk: string | Buffer) => {
      if (closeSent) return;
      const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      if (buf.length === 0) return;
      lastSeenAt = Date.now();
      chunks.push(buf);
      bufferedBytes += buf.length;
      processBuffer();
    });
    socket.on('close', () => {
      emitClose(closeCode, closeReason);
      if (destroyTimer) {
        clearTimeout(destroyTimer);
        destroyTimer = null;
      }
      this.connections.delete(tracker);
    });
    socket.on('error', () => {
      socket.destroy();
      emitClose(closeCode, closeReason);
    });
    socket.off('error', onUpgradeError);

    this.onConnection(conn);
    if (head.length > 0 && !closeSent) {
      chunks.push(head);
      bufferedBytes += head.length;
      processBuffer();
    }
  }
}
