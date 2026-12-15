import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { UserError } from '../src/storage/domain.ts';
import {
  MAX_BRIDGE_PAYLOAD_BYTES,
  extensionMessageSchema,
  openBrowserTabInputSchema,
  respondBrowserPairingInputSchema,
  revokeBrowserPairingInputSchema,
  validateHttpUrl,
  type BrowserCdpEvent,
  type BrowserTabDetachedEvent,
  type BrowserTabUpsertedEvent,
  type HostCommand,
} from '../src/browser/browser-bridge-contract.ts';
import { LoopbackWsServer, computeWsAcceptKey, type LoopbackWsConnection } from '../src/browser/loopback-ws.ts';
import { BrowserBridgeServer } from '../src/browser/browser-bridge.ts';

function encodeClientFrame(opcode: number, payload: Buffer, options: { fin?: boolean; masked?: boolean } = {}) {
  const fin = options.fin ?? true;
  const masked = options.masked ?? true;
  const firstByte = (fin ? 0x80 : 0x00) | (opcode & 0x0f);
  const len = payload.length;
  const headerChunks: Buffer[] = [];
  if (len < 126) {
    headerChunks.push(Buffer.from([firstByte, (masked ? 0x80 : 0x00) | len]));
  } else if (len < 65536) {
    const h = Buffer.alloc(4);
    h.writeUInt8(firstByte, 0);
    h.writeUInt8((masked ? 0x80 : 0x00) | 126, 1);
    h.writeUInt16BE(len, 2);
    headerChunks.push(h);
  } else {
    const h = Buffer.alloc(10);
    h.writeUInt8(firstByte, 0);
    h.writeUInt8((masked ? 0x80 : 0x00) | 127, 1);
    h.writeBigUInt64BE(BigInt(len), 2);
    headerChunks.push(h);
  }
  if (!masked) return Buffer.concat([...headerChunks, payload]);
  const maskKey = randomBytes(4);
  const maskedPayload = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) maskedPayload.writeUInt8(payload.readUInt8(i) ^ maskKey.readUInt8(i & 3), i);
  return Buffer.concat([...headerChunks, maskKey, maskedPayload]);
}

function decodeServerFrame(buffer: Buffer): { opcode: number; payload: Buffer; totalBytes: number } | null {
  if (buffer.length < 2) return null;
  const b0 = buffer.readUInt8(0);
  const b1 = buffer.readUInt8(1);
  const opcode = b0 & 0x0f;
  let len = b1 & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buffer.length < 4) return null;
    len = buffer.readUInt16BE(2);
    offset = 4;
  } else if (len === 127) {
    if (buffer.length < 10) return null;
    len = Number(buffer.readBigUInt64BE(2));
    offset = 10;
  }
  if (buffer.length < offset + len) return null;
  return { opcode, payload: buffer.subarray(offset, offset + len), totalBytes: offset + len };
}

async function rawHttpExchange(port: number, rawRequest: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: '127.0.0.1', port }, () => socket.write(rawRequest));
    const chunks: Buffer[] = [];
    socket.on('data', (chunk: string | Buffer) => chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk));
    socket.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    socket.on('error', reject);
  });
}

async function openRawWsSocket(port: number, origin: string, initialPayload?: Buffer): Promise<{
  socket: net.Socket;
  headers: string;
  readFrame: () => Promise<{ opcode: number; payload: Buffer }>;
}> {
  const key = randomBytes(16).toString('base64');
  const expectedAccept = computeWsAcceptKey(key);
  const socket = net.createConnection({ host: '127.0.0.1', port });
  let buffer: Buffer<ArrayBufferLike> = Buffer.alloc(0);
  const waiters: Array<() => void> = [];
  socket.on('data', (chunk: string | Buffer) => {
    buffer = Buffer.concat([buffer, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
    while (waiters.length) waiters.shift()!();
  });
  const waitMore = () => new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => { cleanup(); reject(err); };
    const onEnd = () => { cleanup(); reject(new Error('Socket closed unexpectedly')); };
    const wake = () => { cleanup(); resolve(); };
    const cleanup = () => { socket.off('error', onError); socket.off('end', onEnd); };
    waiters.push(wake);
    socket.once('error', onError);
    socket.once('end', onEnd);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => {
      const upgradeReq = [
        'GET /bridge HTTP/1.1',
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Origin: ${origin}`,
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        '', '',
      ].join('\r\n');
      socket.write(initialPayload ? Buffer.concat([Buffer.from(upgradeReq), initialPayload]) : upgradeReq);
      resolve();
    });
    socket.once('error', reject);
  });
  while (!buffer.includes('\r\n\r\n')) await waitMore();
  const headerEnd = buffer.indexOf('\r\n\r\n');
  const headers = buffer.subarray(0, headerEnd).toString('utf8');
  buffer = buffer.subarray(headerEnd + 4);
  assert.match(headers, /^HTTP\/1\.1 101 /);
  assert.ok(headers.includes(`Sec-WebSocket-Accept: ${expectedAccept}`), 'Sec-WebSocket-Accept mismatch');
  return {
    socket,
    headers,
    async readFrame() {
      while (true) {
        const parsed = decodeServerFrame(buffer);
        if (parsed) {
          buffer = buffer.subarray(parsed.totalBytes);
          return { opcode: parsed.opcode, payload: parsed.payload };
        }
        await waitMore();
      }
    },
  };
}

test('validateHttpUrl 只放行 http/https 并拒绝危险或带凭据链接', () => {
  assert.equal(validateHttpUrl('http://example.com/a?x=1'), 'http://example.com/a?x=1');
  assert.equal(validateHttpUrl('https://www.baidu.com/s?wd=weather'), 'https://www.baidu.com/s?wd=weather');
  for (const bad of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'chrome://settings',
    'data:text/html,hi',
    'not-a-url',
    'https://user:pass@example.com/path',
  ]) {
    assert.throws(() => validateHttpUrl(bad), UserError, `应拒绝链接: ${bad}`);
  }
});

test('extensionMessageSchema 严格校验协议消息与 .strict() 边界', () => {
  const validTab = {
    tabId: 12,
    windowId: 1,
    title: '百度一下',
    url: 'https://www.baidu.com/',
    active: true,
    pinned: false,
  };
  for (const message of [
    { type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: 'tok-123' },
    { type: 'pair_request', browserId: 'chrome-1', browserName: 'Chrome' },
    { type: 'tabs_snapshot', tabs: [{ ...validTab, openerTabId: 9 }] },
    { type: 'tab_upserted', tab: { ...validTab, openerTabId: 9, debuggerAttached: true } },
    { type: 'tab_removed', tabId: 12 },
    { type: 'response', id: 'req-1', ok: true, result: { opened: 12 } },
    { type: 'cdp_event', tabId: 12, method: 'Page.loadEventFired', params: { timestamp: 1 } },
    { type: 'cdp_detached', tabId: 12, reason: 'target_closed' },
  ]) {
    assert.equal(extensionMessageSchema.safeParse(message).success, true);
  }
  for (const invalid of [
    { type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: 'tok', extra: 1 },
    { type: 'pair_request', browserId: 'chrome-1', browserName: 'Chrome', extra: 1 },
    { type: 'tabs_snapshot', tabs: [{ ...validTab, sneaky: true }] },
    { type: 'tab_upserted', tab: { ...validTab, openerTabId: 0 } },
    { type: 'tab_upserted', tab: { ...validTab, openerTabId: -1 } },
    { type: 'tab_upserted', tab: { ...validTab, openerTabId: 1.5 } },
    { type: 'tab_upserted', tab: { ...validTab, openerTabId: '12' } },
    { type: 'tab_removed', tabId: -1 },
    { type: 'response', id: 'req-1', ok: false, extraField: 'nope' },
    { type: 'unknown_event', foo: 'bar' },
  ]) {
    assert.equal(extensionMessageSchema.safeParse(invalid).success, false);
  }
  const requestId = crypto.randomUUID();
  assert.equal(respondBrowserPairingInputSchema.safeParse({ requestId, approved: true }).success, true);
  assert.equal(respondBrowserPairingInputSchema.safeParse({ requestId, approved: true, extra: 1 }).success, false);
  assert.equal(respondBrowserPairingInputSchema.safeParse({ requestId: 'not-a-uuid', approved: true }).success, false);
  assert.equal(revokeBrowserPairingInputSchema.safeParse({ browserId: 'chrome-1' }).success, true);
  assert.equal(revokeBrowserPairingInputSchema.safeParse({ browserId: 'chrome-1', extra: 1 }).success, false);
});

test('LoopbackWsServer 真实回环支持短帧、16位、64位与多段TCP分片重组', async () => {
  const received: string[] = [];
  const server = new LoopbackWsServer({
    port: 0,
    onConnection(conn) {
      conn.onMessage(text => {
        received.push(text);
        conn.sendText(`echo:${text}`);
      });
    },
  });
  await server.start();
  try {
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/bridge`);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener('open', () => resolve(), { once: true });
      ws.addEventListener('error', () => reject(new Error('WS open failed')), { once: true });
    });
    const sendAndWait = (payload: string) => new Promise<string>(resolve => {
      ws.addEventListener('message', event => resolve(String(event.data)), { once: true });
      ws.send(payload);
    });
    for (const payload of ['ping-hello', 'a'.repeat(2000), 'b'.repeat(70000)]) {
      assert.equal(await sendAndWait(payload), `echo:${payload}`);
    }
    ws.close();

    const chunkedClient = await openRawWsSocket(server.port!, 'chrome-extension://abcdefghijklmnop');
    const bigText = 'c'.repeat(80000);
    const wire = encodeClientFrame(0x1, Buffer.from(bigText, 'utf8'));
    for (let offset = 0; offset < wire.length; offset += 8192) {
      chunkedClient.socket.write(wire.subarray(offset, offset + 8192));
      await new Promise(resolve => setTimeout(resolve, 2));
    }
    const bigReply = await chunkedClient.readFrame();
    assert.equal(bigReply.opcode, 0x1);
    assert.equal(bigReply.payload.toString('utf8'), `echo:${bigText}`);
    assert.equal(received.length, 4);
    chunkedClient.socket.destroy();
  } finally {
    await server.close();
  }
});

test('LoopbackWsServer 拒绝非GET/非Upgrade/空扩展ID和恶意Origin，并支持握手管线首帧', async () => {
  const serverMessages: string[] = [];
  const serverOrigins: Array<string | undefined> = [];
  const server = new LoopbackWsServer({
    port: 0,
    onConnection(conn) {
      serverOrigins.push(conn.origin);
      conn.onMessage(text => {
        serverMessages.push(text);
        conn.sendText(`ack:${text}`);
      });
    },
  });
  await server.start();
  try {
    const plainHttp = await rawHttpExchange(server.port!, `GET /bridge HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\nConnection: close\r\n\r\n`);
    assert.match(plainHttp, /^HTTP\/1\.1 426 Upgrade Required/);

    for (const [label, req] of [
      ['405 Method Not Allowed', [
        'POST /bridge HTTP/1.1', `Host: 127.0.0.1:${server.port}`,
        'Upgrade: websocket', 'Connection: Upgrade',
        'Origin: chrome-extension://abcdefghijklmnop',
        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
        'Sec-WebSocket-Version: 13', '', '',
      ].join('\r\n')],
      ['403 Forbidden', [
        'GET /bridge HTTP/1.1', `Host: 127.0.0.1:${server.port}`,
        'Upgrade: websocket', 'Connection: Upgrade',
        'Origin: https://evil.com',
        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
        'Sec-WebSocket-Version: 13', '', '',
      ].join('\r\n')],
      ['403 Forbidden', [
        'GET /bridge HTTP/1.1', `Host: 127.0.0.1:${server.port}`,
        'Upgrade: websocket', 'Connection: Upgrade',
        'Origin: chrome-extension://',
        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
        'Sec-WebSocket-Version: 13', '', '',
      ].join('\r\n')],
      ['404 Not Found', [
        'GET /other HTTP/1.1', `Host: 127.0.0.1:${server.port}`,
        'Upgrade: websocket', 'Connection: Upgrade',
        'Origin: chrome-extension://abcdefghijklmnop',
        `Sec-WebSocket-Key: ${randomBytes(16).toString('base64')}`,
        'Sec-WebSocket-Version: 13', '', '',
      ].join('\r\n')],
    ] as const) {
      const resp = await rawHttpExchange(server.port!, req);
      assert.ok(resp.startsWith(`HTTP/1.1 ${label}`), `期望 ${label}, 实际: ${resp.split('\r\n')[0]}`);
    }

    const pipelined = encodeClientFrame(0x1, Buffer.from('pipelined-hello'));
    const client = await openRawWsSocket(server.port!, 'chrome-extension://abcdefghijklmnop', pipelined);
    const frame = await client.readFrame();
    assert.equal(frame.opcode, 0x1);
    assert.equal(frame.payload.toString('utf8'), 'ack:pipelined-hello');
    assert.deepEqual(serverMessages, ['pipelined-hello']);
    assert.deepEqual(serverOrigins, ['chrome-extension://abcdefghijklmnop']);
    client.socket.destroy();
  } finally {
    await server.close();
  }
});

test('LoopbackWsServer 遵循 RFC 6455 关闭码与 UTF-8/二进制/分片/未掩码/超限校验', async () => {
  const serverMessages: string[] = [];
  const server = new LoopbackWsServer({
    port: 0,
    maxPayloadBytes: 1024,
    onConnection(conn) {
      conn.onMessage(text => {
        serverMessages.push(text);
        conn.sendText(`got:${text}`);
      });
    },
  });
  await server.start();
  try {
    const client1 = await openRawWsSocket(server.port!, 'chrome-extension://ext1');
    client1.socket.write(encodeClientFrame(0x9, Buffer.from('hb')));
    const pong = await client1.readFrame();
    assert.equal(pong.opcode, 0xA);
    assert.equal(pong.payload.toString('utf8'), 'hb');

    client1.socket.write(Buffer.concat([
      encodeClientFrame(0x1, Buffer.from('hello '), { fin: false }),
      encodeClientFrame(0x0, Buffer.from('world'), { fin: true }),
    ]));
    const echo = await client1.readFrame();
    assert.equal(echo.opcode, 0x1);
    assert.equal(echo.payload.toString('utf8'), 'got:hello world');
    assert.deepEqual(serverMessages, ['hello world']);
    client1.socket.write(encodeClientFrame(0x8, Buffer.alloc(0)));
    const emptyClose = await client1.readFrame();
    assert.equal(emptyClose.opcode, 0x8);
    assert.equal(emptyClose.payload.length, 0);
    client1.socket.destroy();

    const invalidCases: Array<[Buffer, number, string]> = [
      [encodeClientFrame(0x1, Buffer.from('unmasked'), { masked: false }), 1002, '未掩码帧'],
      [encodeClientFrame(0x1, Buffer.alloc(1200, 0x61)), 1009, '超限帧'],
      [encodeClientFrame(0x2, Buffer.from([1, 2, 3])), 1003, '二进制帧'],
      [encodeClientFrame(0x1, Buffer.from([0xff, 0xfe])), 1007, '非法 UTF-8 文本帧'],
      [encodeClientFrame(0x8, Buffer.from([0x03])), 1002, '1 字节 Close 帧'],
      [encodeClientFrame(0x8, Buffer.from([0x03, 0xed])), 1002, '线上禁用关闭码 1005'],
      [encodeClientFrame(0x8, Buffer.concat([Buffer.from([0x03, 0xe8]), Buffer.from([0xff, 0xfe])])), 1007, '非法 UTF-8 关闭原因'],
    ];
    for (const [frame, expectedCode, desc] of invalidCases) {
      const client = await openRawWsSocket(server.port!, 'chrome-extension://extbad');
      client.socket.write(frame);
      const reply = await client.readFrame();
      assert.equal(reply.opcode, 0x8, desc);
      assert.equal(reply.payload.readUInt16BE(0), expectedCode, desc);
      client.socket.destroy();
    }
  } finally {
    await server.close();
  }
});

test('LoopbackWsServer 并发启动一致、冲突后可恢复、长中文关闭原因合法截断且防灌包内存暴涨', async () => {
  const closedEvents: Array<{ code: number; reason: string }> = [];
  const connections: LoopbackWsConnection[] = [];
  const server = new LoopbackWsServer({
    port: 0,
    onConnection(conn) {
      connections.push(conn);
      conn.onClose((code, reason) => closedEvents.push({ code, reason }));
    },
  });
  const [p1, p2] = await Promise.all([server.start(), server.start()]);
  assert.equal(p1, p2);
  assert.ok(p1 > 0);

  const conflict = new LoopbackWsServer({ port: p1, onConnection: () => {} });
  await assert.rejects(
    conflict.start(),
    (error: unknown) => error instanceof UserError
      && error.message.includes(String(p1))
      && error.message.includes('WICK_BRIDGE_PORT'),
  );
  await conflict.close();

  const rawClient = await openRawWsSocket(p1, 'chrome-extension://extclose');
  const longReason = '中文提示'.repeat(20);
  connections[0]!.close(4001, longReason);
  const closeReply = await rawClient.readFrame();
  assert.equal(closeReply.opcode, 0x8);
  assert.equal(closeReply.payload.readUInt16BE(0), 4001);
  const reasonBytes = closeReply.payload.subarray(2);
  assert.ok(reasonBytes.length <= 123);
  const decodedReason = new TextDecoder('utf-8', { fatal: true }).decode(reasonBytes);
  assert.ok(longReason.startsWith(decodedReason));
  rawClient.socket.write(encodeClientFrame(0x1, Buffer.from('after-close-noise')));
  await new Promise(resolve => setTimeout(resolve, 260));
  assert.equal(closedEvents.length, 1);
  assert.equal(closedEvents[0]!.code, 4001);
  rawClient.socket.destroy();

  const ws = new WebSocket(`ws://127.0.0.1:${p1}/bridge`);
  await new Promise<void>(resolve => ws.addEventListener('open', () => resolve(), { once: true }));
  const closeEventPromise = new Promise<CloseEvent>(resolve => ws.addEventListener('close', resolve, { once: true }));
  await server.close();
  const closeEvent = await closeEventPromise;
  assert.equal(closeEvent.code, 1001);
  await server.close();
});

async function connectTestExtension(
  port: number,
  options: {
    onCommand?: (command: HostCommand, send: (msg: unknown) => void) => void;
    origin?: string;
  } = {},
) {
  const ws = options.origin === undefined
    ? new WebSocket(`ws://127.0.0.1:${port}/bridge`)
    : new (WebSocket as unknown as new (url: string, init: { headers: Record<string, string> }) => WebSocket)(
      `ws://127.0.0.1:${port}/bridge`,
      { headers: { origin: options.origin } },
    );
  const received: HostCommand[] = [];
  const messageWaiters: Array<(cmd: HostCommand) => void> = [];
  const closePromise = new Promise<{ code: number; reason: string }>(resolve => {
    ws.addEventListener('close', event => resolve({ code: event.code, reason: event.reason }), { once: true });
  });
  const send = (msg: unknown) => ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  ws.addEventListener('message', event => {
    const parsed = JSON.parse(String(event.data)) as HostCommand;
    received.push(parsed);
    const waiter = messageWaiters.shift();
    if (waiter) waiter(parsed);
    options.onCommand?.(parsed, send);
  });
  await new Promise<void>((resolve, reject) => {
    ws.addEventListener('open', () => resolve(), { once: true });
    ws.addEventListener('error', () => reject(new Error('WS open failed')), { once: true });
  });
  return {
    ws,
    received,
    send,
    closePromise,
    nextCommand(timeoutMs = 2000): Promise<HostCommand> {
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('Timed out waiting for HostCommand')), timeoutMs);
        messageWaiters.push(cmd => {
          clearTimeout(timer);
          resolve(cmd);
        });
      });
    },
  };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 2000) {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error('waitUntil timed out');
    await new Promise(resolve => setTimeout(resolve, 10));
  }
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${label} timed out`)), timeoutMs)),
  ]);
}

async function requestPairing(
  client: Awaited<ReturnType<typeof connectTestExtension>>,
  browserId: string,
  browserName = 'Chrome',
) {
  const pendingPromise = client.nextCommand();
  client.send({ type: 'pair_request', browserId, browserName });
  const pending = await pendingPromise;
  assert.equal(pending.type, 'pair_pending', JSON.stringify({ pending, received: client.received }));
  if (pending.type !== 'pair_pending') throw new Error('Expected pair_pending');
  assert.match(pending.verificationCode, /^\d{4}$/);
  assert.ok(pending.expiresAt > Date.now());
  return pending;
}

async function approvePairing(
  bridge: BrowserBridgeServer,
  client: Awaited<ReturnType<typeof connectTestExtension>>,
  browserId: string,
  browserName = 'Chrome',
) {
  const pending = await requestPairing(client, browserId, browserName);
  const approvedPromise = client.nextCommand();
  await bridge.respondPairing(pending.requestId, true);
  const approved = await approvedPromise;
  assert.equal(approved.type, 'pair_approved');
  if (approved.type !== 'pair_approved') throw new Error('Expected pair_approved');
  assert.equal(approved.browserId, browserId);
  assert.equal(approved.pairingToken.length, 32);
  return approved.pairingToken;
}

test('BrowserBridgeServer 一键审批签发每浏览器独立凭证并立即接收标签树', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-approve-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const changes: Array<{ pending: number; browsers: number; tabs: number }> = [];
  const unsubscribe = bridge.onChange(() => { const tree = bridge.getTree(); changes.push({ pending: tree.pendingPairings.length, browsers: tree.browsers.length, tabs: tree.browsers[0]?.tabs.length ?? 0 }); });
  const port = await bridge.start();
  const origin = 'chrome-extension://approvedext';
  const chrome = await connectTestExtension(port, { origin });
  try {
    assert.deepEqual(bridge.getTree().pendingPairings, []);
    assert.deepEqual(bridge.getBridgeInfo().pairedBrowsers, []);
    const pending = await requestPairing(chrome, 'chrome-1');
    assert.deepEqual(bridge.getTree().pendingPairings, [{
      requestId: pending.requestId,
      browserId: 'chrome-1',
      browserName: 'Chrome',
      verificationCode: pending.verificationCode,
      createdAt: bridge.getTree().pendingPairings[0]!.createdAt,
      expiresAt: pending.expiresAt,
    }]);
    const approvedPromise = chrome.nextCommand();
    await bridge.respondPairing(pending.requestId, true);
    const approved = await approvedPromise;
    if (approved.type !== 'pair_approved') throw new Error('Expected pair_approved');
    assert.equal(approved.pairingToken.length, 32);
    assert.deepEqual(bridge.getTree().pendingPairings, []);
    assert.deepEqual(bridge.getBridgeInfo().pairedBrowsers, [{
      browserId: 'chrome-1', browserName: 'Chrome', approvedAt: bridge.getBridgeInfo().pairedBrowsers[0]!.approvedAt, connected: true,
    }]);
    const persisted = JSON.parse(await readFile(join(dir, 'bridge.json'), 'utf8')) as {
      version: number;
      browsers: Record<string, { token: string; extensionOrigin?: string }>;
    };
    assert.equal(persisted.version, 2);
    assert.equal(persisted.browsers['chrome-1']!.token, approved.pairingToken);
    assert.equal(persisted.browsers['chrome-1']!.extensionOrigin, origin);
    assert.equal((await stat(join(dir, 'bridge.json'))).mode & 0o777, 0o600);

    chrome.send({ type: 'tabs_snapshot', tabs: [{ tabId: 10, windowId: 1, title: '已授权', url: 'https://example.com/', active: true, pinned: false }] });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 1);
    assert.equal(bridge.getTree().browsers[0]!.browserId, 'chrome-1');
    assert.ok(changes.some(change => change.pending === 1));
    assert.ok(changes.some(change => change.pending === 0 && change.browsers === 1));
    assert.ok(changes.some(change => change.tabs === 1));
    chrome.ws.close();
    await waitUntil(() => changes.some(change => change.browsers === 0 && change.pending === 0));
    unsubscribe();
  } finally {
    chrome.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 迁移 v1 配置为无凭证 v2，损坏文件保留原样', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-migrate-'));
  try {
    const file = join(dir, 'bridge.json');
    await writeFile(file, JSON.stringify({ pairingToken: 'legacy-global-token' }), { mode: 0o600 });
    const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
    const port = await bridge.start();
    assert.deepEqual(JSON.parse(await readFile(file, 'utf8')), { version: 2, browsers: {} });
    assert.equal((await stat(file)).mode & 0o777, 0o600);
    assert.deepEqual(bridge.getBridgeInfo().pairedBrowsers, []);
    assert.equal('pairingToken' in bridge.getBridgeInfo(), false);
    const legacy = await connectTestExtension(port);
    legacy.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: 'legacy-global-token' });
    assert.equal((await legacy.closePromise).code, 4001);
    await bridge.close();

    const corruptDir = await mkdtemp(join(tmpdir(), 'codelead-bridge-corrupt-'));
    try {
      const corruptFile = join(corruptDir, 'bridge.json');
      await writeFile(corruptFile, '{not-json', { mode: 0o600 });
      const corrupt = new BrowserBridgeServer({ directory: corruptDir, extensionPath: '/ext/chromium', port: 0 });
      await assert.rejects(corrupt.start(), UserError);
      assert.equal(await readFile(corruptFile, 'utf8'), '{not-json');
      await corrupt.close();
    } finally {
      await rm(corruptDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 并发审批按最新配置串行落盘，不丢失其他浏览器凭证', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-concurrent-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const chrome = await connectTestExtension(port);
  const edge = await connectTestExtension(port);
  try {
    const chromePending = await requestPairing(chrome, 'chrome-1');
    const edgePending = await requestPairing(edge, 'edge-1', 'Edge');
    const chromeApproved = chrome.nextCommand();
    const edgeApproved = edge.nextCommand();
    await Promise.all([
      bridge.respondPairing(chromePending.requestId, true),
      bridge.respondPairing(edgePending.requestId, true),
    ]);
    const approved = await Promise.all([chromeApproved, edgeApproved]);
    const persisted = JSON.parse(await readFile(join(dir, 'bridge.json'), 'utf8')) as {
      browsers: Record<string, { token: string }>;
    };
    assert.deepEqual(Object.keys(persisted.browsers).sort(), ['chrome-1', 'edge-1']);
    for (const command of approved) {
      if (command.type !== 'pair_approved') throw new Error('Expected pair_approved');
      assert.equal(persisted.browsers[command.browserId]?.token, command.pairingToken);
    }
  } finally {
    chrome.ws.close();
    edge.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 重启后独立凭证静默重连，并拒绝跨扩展 Origin 盗用', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-origin-'));
  const origin = 'chrome-extension://rightext';
  const first = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const firstPort = await first.start();
  const initial = await connectTestExtension(firstPort, { origin });
  const token = await approvePairing(first, initial, 'chrome-1');
  initial.ws.close();
  await initial.closePromise;
  await first.close();

  const second = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const secondPort = await second.start();
  const reconnected = await connectTestExtension(secondPort, { origin });
  const thief = await connectTestExtension(secondPort, { origin: 'chrome-extension://otherext' });
  try {
    const welcome = reconnected.nextCommand();
    reconnected.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: token });
    assert.deepEqual(await welcome, { type: 'welcome', browserId: 'chrome-1' });
    thief.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: token });
    assert.equal((await thief.closePromise).code, 4001);
    assert.equal(second.getBridgeInfo().pairedBrowsers[0]?.connected, true);
    assert.equal('pairingToken' in second.getBridgeInfo(), false);
  } finally {
    reconnected.ws.close();
    thief.ws.close();
    await second.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 拒绝后短暂冷却，超时以 4004 清理待审批状态', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-reject-'));
  const bridge = new BrowserBridgeServer({
    directory: dir, extensionPath: '/ext/chromium', port: 0, pairTimeoutMs: 500, rejectionCooldownMs: 40,
  });
  const pendingCounts: number[] = [];
  bridge.onChange(() => pendingCounts.push(bridge.getTree().pendingPairings.length));
  const port = await bridge.start();
  const denied = await connectTestExtension(port);
  const cooled = await connectTestExtension(port);
  const retry = await connectTestExtension(port);
  const expiring = await connectTestExtension(port);
  try {
    const pending = await requestPairing(denied, 'denied-browser');
    const rejection = denied.nextCommand();
    await bridge.respondPairing(pending.requestId, false);
    assert.deepEqual(await rejection, { type: 'pair_rejected', reason: 'denied' });
    assert.equal((await denied.closePromise).code, 4003);
    assert.deepEqual(bridge.getTree().pendingPairings, []);

    const busy = cooled.nextCommand();
    cooled.send({ type: 'pair_request', browserId: 'denied-browser', browserName: 'Chrome' });
    assert.deepEqual(await busy, { type: 'pair_rejected', reason: 'busy' });
    assert.equal((await cooled.closePromise).code, 4008);
    await new Promise(resolve => setTimeout(resolve, 50));
    await requestPairing(retry, 'denied-browser');

    const expiringPendingPromise = expiring.nextCommand();
    const expired = expiring.nextCommand();
    expiring.send({ type: 'pair_request', browserId: 'expired-browser', browserName: 'Chrome' });
    const expiringPending = await expiringPendingPromise;
    assert.equal(expiringPending.type, 'pair_pending');
    if (expiringPending.type !== 'pair_pending') throw new Error('Expected pair_pending');
    assert.match(expiringPending.verificationCode, /^\d{4}$/);
    assert.ok(expiringPending.expiresAt - Date.now() <= 500);
    assert.deepEqual(await expired, { type: 'pair_rejected', reason: 'expired' });
    assert.equal((await expiring.closePromise).code, 4004);
    assert.equal(bridge.getTree().pendingPairings.some(item => item.browserId === 'expired-browser'), false);
    assert.ok(pendingCounts.includes(2));
    assert.equal(pendingCounts.at(-1), 0);
  } finally {
    for (const client of [denied, cooled, retry, expiring]) client.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 同浏览器重复申请替换旧连接，全局队列超过 5 条限流', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-limit-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const first = await connectTestExtension(port);
  const replacement = await connectTestExtension(port);
  const queued = [replacement];
  try {
    await requestPairing(first, 'same-browser');
    const second = await requestPairing(replacement, 'same-browser');
    assert.equal((await first.closePromise).code, 4000);
    assert.deepEqual(bridge.getTree().pendingPairings.map(item => item.requestId), [second.requestId]);
    for (let index = 1; index < 5; index++) {
      const client = await connectTestExtension(port);
      queued.push(client);
      await requestPairing(client, `browser-${index}`);
    }
    const overflow = await connectTestExtension(port);
    queued.push(overflow);
    const rejected = overflow.nextCommand();
    overflow.send({ type: 'pair_request', browserId: 'browser-overflow', browserName: 'Chrome' });
    assert.deepEqual(await rejected, { type: 'pair_rejected', reason: 'busy' });
    assert.equal((await overflow.closePromise).code, 4008);
    assert.equal(bridge.getTree().pendingPairings.length, 5);
  } finally {
    for (const client of [first, ...queued]) client.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 取消授权先 detach 再断开，绝不关闭用户标签并吊销持久凭证', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-revoke-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const commands: HostCommand[] = [];
  const chrome = await connectTestExtension(port, {
    onCommand(command, send) {
      commands.push(command);
      if (command.type === 'debugger_attach' || command.type === 'debugger_detach') {
        send({ type: 'response', id: command.id, ok: true });
      }
    },
  });
  try {
    const token = await approvePairing(bridge, chrome, 'chrome-1');
    chrome.send({ type: 'tabs_snapshot', tabs: [{ tabId: 10, windowId: 1, title: '保留我', url: 'https://example.com/', active: true, pinned: false }] });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 1);
    await bridge.attachDebugger('chrome-1', 10);
    await bridge.revokePairing('chrome-1');
    assert.equal((await chrome.closePromise).code, 4001);
    assert.deepEqual(commands.filter(command => command.type === 'debugger_detach').map(command => command.type === 'debugger_detach' && command.tabId), [10]);
    assert.equal(commands.some(command => !['pair_pending', 'pair_approved', 'debugger_attach', 'debugger_detach'].includes(command.type)), false);
    assert.deepEqual(bridge.getBridgeInfo().pairedBrowsers, []);
    assert.deepEqual((JSON.parse(await readFile(join(dir, 'bridge.json'), 'utf8')) as { browsers: unknown }).browsers, {});

    const revoked = await connectTestExtension(port);
    revoked.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: token });
    assert.equal((await revoked.closePromise).code, 4001);
  } finally {
    chrome.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 撤销与重连交错时仍关闭最新会话并吊销凭证', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-revoke-race-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  let notifyDetachStarted = () => {};
  const detachStarted = new Promise<void>(resolve => { notifyDetachStarted = resolve; });
  const chrome = await connectTestExtension(port, {
    onCommand(command, send) {
      if (command.type === 'debugger_attach') send({ type: 'response', id: command.id, ok: true });
      if (command.type === 'debugger_detach') notifyDetachStarted();
    },
  });
  const reconnected = await connectTestExtension(port);
  try {
    const token = await approvePairing(bridge, chrome, 'chrome-1');
    chrome.send({ type: 'tabs_snapshot', tabs: [{ tabId: 10, windowId: 1, title: '保留我', url: 'https://example.com/', active: true, pinned: false }] });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 1);
    await bridge.attachDebugger('chrome-1', 10);

    const revocation = bridge.revokePairing('chrome-1');
    await detachStarted;
    const welcome = reconnected.nextCommand();
    reconnected.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: token });
    assert.deepEqual(await welcome, { type: 'welcome', browserId: 'chrome-1' });
    assert.equal((await chrome.closePromise).code, 4000);
    await revocation;

    await waitUntil(() => bridge.getTree().browsers.length === 0);
    assert.equal((await reconnected.closePromise).code, 4001);
    assert.deepEqual(bridge.getBridgeInfo().pairedBrowsers, []);
    assert.equal(reconnected.received.some(command => !['welcome'].includes(command.type)), false);
  } finally {
    chrome.ws.close();
    reconnected.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 撤销落盘失败时保留凭证和可用会话', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-revoke-persist-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const chrome = await connectTestExtension(port, {
    onCommand(command, send) {
      if (command.type === 'focus_tab') send({ type: 'response', id: command.id, ok: true });
    },
  });
  try {
    await approvePairing(bridge, chrome, 'chrome-1');
    chrome.send({ type: 'tabs_snapshot', tabs: [{ tabId: 10, windowId: 1, title: '保留我', url: 'https://example.com/', active: true, pinned: false }] });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 1);
    const file = join(dir, 'bridge.json');
    const backup = join(dir, 'bridge-backup.json');
    await rename(file, backup);
    await mkdir(file);
    try {
      await assert.rejects(bridge.revokePairing('chrome-1'));
      assert.equal(bridge.getBridgeInfo().pairedBrowsers[0]?.connected, true);
      await bridge.focusTab('chrome-1', 10);
      assert.equal(bridge.getTree().browsers[0]?.tabs[0]?.title, '保留我');
    } finally {
      await rm(file, { recursive: true, force: true });
      await rename(backup, file);
    }
  } finally {
    chrome.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 未授权的对象继承键按无效凭证处理', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-own-credential-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const unknown = await connectTestExtension(port);
  try {
    unknown.send({ type: 'hello', browserId: '__proto__', browserName: 'Chrome', pairingToken: 'not-a-credential' });
    assert.equal((await unknown.closePromise).code, 4001);
    assert.deepEqual(bridge.getTree().browsers, []);
  } finally {
    unknown.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 认证超时/非hello首帧用可重试 4002，错码仍用 4001，畸形载荷 1008', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-auth-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0, authTimeoutMs: 80 });
  const port = await bridge.start();
  try {
    const silent = await connectTestExtension(port);
    assert.equal((await silent.closePromise).code, 4002, '认证超时是可重试的瞬时错误，不得擦除配对凭证');

    const noHello = await connectTestExtension(port);
    noHello.send({ type: 'tabs_snapshot', tabs: [] });
    assert.equal((await noHello.closePromise).code, 4002);

    const badToken = await connectTestExtension(port);
    badToken.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: 'wrong-token-000000' });
    assert.equal((await badToken.closePromise).code, 4001);

    const badJson = await connectTestExtension(port);
    badJson.send('{broken');
    assert.equal((await badJson.closePromise).code, 1008);

    const badSchema = await connectTestExtension(port);
    badSchema.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: 'invalid', extra: true });
    assert.equal((await badSchema.closePromise).code, 1008);

    assert.deepEqual(bridge.getTree().browsers, []);

    const dupHello = await connectTestExtension(port);
    const dupToken = await approvePairing(bridge, dupHello, 'chrome-dup');
    dupHello.send({ type: 'hello', browserId: 'chrome-spoof', browserName: 'Edge', pairingToken: dupToken });
    assert.equal((await dupHello.closePromise).code, 1008);
    await waitUntil(() => bridge.getTree().browsers.length === 0);
  } finally {
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 支持 Chrome + Edge 并发父子树同步、重连替换与断连隔离', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-tree-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  try {
    const chrome = await connectTestExtension(port);
    const edge = await connectTestExtension(port);
    await approvePairing(bridge, chrome, 'chrome-1');
    await approvePairing(bridge, edge, 'edge-1', 'Edge');

    chrome.send({
      type: 'tabs_snapshot',
      tabs: [
        { tabId: 10, windowId: 1, title: '百度', url: 'https://www.baidu.com/', active: true, pinned: false },
        { tabId: 11, windowId: 1, title: 'GitHub', url: 'https://github.com/', active: false, pinned: true },
      ],
    });
    edge.send({
      type: 'tabs_snapshot',
      tabs: [
        { tabId: 20, windowId: 2, title: 'Bing', url: 'https://www.bing.com/', active: true, pinned: false },
      ],
    });
    await waitUntil(() => bridge.getTree().browsers.length === 2
      && bridge.getTree().browsers.find(b => b.browserId === 'chrome-1')?.tabs.length === 2
      && bridge.getTree().browsers.find(b => b.browserId === 'edge-1')?.tabs.length === 1);

    chrome.send({
      type: 'tab_upserted',
      tab: { tabId: 11, windowId: 1, title: 'GitHub Home', url: 'https://github.com/home', active: true, pinned: true },
    });
    chrome.send({
      type: 'tab_upserted',
      tab: { tabId: 12, windowId: 1, title: 'Docs', url: 'https://docs.example.com/', active: false, pinned: false },
    });
    chrome.send({ type: 'tab_removed', tabId: 10 });
    await waitUntil(() => {
      const c = bridge.getTree().browsers.find(b => b.browserId === 'chrome-1');
      return !!c && c.tabs.map(t => t.tabId).join(',') === '11,12';
    });

    const chromeTabs = bridge.getTree().browsers.find(b => b.browserId === 'chrome-1')!.tabs;
    assert.equal(chromeTabs[0]!.active, true);
    assert.equal(chromeTabs[0]!.title, 'GitHub Home');
    assert.equal(chromeTabs[1]!.active, false);

    // 同 browserId 重连应替换旧连接且不被旧连接关闭事件误删
    const chromeReconnected = await connectTestExtension(port);
    const persistedToken = (JSON.parse(await readFile(join(dir, 'bridge.json'), 'utf8')) as { browsers: Record<string, { token: string }> }).browsers['chrome-1']!.token;
    const reconnectWelcome = chromeReconnected.nextCommand();
    chromeReconnected.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: persistedToken });
    assert.deepEqual(await reconnectWelcome, { type: 'welcome', browserId: 'chrome-1' });
    assert.equal((await chrome.closePromise).code, 4000);
    chromeReconnected.send({
      type: 'tabs_snapshot',
      tabs: [{ tabId: 15, windowId: 1, title: 'Reconnected', url: 'https://example.com/', active: true, pinned: false }],
    });
    await waitUntil(() => bridge.getTree().browsers.find(b => b.browserId === 'chrome-1')?.tabs[0]?.tabId === 15);

    // Edge 断开仅移除 Edge，Chrome 保持不变
    edge.ws.close();
    await waitUntil(() => bridge.getTree().browsers.length === 1);
    assert.equal(bridge.getTree().browsers[0]!.browserId, 'chrome-1');
    chromeReconnected.ws.close();
    await waitUntil(() => bridge.getTree().browsers.length === 0);
  } finally {
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer focusTab 与 openTab 执行安全校验、转发与超时/错误上报', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-tabs-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0, requestTimeoutMs: 120 });
  const port = await bridge.start();
  try {
    let hangNext = false;
    let failNext = false;
    const chrome = await connectTestExtension(port, {
      onCommand(cmd, send) {
        if (!('id' in cmd) || hangNext) return;
        if (failNext) {
          failNext = false;
          send({ type: 'response', id: cmd.id, ok: false, error: 'Tab locked' });
          return;
        }
        if (cmd.type === 'focus_tab') send({ type: 'response', id: cmd.id, ok: true });
        if (cmd.type === 'open_tab') send({ type: 'response', id: cmd.id, ok: true, result: { tabId: 99 } });
        if (cmd.type === 'close_tab') send({ type: 'response', id: cmd.id, ok: true });
      },
    });
    await approvePairing(bridge, chrome, 'chrome-1');
    chrome.send({
      type: 'tabs_snapshot', focusedWindowId: 1,
      tabs: [{ tabId: 10, windowId: 1, title: '百度', url: 'https://www.baidu.com/', active: true, pinned: false }],
    });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 1);

    await bridge.focusTab('chrome-1', 10);
    const opened = await bridge.openTab('chrome-1', 'https://www.baidu.com/s?wd=weather');
    assert.deepEqual(opened, { tabId: 99 });
    assert.deepEqual(bridge.getActiveForegroundTab(), {
      browserId: 'chrome-1', browserName: 'Chrome', tabId: 10, title: '百度', url: 'https://www.baidu.com/',
    });
    await bridge.openTab('chrome-1', 'https://example.com/background', { background: false });
    assert.equal((chrome.received.at(-1) as { background?: boolean }).background, false);
    await bridge.openTab('chrome-1', 'https://example.com/background', { background: true, groupTitle: 'Wick' });
    assert.deepEqual(
      { background: (chrome.received.at(-1) as { background?: boolean }).background, groupTitle: (chrome.received.at(-1) as { groupTitle?: string }).groupTitle },
      { background: true, groupTitle: 'Wick' },
    );
    await bridge.closeTab('chrome-1', 99);
    assert.equal((chrome.received.at(-1) as { type: string }).type, 'close_tab');
    await assert.rejects(bridge.closeTab('chrome-1', 0), (err: unknown) => err instanceof UserError && err.status === 400);
    await assert.rejects(bridge.closeTab('missing-browser', 99), (err: unknown) => err instanceof UserError && err.status === 404);

    chrome.send({
      type: 'tabs_snapshot', focusedWindowId: 1,
      tabs: [{ tabId: 10, windowId: 1, title: '凭据页', url: 'https://user:pass@example.org/', active: true, pinned: false }],
    });
    await waitUntil(() => Boolean(bridge.getTree().browsers[0]?.tabs[0]?.url.includes('user:pass')));
    assert.equal(bridge.getActiveForegroundTab(), null, '前台标签含凭据时必须拒绝返回');

    const countBeforeDangerous = chrome.received.length;
    for (const badUrl of ['javascript:alert(1)', 'file:///etc/passwd', 'chrome://settings']) {
      await assert.rejects(bridge.openTab('chrome-1', badUrl), UserError);
    }
    assert.equal(chrome.received.length, countBeforeDangerous);

    await assert.rejects(bridge.focusTab('missing-browser', 10), (err: unknown) => err instanceof UserError && err.status === 404);
    await assert.rejects(bridge.focusTab('chrome-1', 999), (err: unknown) => err instanceof UserError && err.status === 404);

    failNext = true;
    await assert.rejects(
      bridge.focusTab('chrome-1', 10),
      (err: unknown) => err instanceof UserError && err.message.includes('Tab locked'),
    );

    hangNext = true;
    await assert.rejects(
      bridge.focusTab('chrome-1', 10),
      (err: unknown) => err instanceof UserError && err.status === 504,
    );
    chrome.ws.close();
  } finally {
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 支持单标签 CDP 转发、端口冲突状态上报，且 close() 绝不发关闭标签/窗口指令', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-cdp-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();

  const conflictDir = await mkdtemp(join(tmpdir(), 'codelead-bridge-conflict-'));
  const conflictBridge = new BrowserBridgeServer({ directory: conflictDir, extensionPath: '/ext/chromium', port });
  try {
    await assert.rejects(conflictBridge.start(), UserError);
    const conflictTree = conflictBridge.getTree();
    assert.equal(conflictTree.running, false);
    assert.equal(conflictTree.port, null);
    assert.ok(conflictTree.error?.includes(String(port)));
    assert.deepEqual(conflictBridge.getBridgeInfo().pairedBrowsers, []);

    const detachedTabIds: number[] = [];
    let hangCdp = false;
    const chrome = await connectTestExtension(port, {
      onCommand(cmd, send) {
        if (cmd.type === 'debugger_attach') send({ type: 'response', id: cmd.id, ok: true });
        if (cmd.type === 'debugger_detach') {
          detachedTabIds.push(cmd.tabId);
          send({ type: 'response', id: cmd.id, ok: true });
        }
        if (cmd.type === 'debugger_send') {
          if (hangCdp) return;
          send({ type: 'response', id: cmd.id, ok: true, result: { frameId: 'f1', echoedMethod: cmd.method } });
          send({ type: 'cdp_event', tabId: cmd.tabId, method: 'Page.loadEventFired', params: { timestamp: 42 } });
        }
      },
    });
    await approvePairing(bridge, chrome, 'chrome-1');
    chrome.send({ type: 'heartbeat' });
    chrome.send({
      type: 'tabs_snapshot',
      tabs: [
        { tabId: 10, windowId: 1, title: '百度', url: 'https://www.baidu.com/', active: true, pinned: false },
        { tabId: 11, windowId: 1, title: 'GitHub', url: 'https://github.com/', active: false, pinned: false },
      ],
    });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 2);

    await assert.rejects(
      bridge.sendCdpCommand('chrome-1', 10, 'Page.navigate', { url: 'https://example.com' }),
      (err: unknown) => err instanceof UserError && err.status === 409,
    );

    const events: BrowserCdpEvent[] = [];
    const unsubBad = bridge.onCdpEvent(() => { throw new Error('listener boom'); });
    const unsub = bridge.onCdpEvent(event => events.push(event));

    await bridge.attachDebugger('chrome-1', 10);
    assert.equal(bridge.getTree().browsers[0]!.tabs.find(t => t.tabId === 10)?.debuggerAttached, true);
    assert.equal(bridge.getTree().browsers[0]!.tabs.find(t => t.tabId === 11)?.debuggerAttached, false);

    // tab_upserted 更新标题时不能把已附加状态冲成 false
    chrome.send({
      type: 'tab_upserted',
      tab: { tabId: 10, windowId: 1, title: '百度 - 天气', url: 'https://www.baidu.com/s?wd=weather', active: true, pinned: false },
    });
    await waitUntil(() => bridge.getTree().browsers[0]!.tabs.find(t => t.tabId === 10)?.title === '百度 - 天气');
    assert.equal(bridge.getTree().browsers[0]!.tabs.find(t => t.tabId === 10)?.debuggerAttached, true);

    const cdpResult = await bridge.sendCdpCommand('chrome-1', 10, 'Page.navigate', { url: 'https://example.com' });
    assert.deepEqual(cdpResult, { frameId: 'f1', echoedMethod: 'Page.navigate' });
    hangCdp = true;
    await assert.rejects(
      bridge.sendCdpCommand('chrome-1', 10, 'Page.navigate', { url: 'https://example.com' }, undefined, 60),
      (err: unknown) => err instanceof UserError && err.status === 504,
    );
    hangCdp = false;
    await waitUntil(() => events.length === 1);
    assert.deepEqual(events[0], {
      browserId: 'chrome-1',
      tabId: 10,
      method: 'Page.loadEventFired',
      params: { timestamp: 42 },
    });

    // 外部 cdp_detached 仅清除附加标志，不删除标签页
    chrome.send({ type: 'cdp_detached', tabId: 10, reason: 'canceled_by_user' });
    await waitUntil(() => bridge.getTree().browsers[0]!.tabs.find(t => t.tabId === 10)?.debuggerAttached === false);
    assert.equal(bridge.getTree().browsers[0]!.tabs.length, 2);

    // 显式 detachDebugger 与客户端无法伪造 debuggerAttached
    chrome.send({
      type: 'tab_upserted',
      tab: { tabId: 11, windowId: 1, title: 'GitHub', url: 'https://github.com/', active: false, pinned: false, debuggerAttached: true },
    });
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(bridge.getTree().browsers[0]!.tabs.find(t => t.tabId === 11)?.debuggerAttached, false);

    await bridge.attachDebugger('chrome-1', 10);
    await bridge.detachDebugger('chrome-1', 10);
    assert.equal(bridge.getTree().browsers[0]!.tabs.find(t => t.tabId === 10)?.debuggerAttached, false);
    assert.deepEqual(detachedTabIds, [10]);
    detachedTabIds.length = 0;

    unsub();
    unsubBad();

    await bridge.attachDebugger('chrome-1', 10);
    await bridge.attachDebugger('chrome-1', 11);
    await bridge.close();
    assert.equal((await chrome.closePromise).code, 1001);
    assert.deepEqual(detachedTabIds.sort((a, b) => a - b), [10, 11]);

    const allowedTypes = new Set(['welcome', 'pair_pending', 'pair_approved', 'focus_tab', 'open_tab', 'close_tab', 'debugger_attach', 'debugger_detach', 'debugger_send']);
    for (const cmd of chrome.received) {
      assert.ok(allowedTypes.has(cmd.type), `出现禁止下发的指令类型: ${cmd.type}`);
    }
  } finally {
    await conflictBridge.close();
    await bridge.close();
    await rm(conflictDir, { recursive: true, force: true });
    await rm(dir, { recursive: true, force: true });
  }
});

test('MV3 扩展 Manifest 与静态安全边界校验（零关闭标签/窗口、最小权限、仅本机 127.0.0.1）', async () => {
  const manifestRaw = await readFile(new URL('../extensions/chromium/manifest.json', import.meta.url), 'utf8');
  const manifest = JSON.parse(manifestRaw) as {
    manifest_version: number;
    permissions: string[];
    host_permissions?: string[];
    background?: { service_worker?: string; type?: string };
    action?: { default_popup?: string };
  };
  assert.equal(manifest.manifest_version, 3);
  assert.deepEqual([...manifest.permissions].sort(), ['alarms', 'debugger', 'storage', 'tabGroups', 'tabs']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.background?.service_worker, 'background.js');
  assert.equal(manifest.action?.default_popup, 'popup.html');

  const backgroundCode = await readFile(new URL('../extensions/chromium/background.js', import.meta.url), 'utf8');
  const popupJs = await readFile(new URL('../extensions/chromium/popup.js', import.meta.url), 'utf8');
  const popupHtml = await readFile(new URL('../extensions/chromium/popup.html', import.meta.url), 'utf8');

  for (const [name, source] of [['background.js', backgroundCode], ['popup.js', popupJs], ['popup.html', popupHtml]] as const) {
    assert.equal(/windows\.remove|eval\s*\(|new\s+Function/.test(source), false, `${name} 包含禁止调用`);
    assert.equal((source.match(/tabs\.remove/g) ?? []).length, name === 'background.js' ? 1 : 0, `${name} 只允许 close_tab 单标签关闭`);
  }
  assert.match(backgroundCode, /cmd\.type === 'close_tab'[\s\S]{0,500}chrome\.tabs\.remove\(cmd\.tabId\)/);
  assert.match(backgroundCode, /ws:\/\/127\.0\.0\.1:\$\{config\.port\}\/bridge/);
  assert.match(backgroundCode, /isAllowedHttpUrl/);
  assert.match(backgroundCode, /type:\s*['"]pair_request['"]/);
  assert.equal(popupHtml.includes('token-input'), false, '扩展弹窗不得保留手工配对码输入');
  assert.equal(/pairingToken|save_config|toggle-token/.test(`${popupHtml}\n${popupJs}`), false, '弹窗不得读取或提交配对码');
  assert.match(popupHtml, /<details\b/);
  assert.match(popupHtml, /高级选项/);
  assert.equal(/\son[a-z]+\s*=|<script(?![^>]*src="popup\.js")/i.test(popupHtml), false, 'popup.html 不得含内联脚本或事件处理器');
});

test('真实 MV3 background.js 旧凭证升级与 BrowserBridgeServer 回环集成（同步、操作、CDP 转发与安全退出）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-ext-loopback-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0, pairTimeoutMs: 500, rejectionCooldownMs: 100 });
  const port = await bridge.start();

  type Listener<Args extends unknown[]> = (...args: Args) => unknown;
  const createEvent = <Args extends unknown[]>() => {
    const listeners = new Set<Listener<Args>>();
    return {
      addListener(fn: Listener<Args>) { listeners.add(fn); },
      async emit(...args: Args) {
        let result: unknown;
        for (const fn of listeners) result = await fn(...args);
        return result;
      },
    };
  };

  const storageData: Record<string, unknown> = {};
  const pushedStatuses: Array<{ status?: string; lastError?: string; verificationCode?: string }> = [];
  const tabsList: Array<{ id: number; windowId: number; title: string; url: string; favIconUrl?: string; openerTabId?: number; active: boolean; pinned: boolean }> = [
    { id: 101, windowId: 1, title: '百度', url: 'https://www.baidu.com/', active: true, pinned: false },
    { id: 102, windowId: 1, title: 'Big Icon', url: 'https://example.com/', favIconUrl: `data:image/png;base64,${'A'.repeat(5000)}`, active: false, pinned: true },
  ];
  const calls = {
    tabUpdates: [] as Array<{ tabId: number; props: Record<string, unknown> }>,
    windowUpdates: [] as Array<{ windowId: number; props: Record<string, unknown> }>,
    tabCreates: [] as Array<Record<string, unknown>>,
    tabRemoves: [] as number[],
    groupMoves: [] as Array<{ tabIds: number[]; groupId: number }>,
    groupCreates: [] as Array<{ id: number; title?: string; color?: string }>,
    debuggerAttaches: [] as number[],
    debuggerDetaches: [] as number[],
    debuggerCommands: [] as Array<{ tabId: number; sessionId?: string; method: string; params: unknown }>,
  };
  const tabGroups: Array<{ id: number; windowId: number; title: string; color: string }> = [];
  let nextTabId = 103;
  let nextGroupId = 1;

  const onInstalled = createEvent<[]>();
  const onStartup = createEvent<[]>();
  const onAlarm = createEvent<[{ name: string }]>();
  const onCreated = createEvent<[typeof tabsList[number]]>();
  const onUpdated = createEvent<[number, Record<string, unknown>, typeof tabsList[number]]>();
  const onActivated = createEvent<[{ tabId: number; windowId: number }]>();
  const onRemoved = createEvent<[number]>();
  const onFocusChanged = createEvent<[number]>();
  let focusedWindowId = 1;
  const onDebuggerEvent = createEvent<[{ tabId: number; sessionId?: string }, string, unknown]>();
  const onDebuggerDetach = createEvent<[{ tabId: number }, string]>();
  const onMessage = createEvent<[unknown, unknown, (resp: unknown) => void]>();

  const previousChrome = Reflect.get(globalThis, 'chrome');
  const chromeMock = {
    storage: {
      local: {
        async get(keys: string[]) {
          const out: Record<string, unknown> = {};
          for (const k of keys) if (k in storageData) out[k] = storageData[k];
          return out;
        },
        async set(values: Record<string, unknown>) {
          Object.assign(storageData, values);
        },
      },
    },
    alarms: { create() {}, onAlarm },
    runtime: {
      onInstalled,
      onStartup,
      onMessage,
      async sendMessage(message: unknown) {
        if (message && typeof message === 'object' && 'type' in message && (message as { type: unknown }).type === 'bridge_status') {
          const state = (message as { state?: { status?: string; lastError?: string; verificationCode?: string } }).state;
          if (state) pushedStatuses.push(state);
          return undefined;
        }
        return new Promise(resolve => {
          void onMessage.emit(message, {}, resolve);
        });
      },
    },
    tabs: {
      async query() { return tabsList.map(t => ({ ...t })); },
      async get(tabId: number) {
        const found = tabsList.find(t => t.id === tabId);
        if (!found) throw new Error('Tab not found');
        return { ...found };
      },
      async remove(tabId: number) {
        calls.tabRemoves.push(tabId);
        const index = tabsList.findIndex(t => t.id === tabId);
        if (index < 0) throw new Error(`No tab with id: ${tabId}.`);
        tabsList.splice(index, 1);
        await onRemoved.emit(tabId);
      },
      async group(options: { tabIds: number[]; groupId?: number }) {
        const groupId = options.groupId ?? nextGroupId++;
        if (options.groupId === undefined) tabGroups.push({ id: groupId, windowId: 1, title: '', color: 'grey' });
        calls.groupMoves.push({ tabIds: [...options.tabIds], groupId });
        return groupId;
      },
      async update(tabId: number, props: Record<string, unknown>) {
        calls.tabUpdates.push({ tabId, props });
        const found = tabsList.find(t => t.id === tabId);
        if (found) {
          for (const t of tabsList) if (t.windowId === found.windowId) t.active = t.id === tabId;
        }
        return found ? { ...found } : undefined;
      },
      async create(props: Record<string, unknown>) {
        calls.tabCreates.push(props);
        const created = { id: nextTabId++, windowId: 1, title: 'New', url: String(props.url), active: props.active !== false, pinned: false };
        tabsList.push(created);
        return { ...created };
      },
      onCreated,
      onUpdated,
      onActivated,
      onRemoved,
    },
    tabGroups: {
      async query(query: { windowId?: number } = {}) {
        return tabGroups.filter(group => query.windowId === undefined || group.windowId === query.windowId).map(group => ({ ...group }));
      },
      async update(groupId: number, props: { title?: string; color?: string }) {
        const group = tabGroups.find(item => item.id === groupId);
        if (!group) throw new Error('No group with id');
        if (props.title !== undefined) group.title = props.title;
        if (props.color !== undefined) group.color = props.color;
        calls.groupCreates.push({ id: groupId, ...props });
        return { ...group };
      },
    },
    windows: {
      async getLastFocused() { return { id: focusedWindowId }; },
      onFocusChanged,
      async update(windowId: number, props: Record<string, unknown>) {
        calls.windowUpdates.push({ windowId, props });
      },
    },
    debugger: {
      async attach(target: { tabId: number }) { calls.debuggerAttaches.push(target.tabId); },
      async detach(target: { tabId: number }) { calls.debuggerDetaches.push(target.tabId); },
      async sendCommand(target: { tabId: number; sessionId?: string }, method: string, params: unknown) {
        calls.debuggerCommands.push({ ...target, method, params });
        return { frameId: 'ext-f1' };
      },
      onEvent: onDebuggerEvent,
      onDetach: onDebuggerDetach,
    },
  };
  Reflect.set(globalThis, 'chrome', chromeMock);

  const chromeSend = async (msg: unknown) => {
    const chromeObj = Reflect.get(globalThis, 'chrome') as { runtime: { sendMessage: (m: unknown) => Promise<Record<string, unknown>> } };
    return chromeObj.runtime.sendMessage(msg);
  };

  try {
    storageData.browserId = 'legacy-browser-id';
    storageData.pairingToken = 'a'.repeat(24);
    storageData.port = port;
    await import(`../extensions/chromium/background.js?test=${Date.now()}`);
    await waitUntil(() => bridge.getTree().pendingPairings.length === 1);
    assert.equal(bridge.getTree().pendingPairings[0]?.browserId, 'legacy-browser-id');
    await bridge.respondPairing(bridge.getTree().pendingPairings[0]!.requestId, true);

    await waitUntil(() => pushedStatuses.some(s => s.status === 'connected'));
    assert.equal(typeof storageData.pairingToken, 'string');
    assert.equal(String(storageData.pairingToken).length, 32);
    assert.notEqual(storageData.pairingToken, 'a'.repeat(24));
    assert.equal(storageData.browserId, 'legacy-browser-id');
    assert.equal(storageData.port, port);
    assert.equal(storageData.pairingBlocked, '');
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 2);
    const snapTabs = bridge.getTree().browsers[0]!.tabs;
    assert.equal(snapTabs.find(t => t.tabId === 102)?.favIconUrl, undefined, '超长 favIconUrl 应被安全裁剪而非触发 Zod 拒绝');
    assert.equal(Reflect.get(bridge.getTree().browsers[0]!, 'focusedWindowId'), 1);
    focusedWindowId = 2;
    await onFocusChanged.emit(2);
    await waitUntil(() => Reflect.get(bridge.getTree().browsers[0]!, 'focusedWindowId') === 2);
    await onFocusChanged.emit(-1);
    assert.equal(Reflect.get(bridge.getTree().browsers[0]!, 'focusedWindowId'), 2);

    const upsertedEvents: BrowserTabUpsertedEvent[] = [];
    const unsubUpsert = bridge.onTabUpserted(event => upsertedEvents.push(event));
    const extraTab = { id: 104, windowId: 1, title: 'Extra', url: 'https://docs.example.com/', openerTabId: 101, active: false, pinned: false };
    tabsList.push(extraTab);
    await onCreated.emit(extraTab);
    await waitUntil(() => upsertedEvents.some(event => event.tab.tabId === 104 && event.created));
    assert.equal(upsertedEvents.find(event => event.tab.tabId === 104)?.tab.openerTabId, 101);
    assert.equal(bridge.getTree().browsers[0]?.tabs.find(t => t.tabId === 104)?.openerTabId, 101);

    await onUpdated.emit(104, { title: 'Extra Updated' }, { ...extraTab, openerTabId: undefined, title: 'Extra Updated' });
    await onActivated.emit({ tabId: 104, windowId: 1 });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.find(t => t.tabId === 104)?.active === true);
    assert.equal(bridge.getTree().browsers[0]?.tabs.find(t => t.tabId === 104)?.openerTabId, 101);
    assert.equal(upsertedEvents.at(-1)?.created, false);
    assert.equal(upsertedEvents.at(-1)?.tab.openerTabId, 101);

    const invalidOpenerTab = { id: 105, windowId: 1, title: 'Invalid Opener', url: 'https://example.com/105', openerTabId: 0, active: false, pinned: false };
    tabsList.push(invalidOpenerTab);
    await onCreated.emit(invalidOpenerTab);
    await waitUntil(() => Boolean(bridge.getTree().browsers[0]?.tabs.some(t => t.tabId === 105)));
    assert.equal(bridge.getTree().browsers[0]?.tabs.find(t => t.tabId === 105)?.openerTabId, undefined);
    tabsList.splice(tabsList.indexOf(invalidOpenerTab), 1);
    await onRemoved.emit(105);
    tabsList.splice(tabsList.indexOf(extraTab), 1);
    await onRemoved.emit(104);
    await waitUntil(() => !bridge.getTree().browsers[0]?.tabs.some(t => t.tabId === 104 || t.tabId === 105));
    unsubUpsert();

    await bridge.focusTab(bridge.getTree().browsers[0]!.browserId, 102);
    assert.deepEqual(calls.tabUpdates, [{ tabId: 102, props: { active: true } }]);
    assert.deepEqual(calls.windowUpdates, [{ windowId: 1, props: { focused: true } }]);

    const browserId = bridge.getTree().browsers[0]!.browserId;
    const opened = await bridge.openTab(browserId, 'https://www.baidu.com/s?wd=weather');
    assert.deepEqual(opened, { tabId: 103 });
    assert.equal(calls.tabCreates[0]?.url, 'https://www.baidu.com/s?wd=weather');
    assert.equal(calls.tabCreates[0]?.active, true, '未传 background 的历史调用保持前台打开');

    // S04-9：后台建标签不抢焦点，并归入同窗口彩色 Wick 标签组；同组复用而非重复创建
    const background = await bridge.openTab(browserId, 'https://example.com/background', { background: true, groupTitle: 'Wick' });
    assert.equal(calls.tabCreates.at(-1)?.active, false);
    assert.deepEqual(tabGroups, [{ id: 1, windowId: 1, title: 'Wick', color: 'orange' }]);
    assert.deepEqual(calls.groupMoves, [{ tabIds: [background.tabId], groupId: 1 }]);
    const background2 = await bridge.openTab(browserId, 'https://example.com/background-2', { background: true, groupTitle: 'Wick' });
    assert.deepEqual(calls.groupMoves.at(-1), { tabIds: [background2.tabId], groupId: 1 });
    assert.equal(tabGroups.length, 1, '同窗口已有 Wick 组时必须复用');

    // tabGroups 不可用时静默降级为普通后台标签，不失败
    const tabGroupsMock = (chromeMock as { tabGroups?: unknown }).tabGroups;
    delete (chromeMock as { tabGroups?: unknown }).tabGroups;
    const degraded = await bridge.openTab(browserId, 'https://example.com/degraded', { background: true });
    assert.equal(calls.tabCreates.at(-1)?.active, false);
    assert.equal(tabGroups.length, 1);
    (chromeMock as { tabGroups?: unknown }).tabGroups = tabGroupsMock;

    // 只关闭自建标签，且重复关闭幂等；用户原有标签 101/102 不受影响
    for (const tabId of [background.tabId, background2.tabId, degraded.tabId]) {
      await bridge.closeTab(browserId, tabId);
      await bridge.closeTab(browserId, tabId);
    }
    await waitUntil(() => !bridge.getTree().browsers[0]!.tabs.some(tab => tab.tabId !== 101 && tab.tabId !== 102 && tab.tabId !== opened.tabId));
    assert.deepEqual(bridge.getTree().browsers[0]!.tabs.map(tab => tab.tabId).sort((a, b) => a - b), [101, 102, 103]);
    assert.deepEqual([...new Set(calls.tabRemoves)].sort((a, b) => a - b), [background.tabId, background2.tabId, degraded.tabId].sort((a, b) => a - b));
    assert.ok(!calls.tabRemoves.includes(101) && !calls.tabRemoves.includes(102), '用户原有标签绝不可关闭');

    await bridge.attachDebugger(browserId, opened.tabId);
    await bridge.detachDebugger(browserId, opened.tabId);

    const cdpEvents: BrowserCdpEvent[] = [];
    bridge.onCdpEvent(evt => cdpEvents.push(evt));
    await bridge.attachDebugger(browserId, 101);
    const cmdRes = await bridge.sendCdpCommand(browserId, 101, 'Runtime.evaluate', { expression: '1+1' });
    assert.deepEqual(cmdRes, { frameId: 'ext-f1' });
    await onDebuggerEvent.emit({ tabId: 101 }, 'Page.domContentEventFired', { timestamp: 99 });
    await waitUntil(() => cdpEvents.length === 1);
    assert.deepEqual(cdpEvents[0], { browserId, tabId: 101, method: 'Page.domContentEventFired', params: { timestamp: 99 } });
    await bridge.sendCdpCommand(browserId, 101, 'Runtime.evaluate', { expression: '2+2' }, 'child-session');
    assert.deepEqual(calls.debuggerCommands, [
      { tabId: 101, method: 'Runtime.evaluate', params: { expression: '1+1' } },
      { tabId: 101, sessionId: 'child-session', method: 'Runtime.evaluate', params: { expression: '2+2' } },
    ]);
    await onDebuggerEvent.emit({ tabId: 101, sessionId: 'child-session' }, 'Runtime.consoleAPICalled', { type: 'log' });
    await waitUntil(() => cdpEvents.length === 2);
    assert.deepEqual(cdpEvents[1], { browserId, tabId: 101, sessionId: 'child-session', method: 'Runtime.consoleAPICalled', params: { type: 'log' } });

    const detachesBeforeReconnect = calls.debuggerDetaches.filter(id => id === 101).length;
    await chromeSend({ type: 'reconnect' });
    await waitUntil(() => calls.debuggerDetaches.filter(id => id === 101).length === detachesBeforeReconnect + 1);
    await waitUntil(() => {
      const tabs = bridge.getTree().browsers[0]?.tabs;
      return tabs?.length === 3 && tabs.every(t => !t.debuggerAttached);
    });
    assert.equal(bridge.getTree().pendingPairings.length, 0, '升级后的有效凭证应静默重连，不得重复申请');

    await bridge.attachDebugger(browserId, 101);
    await bridge.revokePairing(browserId);
    await waitUntil(() => pushedStatuses.some(s => s.status === 'revoked'));
    assert.equal(storageData.pairingToken, '');
    assert.equal(storageData.pairingBlocked, 'revoked');
    await waitUntil(() => calls.debuggerDetaches.filter(id => id === 101).length === detachesBeforeReconnect + 2);
    await onAlarm.emit({ name: 'wick-bridge-keepalive' });
    await onStartup.emit();
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(bridge.getTree().pendingPairings.length, 0, '取消授权后 alarm/startup 不得自动重新申请');
    assert.equal(bridge.getTree().browsers.length, 0);

    await chromeSend({ type: 'reconnect' });
    await waitUntil(() => bridge.getTree().pendingPairings.length === 1);
    assert.ok(pushedStatuses.some(s => s.status === 'pending_approval' && /^\d{4}$/.test(s.verificationCode ?? '')));
    await bridge.respondPairing(bridge.getTree().pendingPairings[0]!.requestId, false);
    await waitUntil(() => pushedStatuses.some(s => s.status === 'rejected'));
    await onAlarm.emit({ name: 'wick-bridge-keepalive' });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(bridge.getTree().pendingPairings.length, 0, '拒绝后不得自动循环申请');

    await new Promise(resolve => setTimeout(resolve, 120));
    await chromeSend({ type: 'reconnect' });
    await waitUntil(() => bridge.getTree().pendingPairings.length === 1);
    await waitUntil(() => pushedStatuses.some(s => s.status === 'expired'));
    await onAlarm.emit({ name: 'wick-bridge-keepalive' });
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(bridge.getTree().pendingPairings.length, 0, '超时后不得自动循环申请');

    // C3：4004 过期同样进入按 browserId 的冷却窗口，冷却结束后才允许重新申请配对。
    await new Promise(resolve => setTimeout(resolve, 150));
    await chromeSend({ type: 'reconnect' });
    await waitUntil(() => bridge.getTree().pendingPairings.length === 1);
    await bridge.respondPairing(bridge.getTree().pendingPairings[0]!.requestId, true);
    await waitUntil(() => pushedStatuses.some(s => s.status === 'connected'));
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 3);
    await bridge.attachDebugger(browserId, 101);
    await bridge.close();
    await waitUntil(() => pushedStatuses.some(s => s.status === 'disconnected'));
    await waitUntil(() => calls.debuggerDetaches.filter(id => id === 101).length === detachesBeforeReconnect + 3);
    assert.deepEqual(tabsList.map(t => t.id), [101, 102, 103], '扩展在拒绝、取消授权与宿主关闭后不得删除任何用户标签页');
  } finally {
    await chromeSend({ type: 'disconnect' }).catch(() => {});
    await bridge.close();
    if (previousChrome === undefined) Reflect.deleteProperty(globalThis, 'chrome');
    else Reflect.set(globalThis, 'chrome', previousChrome);
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer onTabDetached 仅在外部解除/删表/断连/重连替换时通知，并支持 12 MiB 帧', async () => {
  assert.ok(MAX_BRIDGE_PAYLOAD_BYTES >= 16 * 1024 * 1024);
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-detach-events-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const detachedEvents: BrowserTabDetachedEvent[] = [];
  const unsubscribe = bridge.onTabDetached(event => detachedEvents.push(event));

  const onCommand = (cmd: HostCommand, send: (msg: unknown) => void) => {
    if (cmd.type === 'debugger_attach' || cmd.type === 'debugger_detach') {
      send({ type: 'response', id: cmd.id, ok: true });
    }
  };
  let chrome1: Awaited<ReturnType<typeof connectTestExtension>> | undefined;
  let chrome2: Awaited<ReturnType<typeof connectTestExtension>> | undefined;
  try {
    chrome1 = await connectTestExtension(port, { onCommand });
    await approvePairing(bridge, chrome1, 'chrome-1');
    chrome1.send({
      type: 'tabs_snapshot',
      tabs: [
        { tabId: 10, windowId: 1, title: 'T10', url: 'https://example.com/10', active: true, pinned: false },
        { tabId: 11, windowId: 1, title: 'T11', url: 'https://example.com/11', active: false, pinned: false },
        { tabId: 12, windowId: 1, title: 'T12', url: 'https://example.com/12', active: false, pinned: false },
      ],
    });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 3);

    // 验证大截图级别的 12 MiB 载荷不会触发 1009 断连
    const cdpEvents: BrowserCdpEvent[] = [];
    const unsubCdp = bridge.onCdpEvent(event => cdpEvents.push(event));
    const bigData = 'A'.repeat(12 * 1024 * 1024);
    chrome1.send({ type: 'cdp_event', tabId: 10, method: 'Page.largeEvent', params: { data: bigData } });
    await waitUntil(() => cdpEvents.length === 1);
    assert.equal((cdpEvents[0]!.params as { data: string }).data.length, 12 * 1024 * 1024);
    unsubCdp();

    await bridge.attachDebugger('chrome-1', 10);
    await bridge.attachDebugger('chrome-1', 11);
    await bridge.detachDebugger('chrome-1', 11);
    chrome1.send({ type: 'tab_removed', tabId: 12 });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 2);
    assert.deepEqual(detachedEvents, []);

    chrome1.send({ type: 'cdp_detached', tabId: 10, reason: 'canceled_by_user' });
    await waitUntil(() => detachedEvents.length === 1);
    assert.deepEqual(detachedEvents[0], { browserId: 'chrome-1', tabId: 10, reason: 'canceled_by_user' });

    await bridge.attachDebugger('chrome-1', 10);
    await bridge.attachDebugger('chrome-1', 11);
    chrome1.send({
      type: 'tabs_snapshot',
      tabs: [{ tabId: 10, windowId: 1, title: 'T10', url: 'https://example.com/10', active: true, pinned: false }],
    });
    await waitUntil(() => detachedEvents.length === 2);
    assert.deepEqual(detachedEvents[1], { browserId: 'chrome-1', tabId: 11, reason: 'tab_removed' });

    chrome2 = await connectTestExtension(port, { onCommand });
    const reconnectedToken = (JSON.parse(await readFile(join(dir, 'bridge.json'), 'utf8')) as { browsers: Record<string, { token: string }> }).browsers['chrome-1']!.token;
    const welcome2 = chrome2.nextCommand();
    chrome2.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: reconnectedToken });
    await welcome2;
    await chrome1.closePromise;
    await new Promise(resolve => setTimeout(resolve, 20));
    assert.equal(detachedEvents.length, 3);
    assert.deepEqual(detachedEvents[2], { browserId: 'chrome-1', tabId: 10, reason: 'replaced' });

    chrome2.send({
      type: 'tabs_snapshot',
      tabs: [{ tabId: 20, windowId: 1, title: 'T20', url: 'https://example.com/20', active: true, pinned: false }],
    });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs[0]?.tabId === 20);
    await bridge.attachDebugger('chrome-1', 20);
    chrome2.ws.close(1000, 'bye');
    await chrome2.closePromise;
    await waitUntil(() => detachedEvents.length === 4);
    assert.deepEqual(detachedEvents[3], { browserId: 'chrome-1', tabId: 20, reason: 'disconnected' });
  } finally {
    unsubscribe();
    chrome1?.ws.close();
    chrome2?.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer onTabUpserted 透传 openerTabId、保留谱系并隔离监听异常', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-upsert-events-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const seen: BrowserTabUpsertedEvent[] = [];
  const isolated: BrowserTabUpsertedEvent[] = [];

  const unsubBad = bridge.onTabUpserted(() => {
    throw new Error('listener boom');
  });
  const unsubSeen = bridge.onTabUpserted(event => {
    event.tab.title = 'mutated-by-listener';
    event.tab.openerTabId = 999;
    seen.push(event);
  });
  const unsubIsolated = bridge.onTabUpserted(event => isolated.push(event));

  let chrome: Awaited<ReturnType<typeof connectTestExtension>> | undefined;
  try {
    chrome = await connectTestExtension(port);
    await approvePairing(bridge, chrome, 'chrome-1');
    chrome.send({
      type: 'tabs_snapshot',
      tabs: [{ tabId: 10, windowId: 1, title: 'Opener', url: 'https://www.baidu.com/', active: true, pinned: false }],
    });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 1);

    chrome.send({
      type: 'tab_upserted',
      tab: { tabId: 20, windowId: 1, title: 'Derived', url: 'https://www.baidu.com/s?wd=a', openerTabId: 10, active: true, pinned: false },
    });
    await waitUntil(() => isolated.length === 1);
    assert.equal(seen.length, 1);
    assert.equal(isolated[0]?.created, true);
    assert.equal(isolated[0]?.tab.openerTabId, 10);
    assert.equal(isolated[0]?.tab.title, 'Derived');
    assert.equal(bridge.getTree().browsers[0]?.tabs.find(t => t.tabId === 20)?.title, 'Derived');
    assert.equal(bridge.getTree().browsers[0]?.tabs.find(t => t.tabId === 20)?.openerTabId, 10);

    chrome.send({
      type: 'tab_upserted',
      tab: { tabId: 20, windowId: 1, title: 'Derived Loaded', url: 'https://www.baidu.com/s?wd=a', active: true, pinned: false },
    });
    await waitUntil(() => isolated.length === 2);
    assert.equal(isolated[1]?.created, false);
    assert.equal(isolated[1]?.tab.title, 'Derived Loaded');
    assert.equal(isolated[1]?.tab.openerTabId, 10);
    assert.equal(bridge.getTree().browsers[0]?.tabs.find(t => t.tabId === 20)?.openerTabId, 10);

    assert.equal(seen.length, 2);
    unsubBad();
    unsubSeen();
    chrome.send({
      type: 'tab_upserted',
      tab: { tabId: 20, windowId: 1, title: 'After Unsubscribe', url: 'https://www.baidu.com/s?wd=a', active: true, pinned: false },
    });
    await waitUntil(() => isolated.length === 3);
    assert.equal(seen.length, 2);
  } finally {
    unsubBad();
    unsubSeen();
    unsubIsolated();
    chrome?.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('扩展弹窗与引导文案统一使用 Wick 品牌名且不泄漏 WALLA、GoalLead 或 CodeLead', async () => {
  const popupHtml = await readFile(new URL('../extensions/chromium/popup.html', import.meta.url), 'utf8');
  const popupJs = await readFile(new URL('../extensions/chromium/popup.js', import.meta.url), 'utf8');
  assert.doesNotMatch(popupHtml, /WALLA|GoalLead|CodeLead/);
  assert.doesNotMatch(popupJs, /WALLA|GoalLead|CodeLead/);
  assert.match(popupHtml, /Wick/);
  assert.match(popupJs, /Wick/);
});

test('S04-1：同一连接多次配对请求只保留最新一条，断开后不留幽灵待审批', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-single-pending-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const chrome = await connectTestExtension(port);
  try {
    const first = bridge.getTree().pendingPairings.length;
    assert.equal(first, 0);
    const firstPending = await requestPairing(chrome, 'chrome-a');
    const secondPending = await requestPairing(chrome, 'chrome-b');
    assert.deepEqual(bridge.getTree().pendingPairings.map(item => item.browserId), ['chrome-b']);
    await assert.rejects(bridge.respondPairing(firstPending.requestId, true), /不存在或已失效/);

    const closed = chrome.closePromise;
    chrome.ws.close();
    await withTimeout(closed, 3000, 'socket close');
    await waitUntil(() => bridge.getTree().pendingPairings.length === 0);
    await bridge.respondPairing(secondPending.requestId, true).then(
      () => assert.fail('断开后不得还能批准'),
      (error: unknown) => assert.match(String(error), /不存在或已失效/),
    );
  } finally {
    await bridge.close();
  }
});

test('S04-3：批准写入凭证期间服务关闭必须回滚，不留下永久幽灵凭证', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-close-race-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const chrome = await connectTestExtension(port);
  const pending = await requestPairing(chrome, 'chrome-race');
  const approving = bridge.respondPairing(pending.requestId, true);
  const closing = bridge.close();
  const outcome = await approving.then(() => 'resolved', () => 'rejected');
  await closing;
  const config = JSON.parse(await readFile(join(dir, 'bridge.json'), 'utf8')) as { browsers?: Record<string, unknown> };
  assert.equal(config.browsers?.['chrome-race'], undefined, '关闭期间批准的凭证必须回滚');
  assert.equal(outcome, 'rejected', '关闭期间批准必须显式失败而不是静默成功');
});

test('②：批准落盘期间连接断开不得注册失活会话，且必须回滚本次凭证', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-conn-race-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const chrome = await connectTestExtension(port);
  try {
    const pending = await requestPairing(chrome, 'chrome-conn-race');
    // 故障注入：把待审批连接的存活探针换成“已断开”，模拟写盘期间 socket 掉线。
    const injected = bridge as unknown as { pendingPairings: Map<string, { conn: Record<string, unknown> }> };
    const entry = injected.pendingPairings.get(pending.requestId);
    assert.ok(entry, '待审批记录必须存在');
    entry.conn = { ...entry.conn, isOpen: () => false };

    const outcome = await bridge.respondPairing(pending.requestId, true).then(() => 'resolved', (error: Error) => error);
    const config = JSON.parse(await readFile(join(dir, 'bridge.json'), 'utf8')) as { browsers?: Record<string, unknown> };

    assert.notEqual(outcome, 'resolved', '断线后的批准必须显式失败');
    assert.match((outcome as Error).message, /断开/);
    assert.equal(config.browsers?.['chrome-conn-race'], undefined, '断线期间写入的凭证必须回滚');
    assert.deepEqual(bridge.getBridgeInfo().pairedBrowsers, [], '不得登记任何已完成配对的浏览器');
  } finally {
    await bridge.close();
    await chrome.closePromise.catch(() => {});
  }
});

test('D1/S04-4：未绑定 Origin 的凭证也拒绝携带 Origin 的连接', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-unbound-origin-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const chrome = await connectTestExtension(port);
  try {
    const token = await approvePairing(bridge, chrome, 'chrome-unbound');
    const stranger = await connectTestExtension(port, { origin: 'chrome-extension://spoofedext' });
    stranger.send({ type: 'hello', browserId: 'chrome-unbound', browserName: 'Chrome', pairingToken: token });
    assert.equal((await withTimeout(stranger.closePromise, 3000, 'stranger close')).code, 4001,
      '未绑定 Origin 的凭证只允许无 Origin 的连接');
  } finally {
    chrome.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('C3/S04-4：配对过期（4004）与替换（4000）后按 browserId 冷却', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-close-cooldown-'));
  const bridge = new BrowserBridgeServer({
    directory: dir, extensionPath: '/ext/chromium', port: 0, pairTimeoutMs: 40, rejectionCooldownMs: 5_000,
  });
  const port = await bridge.start();
  const expiring = await connectTestExtension(port);
  const replaced = await connectTestExtension(port);
  const replacement = await connectTestExtension(port);
  try {
    await requestPairing(expiring, 'expired-browser');
    assert.equal((await expiring.closePromise).code, 4004);
    const cooled = await connectTestExtension(port);
    const cooledReply = cooled.nextCommand();
    cooled.send({ type: 'pair_request', browserId: 'expired-browser', browserName: 'Chrome' });
    assert.deepEqual(await cooledReply, { type: 'pair_rejected', reason: 'busy' });
    assert.equal((await cooled.closePromise).code, 4008, '过期的 browserId 在冷却期内必须限流');
    cooled.ws.close();

    await requestPairing(replaced, 'replaced-browser');
    await requestPairing(replacement, 'replaced-browser');
    assert.equal((await replaced.closePromise).code, 4000);
    const afterReplace = await connectTestExtension(port);
    const afterReplaceReply = afterReplace.nextCommand();
    afterReplace.send({ type: 'pair_request', browserId: 'replaced-browser', browserName: 'Chrome' });
    assert.deepEqual(await afterReplaceReply, { type: 'pair_rejected', reason: 'busy' });
    assert.equal((await afterReplace.closePromise).code, 4008, '被替换的 browserId 在冷却期内必须限流');
  } finally {
    for (const client of [expiring, replaced, replacement]) client.ws.close();
    await bridge.close();
    await rm(dir, { recursive: true, force: true });
  }
});

test('S04-4 & S04-8：绑定 Origin 的凭证拒绝无 Origin 连接，打开标签页只接受无凭据 HTTP(S)', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-origin-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const origin = 'chrome-extension://originboundext';
  const chrome = await connectTestExtension(port, { origin });
  try {
    const token = await approvePairing(bridge, chrome, 'chrome-origin');
    const stranger = await connectTestExtension(port);
    stranger.send({ type: 'hello', browserId: 'chrome-origin', browserName: 'Chrome', pairingToken: token });
    assert.equal((await withTimeout(stranger.closePromise, 3000, 'stranger close')).code, 4001,
      '缺失 Origin 的连接不得使用绑定 Origin 的凭证');
    assert.equal(bridge.getTree().browsers.length, 1);
    assert.equal(chrome.ws.readyState, 1, '合法会话不得被误踢');
  } finally {
    chrome.ws.close();
    await bridge.close();
  }
  assert.equal(openBrowserTabInputSchema.safeParse({ browserId: 'chrome-1', url: 'file:///etc/passwd' }).success, false);
  assert.equal(openBrowserTabInputSchema.safeParse({ browserId: 'chrome-1', url: 'javascript:alert(1)' }).success, false);
  assert.equal(openBrowserTabInputSchema.safeParse({ browserId: 'chrome-1', url: 'https://example.com/a?b=1' }).success, true);
});

test('S04-5：扩展冷启动配置单飞、手动断开不自动重连、端口校验与附加后自检归属', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-ext-s04-5-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0, pairTimeoutMs: 5000 });
  const port = await bridge.start();

  const createEvent = () => {
    const listeners = new Set<(...args: never[]) => unknown>();
    return {
      addListener(fn: (...args: never[]) => unknown) { listeners.add(fn); },
      async emit(...args: unknown[]) {
        let result: unknown;
        for (const fn of listeners) result = await (fn as (...a: unknown[]) => unknown)(...args);
        return result;
      },
    };
  };

  const storageData: Record<string, unknown> = { port, manualDisconnect: true };
  const browserIdWrites: string[] = [];
  const alarmCreates: string[] = [];
  const alarmClears: string[] = [];
  const tabGroupTitles: string[] = [];
  const detaches: number[] = [];
  const onMessage = createEvent();
  const previousChrome = Reflect.get(globalThis, 'chrome');
  const chromeMock = {
    storage: {
      local: {
        async get(keys: string[]) {
          await new Promise(resolve => setTimeout(resolve, 20));
          const out: Record<string, unknown> = {};
          for (const k of keys) if (k in storageData) out[k] = storageData[k];
          return out;
        },
        async set(values: Record<string, unknown>) {
          if ('browserId' in values) browserIdWrites.push(String(values.browserId));
          Object.assign(storageData, values);
        },
      },
    },
    alarms: {
      create(name: string) { alarmCreates.push(name); },
      async clear(name?: string) { if (name) alarmClears.push(name); return true; },
      onAlarm: createEvent(),
    },
    runtime: {
      onInstalled: createEvent(),
      onStartup: createEvent(),
      onMessage,
      async sendMessage(message: unknown) {
        if (message && typeof message === 'object' && (message as { type?: string }).type === 'bridge_status') return undefined;
        return new Promise(resolve => { void onMessage.emit(message, {}, resolve); });
      },
    },
    tabGroups: {
      async query() { return []; },
      async update(_groupId: number, props: { title?: string }) { if (props.title) tabGroupTitles.push(props.title); },
    },
    tabs: {
      async query() { return [{ id: 101, windowId: 1, title: 'Tab', url: 'https://example.com/', active: true, pinned: false }]; },
      async get(tabId: number) {
        // 模拟附加调试器期间标签页被用户关闭。
        if (tabId === 101) throw new Error('No tab with id 101');
        return { id: tabId, windowId: 1, title: 'Tab', url: 'https://example.com/' };
      },
      async update(tabId: number) { return { id: tabId, windowId: 1, title: 'Tab', url: 'https://example.com/' }; },
      async create(props: Record<string, unknown>) { return { id: 103, windowId: 1, title: 'New', url: String(props.url) }; },
      async group() { return 7; },
      onCreated: createEvent(), onUpdated: createEvent(), onActivated: createEvent(), onRemoved: createEvent(),
    },
    windows: { async getLastFocused() { return { id: 1 }; }, async update() {}, onFocusChanged: createEvent() },
    debugger: {
      async attach() {},
      async detach(target: { tabId: number }) { detaches.push(target.tabId); },
      async sendCommand() { return {}; },
      onEvent: createEvent(), onDetach: createEvent(),
    },
  };
  Reflect.set(globalThis, 'chrome', chromeMock);
  const chromeSend = async (message: unknown) => {
    const chromeApi = Reflect.get(globalThis, 'chrome') as { runtime: { sendMessage: (m: unknown) => Promise<Record<string, unknown>> } };
    return chromeApi.runtime.sendMessage(message);
  };

  try {
    await import(`../extensions/chromium/background.js?test=s04-5-${Date.now()}`);
    await new Promise(resolve => setTimeout(resolve, 150));
    assert.equal(alarmCreates.length, 0, '手动断开状态冷启动不得重建保活闹钟');
    assert.equal(bridge.getTree().pendingPairings.length, 0, '手动断开状态冷启动不得自动申请连接');

    const [first, second] = await Promise.all([
      chromeSend({ type: 'get_status' }),
      chromeSend({ type: 'get_status' }),
    ]);
    assert.equal(browserIdWrites.length, 1, '冷启动并发读取配置只允许生成一次 browserId');
    assert.equal(first?.browserId, second?.browserId);

    const rejected = await chromeSend({ type: 'save_port', port: 70000 });
    assert.equal(rejected?.port, port, '非法端口不得落盘');
    assert.match(String(rejected?.lastError), /端口/);
    assert.equal(storageData.port, port);

    const saved = await chromeSend({ type: 'save_port', port });
    assert.equal(saved?.port, port);
    await waitUntil(() => bridge.getTree().pendingPairings.length === 1);
    assert.deepEqual(alarmCreates, ['wick-bridge-keepalive']);
    await bridge.respondPairing(bridge.getTree().pendingPairings[0]!.requestId, true);
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 1);

    // D2 Compat：onInstalled 显式清理旧 codelead-bridge-keepalive 并注册 wick-bridge-keepalive
    alarmClears.splice(0);
    alarmCreates.splice(0);
    const runtimeEvents = Reflect.get(globalThis, 'chrome') as {
      runtime: { onInstalled: { emit(): Promise<unknown> }; onStartup: { emit(): Promise<unknown> } };
    };
    await runtimeEvents.runtime.onInstalled.emit();
    await waitUntil(() => alarmCreates.includes('wick-bridge-keepalive'));
    assert.equal(alarmClears.includes('codelead-bridge-keepalive'), true, 'onInstalled 必须清理旧 codelead-bridge-keepalive 闹钟');

    const browserId = String(saved?.browserId);
    storageData.pairingBlocked = 'revoked';
    storageData.manualDisconnect = false;
    alarmCreates.length = 0;
    await runtimeEvents.runtime.onStartup.emit();
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.deepEqual(alarmCreates, [], '被吊销的扩展冷启动不得重建保活闹钟');

    const raceTab = await bridge.openTab(browserId, 'https://example.com/race', { background: true });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.some(tab => tab.tabId === raceTab.tabId) === true);
    assert.deepEqual(tabGroupTitles, ['Wick'], '新建标签默认分组标题必须为 Wick');
    await assert.rejects(bridge.attachDebugger(browserId, 101), /No tab with id 101/);
    assert.deepEqual(detaches, [101], '附加后自检失败必须立刻解除调试器占用');

    const chromeApi = Reflect.get(globalThis, 'chrome') as {
      debugger: { attach(target: { tabId: number }, version: string): Promise<void> };
    };
    let releaseAttach: (() => void) | undefined;
    let markAttachStarted: (() => void) | undefined;
    const attachStarted = new Promise<void>(resolve => { markAttachStarted = resolve; });
    chromeApi.debugger.attach = () => new Promise<void>(resolve => { releaseAttach = resolve; markAttachStarted?.(); });
    const attaching = bridge.attachDebugger(browserId, raceTab.tabId).then(() => 'ok', () => 'closed');
    await attachStarted;
    await chromeSend({ type: 'disconnect' });
    releaseAttach?.();
    assert.equal(await attaching, 'closed');
    await waitUntil(() => detaches.includes(raceTab.tabId));
    assert.ok(detaches.includes(raceTab.tabId), '断线后附加完成必须立刻解除调试器占用');

  } finally {
    await chromeSend({ type: 'disconnect' }).catch(() => {});
    await bridge.close();
    if (previousChrome === undefined) Reflect.deleteProperty(globalThis, 'chrome');
    else Reflect.set(globalThis, 'chrome', previousChrome);
  }
});
