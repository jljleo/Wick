import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { UserError } from '../src/domain.ts';
import {
  MAX_BRIDGE_PAYLOAD_BYTES,
  extensionMessageSchema,
  validateHttpUrl,
  type BrowserCdpEvent,
  type BrowserTabDetachedEvent,
  type HostCommand,
} from '../src/browser-bridge-contract.ts';
import { LoopbackWsServer, computeWsAcceptKey, type LoopbackWsConnection } from '../src/loopback-ws.ts';
import { BrowserBridgeServer, loadOrCreateBridgeToken } from '../src/browser-bridge.ts';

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
    { type: 'tabs_snapshot', tabs: [validTab] },
    { type: 'tab_upserted', tab: { ...validTab, debuggerAttached: true } },
    { type: 'tab_removed', tabId: 12 },
    { type: 'response', id: 'req-1', ok: true, result: { opened: 12 } },
    { type: 'cdp_event', tabId: 12, method: 'Page.loadEventFired', params: { timestamp: 1 } },
    { type: 'cdp_detached', tabId: 12, reason: 'target_closed' },
  ]) {
    assert.equal(extensionMessageSchema.safeParse(message).success, true);
  }
  for (const invalid of [
    { type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: 'tok', extra: 1 },
    { type: 'tabs_snapshot', tabs: [{ ...validTab, sneaky: true }] },
    { type: 'tab_removed', tabId: -1 },
    { type: 'response', id: 'req-1', ok: false, extraField: 'nope' },
    { type: 'unknown_event', foo: 'bar' },
  ]) {
    assert.equal(extensionMessageSchema.safeParse(invalid).success, false);
  }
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
  const server = new LoopbackWsServer({
    port: 0,
    onConnection(conn) {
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
      && error.message.includes('GOALLEAD_BRIDGE_PORT'),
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
  } = {},
) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/bridge`);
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

test('BrowserBridgeServer 持久化 0o600 bridge.json 并在重启后复用配对码，损坏文件保留原样', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-token-'));
  try {
    const first = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
    const port1 = await first.start();
    assert.ok(port1 > 0);
    const info1 = first.getBridgeInfo();
    assert.equal(info1.running, true);
    assert.equal(info1.port, port1);
    assert.equal(info1.error, null);
    assert.equal(info1.extensionPath, '/ext/chromium');
    assert.ok(info1.pairingToken.length >= 16);

    const tokenFile = join(dir, 'bridge.json');
    const fileStat = await stat(tokenFile);
    assert.equal(fileStat.mode & 0o777, 0o600);
    const persisted = JSON.parse(await readFile(tokenFile, 'utf8')) as { pairingToken: string };
    assert.equal(persisted.pairingToken, info1.pairingToken);
    await first.close();
    assert.equal(first.getBridgeInfo().running, false);
    assert.equal(first.getBridgeInfo().port, null);

    const second = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
    await second.start();
    assert.equal(second.getBridgeInfo().pairingToken, info1.pairingToken);
    await second.close();

    const corruptDir = await mkdtemp(join(tmpdir(), 'codelead-bridge-corrupt-'));
    try {
      const corruptFile = join(corruptDir, 'bridge.json');
      await writeFile(corruptFile, '{not-json', { mode: 0o600 });
      await assert.rejects(loadOrCreateBridgeToken(corruptDir), UserError);
      assert.equal(await readFile(corruptFile, 'utf8'), '{not-json');
    } finally {
      await rm(corruptDir, { recursive: true, force: true });
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('BrowserBridgeServer 强制认证超时并拒绝错码、非hello首帧、畸形载荷与重复hello', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-bridge-auth-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0, authTimeoutMs: 80 });
  const port = await bridge.start();
  const { pairingToken } = bridge.getBridgeInfo();
  try {
    const silent = await connectTestExtension(port);
    assert.equal((await silent.closePromise).code, 4001);

    const noHello = await connectTestExtension(port);
    noHello.send({ type: 'tabs_snapshot', tabs: [] });
    assert.equal((await noHello.closePromise).code, 4001);

    const badToken = await connectTestExtension(port);
    badToken.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken: 'wrong-token-000000' });
    assert.equal((await badToken.closePromise).code, 4001);

    const badJson = await connectTestExtension(port);
    badJson.send('{broken');
    assert.equal((await badJson.closePromise).code, 1008);

    const badSchema = await connectTestExtension(port);
    badSchema.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken, extra: true });
    assert.equal((await badSchema.closePromise).code, 1008);

    assert.deepEqual(bridge.getTree().browsers, []);

    const dupHello = await connectTestExtension(port);
    const welcomeP = dupHello.nextCommand();
    dupHello.send({ type: 'hello', browserId: 'chrome-dup', browserName: 'Chrome', pairingToken });
    assert.deepEqual(await welcomeP, { type: 'welcome', browserId: 'chrome-dup' });
    dupHello.send({ type: 'hello', browserId: 'chrome-spoof', browserName: 'Edge', pairingToken });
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
  const { pairingToken } = bridge.getBridgeInfo();
  try {
    const chrome = await connectTestExtension(port);
    const edge = await connectTestExtension(port);
    const chromeWelcome = chrome.nextCommand();
    const edgeWelcome = edge.nextCommand();
    chrome.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken });
    edge.send({ type: 'hello', browserId: 'edge-1', browserName: 'Edge', pairingToken });
    assert.deepEqual(await chromeWelcome, { type: 'welcome', browserId: 'chrome-1' });
    assert.deepEqual(await edgeWelcome, { type: 'welcome', browserId: 'edge-1' });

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
    const reconnectWelcome = chromeReconnected.nextCommand();
    chromeReconnected.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken });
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
  const { pairingToken } = bridge.getBridgeInfo();
  try {
    let hangNext = false;
    let failNext = false;
    const chrome = await connectTestExtension(port, {
      onCommand(cmd, send) {
        if (cmd.type === 'welcome' || hangNext) return;
        if (failNext) {
          failNext = false;
          send({ type: 'response', id: cmd.id, ok: false, error: 'Tab locked' });
          return;
        }
        if (cmd.type === 'focus_tab') send({ type: 'response', id: cmd.id, ok: true });
        if (cmd.type === 'open_tab') send({ type: 'response', id: cmd.id, ok: true, result: { tabId: 99 } });
      },
    });
    const welcomeP = chrome.nextCommand();
    chrome.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken });
    await welcomeP;
    chrome.send({
      type: 'tabs_snapshot',
      tabs: [{ tabId: 10, windowId: 1, title: '百度', url: 'https://www.baidu.com/', active: true, pinned: false }],
    });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 1);

    await bridge.focusTab('chrome-1', 10);
    const opened = await bridge.openTab('chrome-1', 'https://www.baidu.com/s?wd=weather');
    assert.deepEqual(opened, { tabId: 99 });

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
  const { pairingToken } = bridge.getBridgeInfo();

  const conflictDir = await mkdtemp(join(tmpdir(), 'codelead-bridge-conflict-'));
  const conflictBridge = new BrowserBridgeServer({ directory: conflictDir, extensionPath: '/ext/chromium', port });
  try {
    await assert.rejects(conflictBridge.start(), UserError);
    const conflictTree = conflictBridge.getTree();
    assert.equal(conflictTree.running, false);
    assert.equal(conflictTree.port, null);
    assert.ok(conflictTree.error?.includes(String(port)));
    assert.ok(conflictBridge.getBridgeInfo().pairingToken.length >= 16);

    const detachedTabIds: number[] = [];
    const chrome = await connectTestExtension(port, {
      onCommand(cmd, send) {
        if (cmd.type === 'debugger_attach') send({ type: 'response', id: cmd.id, ok: true });
        if (cmd.type === 'debugger_detach') {
          detachedTabIds.push(cmd.tabId);
          send({ type: 'response', id: cmd.id, ok: true });
        }
        if (cmd.type === 'debugger_send') {
          send({ type: 'response', id: cmd.id, ok: true, result: { frameId: 'f1', echoedMethod: cmd.method } });
          send({ type: 'cdp_event', tabId: cmd.tabId, method: 'Page.loadEventFired', params: { timestamp: 42 } });
        }
      },
    });
    const welcomeP = chrome.nextCommand();
    chrome.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken });
    await welcomeP;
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

    const allowedTypes = new Set(['welcome', 'focus_tab', 'open_tab', 'debugger_attach', 'debugger_detach', 'debugger_send']);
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
  assert.deepEqual([...manifest.permissions].sort(), ['alarms', 'debugger', 'storage', 'tabs']);
  assert.equal(manifest.host_permissions, undefined);
  assert.equal(manifest.background?.service_worker, 'background.js');
  assert.equal(manifest.action?.default_popup, 'popup.html');

  const backgroundCode = await readFile(new URL('../extensions/chromium/background.js', import.meta.url), 'utf8');
  const popupJs = await readFile(new URL('../extensions/chromium/popup.js', import.meta.url), 'utf8');
  const popupHtml = await readFile(new URL('../extensions/chromium/popup.html', import.meta.url), 'utf8');

  for (const [name, source] of [['background.js', backgroundCode], ['popup.js', popupJs], ['popup.html', popupHtml]] as const) {
    assert.equal(/tabs\.remove|windows\.remove|eval\s*\(|new\s+Function/.test(source), false, `${name} 包含禁止调用`);
  }
  assert.match(backgroundCode, /ws:\/\/127\.0\.0\.1:\$\{config\.port\}\/bridge/);
  assert.match(backgroundCode, /isAllowedHttpUrl/);
  assert.equal(/\son[a-z]+\s*=|<script(?![^>]*src="popup\.js")/i.test(popupHtml), false, 'popup.html 不得含内联脚本或事件处理器');
});

test('真实 MV3 background.js 与 BrowserBridgeServer 回环集成（同步、操作、CDP 转发与安全退出）', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'codelead-ext-loopback-'));
  const bridge = new BrowserBridgeServer({ directory: dir, extensionPath: '/ext/chromium', port: 0 });
  const port = await bridge.start();
  const { pairingToken } = bridge.getBridgeInfo();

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
  const pushedStatuses: Array<{ status?: string; lastError?: string }> = [];
  const tabsList: Array<{ id: number; windowId: number; title: string; url: string; favIconUrl?: string; active: boolean; pinned: boolean }> = [
    { id: 101, windowId: 1, title: '百度', url: 'https://www.baidu.com/', active: true, pinned: false },
    { id: 102, windowId: 1, title: 'Big Icon', url: 'https://example.com/', favIconUrl: `data:image/png;base64,${'A'.repeat(5000)}`, active: false, pinned: true },
  ];
  const calls = {
    tabUpdates: [] as Array<{ tabId: number; props: Record<string, unknown> }>,
    windowUpdates: [] as Array<{ windowId: number; props: Record<string, unknown> }>,
    tabCreates: [] as Array<Record<string, unknown>>,
    debuggerAttaches: [] as number[],
    debuggerDetaches: [] as number[],
    debuggerCommands: [] as Array<{ tabId: number; sessionId?: string; method: string; params: unknown }>,
  };

  const onInstalled = createEvent<[]>();
  const onStartup = createEvent<[]>();
  const onAlarm = createEvent<[{ name: string }]>();
  const onCreated = createEvent<[typeof tabsList[number]]>();
  const onUpdated = createEvent<[number, Record<string, unknown>, typeof tabsList[number]]>();
  const onActivated = createEvent<[{ tabId: number; windowId: number }]>();
  const onRemoved = createEvent<[number]>();
  const onDebuggerEvent = createEvent<[{ tabId: number; sessionId?: string }, string, unknown]>();
  const onDebuggerDetach = createEvent<[{ tabId: number }, string]>();
  const onMessage = createEvent<[unknown, unknown, (resp: unknown) => void]>();

  const previousChrome = Reflect.get(globalThis, 'chrome');
  Reflect.set(globalThis, 'chrome', {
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
          const state = (message as { state?: { status?: string; lastError?: string } }).state;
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
        const created = { id: 103, windowId: 1, title: 'New', url: String(props.url), active: true, pinned: false };
        tabsList.push(created);
        return { ...created };
      },
      onCreated,
      onUpdated,
      onActivated,
      onRemoved,
    },
    windows: {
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
  });

  const chromeSend = async (msg: unknown) => {
    const chromeObj = Reflect.get(globalThis, 'chrome') as { runtime: { sendMessage: (m: unknown) => Promise<Record<string, unknown>> } };
    return chromeObj.runtime.sendMessage(msg);
  };

  try {
    await import(`../extensions/chromium/background.js?test=${Date.now()}`);
    const saved = await chromeSend({ type: 'save_config', pairingToken, port });
    assert.equal(saved.hasToken, true);
    assert.equal(saved.port, port);

    await waitUntil(() => pushedStatuses.some(s => s.status === 'connected'));
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.length === 2);
    const snapTabs = bridge.getTree().browsers[0]!.tabs;
    assert.equal(snapTabs.find(t => t.tabId === 102)?.favIconUrl, undefined, '超长 favIconUrl 应被安全裁剪而非触发 Zod 拒绝');

    const extraTab = { id: 104, windowId: 1, title: 'Extra', url: 'https://docs.example.com/', active: false, pinned: false };
    tabsList.push(extraTab);
    await onCreated.emit(extraTab);
    await onUpdated.emit(104, { title: 'Extra Updated' }, { ...extraTab, title: 'Extra Updated' });
    await onActivated.emit({ tabId: 104, windowId: 1 });
    await waitUntil(() => bridge.getTree().browsers[0]?.tabs.find(t => t.tabId === 104)?.active === true);
    tabsList.splice(tabsList.indexOf(extraTab), 1);
    await onRemoved.emit(104);
    await waitUntil(() => !bridge.getTree().browsers[0]?.tabs.some(t => t.tabId === 104));

    await bridge.focusTab(bridge.getTree().browsers[0]!.browserId, 102);
    assert.deepEqual(calls.tabUpdates, [{ tabId: 102, props: { active: true } }]);
    assert.deepEqual(calls.windowUpdates, [{ windowId: 1, props: { focused: true } }]);

    const browserId = bridge.getTree().browsers[0]!.browserId;
    const opened = await bridge.openTab(browserId, 'https://www.baidu.com/s?wd=weather');
    assert.deepEqual(opened, { tabId: 103 });
    assert.equal(calls.tabCreates[0]?.url, 'https://www.baidu.com/s?wd=weather');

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

    await bridge.attachDebugger(browserId, 101);
    await bridge.close();
    await waitUntil(() => pushedStatuses.some(s => s.status === 'disconnected'));
    await waitUntil(() => calls.debuggerDetaches.filter(id => id === 101).length === detachesBeforeReconnect + 2);
    assert.deepEqual(tabsList.map(t => t.id), [101, 102, 103], '扩展在宿主关闭后不得删除任何用户标签页');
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
  const { pairingToken } = bridge.getBridgeInfo();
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
    const welcome1 = chrome1.nextCommand();
    chrome1.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken });
    await welcome1;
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
    chrome1.send({ type: 'cdp_event', tabId: 10, method: 'Page.screencastFrame', params: { data: bigData } });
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
    const welcome2 = chrome2.nextCommand();
    chrome2.send({ type: 'hello', browserId: 'chrome-1', browserName: 'Chrome', pairingToken });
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
