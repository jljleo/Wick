import { test } from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
import { LoopbackWsServer, computeWsAcceptKey, type LoopbackWsConnection } from '../src/browser/loopback-ws.ts';

function encodeClientFrame(opcode: number, payload: Buffer): Buffer {
  const firstByte = 0x80 | (opcode & 0x0f);
  const len = payload.length;
  assert.ok(len < 126, 'test payload stays short');
  const maskKey = randomBytes(4);
  const maskedPayload = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) maskedPayload.writeUInt8(payload.readUInt8(i) ^ maskKey.readUInt8(i & 3), i);
  return Buffer.concat([Buffer.from([firstByte, 0x80 | len]), maskKey, maskedPayload]);
}

function decodeServerFrame(buffer: Buffer): { opcode: number; payload: Buffer; totalBytes: number } | null {
  if (buffer.length < 2) return null;
  const opcode = buffer.readUInt8(0) & 0x0f;
  let len = buffer.readUInt8(1) & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buffer.length < 4) return null;
    len = buffer.readUInt16BE(2);
    offset = 4;
  }
  if (buffer.length < offset + len) return null;
  return { opcode, payload: buffer.subarray(offset, offset + len), totalBytes: offset + len };
}

async function openSocket(port: number, options: { allowHalfOpen?: boolean } = {}): Promise<{
  socket: net.Socket;
  readFrame: () => Promise<{ opcode: number; payload: Buffer }>;
  closed: Promise<void>;
}> {
  const key = randomBytes(16).toString('base64');
  const expectedAccept = computeWsAcceptKey(key);
  const socket = net.createConnection({ host: '127.0.0.1', port, allowHalfOpen: options.allowHalfOpen ?? false });
  let buffer: Buffer = Buffer.alloc(0);
  const waiters: Array<() => void> = [];
  socket.on('data', (chunk: string | Buffer) => {
    buffer = Buffer.concat([buffer, typeof chunk === 'string' ? Buffer.from(chunk) : chunk]);
    while (waiters.length) waiters.shift()!();
  });
  const closed = new Promise<void>(resolve => socket.once('close', () => resolve()));
  const waitMore = () => new Promise<void>((resolve, reject) => {
    const onError = (err: Error) => { cleanup(); reject(err); };
    const wake = () => { cleanup(); resolve(); };
    const cleanup = () => { socket.off('error', onError); };
    waiters.push(wake);
    socket.once('error', onError);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once('connect', () => {
      socket.write([
        'GET /bridge HTTP/1.1',
        `Host: 127.0.0.1:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${key}`,
        'Sec-WebSocket-Version: 13',
        '', '',
      ].join('\r\n'));
      resolve();
    });
    socket.once('error', reject);
  });
  const headers = await (async () => {
    while (!buffer.includes('\r\n\r\n')) await waitMore();
    const head = buffer.subarray(0, buffer.indexOf('\r\n\r\n')).toString('utf8');
    buffer = buffer.subarray(buffer.indexOf('\r\n\r\n') + 4);
    return head;
  })();
  assert.match(headers, /^HTTP\/1\.1 101 /);
  assert.ok(headers.includes(`Sec-WebSocket-Accept: ${expectedAccept}`), 'Sec-WebSocket-Accept mismatch');
  return {
    socket,
    closed,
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

test('服务端定期 Ping，客户端 Pong 后连接保持存活', async () => {
  const connections: LoopbackWsConnection[] = [];
  const server = new LoopbackWsServer({
    port: 0,
    heartbeatIntervalMs: 40,
    onConnection: conn => connections.push(conn),
  });
  const port = await server.start();
  const client = await openSocket(port);
  try {
    const first = await client.readFrame();
    assert.equal(first.opcode, 0x9, '存活探测必须是 Ping 帧');
    client.socket.write(encodeClientFrame(0xa, first.payload));
    const second = await client.readFrame();
    assert.equal(second.opcode, 0x9, '收到 Pong 后必须继续 PInG 而不是误判断线');
    client.socket.write(encodeClientFrame(0xa, second.payload));
    await new Promise(resolve => setTimeout(resolve, 30));
    assert.equal(connections.length, 1);
    assert.equal(client.socket.destroyed, false);
  } finally {
    client.socket.destroy();
    await server.close();
  }
});

test('半开连接在两次心跳窗口内收不到 Pong 时被服务端以 1001 关闭', async () => {
  const server = new LoopbackWsServer({ port: 0, heartbeatIntervalMs: 30, onConnection: () => {} });
  const port = await server.start();
  const client = await openSocket(port);
  try {
    let closeCode: number | null = null;
    const deadline = Date.now() + 2000;
    while (Date.now() < deadline && closeCode === null) {
      const frame = await Promise.race([
        client.readFrame(),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 500)),
      ]);
      if (frame && frame.opcode === 0x8) closeCode = frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 1005;
    }
    assert.equal(closeCode, 1001);
    await client.closed;
  } finally {
    client.socket.destroy();
    await server.close();
  }
});

test('heartbeatIntervalMs 设为 0 时不发送任何 Ping', async () => {
  const server = new LoopbackWsServer({ port: 0, heartbeatIntervalMs: 0, onConnection: () => {} });
  const port = await server.start();
  const client = await openSocket(port);
  try {
    const frame = await Promise.race([
      client.readFrame(),
      new Promise<null>(resolve => setTimeout(() => resolve(null), 120)),
    ]);
    assert.equal(frame, null);
  } finally {
    client.socket.destroy();
    await server.close();
  }
});

function encodeClientDataFrame(opcode: number, fin: boolean, payload: Buffer): Buffer {
  const first = (fin ? 0x80 : 0) | (opcode & 0x0f);
  const len = payload.length;
  assert.ok(len < 126, 'test payload stays short');
  const mask = randomBytes(4);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked.writeUInt8(payload.readUInt8(i) ^ mask.readUInt8(i & 3), i);
  return Buffer.concat([Buffer.from([first, 0x80 | len]), mask, masked]);
}

function encodeClientHeader(opcode: number, fin: boolean, len: number): Buffer {
  const first = (fin ? 0x80 : 0) | (opcode & 0x0f);
  assert.ok(len < 65536, 'test header stays under 16-bit length');
  const head = len < 126
    ? Buffer.from([first, 0x80 | len])
    : Buffer.from([first, 0x80 | 126, len >> 8, len & 0xff]);
  return Buffer.concat([head, randomBytes(4)]);
}

test('S04-2：对端只发关闭帧不关 TCP 时 close() 仍在有界时间内结束', async () => {
  const server = new LoopbackWsServer({ port: 0, heartbeatIntervalMs: 0, onConnection: () => {} });
  const port = await server.start();
  // allowHalfOpen：对端收到 FIN 也不自动关自己的写端，模拟真实的半关闭悬挂连接。
  const client = await openSocket(port, { allowHalfOpen: true });
  try {
    client.socket.write(encodeClientFrame(0x8, Buffer.from([0x03, 0xe8])));
    const echoed = await client.readFrame();
    assert.equal(echoed.opcode, 0x8, '服务端已处理关闭帧并把连接从活动集摘除');
    const started = Date.now();
    await Promise.race([
      server.close(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('close 未在有界时间内结束')), 2000)),
    ]);
    assert.ok(Date.now() - started < 1500, '关闭必须依赖自身销毁计时器，而不是等待对端关 TCP');
    client.socket.destroy();
  } finally {
    client.socket.destroy();
    await server.close();
  }
});

test('S04-7：续帧声明长度超限时在解帧头即以 1009 拒绝，不等待完整 payload', async () => {
  const server = new LoopbackWsServer({ port: 0, maxPayloadBytes: 64, heartbeatIntervalMs: 0, onConnection: () => {} });
  const port = await server.start();
  const client = await openSocket(port);
  try {
    client.socket.write(encodeClientDataFrame(0x1, false, Buffer.alloc(40, 0x61)));
    await new Promise(resolve => setTimeout(resolve, 20));
    // 只发续帧头：两帧各自 40 字节不超限，累计 80 > 64，服务端不得等到续帧 payload 到齐。
    client.socket.write(encodeClientHeader(0x0, false, 40));
    let code: number | null = null;
    const deadline = Date.now() + 500;
    while (Date.now() < deadline && code === null) {
      const frame = await Promise.race([
        client.readFrame(),
        new Promise<null>(resolve => setTimeout(() => resolve(null), 200)),
      ]);
      if (frame && frame.opcode === 0x8) code = frame.payload.length >= 2 ? frame.payload.readUInt16BE(0) : 1005;
    }
    assert.equal(code, 1009);
  } finally {
    client.socket.destroy();
    await server.close();
  }
});
