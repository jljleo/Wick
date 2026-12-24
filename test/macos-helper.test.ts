import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import {
  HELPER_MAX_LINE_BYTES,
  HELPER_MAX_RESPONSE_LINE_BYTES,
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
import { MacosHelperDesktopOsPort } from '../src/desktop/desktop-os-port.ts';
import {
  desktopAbortResultSchema,
  desktopAxObservationSchema,
  desktopCaptureResultSchema,
  desktopOpenResultSchema,
  desktopPerformedResultSchema,
  desktopPermissionsSchema,
  desktopTakeoverSentinelResultSchema,
  desktopTypeResultSchema,
  desktopUserTakeoverEventSchema,
  frontmostAppContextSchema,
} from '../src/desktop/desktop-contract.ts';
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

function readyWithSpeech(child: FakeChild): void {
  child.send({
    v: HELPER_PROTOCOL_VERSION,
    kind: 'event',
    event: 'ready',
    capabilities: ['display_geometry', 'drag_monitor', 'native_speech'],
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
      case 'set_outside_click_guard':
        respondOk(child, request, { active: request.active });
        return;
      case 'set_voice_hotkey':
        respondOk(child, request, { key: request.key, holdMs: request.holdMs });
        return;
      case 'get_speech_permissions':
        respondOk(child, request, { microphone: 'granted', speechRecognition: 'granted' });
        return;
      case 'start_audio_capture':
        respondOk(child, request, { started: true });
        return;
      case 'stop_audio_capture':
      case 'cancel_audio_capture':
      case 'stop_playback':
        respondOk(child, request, {});
        return;
      case 'speak_native':
        respondOk(child, request, { speaking: true });
        return;
      case 'play_pcm':
        respondOk(child, request, { queued: request.pcmBase64.length });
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
  healthyResetMs?: number;
  requestTimeoutMs?: number;
  shutdownTimeoutMs?: number;
  automateReady?: boolean;
  voiceReady?: boolean;
} = {}) {
  const logs: MacosHelperLogEvent[] = [];
  const statuses: string[] = [];
  const displaysChanged: HelperDisplayMetrics[][] = [];
  const dragStates: HelperDragState[] = [];
  const children: FakeChild[] = [];
  const spawn: MacosHelperSpawn = () => {
    const child = new FakeChild(overrides.responder ?? defaultResponder());
    children.push(child);
    const announce = overrides.voiceReady ? readyWithSpeech : ready;
    if (overrides.automateReady !== false) setImmediate(() => announce(child));
    return child;
  };
  const supervisor = new MacosHelperSupervisor({
    platform: overrides.platform ?? 'darwin',
    binaryPath: '/tmp/wick-helper',
    exists: () => overrides.exists ?? true,
    spawn,
    maxRestarts: overrides.maxRestarts ?? 3,
    baseBackoffMs: overrides.baseBackoffMs ?? 1,
    ...(overrides.healthyResetMs !== undefined ? { healthyResetMs: overrides.healthyResetMs } : {}),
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
    appPath: '/repo/wick',
  }), '/repo/wick/dist/native/wick-helper');
  assert.equal(resolveMacosHelperBinaryPath({
    isPackaged: true,
    appPath: '/Applications/Wick.app/Contents/Resources/app.asar',
    resourcesPath: '/Applications/Wick.app/Contents/Resources',
  }), '/Applications/Wick.app/Contents/Resources/native/wick-helper');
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
  const binary = join(process.cwd(), 'dist/native/wick-helper');
  const stat = statSync(binary);
  assert.equal(stat.mode & 0o777, 0o755, `${binary} must be executable with mode 0755`);
  return binary;
}

test('helper binary embeds its own TCC privacy usage descriptions', {
  skip: process.platform !== 'darwin',
}, () => {
  const binary = startRealHelper();
  const embedded = execFileSync('otool', ['-P', binary], { encoding: 'utf8' });
  for (const key of ['NSMicrophoneUsageDescription', 'NSSpeechRecognitionUsageDescription']) {
    assert.ok(embedded.includes(key), `${binary} 的 __TEXT,__info_plist 缺少 ${key}`);
  }
});

test('原生 helper 播放等待真实播出，且输出设备变更不伪造 player 已摘除', () => {
  const source = readFileSync(join(import.meta.dirname, '..', 'native', 'macos-helper', 'main.swift'), 'utf8');
  assert.match(source, /completionCallbackType: \.dataPlayedBack/);
  const configurationChange = source.slice(source.indexOf('func handlePlaybackConfigurationChange()'));
  assert.doesNotMatch(configurationChange.slice(0, configurationChange.indexOf('emitPlaybackEnded("error")')), /playerAttached = false/);
});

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
    assert.ok(readyMessage.capabilities.includes('native_speech'));
    assert.ok(readyMessage.capabilities.includes('desktop_control'));
    assert.ok(readyMessage.capabilities.includes('screen_capture'));

    harness.send({ v: 1, id: 'ping-1', cmd: 'ping' });
    const pong = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'ping-1');
    assert.equal(pong.ok, true);

    harness.send({ v: 1, id: 'desktop-permissions-1', cmd: 'get_desktop_permissions' });
    const desktopPermissions = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'desktop-permissions-1');
    assert.equal(desktopPermissions.ok, true);
    assert.ok(['granted', 'denied'].includes(desktopPermissions.data.screenRecording));
    assert.ok(['granted', 'denied'].includes(desktopPermissions.data.accessibility));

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

    harness.send({ v: 1, id: 'permissions-1', cmd: 'get_speech_permissions' });
    const permissions = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'permissions-1');
    assert.equal(permissions.ok, true);
    const states = ['not-determined', 'granted', 'denied', 'restricted', 'unknown'];
    assert.ok(states.includes(permissions.data.microphone));
    assert.ok(states.includes(permissions.data.speechRecognition));

    harness.send({ v: 1, id: 'hotkey-1', cmd: 'set_voice_hotkey', key: 'right_option', holdMs: 300 });
    const hotkey = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'hotkey-1');
    assert.equal(hotkey.ok, true);
    assert.equal(hotkey.data.key, 'right_option');

    harness.send({ v: 1, id: 'dictation-1', cmd: 'finish_dictation', token: '76a3d220-1a63-4d8b-a4d7-ed21ee6fe211', text: '不可写入' });
    const refused = await harness.waitForMessage(message => message?.id === 'dictation-1');
    assert.equal(refused.ok, true);
    assert.deepEqual(refused.data, { inserted: false });
    harness.send({ v: 1, id: 'dictation-2', cmd: 'set_voice_hotkey', key: 'left_option', dictationKey: 'LeftOption', holdMs: 300 });
    const conflict = await harness.waitForMessage(message => message?.id === 'dictation-2');
    assert.equal(conflict.ok, false);
    assert.equal(conflict.error.code, 'invalid_hotkey');

    harness.send({ v: 1, id: 'stop-playback-1', cmd: 'stop_playback' });
    const stoppedPlayback = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'stop-playback-1');
    assert.equal(stoppedPlayback.ok, true);

    harness.send({
      v: 1,
      id: 'guard-on-1',
      cmd: 'set_outside_click_guard',
      active: true,
      excludeRect: { x: 400, y: 0, width: 480, height: 88 },
    });
    const guardOn = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'guard-on-1');
    assert.equal(guardOn.ok, true);
    assert.equal(typeof guardOn.data.active, 'boolean');

    harness.send({
      v: 1,
      id: 'guard-bad-1',
      cmd: 'set_outside_click_guard',
      active: true,
      excludeRect: null,
    });
    const guardBad = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'guard-bad-1');
    assert.equal(guardBad.ok, false);
    assert.equal(guardBad.error.code, 'invalid_guard');

    harness.send({ v: 1, id: 'guard-off-1', cmd: 'set_outside_click_guard', active: false });
    const guardOff = await harness.waitForMessage(message =>
      message?.kind === 'response' && message?.id === 'guard-off-1');
    assert.equal(guardOff.ok, true);
    assert.equal(guardOff.data.active, false);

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

test('voice request and event contracts are strict', () => {
  const request = (value: unknown) => helperRequestSchema.safeParse(value).success;
  const event = (value: unknown) => helperInboundMessageSchema.safeParse(value).success;
  const base = { v: 1, id: 'voice' };

  assert.equal(request({ ...base, cmd: 'set_voice_hotkey', key: 'right_option', holdMs: 300 }), true);
  assert.equal(request({ ...base, cmd: 'set_voice_hotkey', key: 'left_option', holdMs: 0 }), true);
  assert.equal(request({ ...base, cmd: 'set_voice_hotkey', key: 'fn', holdMs: 5_001 }), false);
  assert.equal(request({ ...base, cmd: 'set_voice_hotkey', key: 'fn', holdMs: -1 }), false);
  assert.equal(request({ ...base, cmd: 'set_voice_hotkey', key: 'caps_lock', holdMs: 300 }), false);
  assert.equal(request({ ...base, cmd: 'get_speech_permissions' }), true);
  assert.equal(request({ ...base, cmd: 'start_audio_capture', mode: 'pcm_stream', locale: 'zh' }), true);
  assert.equal(request({ ...base, cmd: 'start_audio_capture', mode: 'native_stt', locale: 'auto' }), true);
  assert.equal(request({ ...base, cmd: 'start_audio_capture', mode: 'wav', locale: 'auto' }), false);
  assert.equal(request({ ...base, cmd: 'start_audio_capture', mode: 'pcm_stream', locale: 'fr' }), false);
  assert.equal(request({ ...base, cmd: 'stop_audio_capture' }), true);
  assert.equal(request({ ...base, cmd: 'cancel_audio_capture' }), true);
  assert.equal(request({ ...base, cmd: 'speak_native', text: 'hello', rate: 1.1 }), true);
  assert.equal(request({ ...base, cmd: 'speak_native', text: '', rate: 1.1 }), false);
  assert.equal(request({ ...base, cmd: 'plugin_native', text: 'hello', rate: 1.1 }), false);
  assert.equal(request({ ...base, cmd: 'play_pcm', sampleRate: 16_000, pcmBase64: 'AA==', final: true }), true);
  assert.equal(request({ ...base, cmd: 'play_pcm', sampleRate: 0, pcmBase64: 'AA==', final: true }), false);
  assert.equal(request({ ...base, cmd: 'play_pcm', sampleRate: 16_000, pcmBase64: 'AA==', final: true, extra: 1 }), false);
  assert.equal(request({ ...base, cmd: 'stop_playback' }), true);
  assert.equal(request({
    ...base,
    cmd: 'set_outside_click_guard',
    active: true,
    excludeRect: { x: 100, y: 0, width: 480, height: 88 },
  }), true);
  assert.equal(request({ ...base, cmd: 'set_outside_click_guard', active: false }), true);
  assert.equal(request({ ...base, cmd: 'set_outside_click_guard', active: true, extra: 1 }), false);
  assert.equal(request({
    ...base,
    cmd: 'set_outside_click_guard',
    active: true,
    excludeRect: { x: 0, y: 0, width: -1, height: 40 },
  }), false);
  assert.equal(request({ ...base, cmd: 'set_outside_click_guard', active: true, excludeRect: null }), false);

  assert.equal(event({ v: 1, kind: 'event', event: 'ready', capabilities: ['native_speech'] }), true);
  assert.equal(event({ v: 1, kind: 'event', event: 'voice_hotkey', action: 'ptt_start' }), true);
  assert.equal(event({ v: 1, kind: 'event', event: 'voice_hotkey', action: 'shout' }), false);
  assert.equal(event({
    v: 1,
    kind: 'event',
    event: 'audio_chunk',
    pcmBase64: 'AA==',
    sampleRate: 16_000,
    rmsLevel: 0.5,
  }), true);
  assert.equal(event({
    v: 1,
    kind: 'event',
    event: 'audio_chunk',
    pcmBase64: 'AA==',
    sampleRate: 16_000,
    rmsLevel: 1.5,
  }), false);
  assert.equal(event({ v: 1, kind: 'event', event: 'audio_level', rmsLevel: 0.25 }), true);
  assert.equal(event({ v: 1, kind: 'event', event: 'native_stt_partial', text: '你' }), true);
  assert.equal(event({ v: 1, kind: 'event', event: 'native_stt_final', text: '' }), true);
  assert.equal(event({
    v: 1,
    kind: 'event',
    event: 'native_stt_error',
    code: 'microphone_denied',
    message: 'denied',
  }), true);
  assert.equal(event({
    v: 1,
    kind: 'event',
    event: 'native_stt_error',
    code: 'disk_full',
    message: 'denied',
  }), false);
  assert.equal(event({ v: 1, kind: 'event', event: 'playback_ended', reason: 'completed' }), true);
  assert.equal(event({ v: 1, kind: 'event', event: 'playback_ended', reason: 'paused' }), false);
  assert.equal(event({ v: 1, kind: 'event', event: 'outside_click', cursor: { x: 120, y: 340 } }), true);
  assert.equal(event({ v: 1, kind: 'event', event: 'outside_click', cursor: { x: '120', y: 340 } }), false);
});

test('supervisor forwards voice events, drops invalid ones, and reports native speech availability', async () => {
  const f = fixture({ voiceReady: true });
  const hotkeys: string[] = [];
  const chunks: Array<{ sampleRate: number; rmsLevel: number; bytes: number }> = [];
  const levels: number[] = [];
  const partials: string[] = [];
  const finals: string[] = [];
  const errors: Array<{ code: string; message: string }> = [];
  const playback: string[] = [];
  const outsideClicks: Array<{ x: number; y: number }> = [];
  f.supervisor.onVoiceHotkey(action => hotkeys.push(action));
  f.supervisor.onAudioChunk(chunk => chunks.push({
    sampleRate: chunk.sampleRate,
    rmsLevel: chunk.rmsLevel,
    bytes: chunk.pcm16.byteLength,
  }));
  f.supervisor.onAudioLevel(level => levels.push(level));
  f.supervisor.onNativeSttPartial(text => partials.push(text));
  f.supervisor.onNativeSttFinal(text => finals.push(text));
  f.supervisor.onNativeSttError(error => errors.push({ code: error.code, message: error.message }));
  f.supervisor.onPlaybackEnded(reason => playback.push(reason));
  f.supervisor.onOutsideClick(cursor => outsideClicks.push(cursor));
  try {
    assert.equal(await f.supervisor.start(), 'ready');
    assert.equal(f.supervisor.hasNativeSpeech(), true);
    assert.equal(f.supervisor.isAvailable(), true);
    assert.ok(f.supervisor.getCapabilities().includes('native_speech'));
    const child = f.children[0]!;

    child.send({ v: 1, kind: 'event', event: 'voice_hotkey', action: 'ptt_start' });
    child.send({
      v: 1,
      kind: 'event',
      event: 'audio_chunk',
      pcmBase64: Buffer.from([1, 2, 3, 4]).toString('base64'),
      sampleRate: 16_000,
      rmsLevel: 0.42,
    });
    child.send({ v: 1, kind: 'event', event: 'audio_level', rmsLevel: 0.3 });
    child.send({ v: 1, kind: 'event', event: 'native_stt_partial', text: '你好' });
    child.send({ v: 1, kind: 'event', event: 'native_stt_final', text: '你好，世界' });
    child.send({
      v: 1,
      kind: 'event',
      event: 'native_stt_error',
      code: 'native_offline_unavailable',
      message: 'no dictation pack',
    });
    child.send({ v: 1, kind: 'event', event: 'playback_ended', reason: 'completed' });
    child.send({ v: 1, kind: 'event', event: 'outside_click', cursor: { x: 240, y: 420 } });
    await waitFor(() => playback.length === 1 && finals.length === 1 && outsideClicks.length === 1, 'voice events were not forwarded');

    assert.deepEqual(hotkeys, ['ptt_start']);
    assert.deepEqual(chunks, [{ sampleRate: 16_000, rmsLevel: 0.42, bytes: 4 }]);
    assert.deepEqual(levels, [0.3]);
    assert.deepEqual(partials, ['你好']);
    assert.deepEqual(finals, ['你好，世界']);
    assert.deepEqual(errors, [{ code: 'native_offline_unavailable', message: 'no dictation pack' }]);
    assert.deepEqual(playback, ['completed']);
    assert.deepEqual(outsideClicks, [{ x: 240, y: 420 }]);

    await f.supervisor.setOutsideClickGuard({
      active: true,
      excludeRect: { x: 360, y: 0, width: 468, height: 58 },
    });
    await f.supervisor.setOutsideClickGuard({ active: false });
    const guardRequests = child.writes
      .join('')
      .split('\n')
      .filter(line => line.includes('"cmd":"set_outside_click_guard"'))
      .map(line => JSON.parse(line) as { id?: string; active: boolean; excludeRect?: unknown });
    assert.deepEqual(guardRequests, [
      { v: 1, id: guardRequests[0]?.id, cmd: 'set_outside_click_guard', active: true, excludeRect: { x: 360, y: 0, width: 468, height: 58 } },
      { v: 1, id: guardRequests[1]?.id, cmd: 'set_outside_click_guard', active: false },
    ]);

    const warningsBefore = f.logs.filter(log => log.level === 'warn').length;
    child.send({ v: 1, kind: 'event', event: 'audio_chunk', pcmBase64: 'AA==', sampleRate: 16_000, rmsLevel: 9 });
    child.send({ v: 1, kind: 'event', event: 'voice_hotkey', action: 'mystery' });
    child.send({ v: 1, kind: 'event', event: 'playback_ended' });
    await waitFor(
      () => f.logs.filter(log => log.level === 'warn').length >= warningsBefore + 3,
      'invalid voice frames were not dropped with warnings',
    );
    assert.equal(chunks.length, 1);
    assert.deepEqual(hotkeys, ['ptt_start']);
    assert.deepEqual(playback, ['completed']);

    assert.deepEqual(await f.supervisor.getSpeechPermissions(), {
      microphone: 'granted',
      speechRecognition: 'granted',
    });
  } finally {
    await f.supervisor.shutdown();
    f.children.forEach(child => child.destroy());
  }
});

test('supervisor reports native speech unavailable without the capability and off macOS', async () => {
  const legacy = fixture();
  try {
    assert.equal(await legacy.supervisor.start(), 'ready');
    assert.equal(legacy.supervisor.hasNativeSpeech(), false);
    assert.equal(legacy.supervisor.isAvailable(), false);
  } finally {
    await legacy.supervisor.shutdown();
    legacy.children.forEach(child => child.destroy());
  }

  const offMac = fixture({ platform: 'linux', voiceReady: true });
  assert.equal(await offMac.supervisor.start(), 'unsupported');
  assert.equal(offMac.supervisor.hasNativeSpeech(), false);
  assert.equal(offMac.supervisor.isAvailable(), false);
});

function playPcmFrames(child: FakeChild) {
  return child.writes
    .join('')
    .split('\n')
    .filter(line => line.includes('"cmd":"play_pcm"'))
    .map(line => JSON.parse(line) as {
      cmd: string;
      sampleRate: number;
      pcmBase64: string;
      final: boolean;
    });
}

test('playPcm slices PCM into 64 KiB even-aligned frames with a single final frame', async () => {
  const f = fixture({ voiceReady: true });
  try {
    await f.supervisor.start();
    const child = f.children[0]!;
    const pcm16 = new Uint8Array(64 * 1024 * 2 + 100);
    for (let index = 0; index < pcm16.length; index++) pcm16[index] = index % 251;
    await f.supervisor.playPcm({ sampleRate: 16_000, pcm16 });

    const frames = playPcmFrames(child);
    assert.equal(frames.length, 3);
    let reassembled = 0;
    frames.forEach((frame, index) => {
      const bytes = Buffer.from(frame.pcmBase64, 'base64');
      assert.ok(bytes.byteLength <= 64 * 1024, `frame ${index} exceeded 64 KiB`);
      assert.equal(bytes.byteLength % 2, 0, `frame ${index} was not 16-bit aligned`);
      assert.equal(frame.sampleRate, 16_000);
      assert.equal(frame.final, index === frames.length - 1);
      reassembled += bytes.byteLength;
    });
    assert.equal(reassembled, pcm16.length);

    const emptyStart = child.writes.join('').length;
    await f.supervisor.playPcm({ sampleRate: 24_000, pcm16: new Uint8Array(0) });
    const emptyFrames = playPcmFrames(child).filter(frame => frame.sampleRate === 24_000);
    assert.equal(emptyFrames.length, 1);
    assert.equal(emptyFrames[0]!.pcmBase64, '');
    assert.equal(emptyFrames[0]!.final, true);
    assert.ok(child.writes.join('').length > emptyStart);
  } finally {
    await f.supervisor.shutdown();
    f.children.forEach(child => child.destroy());
  }
});

test('supervisor re-dispatches the remembered voice hotkey after a crash restart', async () => {
  const f = fixture({ voiceReady: true, maxRestarts: 1, baseBackoffMs: 5 });
  try {
    const starting = f.supervisor.start();
    await waitFor(() => f.children.length === 1, 'helper was not spawned');
    assert.equal(await starting, 'ready');
    await f.supervisor.setVoiceHotkey({ key: 'right_option', holdMs: 300 });
    const firstHotkeyWrites = playHotkeyFrames(f.children[0]!);
    assert.equal(firstHotkeyWrites.length, 1);

    f.children[0]!.exit(1);
    await waitFor(() => f.children.length === 2, 'helper was not restarted');
    await waitFor(
      () => playHotkeyFrames(f.children[1]!).length === 1,
      'voice hotkey was not restored after restart',
    );
    assert.deepEqual(playHotkeyFrames(f.children[1]!)[0], { key: 'right_option', holdMs: 300 });

  } finally {
    await f.supervisor.shutdown();
    f.children.forEach(child => child.destroy());
  }
});

function playHotkeyFrames(child: FakeChild) {
  return child.writes
    .join('')
    .split('\n')
    .filter(line => line.includes('"cmd":"set_voice_hotkey"'))
    .map(line => {
      const parsed = JSON.parse(line) as { key: string; holdMs: number };
      return { key: parsed.key, holdMs: parsed.holdMs };
    });
}

test('stopPlayback 中止在途 PCM 分块，旧 TTS 不会继续入队', async () => {
  const held: Array<{ child: FakeChild; request: HelperRequest }> = [];
  const responder: FakeResponder = (request, child) => {
    if (request.cmd === 'play_pcm' && held.length === 0) {
      held.push({ child, request });
      return;
    }
    defaultResponder()(request, child);
  };
  const f = fixture({ voiceReady: true, responder });
  try {
    await f.supervisor.start();
    const child = f.children[0]!;
    const pcm16 = new Uint8Array(200_000);
    const playing = f.supervisor.playPcm({ sampleRate: 16_000, pcm16 });
    await waitFor(() => held.length === 1, 'first PCM chunk was not sent');
    await f.supervisor.stopPlayback();
    const pending = held[0]!;
    respondOk(pending.child, pending.request, { queued: 1 });
    await playing;
    assert.equal(playPcmFrames(child).length, 1);
  } finally {
    await f.supervisor.shutdown();
    f.children.forEach(child => child.destroy());
  }
});

test('healthy window resets the restart budget so later crashes still restart', async () => {
  const f = fixture({ maxRestarts: 1, baseBackoffMs: 5, healthyResetMs: 20 });
  try {
    assert.equal(await f.supervisor.start(), 'ready');
    await waitFor(() => f.children.length === 1, 'initial helper was not spawned');

    await new Promise(resolve => setTimeout(resolve, 60));
    f.children[0]!.exit(1);
    await waitFor(() => f.children.length === 2 && f.supervisor.getStatus() === 'ready', 'first crash after healthy window did not restart');

    await new Promise(resolve => setTimeout(resolve, 60));
    f.children[1]!.exit(1);
    await waitFor(() => f.children.length === 3 && f.supervisor.getStatus() === 'ready', 'second crash after healthy window did not restart');
    assert.equal(f.logs.some(event => event.message.includes('restart budget exhausted')), false);
  } finally {
    await f.supervisor.shutdown();
  }
});

test('recover revives the helper after restart budget exhaustion', async () => {
  const f = fixture({ maxRestarts: 0, baseBackoffMs: 1 });
  try {
    assert.equal(await f.supervisor.start(), 'ready');
    await waitFor(() => f.children.length === 1, 'initial helper was not spawned');
    f.children[0]!.exit(1);
    await waitFor(() => f.supervisor.getStatus() === 'degraded', 'exhaustion did not degrade the helper');
    assert.equal(f.children.length, 1);

    assert.equal(await f.supervisor.recover(), 'ready');
    await waitFor(() => f.children.length === 2, 'recover did not respawn the helper');
    assert.equal(f.supervisor.getStatus(), 'ready');
  } finally {
    await f.supervisor.shutdown();
  }
});

test('recover does not revive a missing binary and is a no-op on unsupported platforms', async () => {
  const missing = fixture({ exists: false });
  try {
    assert.equal(await missing.supervisor.start(), 'degraded');
    assert.equal(await missing.supervisor.recover(), 'degraded');
    assert.equal(missing.children.length, 0);
  } finally {
    await missing.supervisor.shutdown();
  }

  const linux = fixture({ platform: 'linux', exists: false });
  assert.equal(await linux.supervisor.start(), 'unsupported');
  assert.equal(await linux.supervisor.recover(), 'unsupported');
});

test('Swift helper keeps dataPlayedBack callback, preserves attachment on engine reset, and cancels recognition unconditionally', () => {
  const swift = readFileSync(join(process.cwd(), 'native/macos-helper/main.swift'), 'utf8');

  // 1. Every scheduleBuffer call must wait for .dataPlayedBack instead of dataConsumed completionHandler.
  const scheduleCalls = [...swift.matchAll(/playerNode\.scheduleBuffer\([\s\S]{0,220}\)/g)];
  assert.ok(scheduleCalls.length >= 1, 'expected at least one playerNode.scheduleBuffer call');
  for (const call of scheduleCalls) {
    assert.ok(call[0].includes('completionCallbackType: .dataPlayedBack'), `scheduleBuffer missing .dataPlayedBack: ${call[0]}`);
    assert.equal(/\bcompletionHandler\s*:/.test(call[0]), false, `scheduleBuffer must not use bare completionHandler: ${call[0]}`);
  }

  // 2. playbackEngine.reset() does not detach playerNode; clearing playerAttached causes duplicate attach assertion crashes.
  const playbackConfigBody = swift.match(/private func handlePlaybackConfigurationChange\(\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(playbackConfigBody, 'handlePlaybackConfigurationChange not found in main.swift');
  assert.equal(/playerAttached\s*=\s*false/.test(playbackConfigBody), false, 'handlePlaybackConfigurationChange must not reset playerAttached');

  // 3. stopAudioCapture(finalize: false) must cancel any pending recognitionTask even after captureMode became "none".
  const stopCaptureBody = swift.match(/private func stopAudioCapture\(finalize:\s*Bool\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(stopCaptureBody, 'stopAudioCapture not found in main.swift');
  const unfinalizedBody = stopCaptureBody.match(/if\s+!finalize\s*\{([\s\S]*?)\n        \}/)?.[1];
  assert.ok(unfinalizedBody, 'unconditional `if !finalize` branch missing in stopAudioCapture');
  assert.ok(unfinalizedBody.includes('recognitionTask?.cancel()'), 'if !finalize must cancel recognitionTask');
  assert.ok(unfinalizedBody.includes('sttSession += 1'), 'if !finalize must advance sttSession');

  // 4. Outside-click guard command and teardown in finish().
  assert.ok(swift.includes('case "set_outside_click_guard":'), 'main.swift must handle set_outside_click_guard');
  const finishBody = swift.match(/private func finish\(_ code: Int32\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(finishBody, 'finish() not found in main.swift');
  assert.ok(finishBody.includes('stopOutsideClickGuard()'), 'finish() must tear down outsideClickMonitor');
});

test('Swift helper tears down fallback NSEvent monitors once CGEventTap becomes active', () => {
  const swift = readFileSync(join(process.cwd(), 'native/macos-helper/main.swift'), 'utf8');
  const ensureBody = swift.match(/private func ensureHotkeyMonitors\(\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(ensureBody, 'ensureHotkeyMonitors not found');
  const teardown = ensureBody.match(/\n        \} else \{([\s\S]*?)\n        \}/)?.[1];
  assert.ok(teardown, 'ensureHotkeyMonitors must tear down fallback NSEvent monitors when CGEventTap is active');
  assert.ok(teardown.includes('NSEvent.removeMonitor(hotkeyMonitor)'), 'must remove global hotkey fallback monitor');
  assert.ok(teardown.includes('NSEvent.removeMonitor(localHotkeyMonitor)'), 'must remove local hotkey fallback monitor');
  assert.match(teardown, /hotkeyMonitor = nil/, 'must clear global hotkey monitor reference');
  assert.match(teardown, /localHotkeyMonitor = nil/, 'must clear local hotkey monitor reference');
});

test('JIS keyboard Option hotkeys use the layout-independent option flag', () => {
  const swift = readFileSync(join(process.cwd(), 'native/macos-helper/main.swift'), 'utf8');
  assert.match(swift, /case "left_option", "right_option": isDown = flags\.contains\(\.option\)/,
    'left/right Option must use AppKit’s layout-independent option flag');
});

test('S06-6~S06-9：TTS 归属校验、空闲静默、无条件 reset、左右 Option 与尾音 flush', () => {
  const swift = readFileSync(join(process.cwd(), 'native/macos-helper/main.swift'), 'utf8');

  // S06-6：跨引擎互停 + 只承认自己的 utterance
  assert.ok(/if pcmPlaying \{\s*stopPlayback\(emitEvent: false\)/.test(swift), 'speak 必须先停 PCM 再合成');
  assert.ok(swift.includes('private var activeUtterance: AVSpeechUtterance?'), '缺少 activeUtterance 字段');
  for (const selector of ['didFinish', 'didCancel']) {
    const body = swift.match(new RegExp(`func speechSynthesizer\\(_ synthesizer: AVSpeechSynthesizer, ${selector} utterance: AVSpeechUtterance\\)\\s*\\{([\\s\\S]*?)\\n    \\}`))?.[1];
    assert.ok(body, `${selector} delegate missing`);
    assert.ok(body.includes('guard utterance === activeUtterance'), `${selector} 必须校验 utterance 归属`);
  }

  // S06-7：空闲 stopPlayback 不发 interrupted
  const stopPlaybackBody = swift.match(/private func stopPlayback\(emitEvent: Bool = true\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(stopPlaybackBody, 'stopPlayback not found');
  assert.ok(/if emitEvent, wasSpeaking \|\| wasPcm, !stoppedSpeaking/.test(stopPlaybackBody), '只有在真正播放过时才允许发 interrupted');

  // S06-8：配置变化无条件 reset
  const configBody = swift.match(/private func handleCaptureConfigurationChange\(\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(configBody, 'handleCaptureConfigurationChange not found');
  assert.ok(configBody.includes('audioEngine.reset()'), '必须 reset 引擎');
  assert.equal(/guard captureMode != "none" else \{ return \}/.test(configBody), false, '不得在 reset 之前提前返回');

  // S06-9：物理 keyCode + 设备侧掩码严格区分左右 Option，cancelHotkey 覆盖 ptt_prepare，extra 含全部修饰键
  assert.ok(swift.includes('case "left_option": return 58'), '缺少左 Option keyCode');
  assert.ok(swift.includes('case "right_option": return 61'), '缺少右 Option keyCode');
  assert.equal(/isOptionPreset && \(event\.keyCode == 58 \|\| event\.keyCode == 61\)/.test(swift), false, '不得把左右 Option 混成一个触发键');
  const cancelBody = swift.match(/private func cancelHotkey\(\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(cancelBody, 'cancelHotkey not found');
  assert.ok(/hotkeyPressed \|\| pttStarted/.test(cancelBody), 'ptt_prepare 阶段被组合键打断也必须发 cancel');
  const flagsBody = swift.match(/private func handleFlagsChanged\(_ event: NSEvent\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(flagsBody, 'handleFlagsChanged not found');
  assert.ok(flagsBody.includes('.option') && flagsBody.includes('.function') && /extra\b[\s\S]*\.option/.test(flagsBody), 'extra 冲突掩码必须包含 .option 与 .function');
  assert.match(swift, /addLocalMonitorForEvents\(matching: \[\.flagsChanged\]\)/, '前台 Wick 窗口在无 tap 回退时也必须接收修饰键事件');
  const hotkeyEndBody = swift.match(/private func endHotkeyPress\(\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(hotkeyEndBody, 'endHotkeyPress not found');
  assert.equal(hotkeyEndBody.includes('hands_free_toggle'), false, '全局快捷键短按不得切换常驻收音');
  assert.equal(/audioConverter/.test(swift), false, '死字段 audioConverter 必须删除');
  const drainBody = swift.match(/private func drainPcm\(\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(drainBody, 'drainPcm not found');
  assert.ok(drainBody.includes('emitAsync('), 'Realtime tap 必须异步写 stdout');
  const stopCapture = swift.match(/private func stopAudioCapture\(finalize:\s*Bool\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(stopCapture, 'stopAudioCapture not found');
  assert.ok(stopCapture.includes('let tail = finalize && mode == "pcm_stream"'), '正常停麦必须 flush 尾音');
});

test('desktop control contract rejects unknown keys and only accepts real takeover reasons', () => {
  assert.equal(HELPER_MAX_LINE_BYTES, 256 * 1024);
  assert.equal(HELPER_MAX_RESPONSE_LINE_BYTES, 8 * 1024 * 1024);

  const click = { v: 1, id: 'click-1', cmd: 'desktop_click', x: 10, y: 20, button: 'left', clickCount: 1 };
  assert.equal(helperRequestSchema.safeParse(click).success, true);
  assert.equal(helperRequestSchema.safeParse({ ...click, extra: true }).success, false);
  assert.equal(helperRequestSchema.safeParse({ ...click, button: 'middle' }).success, false);
  assert.equal(helperRequestSchema.safeParse({ ...click, command: 'desktop_click' }).success, false);
  assert.equal(helperRequestSchema.safeParse({ v: 1, id: 's-1', cmd: 'set_takeover_sentinel', active: true, moveThresholdPt: 0 }).success, false);
  assert.equal(helperRequestSchema.safeParse({ v: 1, id: 'c-1', cmd: 'capture_screen', target: 'window' }).success, false);
  assert.equal(helperRequestSchema.safeParse({ v: 1, id: 'c-2', cmd: 'capture_screen', target: 'cursor_display', maxLongEdge: 3840 }).success, true);
  assert.equal(helperRequestSchema.safeParse({ v: 1, id: 't-1', cmd: 'desktop_type', text: 'hello', modifiers: ['hack'] }).success, false);

  const takeover = { v: 1, kind: 'event', event: 'user_takeover', data: { reason: 'key_down', ts: 1 } };
  assert.equal(helperInboundMessageSchema.safeParse(takeover).success, true);
  assert.equal(helperInboundMessageSchema.safeParse({ ...takeover, data: { ...takeover.data, reason: 'scroll' } }).success, false);
});

test('desktop Swift code keeps takeover-shutoff, private input tagging and single-frame capture', () => {
  const swift = readFileSync(join(process.cwd(), 'native/macos-helper/DesktopControl.swift'), 'utf8');

  // 1. Only an active tap can swallow the user's physical input; a listen-only tap would let
  //    synthetic clicks race a real user takeover.
  assert.ok(swift.includes('options: .defaultTap'), 'takeover sentinel must use an active event tap');
  assert.equal(/listenOnly/.test(swift), false, 'takeover sentinel must never be listen-only');
  assert.ok(swift.includes('CGEventSource(stateID: .privateState)'), 'synthetic events need a private event source');
  assert.ok(swift.includes('event.getIntegerValueField(.eventSourceUserData) == sentinelUserData'), 'sentinel must ignore its own events');
  assert.ok(swift.includes('Int64.random(in:'), 'the sentinel tag must be generated, not zero');
  assert.ok(swift.includes('AXUIElementSetMessagingTimeout'), 'AX queries need a bounded messaging timeout');

  // 2. Takeover tears the tap down before it reports, so queued synthetic input cannot continue.
  const takeoverBody = swift.match(/private func reportTakeover\(_ reason: String\)\s*\{([\s\S]*?)\n    \}/)?.[1];
  assert.ok(takeoverBody, 'reportTakeover not found');
  assert.ok(takeoverBody.indexOf('stopSentinel()') < takeoverBody.indexOf('emitAsync('), 'takeover must stop the tap before reporting');

  // 3. One screenshot per request through SCK, and the clipboard is restored after non-ASCII typing.
  assert.ok(swift.includes('SCScreenshotManager.captureImage'), 'capture must use SCScreenshotManager');
  assert.ok(swift.includes('SCContentFilter(desktopIndependentWindow:'), 'window captures must exclude the rest of the desktop');
  assert.ok(swift.includes('snapshotPasteboard') && swift.includes('restorePasteboard'), 'clipboard paste must restore the previous clipboard');
  assert.ok(swift.includes('CGPreflightScreenCaptureAccess()'), 'screen recording permission must be preflighted without prompting');

  const main = readFileSync(join(process.cwd(), 'native/macos-helper/main.swift'), 'utf8');
  assert.ok(main.includes('+ desktopControl.capabilities()'), 'ready capabilities must announce desktop control');
  assert.ok(main.includes('desktopControl.shutdown()'), 'finish() must tear down the event tap');
  assert.ok(main.includes('desktopControl.preempt(line)'), 'every helper line must be able to preempt a running input loop');

  // 4. Takeover must never swallow the user's physical input, and must cancel the loop in flight.
  assert.ok((swift.match(/return Unmanaged\.passUnretained\(event\)/g) ?? []).length >= 3, 'takeover tap must pass the real event through');
  assert.equal(/reportTakeover\("mouse_down"\)\s*\n\s*return nil/.test(swift), false, 'takeover must not return nil on physical clicks');
  assert.equal(/reportTakeover\("key_down"\)\s*\n\s*return nil/.test(swift), false, 'takeover must not return nil on physical keys');
  assert.ok(takeoverBody.includes('markAborted()'), 'takeover must cancel the running input loop');

  // 5. One process-wide sentinel tag; re-arming the tap must not rotate it.
  assert.match(swift, /private let sentinelUserData: Int64/, 'sentinel tag must be a process constant');
  const sourceBody = swift.match(/private func makeEventSource\(\)[\s\S]*?\n    \}/)?.[0];
  assert.ok(sourceBody, 'makeEventSource not found');
  assert.equal(sourceBody.includes('sentinelUserData ='), false, 're-arming must not rotate the sentinel tag');
  assert.ok(swift.includes('sentinel_unavailable'), 'a failed tap install must be reported, not swallowed');

  // 6. Newlines cannot be typed as key events; they need the clipboard path.
  assert.match(swift, /text\.contains\("\\n"\)/, 'multi-line text must take the clipboard path');
});

test('desktop results carry the helper aborted flag through the strict contract', async () => {
  const f = fixture({
    responder: (request, child) => {
      if (request.cmd === 'desktop_click') {
        child.respond({ v: HELPER_PROTOCOL_VERSION, kind: 'response', id: request.id, ok: true, data: { performed: true, aborted: false } });
      }
      if (request.cmd === 'desktop_type') {
        child.respond({ v: HELPER_PROTOCOL_VERSION, kind: 'response', id: request.id, ok: true, data: { performed: false, method: 'cgevent', aborted: true } });
      }
    },
  });
  try {
    assert.equal(await f.supervisor.start(), 'ready');
    const click = await f.supervisor.requestDesktop(
      { v: 1, id: 'click-2', cmd: 'desktop_click', x: 1, y: 2, button: 'left', clickCount: 1 } as HelperRequest,
      desktopPerformedResultSchema,
    );
    assert.deepEqual(click, { performed: true, aborted: false });
    const typed = await f.supervisor.requestDesktop(
      { v: 1, id: 'type-2', cmd: 'desktop_type', text: 'hi' } as HelperRequest,
      desktopTypeResultSchema,
    );
    assert.deepEqual(typed, { performed: false, method: 'cgevent', aborted: true });
  } finally {
    await f.supervisor.shutdown();
  }
});

test('takeover sentinel fails closed when the helper cannot install the tap', async () => {
  const supervisor = {
    start: async () => 'ready',
    requestDesktop: async (_request: unknown, schema: { parse(value: unknown): unknown }) => schema.parse({ active: false }),
  };
  const port = new MacosHelperDesktopOsPort(supervisor as never);
  await assert.rejects(port.setTakeoverSentinel(true), /接管保护/);
});

test('supervisor routes desktop requests and rejects oversized helper responses', async () => {
  let pendingId = '';
  const f = fixture({
    responder: (request, child) => {
      if (request.cmd === 'desktop_click') {
        pendingId = request.id;
        child.stdout.write(`{"id":"${request.id}","pad":"${'x'.repeat(HELPER_MAX_RESPONSE_LINE_BYTES)}"}\n`);
      }
    },
  });
  try {
    assert.equal(await f.supervisor.start(), 'ready');
    await assert.rejects(
      f.supervisor.requestDesktop({ v: 1, id: 'click-1', cmd: 'desktop_click', x: 1, y: 2, button: 'left', clickCount: 1 } as HelperRequest, desktopPerformedResultSchema),
      /oversized_response/,
    );
    assert.ok(pendingId.length > 0, 'desktop request never reached the helper');
  } finally {
    await f.supervisor.shutdown();
  }
});

function extractTopLevelSwiftDictKeys(source: string, openBracketIndex: number): string[] {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let end = -1;
  for (let i = openBracketIndex; i < source.length; i++) {
    const ch = source[i]!;
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '[' || ch === '(') depth += 1;
    else if (ch === ']' || ch === ')') {
      depth -= 1;
      if (depth === 0) { end = i; break; }
    }
  }
  assert.ok(end > openBracketIndex, 'unterminated Swift dictionary literal');
  const inner = source.slice(openBracketIndex + 1, end);
  const keys: string[] = [];
  depth = 0;
  inString = false;
  escaped = false;
  let atEntryStart = true;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (inString) {
      if (escaped) { escaped = false; continue; }
      if (ch === '\\') { escaped = true; continue; }
      if (ch === '"') inString = false;
      continue;
    }
    if (ch === '/' && inner[i + 1] === '/') {
      const nl = inner.indexOf('\n', i);
      i = nl === -1 ? inner.length : nl;
      continue;
    }
    if (depth === 0 && atEntryStart && ch === '"') {
      const close = inner.indexOf('"', i + 1);
      if (close > i) {
        const after = inner.slice(close + 1).trimStart();
        if (after.startsWith(':')) {
          keys.push(inner.slice(i + 1, close));
          atEntryStart = false;
          i = close;
          continue;
        }
      }
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '[' || ch === '(' || ch === '{') depth += 1;
    else if (ch === ']' || ch === ')' || ch === '}') depth -= 1;
    else if (depth === 0 && ch === ',') atEntryStart = true;
  }
  return keys;
}

test('DesktopControl.swift response and event literal keys stay in lockstep with strict TS schemas', () => {
  const swift = readFileSync(join(process.cwd(), 'native/macos-helper/DesktopControl.swift'), 'utf8');
  const funcSchemaByName: Array<{ name: string; schema: { shape: Record<string, unknown> } }> = [
    { name: 'permissionsPayload', schema: desktopPermissionsSchema },
    { name: 'frontmostContext', schema: frontmostAppContextSchema },
    { name: 'handleCapture', schema: desktopCaptureResultSchema },
    { name: 'capture', schema: desktopCaptureResultSchema },
    { name: 'handleObserve', schema: desktopAxObservationSchema },
    { name: 'handleAxAction', schema: desktopPerformedResultSchema },
    { name: 'handleOpen', schema: desktopOpenResultSchema },
    { name: 'handleClick', schema: desktopPerformedResultSchema },
    { name: 'handleType', schema: desktopTypeResultSchema },
    { name: 'handleScroll', schema: desktopPerformedResultSchema },
  ];

  // Collect every `respond(id, [` call and check its keys against the enclosing handler's strict Zod schema.
  const funcStarts = [...swift.matchAll(/^\s*(?:private\s+|fileprivate\s+)?func\s+([A-Za-z0-9_]+)\s*\(/gm)]
    .map(match => ({ name: match[1]!, index: match.index! }));
  const schemaMap = new Map(funcSchemaByName.map(entry => [entry.name, entry.schema]));
  let checkedRespondCalls = 0;

  for (const match of swift.matchAll(/(?:self\.)?respond\(id,\s*\[/g)) {
    const openIndex = match.index! + match[0].length - 1;
    const keys = extractTopLevelSwiftDictKeys(swift, openIndex);
    assert.ok(keys.length > 0, `expected dictionary keys in ${match[0]}`);
    const owner = [...funcStarts].reverse().find(fn => fn.index < match.index!)?.name ?? '';
    let schema = schemaMap.get(owner);
    if (!schema && owner === 'handle') {
      const before = swift.slice(Math.max(0, match.index! - 600), match.index!);
      const sentinelPos = before.lastIndexOf('case "set_takeover_sentinel"');
      const abortPos = before.lastIndexOf('case "abort_desktop_control"');
      if (abortPos > sentinelPos) schema = desktopAbortResultSchema;
      else if (sentinelPos >= 0) schema = desktopTakeoverSentinelResultSchema;
    }
    assert.ok(schema, `no strict Zod schema registered for respond() in ${owner}`);
    const allowedKeys = new Set(Object.keys(schema.shape));
    for (const key of keys) {
      assert.ok(
        allowedKeys.has(key),
        `DesktopControl.swift ${owner}() emits key "${key}" not allowed by strict TS schema (${[...allowedKeys].join(', ')})`,
      );
    }
    checkedRespondCalls += 1;
  }
  assert.ok(checkedRespondCalls >= 10, `expected >=10 literal respond() calls in DesktopControl.swift, saw ${checkedRespondCalls}`);

  // Also verify helper payload builder functions (`permissionsPayload`, `frontmostContext`) and `reportTakeover` event keys.
  for (const builder of ['permissionsPayload', 'frontmostContext'] as const) {
    const start = swift.indexOf(`private func ${builder}(`);
    assert.ok(start >= 0, `${builder} not found`);
    const nextFunc = swift.indexOf('\n    private func ', start + 1);
    const body = swift.slice(start, nextFunc > start ? nextFunc : undefined);
    const dictStart = body.indexOf('return [') >= 0 ? body.indexOf('return [') + 'return '.length : body.indexOf('= [') + '= '.length;
    const keys = extractTopLevelSwiftDictKeys(body, dictStart);
    const allowedKeys = new Set(Object.keys(schemaMap.get(builder)!.shape));
    for (const key of keys) {
      assert.ok(allowedKeys.has(key), `DesktopControl.swift ${builder}() emits unknown key "${key}"`);
    }
  }

  const takeoverStart = swift.indexOf('private func reportTakeover(');
  assert.ok(takeoverStart >= 0, 'reportTakeover not found');
  const emitStart = swift.indexOf('emitAsync([', takeoverStart);
  assert.ok(emitStart >= 0, 'reportTakeover emitAsync not found');
  const eventKeys = extractTopLevelSwiftDictKeys(swift, emitStart + 'emitAsync('.length);
  assert.deepEqual([...eventKeys].sort(), ['data', 'event', 'kind', 'v']);
  const dataStart = swift.indexOf('"data": [', emitStart);
  assert.ok(dataStart >= 0, 'reportTakeover data payload not found');
  const dataKeys = extractTopLevelSwiftDictKeys(swift, dataStart + '"data": '.length);
  const allowedDataKeys = new Set(Object.keys(desktopUserTakeoverEventSchema.shape));
  for (const key of dataKeys) {
    assert.ok(allowedDataKeys.has(key), `reportTakeover() emits unknown data key "${key}"`);
  }
});

test('MacosHelperSupervisor dispatches accessibility_changed, returns tapActive, and fails closed on malformed hotkey payloads', async () => {
  const events: Array<{ accessibility: string; tapActive: boolean }> = [];
  let mode: 'full' | 'legacy' | 'malformed' = 'full';
  let childRef: FakeChild | null = null;
  const supervisor = new MacosHelperSupervisor({
    platform: 'darwin',
    binaryPath: '/fake/wick-helper',
    exists: () => true,
    onAccessibilityChanged: event => { events.push(event); },
    spawn: () => {
      const child = new FakeChild((request, current) => {
        if (request.cmd === 'set_voice_hotkey') {
          if (mode === 'full') respondOk(current, request, { key: request.key, holdMs: request.holdMs, tapActive: true, accessibility: 'granted' });
          else if (mode === 'legacy') respondOk(current, request, { key: request.key, holdMs: request.holdMs });
          else respondOk(current, request, { key: request.key, holdMs: request.holdMs, tapActive: 'broken' });
          return;
        }
        if (request.cmd === 'shutdown') { respondOk(current, request, {}); return; }
        respondOk(current, request, {});
      });
      childRef = child;
      setImmediate(() => readyWithSpeech(child));
      return child;
    },
  });
  try {
    await supervisor.start();
    const full = await supervisor.setVoiceHotkey({ key: 'left_option', holdMs: 300 });
    assert.deepEqual(full, { key: 'left_option', holdMs: 300, tapActive: true, accessibility: 'granted' });

    mode = 'legacy';
    const legacy = await supervisor.setVoiceHotkey({ key: 'right_option', holdMs: 300 });
    assert.deepEqual(legacy, { key: 'right_option', holdMs: 300, tapActive: false, accessibility: 'unknown' });

    mode = 'malformed';
    await assert.rejects(() => supervisor.setVoiceHotkey({ key: 'fn', holdMs: 300 }), /invalid voice hotkey state/);

    childRef!.send({ v: HELPER_PROTOCOL_VERSION, kind: 'event', event: 'accessibility_changed', accessibility: 'denied', tapActive: false });
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(events, [{ accessibility: 'denied', tapActive: false }]);
  } finally {
    await supervisor.shutdown();
  }
});

test('听写 helper 只接受带一次性凭证的物理事件和受限回填，不接受目标或越界文字', () => {
  const token = '76a3d220-1a63-4d8b-a4d7-ed21ee6fe211';
  const press = { v: 1, kind: 'event', event: 'dictation_hotkey', action: 'start', token, appName: '文本编辑', key: 'RightOption' };
  assert.ok(helperInboundMessageSchema.safeParse(press).success);
  for (const patch of [{ token: '' }, { action: 'send' }, { key: 'disabled' }, { pid: 42 }]) {
    assert.equal(helperInboundMessageSchema.safeParse({ ...press, ...patch }).success, false);
  }
  const insert = { v: 1, id: 'id', cmd: 'finish_dictation', token, text: '测试' };
  assert.ok(helperRequestSchema.safeParse(insert).success);
  for (const patch of [{ text: '' }, { text: 'x'.repeat(20001) }, { token: 'no' }, { target: {} }]) {
    assert.equal(helperRequestSchema.safeParse({ ...insert, ...patch }).success, false);
  }
});

test('听写意图先于长按确认发布，重绑、撤权和事件监听失效会取消按住的对话键', () => {
  const swift = readFileSync(join(process.cwd(), 'native/macos-helper/main.swift'), 'utf8');
  assert.match(swift, /private func resetHotkeyState\(\) \{\s*cancelHotkey\(\)/);
  assert.match(swift, /if type == \.tapDisabledByTimeout \|\| type == \.tapDisabledByUserInput \{\s*helper.cancelHotkeyIfActive\(\)/);
  assert.match(swift, /"action": "prepare", "token": token, "key": key\]\)\s*let press = DictationPress\(gate: dictationGate, token: token\)\s*dictation = press\s*DispatchQueue.main.asyncAfter\(deadline: .now\(\) \+ \.milliseconds\(holdMs\)/);
  const press = { v: 1, kind: 'event', event: 'dictation_hotkey', action: 'prepare', token: '76a3d220-1a63-4d8b-a4d7-ed21ee6fe211', key: 'RightOption' };
  assert.ok(helperInboundMessageSchema.safeParse(press).success);
  assert.equal(helperInboundMessageSchema.safeParse({ ...press, pid: 42 }).success, false);
});
