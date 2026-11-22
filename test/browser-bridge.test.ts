import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { UserError } from '../src/domain.ts';
import { extensionMessageSchema, validateHttpUrl } from '../src/browser-bridge-contract.ts';
import { LoopbackWsServer, computeWsAcceptKey, type LoopbackWsConnection } from '../src/loopback-ws.ts';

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
