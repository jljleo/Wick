import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { statSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import {
  HELPER_MAX_LINE_BYTES,
  HELPER_PROTOCOL_VERSION,
  convertAppKitRectToElectron,
  deriveNotchGeometry,
  helperDisplaysDataSchema,
  helperInboundMessageSchema,
  helperRequestSchema,
} from '../src/electron/macos-helper-contract.ts';
import type {
  HelperDisplayMetrics,
  HelperDragState,
  HelperRequest,
} from '../src/electron/macos-helper-contract.ts';
import {
  MacosHelperSupervisor,
  resolveMacosHelperBinaryPath,
} from '../src/electron/macos-helper.ts';
import type {
  MacosHelperChildProcess,
  MacosHelperLogEvent,
  MacosHelperSpawn,
} from '../src/electron/macos-helper.ts';

const rect = { x: 0, y: 0, width: 100, height: 100 };
const notchDisplay: HelperDisplayMetrics = {
  displayId: 1,
  bounds: { x: 0, y: 0, width: 1512, height: 982 },
  safeAreaTop: 38,
  hasNotch: true,
  notchRect: { x: 662, y: 0, width: 188, height: 38 },
  auxiliaryTopLeft: { x: 0, y: 0, width: 662, height: 38 },
  auxiliaryTopRight: { x: 850, y: 0, width: 662, height: 38 },
};

type FakeResponder = (request: HelperRequest, child: FakeChild) => void;

class FakeChild extends EventEmitter implements MacosHelperChildProcess {
  readonly stdin = new PassThrough();
  readonly stdout = new PassThrough();
  readonly stderr = new PassThrough();
  readonly writes: string[] = [];
  readonly killed: Array<NodeJS.Signals | number | undefined> = [];
  exitOnShutdown = true;
  private readonly responder: FakeResponder;
  private responded = false;

  constructor(responder: FakeResponder) {
    super();
    this.responder = responder;
    this.stdin.on('data', chunk => {
      const text = chunk.toString();
      this.writes.push(text);
      for (const line of text.split('\n').filter(Boolean)) {
        let request: HelperRequest;
        try {
          request = JSON.parse(line) as HelperRequest;
        } catch {
          continue;
        }
        this.responded = false;
        this.responder(request, this);
        if (request.cmd === 'shutdown' && this.responded && this.exitOnShutdown) {
          setImmediate(() => this.exit(0));
        }
      }
    });
  }

  send(message: unknown): void {
    this.stdout.write(`${JSON.stringify(message)}\n`);
  }

  respond(message: unknown): void {
    this.responded = true;
    this.send(message);
  }

  exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    this.emit('exit', code, signal);
  }

  kill(signal?: NodeJS.Signals | number): boolean {
    this.killed.push(signal);
    setImmediate(() => this.exit(null, 'SIGKILL'));
    return true;
  }

  destroy(): void {
    this.stdin.destroy();
    this.stdout.destroy();
    this.stderr.destroy();
  }
}

function ready(child: FakeChild): void {
  child.send({
    v: HELPER_PROTOCOL_VERSION,
    kind: 'event',
    event: 'ready',
    capabilities: ['display_geometry', 'drag_monitor'],
  });
}

function respondOk(child: FakeChild, request: HelperRequest, data: unknown): void {
  child.respond({ v: HELPER_PROTOCOL_VERSION, kind: 'response', id: request.id, ok: true, data });
}

function defaultResponder(displays: HelperDisplayMetrics[] = [notchDisplay]): FakeResponder {
  return (request, child) => {
    switch (request.cmd) {
      case 'ping':
        respondOk(child, request, { pong: true });
        return;
      case 'get_displays':
        respondOk(child, request, displays);
        return;
      case 'set_drag_zones':
        respondOk(child, request, { zones: request.zones.length });
        return;
      case 'shutdown':
        respondOk(child, request, {});
        return;
    }
  };
}

function fixture(overrides: {
  platform?: NodeJS.Platform;
  exists?: boolean;
  responder?: FakeResponder;
  maxRestarts?: number;
  baseBackoffMs?: number;
  requestTimeoutMs?: number;
  shutdownTimeoutMs?: number;
  automateReady?: boolean;
} = {}) {
  const logs: MacosHelperLogEvent[] = [];
  const statuses: string[] = [];
  const displaysChanged: HelperDisplayMetrics[][] = [];
  const dragStates: HelperDragState[] = [];
  const children: FakeChild[] = [];
  const spawn: MacosHelperSpawn = () => {
    const child = new FakeChild(overrides.responder ?? defaultResponder());
    children.push(child);
    if (overrides.automateReady !== false) setImmediate(() => ready(child));
    return child;
  };
  const supervisor = new MacosHelperSupervisor({
    platform: overrides.platform ?? 'darwin',
    binaryPath: '/tmp/walla-helper',
    exists: () => overrides.exists ?? true,
    spawn,
    maxRestarts: overrides.maxRestarts ?? 3,
    baseBackoffMs: overrides.baseBackoffMs ?? 1,
    requestTimeoutMs: overrides.requestTimeoutMs ?? 200,
    shutdownTimeoutMs: overrides.shutdownTimeoutMs ?? 200,
    onDisplaysChanged: displays => displaysChanged.push(displays),
    onDragState: state => dragStates.push(state),
    onStatusChanged: status => statuses.push(status),
    logger: event => logs.push(event),
  });
  return { supervisor, children, logs, statuses, displaysChanged, dragStates };
}

function tick(): Promise<void> {
  return new Promise(resolve => setImmediate(resolve));
}

async function waitFor(predicate: () => boolean, message: string): Promise<void> {
  const deadline = Date.now() + 2_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(message);
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

test('helper contract converts AppKit coordinates and derives notch geometry without workArea assumptions', () => {
  assert.deepEqual(
    convertAppKitRectToElectron({ x: 0, y: 0, width: 1440, height: 900 }, 900),
    { x: 0, y: 0, width: 1440, height: 900 },
  );
  assert.deepEqual(
    convertAppKitRectToElectron({ x: 1440, y: 100, width: 1200, height: 800 }, 900),
    { x: 1440, y: 0, width: 1200, height: 800 },
  );
  assert.deepEqual(
    convertAppKitRectToElectron({ x: -800, y: -300, width: 800, height: 600 }, 900),
    { x: -800, y: 600, width: 800, height: 600 },
  );

  const autoHiddenMenuBar = deriveNotchGeometry({
    bounds: { x: 0, y: 0, width: 1512, height: 982 },
    safeAreaTop: 38,
    auxiliaryTopLeft: { x: 0, y: 0, width: 662, height: 38 },
    auxiliaryTopRight: { x: 850, y: 0, width: 662, height: 38 },
  });
  assert.deepEqual(autoHiddenMenuBar, {
    hasNotch: true,
    notchRect: { x: 662, y: 0, width: 188, height: 38 },
  });
  assert.deepEqual(deriveNotchGeometry({
    bounds: { x: 1440, y: 0, width: 1200, height: 900 },
    safeAreaTop: 0,
    auxiliaryTopLeft: null,
    auxiliaryTopRight: null,
  }), { hasNotch: false, notchRect: null });
  assert.deepEqual(deriveNotchGeometry({
    bounds: { ...rect, x: 100 },
    safeAreaTop: 24,
    auxiliaryTopLeft: { x: 100, y: 0, width: 50, height: 24 },
    auxiliaryTopRight: { x: 150, y: 0, width: 50, height: 24 },
  }), { hasNotch: false, notchRect: null });
});

test('helper protocol is strict and display/request contracts remain canonical', () => {
  assert.equal(HELPER_PROTOCOL_VERSION, 1);
  assert.equal(HELPER_MAX_LINE_BYTES, 256 * 1024);
  assert.equal(helperInboundMessageSchema.safeParse({
    v: 1,
    kind: 'event',
    event: 'ready',
    capabilities: ['display_geometry', 'drag_monitor'],
  }).success, true);
  assert.equal(helperInboundMessageSchema.safeParse({
    v: 1,
    kind: 'event',
    event: 'ready',
    capabilities: ['display_geometry'],
    unexpected: true,
  }).success, false);
  assert.equal(helperInboundMessageSchema.safeParse({
    v: 1,
    kind: 'event',
    event: 'unknown',
  }).success, false);
  assert.equal(helperInboundMessageSchema.safeParse({
    v: 1,
    kind: 'event',
    event: 'drag_state',
    active: true,
    hasFiles: true,
    displayId: 1,
    cursor: { x: 20, y: 4 },
    inWakeZone: true,
  }).success, true);
  assert.equal(helperDisplaysDataSchema.safeParse([notchDisplay]).success, true);
  assert.equal(helperDisplaysDataSchema.safeParse([{ ...notchDisplay, unknown: true }]).success, false);
  assert.equal(helperRequestSchema.safeParse({
    v: 1,
    id: 'zones',
    cmd: 'set_drag_zones',
    zones: Array.from({ length: 33 }, () => ({
      displayId: 1,
      rect: { x: 0, y: 0, width: 10, height: 10 },
    })),
  }).success, false);
});

test('binary path resolves to the build output in development and native resources in a package', () => {
  assert.equal(resolveMacosHelperBinaryPath({
    isPackaged: false,
    appPath: '/repo/goallead',
  }), '/repo/goallead/dist/native/walla-helper');
  assert.equal(resolveMacosHelperBinaryPath({
    isPackaged: true,
    appPath: '/Applications/GoalLead.app/Contents/Resources/app.asar',
    resourcesPath: '/Applications/GoalLead.app/Contents/Resources',
  }), '/Applications/GoalLead.app/Contents/Resources/native/walla-helper');
});

test('supervisor returns unsupported off macOS and degraded when the helper is missing', async () => {
  const offMac = fixture({ platform: 'linux' });
  assert.equal(await offMac.supervisor.start(), 'unsupported');
  assert.equal(offMac.supervisor.getStatus(), 'unsupported');
  assert.equal(offMac.children.length, 0);

  const missing = fixture({ exists: false });
  assert.equal(await missing.supervisor.start(), 'degraded');
  assert.equal(missing.supervisor.getStatus(), 'degraded');
  assert.equal(missing.children.length, 0);
});

test('supervisor validates every NDJSON frame, drops bad frames, and serves strict requests and events', async () => {
  const f = fixture();
  assert.equal(await f.supervisor.start(), 'ready');
  assert.equal(f.supervisor.getStatus(), 'ready');
  assert.deepEqual(f.supervisor.getCapabilities(), ['display_geometry', 'drag_monitor']);
  const child = f.children[0]!;

  child.stdout.write('not-json\n');
  child.stdout.write(`${JSON.stringify({ v: 1, kind: 'event', event: 'ready', capabilities: ['display_geometry'], extra: true })}\n`);
  child.stdout.write(`${JSON.stringify({ v: 1, kind: 'event', event: 'mystery' })}\n`);
  child.stdout.write(`${'x'.repeat(HELPER_MAX_LINE_BYTES + 1)}\n`);
  await waitFor(() => f.logs.filter(event => event.level === 'warn').length >= 4, 'malformed frames were not all discarded with warnings');

  assert.equal(await f.supervisor.ping(), true);
  assert.deepEqual(await f.supervisor.getDisplays(), [notchDisplay]);
  await f.supervisor.setDragZones([{
    displayId: 1,
    rect: { x: 0, y: 0, width: 1512, height: 20 },
  }]);

  child.send({
    v: 1,
    kind: 'event',
    event: 'displays_changed',
    displays: [notchDisplay],
  });
  child.send({
    v: 1,
    kind: 'event',
    event: 'drag_state',
    active: true,
    hasFiles: true,
    displayId: 1,
    cursor: { x: 700, y: 8 },
    inWakeZone: true,
  });
  await waitFor(() => f.displaysChanged.length === 1 && f.dragStates.length === 1, 'valid helper events were not delivered');
  assert.deepEqual(f.dragStates[0], {
    active: true,
    hasFiles: true,
    displayId: 1,
    cursor: { x: 700, y: 8 },
    inWakeZone: true,
  });
  assert.equal(f.supervisor.getStatus(), 'ready');
  assert.ok(f.statuses.includes('ready'));
  await f.supervisor.shutdown();
});

test('supervisor restarts with bounded exponential backoff and rejects pending work after exhaustion', async () => {
  const f = fixture({ maxRestarts: 2, baseBackoffMs: 5, automateReady: false });
  const starting = f.supervisor.start();
  await waitFor(() => f.children.length === 1, 'initial helper was not spawned');
  f.children[0]!.exit(1);
  await waitFor(() => f.children.length === 2, 'first restart was not spawned');
  f.children[1]!.exit(1);
  await waitFor(() => f.children.length === 3, 'second restart was not spawned');
  f.children[2]!.exit(1);
  assert.equal(await starting, 'degraded');
  assert.equal(f.supervisor.getStatus(), 'degraded');
  assert.equal(f.children.length, 3);
  assert.equal(f.children[0]!.killed.length, 0);
  assert.ok(f.logs.some(event => event.message.includes('restart')));
  assert.ok(f.logs.some(event => event.level === 'error'));
});

test('restart exhaustion rejects a pending request instead of leaving it hanging', async () => {
  const f = fixture({
    maxRestarts: 0,
    responder: (request, child) => {
      if (request.cmd !== 'get_displays') defaultResponder()(request, child);
    },
  });
  try {
    const starting = f.supervisor.start();
    await waitFor(() => f.children.length === 1, 'helper was not spawned');
    assert.equal(await starting, 'ready');
    const pending = f.supervisor.getDisplays();
    await waitFor(
      () => f.children[0]!.writes.some(line => line.includes('"cmd":"get_displays"')),
      'get_displays request was not written',
    );
    f.children[0]!.exit(1);
    await assert.rejects(pending, /exited/i);
    assert.equal(f.supervisor.getStatus(), 'degraded');
    await tick();
    assert.equal(f.children.length, 1);
  } finally {
    await f.supervisor.shutdown();
  }
});

test('an unexpected exit rejects in-flight requests and then recovers within the restart budget', async () => {
  const noDisplaysResponder = defaultResponder();
  let first = true;
  const responder: FakeResponder = (request, child) => {
    if (first && request.cmd === 'get_displays') {
      first = false;
      return;
    }
    noDisplaysResponder(request, child);
  };
  const f = fixture({ maxRestarts: 1, baseBackoffMs: 30, responder });
  try {
    const starting = f.supervisor.start();
    await waitFor(() => f.children.length === 1, 'initial helper was not spawned');
    assert.equal(await starting, 'ready');
    const pending = f.supervisor.getDisplays();
    await waitFor(
      () => f.children[0]!.writes.some(line => line.includes('"cmd":"get_displays"')),
      'get_displays request was not written',
    );
    f.children[0]!.exit(1);
    await assert.rejects(pending, /exited|unavailable|closed/i);
    const restarting = f.supervisor.start();
    await tick();
    assert.equal(f.children.length, 1, 'start bypassed the pending restart backoff');
    assert.equal(await restarting, 'ready');
    assert.equal(f.children.length, 2);
    assert.equal(await f.supervisor.ping(), true);
  } finally {
    await f.supervisor.shutdown();
    f.children.forEach(child => child.destroy());
  }
});

test('shutdown is idempotent, bounded, and force-kills an unresponsive helper', async () => {
  const graceful = fixture({
    responder: (request, child) => {
      if (request.cmd !== 'get_displays') defaultResponder()(request, child);
    },
  });
  try {
    await graceful.supervisor.start();
    const pending = graceful.supervisor.getDisplays();
    await waitFor(
      () => graceful.children[0]!.writes.some(line => line.includes('"cmd":"get_displays"')),
      'get_displays request was not written',
    );
    await Promise.all([graceful.supervisor.shutdown(), graceful.supervisor.shutdown()]);
    await assert.rejects(pending, /shut down|exited/i);
    assert.equal(graceful.children[0]!.writes.filter(line => line.includes('"cmd":"shutdown"')).length, 1);
    assert.equal(graceful.children[0]!.killed.length, 0);
    await graceful.supervisor.shutdown();
  } finally {
    graceful.children.forEach(child => child.destroy());
  }

  const stubborn = fixture({ shutdownTimeoutMs: 20 });
  await stubborn.supervisor.start();
  const child = stubborn.children[0]!;
  child.exitOnShutdown = false;
  await stubborn.supervisor.shutdown();
  assert.deepEqual(child.killed, ['SIGKILL']);
});

function startRealHelper() {
  const binary = join(process.cwd(), 'dist/native/walla-helper');
  const stat = statSync(binary);
  assert.equal(stat.mode & 0o777, 0o755, `${binary} must be executable with mode 0755`);
  return binary;
}

function realHelperHarness(child: import('node:child_process').ChildProcessWithoutNullStreams) {
  let buffer = '';
  const messages: unknown[] = [];
  const waiters: Array<{ predicate: (message: any) => boolean; resolve: (message: any) => void }> = [];
  const onData = (chunk: Buffer | string) => {
    buffer += chunk.toString();
    let newline: number;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      const parsed = JSON.parse(line) as unknown;
      messages.push(parsed);
      for (let index = waiters.length - 1; index >= 0; index--) {
        const waiter = waiters[index]!;
        if (!waiter.predicate(parsed)) continue;
        waiters.splice(index, 1);
        waiter.resolve(parsed);
      }
    }
  };
  child.stdout.on('data', onData);
  const waitForMessage = (predicate: (message: any) => boolean, timeoutMs = 5_000): Promise<any> => {
    const existing = messages.find(predicate);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out waiting for helper message')), timeoutMs);
      waiters.push({
        predicate,
        resolve: message => {
          clearTimeout(timer);
          resolve(message);
        },
      });
    });
  };
  return {
    waitForMessage,
    send(value: unknown) {
      child.stdin.write(`${JSON.stringify(value)}\n`);
    },
    sendRaw(value: string) {
      child.stdin.write(value);
    },
    close() {
      child.stdout.off('data', onData);
    },
  };
}

test('real macOS helper satisfies the NDJSON contract and exits cleanly', {
  skip: process.platform !== 'darwin',
  timeout: 20_000,
}, async () => {
  const binary = startRealHelper();
  const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
  child.stderr.resume();
  const harness = realHelperHarness(child);
  const exit = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((resolve, reject) => {
    child.once('error', reject);
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  try {
    const readyMessage = await harness.waitForMessage(message =>
      message?.v === 1 && message?.kind === 'event' && message?.event === 'ready');
    assert.equal(helperInboundMessageSchema.safeParse(readyMessage).success, true);
    assert.ok(readyMessage.capabilities.includes('display_geometry'));
    assert.ok(readyMessage.capabilities.includes('drag_monitor'));

    harness.send({ v: 1, id: 'ping-1', cmd: 'ping' });
    const pong = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'ping-1');
    assert.equal(pong.ok, true);

    harness.send({ v: 1, id: 'displays-1', cmd: 'get_displays' });
    const displaysResponse = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'displays-1');
    assert.equal(displaysResponse.ok, true);
    const displays = helperDisplaysDataSchema.parse(displaysResponse.data);
    assert.ok(displays.length >= 1);
    for (const display of displays) {
      assert.ok(display.bounds.width >= 0 && display.bounds.height >= 0);
      assert.ok(display.safeAreaTop >= 0);
      if (display.hasNotch) {
        assert.ok(display.notchRect);
        assert.ok(display.auxiliaryTopLeft);
        assert.ok(display.auxiliaryTopRight);
        assert.ok(display.notchRect.width >= 0);
        assert.ok(display.notchRect.height >= 0);
      }
    }

    harness.send({
      v: 1,
      id: 'zones-1',
      cmd: 'set_drag_zones',
      zones: displays.map(display => ({
        displayId: display.displayId,
        rect: { x: display.bounds.x, y: display.bounds.y, width: display.bounds.width, height: 24 },
      })),
    });
    const zones = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'zones-1');
    assert.equal(zones.ok, true);

    harness.sendRaw('{"v":1,"id":"bad",\n');
    const bad = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.ok === false);
    assert.equal(typeof bad.error.code, 'string');
    harness.send({ v: 1, id: 'ping-2', cmd: 'ping' });
    const afterBad = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'ping-2');
    assert.equal(afterBad.ok, true);

    harness.send({ v: 1, id: 'shutdown-1', cmd: 'shutdown' });
    const shutdown = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'shutdown-1');
    assert.equal(shutdown.ok, true);
    assert.deepEqual(await exit, { code: 0, signal: null });
  } finally {
    harness.close();
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});
