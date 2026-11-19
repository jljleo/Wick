import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { Store } from '../src/store.ts';
import { ChromeAccess, ChromeAccessError } from '../src/chrome-access.ts';
import { ChromeCdpError, connectChromeCdp } from '../src/chrome-cdp-adapter.ts';
import type { ChromeCdpAdapter } from '../src/chrome-cdp-adapter.ts';
import {
  OBSERVER_CAPABILITIES, SYSTEM_OBSERVATION_SCRIPT, chromeVersion, classifyCalibration, isSupportedChromeBundle,
  observationFailureCode,
} from '../scripts/browser-supervision-observer.ts';
import { startBrowserSupervisionPages } from './fixtures/browser-supervision-pages.ts';

const model = { provider: 'fixture', model: 'browser', thinkingLevel: 'medium' as const };

async function fixture() {
  const directory = await mkdtemp(join(tmpdir(), 'chrome-access-'));
  const store = new Store(join(directory, 'tasks.sqlite'));
  const a = store.workspace.createTask({ title: 'A', model });
  const b = store.workspace.createTask({ title: 'B', model });
  return {
    store, a, b, path: join(directory, 'tasks.sqlite'),
    async close() {
      store.close();
      await rm(directory, { recursive: true, force: true });
    },
  };
}

type MessageListener = (event: { data: unknown }) => void;
type EmptyListener = () => void;

class FakeCdpSocket {
  readonly commands: Array<{ method: string; params?: Record<string, unknown> }> = [];
  readonly pending: number[] = [];
  closedByClient = false;
  closeCalls = 0;
  closeError: Error | null = null;
  #message = new Set<MessageListener>();
  #close = new Set<EmptyListener>();
  #error = new Set<EmptyListener>();
  readonly protocol: ChromeProtocolDouble;
  constructor(protocol: ChromeProtocolDouble) { this.protocol = protocol; }
  addEventListener(type: string, listener: MessageListener | EmptyListener) {
    if (type === 'message') this.#message.add(listener as MessageListener);
    else if (type === 'close') this.#close.add(listener as EmptyListener);
    else if (type === 'error') this.#error.add(listener as EmptyListener);
  }
  send(raw: string) {
    const message = JSON.parse(raw) as { id: number; method: string; params?: Record<string, unknown> };
    this.commands.push({ method: message.method, ...(message.params === undefined ? {} : { params: message.params }) });
    this.protocol.recordCommand(message.method, message.params);
    if (message.method !== 'Target.createTarget') {
      this.response(message.id, { error: { code: -32601, message: 'unsupported synthetic command' } });
      return;
    }
    if (this.protocol.createMode === 'respond') this.response(message.id, { result: { targetId: 'created-default' } });
    else if (this.protocol.createMode === 'reject') this.response(message.id, { error: { code: -32602, message: 'synthetic rejection' } });
    else if (this.protocol.createMode === 'drop') this.drop();
    else this.pending.push(message.id);
  }
  close() {
    this.closedByClient = true;
    this.closeCalls += 1;
    if (this.closeError) {
      const error = this.closeError;
      this.closeError = null;
      throw error;
    }
  }
  respondPending(targetId = 'created-late') {
    const id = this.pending.shift();
    assert.notEqual(id, undefined);
    this.response(id!, { result: { targetId } });
  }
  drop() {
    for (const listener of this.#close) listener();
  }
  #emit(payload: unknown) {
    const event = { data: JSON.stringify(payload) };
    for (const listener of this.#message) listener(event);
  }
  response(id: number, value: { result?: unknown; error?: unknown }) {
    queueMicrotask(() => this.#emit({ id, ...value }));
  }
}

class ChromeProtocolDouble {
  browser = 'Chrome/142.0.7444.60';
  protocolVersion = '1.3';
  socketUrl = 'ws://127.0.0.1:9333/devtools/browser/synthetic';
  createMode: 'respond' | 'reject' | 'drop' | 'never' = 'respond';
  readonly targets = [
    { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', type: 'page', title: 'Synthetic supervision page', url: 'http://127.0.0.1/same' },
    { id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', type: 'page', title: 'Synthetic supervision page', url: 'http://127.0.0.1/same' },
  ];
  protocolDocument = {
    domains: [{
      domain: 'Target',
      commands: [{ name: 'createTarget', parameters: [{ name: 'url' }, { name: 'background' }] }],
    }],
  };
  readonly methods: string[] = [];
  readonly fetchInits: Array<{ redirect?: string } | undefined> = [];
  createCalls = 0;
  openCalls = 0;
  listCalls = 0;
  listStatus = 200;
  #deferredList: Promise<unknown> | null = null;
  #releaseDeferredList: ((value: unknown) => void) | null = null;
  readonly sockets: FakeCdpSocket[] = [];
  readonly lastSocket = () => this.sockets.at(-1)!;

  readonly fetch = async (input: string | URL | Request, init?: { redirect?: string }) => {
    this.fetchInits.push(init);
    const url = String(input);
    if (url.endsWith('/json/version')) return this.response({
      Browser: this.browser,
      'Protocol-Version': this.protocolVersion,
      webSocketDebuggerUrl: this.socketUrl,
    });
    if (url.endsWith('/json/list')) {
      this.listCalls += 1;
      if (this.listCalls > 1 && this.listStatus !== 200) return this.response({}, this.listStatus);
      if (this.#deferredList) {
        const value = await this.#deferredList;
        this.#deferredList = null;
        return this.response(value);
      }
      return this.response(this.targets);
    }
    if (url.endsWith('/json/protocol')) return this.response(this.protocolDocument);
    return this.response({ error: 'not found' }, 404);
  };

  readonly openSocket = async () => {
    this.openCalls += 1;
    const socket = new FakeCdpSocket(this);
    this.sockets.push(socket);
    return socket;
  };

  recordCommand(method: string, params?: Record<string, unknown>) {
    this.methods.push(method);
    if (method === 'Target.createTarget' && params) this.createCalls += 1;
  }

  deferNextList() {
    this.#deferredList = new Promise(resolvePromise => { this.#releaseDeferredList = resolvePromise; });
    return (value: unknown) => {
      assert.notEqual(this.#releaseDeferredList, null);
      this.#releaseDeferredList!(value);
      this.#releaseDeferredList = null;
    };
  }

  adapterInput(overrides: Record<string, unknown> = {}) {
    return {
      endpoint: 'http://127.0.0.1:9333',
      fetch: this.fetch,
      openSocket: this.openSocket,
      commandTimeoutMs: 5000,
      ...overrides,
    };
  }

  private response(value: unknown, status = 200) {
    return { ok: status >= 200 && status < 300, status, json: async () => value };
  }
}

function waitFor(check: () => boolean) {
  return new Promise<void>((resolvePromise, reject) => {
    const started = Date.now();
    const poll = () => {
      if (check()) return resolvePromise();
      if (Date.now() - started > 1000) return reject(new Error('synthetic protocol condition timed out'));
      setTimeout(poll, 5);
    };
    poll();
  });
}

test('F2 synthetic A/B pages share one URL and title but expose distinct markers', async () => {
  const pages = await startBrowserSupervisionPages();
  try {
    for (const slot of ['a', 'b'] as const) {
      const response = await fetch(`${pages.baseUrl}/same?slot=${slot}`);
      const body = await response.text();
      assert.equal(response.status, 200);
      assert.match(body, new RegExp(`data-marker="${slot.toUpperCase()}"`));
      assert.match(body, /history\.replaceState\(null, '', '\/same'\)/);
      assert.match(body, /<title>Synthetic supervision page<\/title>/);
    }
  } finally {
    await pages.close();
  }
});

test('F2 target cancellation and a late create result stay cancelled and versioned', async () => {
  const f = await fixture();
  try {
    const request = {
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      requestId: randomUUID(),
      kind: 'create' as const,
      connectionRef: randomUUID(),
      connectionEpoch: 1,
      profileAlias: 'test-profile',
      scope: 'task_page' as const,
      payloadFingerprint: 'a'.repeat(64),
    };
    const pending = f.store.browser.registerTargetRequest(request);
    const cancelled = f.store.browser.cancelTargetRequest({
      sessionId: request.sessionId,
      requestId: request.requestId,
      expectedStateVersion: pending.stateVersion,
    });
    assert.equal(cancelled.state, 'pending');
    assert.equal(cancelled.cancelled, true);
    assert.equal(cancelled.stateVersion, 1);
    assert.deepEqual(f.store.browser.cancelTargetRequest({
      sessionId: request.sessionId,
      requestId: request.requestId,
      expectedStateVersion: cancelled.stateVersion,
    }), cancelled);

    const targetRef = randomUUID();
    const known = f.store.browser.recordTargetResult({
      sessionId: request.sessionId,
      requestId: request.requestId,
      expectedStateVersion: cancelled.stateVersion,
      state: 'known',
      targetRef,
      cancelled: true,
    });
    assert.equal(known.state, 'known');
    assert.equal(known.targetRef, targetRef);
    assert.equal(known.cancelled, true);
    assert.throws(() => f.store.browser.cancelTargetRequest({
      sessionId: request.sessionId,
      requestId: request.requestId,
      expectedStateVersion: known.stateVersion,
    }));
    assert.throws(() => f.store.browser.recordTargetResult({
      sessionId: request.sessionId,
      requestId: request.requestId,
      expectedStateVersion: 0,
      state: 'unknown',
      targetRef: null,
    }));
  } finally {
    await f.close();
  }
});

test('F2 binding invalidation is owner- and version-checked while preserving identity', async () => {
  const f = await fixture();
  try {
    const binding = f.store.browser.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      bindingRef: randomUUID(),
      connectionRef: randomUUID(),
      connectionEpoch: 1,
      bindingEpoch: 1,
      targetRef: randomUUID(),
      profileAlias: 'test-profile',
      scope: 'task_page',
    });
    assert.throws(() => f.store.browser.invalidateBinding({
      taskId: f.b.task.id,
      bindingRef: binding.bindingRef,
      expectedStateVersion: binding.stateVersion,
      reason: 'target_unavailable',
    }));
    assert.throws(() => f.store.browser.invalidateBinding({
      taskId: binding.taskId,
      bindingRef: randomUUID(),
      expectedStateVersion: binding.stateVersion,
      reason: 'target_unavailable',
    }));
    assert.throws(() => f.store.browser.invalidateBinding({
      taskId: binding.taskId,
      bindingRef: binding.bindingRef,
      expectedStateVersion: 1,
      reason: 'target_unavailable',
    }));
    const invalid = f.store.browser.invalidateBinding({
      taskId: binding.taskId,
      bindingRef: binding.bindingRef,
      expectedStateVersion: binding.stateVersion,
      reason: 'target_unavailable',
    });
    assert.equal(invalid.valid, false);
    assert.equal(invalid.invalidReason, 'target_unavailable');
    assert.equal(invalid.bindingRef, binding.bindingRef);
    assert.equal(invalid.targetRef, binding.targetRef);
    assert.deepEqual(f.store.browser.invalidateBinding({
      taskId: binding.taskId,
      bindingRef: binding.bindingRef,
      expectedStateVersion: invalid.stateVersion,
      reason: 'target_unavailable',
    }), invalid);
    assert.throws(() => f.store.browser.bindTarget({
      taskId: binding.taskId,
      sessionId: binding.sessionId,
      bindingRef: binding.bindingRef,
      connectionRef: binding.connectionRef,
      connectionEpoch: binding.connectionEpoch,
      bindingEpoch: binding.bindingEpoch,
      targetRef: binding.targetRef,
      profileAlias: binding.profileAlias,
      scope: binding.scope,
    }));
    const replacement = f.store.browser.bindTarget({
      taskId: binding.taskId,
      sessionId: binding.sessionId,
      bindingRef: randomUUID(),
      connectionRef: randomUUID(),
      connectionEpoch: 2,
      bindingEpoch: 2,
      targetRef: randomUUID(),
      profileAlias: binding.profileAlias,
      scope: binding.scope,
    });
    assert.notEqual(replacement.bindingRef, binding.bindingRef);
    assert.notEqual(replacement.targetRef, binding.targetRef);
    assert.equal(f.store.browser.binding(binding.taskId)?.bindingRef, replacement.bindingRef);
  } finally {
    await f.close();
  }
});

test('F2 CDP handshake is explicit and separates metadata from page capabilities', async () => {
  const double = new ChromeProtocolDouble();
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    const targets = await adapter.listTargets();
    assert.equal(targets.length, 2);
    assert.notEqual(targets[0]?.targetRef, targets[1]?.targetRef);
    assert.equal(targets[0]?.url, targets[1]?.url);
    assert.equal(targets[0]?.title, targets[1]?.title);
    assert.equal(adapter.capabilities.targetList, true);
    assert.equal(adapter.capabilities.backgroundCreate, true);
    assert.equal(adapter.capabilities.pageContent, false);
    assert.equal(adapter.capabilities.screenshot, false);
    assert.equal(adapter.capabilities.pageControl, false);
    assert.equal(adapter.capabilities.activation, false);
    assert.deepEqual(double.methods, []);
  } finally {
    await adapter.disconnect();
  }

  for (const [patch, code] of [
    [{ browser: 'Chromium/142.0.7444.60' }, 'identity_mismatch'],
    [{ protocolVersion: '1.2' }, 'capability_mismatch'],
    [{ socketUrl: 'ws://127.0.0.1:9444/devtools/browser/synthetic' }, 'identity_mismatch'],
  ] as const) {
    const protocol = new ChromeProtocolDouble();
    Object.assign(protocol, patch);
    await assert.rejects(connectChromeCdp(protocol.adapterInput()), error =>
      error instanceof ChromeCdpError && error.code === code);
  }
  const noBackground = new ChromeProtocolDouble();
  noBackground.protocolDocument = {
    domains: [{ domain: 'Target', commands: [{ name: 'createTarget', parameters: [{ name: 'url' }] }] }],
  };
  await assert.rejects(connectChromeCdp(noBackground.adapterInput()), error =>
    error instanceof ChromeCdpError && error.code === 'capability_mismatch');
  await assert.rejects(connectChromeCdp(new ChromeProtocolDouble().adapterInput({
    endpoint: 'http://127.0.0.1:9333,http://127.0.0.1:9334',
  })), error => error instanceof ChromeCdpError && error.code === 'invalid_endpoint');
});

test('F2 background creation uses only the fixed background create command', async () => {
  const double = new ChromeProtocolDouble();
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    double.targets.push({ id: 'created-default', type: 'page', title: 'Created target', url: 'about:blank' });
    const result = await adapter.createBackgroundTarget();
    assert.equal(result.outcome, 'known');
    assert.deepEqual(double.methods, ['Target.createTarget']);
    assert.deepEqual(double.lastSocket().commands[0], {
      method: 'Target.createTarget',
      params: { url: 'about:blank', background: true },
    });
  } finally {
    await adapter.disconnect();
  }
});

test('F2 a listing can see a new page before the create reply without changing its reference', async () => {
  const double = new ChromeProtocolDouble();
  double.createMode = 'never';
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    const creating = adapter.createBackgroundTarget();
    await waitFor(() => double.createCalls === 1);
    double.targets.push({ id: 'created-default', type: 'page', title: 'Created target', url: 'about:blank' });
    const listed = (await adapter.listTargets()).find(target => target.url === 'about:blank');
    assert.ok(listed);
    double.lastSocket().respondPending('created-default');
    assert.deepEqual(await creating, { outcome: 'known', targetRef: listed.targetRef });
    assert.equal((await adapter.listTargets()).find(target => target.url === 'about:blank')?.targetRef, listed.targetRef);
  } finally { await adapter.disconnect(); }
});

test('F2 two in-flight create receipts cannot both claim the same listed target', async () => {
  const double = new ChromeProtocolDouble();
  double.createMode = 'never';
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    const first = adapter.createBackgroundTarget();
    const second = adapter.createBackgroundTarget();
    await waitFor(() => double.createCalls === 2);
    double.targets.push({ id: 'created-default', type: 'page', title: 'Created target', url: 'about:blank' });
    double.lastSocket().respondPending('created-default');
    double.lastSocket().respondPending('created-default');
    const [accepted, ambiguous] = await Promise.all([first, second]);
    assert.equal(accepted.outcome, 'known');
    assert.equal(ambiguous.outcome, 'unknown');
    assert.equal((await adapter.listTargets()).find(target => target.url === 'about:blank')?.targetRef, accepted.targetRef);
  } finally { await adapter.disconnect(); }
});

test('F2 a create reply cannot claim a target already present at handshake', async () => {
  const double = new ChromeProtocolDouble();
  double.targets.push({ id: 'created-default', type: 'page', title: 'Existing target', url: 'about:blank' });
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    assert.deepEqual(await adapter.createBackgroundTarget(), { outcome: 'unknown', code: 'target_identity_ambiguous' });
  } finally { await adapter.disconnect(); }
});

test('F2 adapter release failure remains retryable instead of pretending success', async () => {
  const double = new ChromeProtocolDouble();
  const adapter = await connectChromeCdp(double.adapterInput());
  const socket = double.lastSocket();
  socket.closeError = new Error('synthetic close failure');
  await assert.rejects(adapter.disconnect(), error =>
    error instanceof ChromeCdpError && error.code === 'connection_lost');
  assert.equal(socket.closeCalls, 1);
  await adapter.disconnect();
  assert.equal(socket.closeCalls, 2);
});

test('F2 access failure preserves tasks and reports one explicit fact without fallback scans', async () => {
  const f = await fixture();
  const facts: Array<{ status: string; reason: string }> = [];
  let calls = 0;
  try {
    const access = new ChromeAccess({
      store: f.store.browser,
      adapterFactory: async () => {
        calls += 1;
        throw new ChromeCdpError('chrome_unavailable');
      },
      onFact: fact => facts.push(fact),
    });
    const result = await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    assert.equal(result.status, 'waiting');
    assert.equal(facts.length, 1);
    assert.equal(facts[0]?.reason, 'chrome_unavailable');
    assert.equal(calls, 1);
    assert.equal(f.store.workspace.task(f.a.task.id).id, f.a.task.id);
    assert.equal(f.store.browser.binding(f.a.task.id), null);

    const invalid = await access.connect({ endpoint: 'http://127.0.0.1:9333/chrome', profileAlias: 'standalone-test' });
    assert.equal(invalid.status, 'rejected');
    assert.equal(calls, 1, 'invalid configuration must not trigger discovery or fallback');
  } finally {
    await f.close();
  }
});

test('F2 access facts remain inspectable without a host persistence callback', async () => {
  const f = await fixture();
  try {
    const access = new ChromeAccess({
      store: f.store.browser,
      adapterFactory: async () => {
        throw new ChromeCdpError('chrome_unavailable');
      },
    });
    assert.equal((await access.connect({
      endpoint: 'http://127.0.0.1:9333',
      profileAlias: 'standalone-test',
    })).status, 'waiting');
    assert.deepEqual(access.facts().map(value => [value.status, value.reason]), [
      ['waiting', 'chrome_unavailable'],
    ]);
  } finally {
    await f.close();
  }
});

test('F2 disconnect during handshake prevents a late connection from becoming current', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  let release!: () => void;
  const gate = new Promise<void>(resolvePromise => { release = resolvePromise; });
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: async options => {
      await gate;
      return connectChromeCdp({
        ...double.adapterInput(),
        ...options,
        fetch: double.fetch,
        openSocket: double.openSocket,
      });
    },
  });
  try {
    const pending = access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    await access.disconnect({ reason: 'authorization_revoked' });
    release();
    const result = await pending;
    assert.equal(result.status, 'rejected');
    if (result.status === 'rejected') assert.equal(result.fact.reason, 'stale_generation');
    assert.equal(double.openCalls, 1);
    assert.equal(double.lastSocket().closeCalls, 1);
    await assert.rejects(access.listTargets(), error =>
      error instanceof ChromeAccessError && error.code === 'not_connected');
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 target binding cannot use an old connection while replacement handshake is pending', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  let release!: () => void;
  const gate = new Promise<void>(resolvePromise => { release = resolvePromise; });
  let calls = 0;
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: async options => {
      calls += 1;
      if (calls === 2) await gate;
      return connectChromeCdp({
        ...double.adapterInput(),
        ...options,
        fetch: double.fetch,
        openSocket: double.openSocket,
      });
    },
  });
  try {
    assert.equal((await access.connect({
      endpoint: 'http://127.0.0.1:9333',
      profileAlias: 'standalone-test',
    })).status, 'connected');
    const listing = await access.listTargets();
    const replacement = access.connect({
      endpoint: 'http://127.0.0.1:9333',
      profileAlias: 'standalone-test',
    });
    await waitFor(() => calls === 2);
    await assert.rejects(access.bindTarget({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      targetRef: listing.targets[0]!.targetRef,
    }), error => error instanceof ChromeAccessError && error.code === 'stale_generation');
    release();
    assert.equal((await replacement).status, 'connected');
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 a failed replacement handshake keeps the current connection and binding usable', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  let calls = 0;
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: async options => {
      calls += 1;
      if (calls === 2) throw new ChromeCdpError('identity_mismatch');
      return connectChromeCdp({
        ...double.adapterInput(),
        ...options,
        fetch: double.fetch,
        openSocket: double.openSocket,
      });
    },
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const listing = await access.listTargets();
    const binding = await access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: listing.targets[0]!.targetRef,
    });
    const replacement = await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    assert.equal(replacement.status, 'rejected');
    assert.equal(f.store.browser.binding(f.a.task.id)?.bindingRef, binding.bindingRef);
    assert.equal(f.store.browser.binding(f.a.task.id)?.valid, true);
    assert.equal((await access.listTargets()).connectionEpoch, listing.connectionEpoch);
    assert.equal(double.sockets[0]?.closedByClient, false);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 successful replacement invalidates the old binding and exposes release failure', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  let factoryCalls = 0;
  let releaseCalls = 0;
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: async options => {
      const adapter = await connectChromeCdp({
        ...double.adapterInput(),
        ...options,
        fetch: double.fetch,
        openSocket: double.openSocket,
      });
      factoryCalls += 1;
      if (factoryCalls !== 1) return adapter;
      return {
        connectionRef: adapter.connectionRef,
        browser: adapter.browser,
        protocolVersion: adapter.protocolVersion,
        capabilities: adapter.capabilities,
        listTargets: () => adapter.listTargets(),
        createBackgroundTarget: () => adapter.createBackgroundTarget(),
        disconnect: async () => {
          releaseCalls += 1;
          if (releaseCalls === 1) throw new Error('synthetic replacement release failure');
          await adapter.disconnect();
        },
      } satisfies ChromeCdpAdapter;
    },
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const listing = await access.listTargets();
    const binding = await access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: listing.targets[0]!.targetRef,
    });
    const replacement = await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    assert.equal(replacement.status, 'connected');
    if (replacement.status !== 'connected') return;
    assert.equal(replacement.releasePending, 1);
    assert.equal(releaseCalls, 1);
    await assert.rejects(access.listTargets(), error =>
      error instanceof ChromeAccessError && error.code === 'adapter_unavailable');
    await assert.rejects(access.bindTarget({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      targetRef: listing.targets[1]!.targetRef,
    }), error => error instanceof ChromeAccessError && error.code === 'adapter_unavailable');
    await assert.rejects(access.requestCreateTarget({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      requestId: randomUUID(),
    }), error => error instanceof ChromeAccessError && error.code === 'adapter_unavailable');
    const invalid = f.store.browser.binding(f.a.task.id);
    assert.equal(invalid?.bindingRef, binding.bindingRef);
    assert.equal(invalid?.valid, false);
    assert.deepEqual(await access.disconnect(), { invalidatedBindings: 0 });
    assert.equal(releaseCalls, 2);
    assert.equal((await access.connect({
      endpoint: 'http://127.0.0.1:9333',
      profileAlias: 'standalone-test',
    })).status, 'connected');
    assert.equal((await access.listTargets()).targets.length, 2);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 browser identity mismatch is rejected as one fact and leaves the task unchanged', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  double.browser = 'Chromium/142.0.7444.60';
  const facts: Array<{ reason: string }> = [];
  const access = new ChromeAccess({
    store: f.store.browser,
    onFact: value => facts.push(value),
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    const connected = await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    assert.equal(connected.status, 'rejected');
    assert.equal(facts[0]?.reason, 'identity_mismatch');
    assert.equal(f.store.workspace.task(f.a.task.id).id, f.a.task.id);
    assert.equal(f.store.browser.binding(f.a.task.id), null);
    assert.equal(double.openCalls, 0);
  } finally {
    await f.close();
  }
});

test('F2 an unresolved create blocks another task from binding a listed target', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  double.createMode = 'never';
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput({ commandTimeoutMs: 25 }),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
      commandTimeoutMs: 25,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const firstRequest = { taskId: f.a.task.id, sessionId: f.a.session.id, requestId: randomUUID() };
    assert.equal((await access.requestCreateTarget(firstRequest)).state, 'unknown');
    await assert.rejects(access.requestCreateTarget({ ...firstRequest, requestId: randomUUID() }));
    assert.equal(double.createCalls, 1);

    const listing = await access.listTargets();
    await assert.rejects(access.bindTarget({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      targetRef: listing.targets[0]!.targetRef,
    }));
    assert.equal(f.store.browser.binding(f.b.task.id), null);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 an active binding blocks a new background create request', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const firstListing = await access.listTargets();
    const firstTargetRef = firstListing.targets[0]!.targetRef;
    await access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: firstTargetRef,
    });
    await assert.rejects(access.requestCreateTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      requestId: randomUUID(),
    }));
    assert.equal(double.createCalls, 0);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 a forged task/session pair cannot trigger a target listing or binding', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const listing = await access.listTargets();
    const listCalls = double.listCalls;
    await assert.rejects(access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.b.session.id,
      targetRef: listing.targets[0]!.targetRef,
    }));
    assert.equal(double.listCalls, listCalls);
    assert.equal(f.store.browser.binding(f.a.task.id), null);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 revoked execution blocks binding and background create before the adapter', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const facts: Array<{ reason: string }> = [];
  const access = new ChromeAccess({
    store: f.store.browser,
    onFact: value => facts.push(value),
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const listing = await access.listTargets();
    const run = f.store.agents.startTurn(f.a.session.id, 'synthetic task', null);
    const identity = {
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      runRef: run.id,
      executionRef: randomUUID(),
      adapterInstanceId: randomUUID(),
    };
    const control = f.store.browser.registerExecution(identity);
    f.store.browser.revokeExecution({
      ...identity,
      expectedStateVersion: control.stateVersion,
      reason: 'synthetic revocation',
    });
    await assert.rejects(access.requestCreateTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      requestId: randomUUID(),
    }), error => error instanceof ChromeAccessError && error.code === 'execution_revoked');
    await assert.rejects(access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: listing.targets[0]!.targetRef,
    }), error => error instanceof ChromeAccessError && error.code === 'execution_revoked');
    assert.equal(double.createCalls, 0);
    assert.ok(facts.some(value => value.reason === 'execution_revoked'));
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 binding follows the host target reference, not URL or title identity', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    const connected = await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    assert.equal(connected.status, 'connected');
    const listing = await access.listTargets();
    const [a, b] = listing.targets;
    assert.ok(a && b);
    assert.equal(a.url, b.url);
    assert.equal(a.title, b.title);
    assert.notEqual(a.targetRef, b.targetRef);
    assert.equal(listing.access, 'metadata_only');
    assert.equal(listing.capabilities.pageContent, false);
    assert.equal('readPage' in access, false);
    assert.equal('screenshot' in access, false);
    assert.equal('navigate' in access, false);

    const binding = await access.bindTarget({ taskId: f.a.task.id, sessionId: f.a.session.id, targetRef: b.targetRef });
    assert.equal(binding.targetRef, b.targetRef);
    assert.equal(f.store.browser.binding(f.a.task.id)?.targetRef, b.targetRef);
    await assert.rejects(access.bindTarget({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      targetRef: 'not-a-host-reference',
    }));

    const db = new DatabaseSync(f.path);
    try {
      const stored = ['browser_task_bindings', 'browser_target_requests']
        .flatMap(table => db.prepare(`SELECT data FROM ${table}`).all())
        .map(row => String(row.data)).join('\n');
      assert.doesNotMatch(stored, /127\.0\.0\.1|9333|devtools\//);
    } finally {
      db.close();
    }
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 an older target list cannot erase a newer create target reference', async () => {
  const double = new ChromeProtocolDouble();
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    const releaseOldList = double.deferNextList();
    const olderList = adapter.listTargets();
    await waitFor(() => double.listCalls === 2);
    double.targets.push({
      id: 'created-default',
      type: 'page',
      title: 'Created target',
      url: 'about:blank',
    } as typeof double.targets[number]);
    releaseOldList([
      ...double.targets.filter(target => target.id !== 'created-default'),
    ]);
    await olderList;
    const created = await adapter.createBackgroundTarget();
    assert.equal(created.outcome, 'known');
    const targetRef = created.outcome === 'known' ? created.targetRef : '';
    const refreshed = await adapter.listTargets();
    assert.equal(refreshed.find(target => target.url === 'about:blank')?.targetRef, targetRef);
  } finally {
    await adapter.disconnect();
  }
});

test('F2 create verification uses its own serialized list snapshot', async () => {
  const double = new ChromeProtocolDouble();
  double.targets.push({ id: 'created-default', type: 'page', title: 'Created target', url: 'about:blank' });
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    const releaseList = double.deferNextList();
    const pendingList = adapter.listTargets();
    await waitFor(() => double.listCalls === 2);
    const created = adapter.createBackgroundTarget();
    await waitFor(() => double.createCalls === 1);
    double.targets.splice(double.targets.findIndex(target => target.id === 'created-default'), 1);
    releaseList(double.targets);
    await pendingList;
    const result = await created;
    assert.equal(result.outcome, 'unknown');
  } finally {
    await adapter.disconnect();
  }
});

test('F2 a reused CDP target id without observing disappearance stays unknown', async () => {
  const double = new ChromeProtocolDouble();
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    double.targets.push({ id: 'created-default', type: 'page', title: 'Created target', url: 'about:blank' });
    const created = await adapter.createBackgroundTarget();
    assert.equal(created.outcome, 'known');
    double.targets.splice(double.targets.findIndex(target => target.id === 'created-default'), 1);
    double.targets.push({ id: 'created-default', type: 'page', title: 'Recreated target', url: 'about:blank' });
    const recreated = await adapter.createBackgroundTarget();
    assert.equal(recreated.outcome, 'unknown');
    assert.ok(!(await adapter.listTargets()).some(target => target.url === 'about:blank'));
    double.targets.splice(double.targets.findIndex(target => target.id === 'created-default'), 1);
    await adapter.listTargets();
    double.targets.push({ id: 'created-default', type: 'page', title: 'Recreated target', url: 'about:blank' });
    const relisted = (await adapter.listTargets()).find(target => target.url === 'about:blank');
    assert.ok(relisted);
    assert.notEqual(relisted.targetRef, created.targetRef);
  } finally {
    await adapter.disconnect();
  }
});

test('F2 a recreated CDP target id after observing disappearance receives a new host target reference', async () => {
  const double = new ChromeProtocolDouble();
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    const initial = await adapter.listTargets();
    const original = initial.find(target => target.url === 'http://127.0.0.1/same')!;
    double.targets.push({ id: 'created-default', type: 'page', title: 'Created target', url: 'about:blank' });
    const created = await adapter.createBackgroundTarget();
    assert.equal(created.outcome, 'known');
    double.targets.splice(double.targets.findIndex(target => target.id === 'created-default'), 1);
    await adapter.listTargets();
    double.targets.push({ id: 'created-default', type: 'page', title: 'Recreated target', url: 'about:blank' });
    const recreated = await adapter.createBackgroundTarget();
    assert.equal(recreated.outcome, 'known');
    assert.notEqual(recreated.outcome === 'known' ? recreated.targetRef : '', created.outcome === 'known' ? created.targetRef : '');
    assert.notEqual(recreated.outcome === 'known' ? recreated.targetRef : '', original.targetRef);
  } finally {
    await adapter.disconnect();
  }
});

test('F2 concurrent target listings are serialized and keep host references stable', async () => {
  const double = new ChromeProtocolDouble();
  double.targets.splice(1);
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    const initial = await adapter.listTargets();
    const releaseOldList = double.deferNextList();
    const olderList = adapter.listTargets();
    await waitFor(() => double.listCalls === 3);
    const newerList = adapter.listTargets();
    await new Promise<void>(resolvePromise => setImmediate(resolvePromise));
    const callsBeforeRelease = double.listCalls;
    releaseOldList(double.targets);
    const [older, newer] = await Promise.all([olderList, newerList]);
    assert.equal(callsBeforeRelease, 3, 'a second listing must wait for the first');
    assert.equal(older[0]?.targetRef, initial[0]?.targetRef);
    assert.equal(newer[0]?.targetRef, initial[0]?.targetRef);
  } finally {
    await adapter.disconnect();
  }
});

test('F2 a target list cannot become current after the CDP socket is lost', async () => {
  const double = new ChromeProtocolDouble();
  const adapter = await connectChromeCdp(double.adapterInput());
  try {
    const releaseList = double.deferNextList();
    const pending = adapter.listTargets();
    await waitFor(() => double.listCalls === 2);
    double.lastSocket().drop();
    releaseList(double.targets);
    await assert.rejects(pending, error =>
      error instanceof ChromeCdpError && error.code === 'connection_lost');
  } finally {
    await adapter.disconnect();
  }
});

test('F2 unknown create receipt stays unknown and is never automatically recreated', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  double.createMode = 'never';
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput({ commandTimeoutMs: 25 }),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
      commandTimeoutMs: 25,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const request = { taskId: f.a.task.id, sessionId: f.a.session.id, requestId: randomUUID() };
    const first = await access.requestCreateTarget(request);
    assert.equal(first.state, 'unknown');
    const second = await access.requestCreateTarget(request);
    assert.deepEqual(second, first);
    assert.equal(double.createCalls, 1);
    assert.equal(f.store.browser.binding(f.a.task.id), null);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 a pending create from an earlier process becomes unknown without sending', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  double.createMode = 'never';
  const first = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  const second = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await first.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const request = { taskId: f.a.task.id, sessionId: f.a.session.id, requestId: randomUUID() };
    const inFlight = first.requestCreateTarget(request);
    await waitFor(() => double.createCalls === 1);
    assert.equal((await second.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const recovered = await second.requestCreateTarget(request);
    assert.equal(recovered.state, 'unknown');
    assert.equal(recovered.targetRef, null);
    double.sockets[0]!.respondPending('created-late');
    const late = await inFlight;
    assert.equal(late.state, 'unknown');
    assert.equal(late.targetRef, null);
    assert.equal(f.store.browser.binding(f.a.task.id), null);
    assert.deepEqual(double.methods, ['Target.createTarget']);
    assert.equal(double.createCalls, 1);
    await first.disconnect({ reason: 'connection_lost' });
  } finally {
    await first.disconnect();
    await second.disconnect();
    await f.close();
  }
});

test('F2 create receipt queries survive reconnect without creating another target', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput({ commandTimeoutMs: 25 }),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
      commandTimeoutMs: 25,
    }),
  });
  const connect = () => access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
  try {
    assert.equal((await connect()).status, 'connected');
    const knownRequest = { taskId: f.a.task.id, sessionId: f.a.session.id, requestId: randomUUID() };
    double.targets.push({ id: 'created-default', type: 'page', title: 'Created target', url: 'about:blank' });
    const known = await access.requestCreateTarget(knownRequest);
    assert.equal(known.state, 'known');
    await access.disconnect({ reason: 'connection_lost' });
    assert.deepEqual(await access.requestCreateTarget(knownRequest), known);
    assert.equal((await connect()).status, 'connected');
    assert.deepEqual(await access.requestCreateTarget(knownRequest), known);
    assert.equal(double.createCalls, 1);

    double.createMode = 'never';
    const unknownRequest = { taskId: f.b.task.id, sessionId: f.b.session.id, requestId: randomUUID() };
    const unknown = await access.requestCreateTarget(unknownRequest);
    assert.equal(unknown.state, 'unknown');
    await access.disconnect({ reason: 'connection_lost' });
    assert.deepEqual(await access.requestCreateTarget(unknownRequest), unknown);
    assert.equal((await connect()).status, 'connected');
    assert.deepEqual(await access.requestCreateTarget(unknownRequest), unknown);
    assert.equal(double.createCalls, 2);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 cancellation records a late created target without binding or navigation', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  double.createMode = 'never';
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const request = { taskId: f.a.task.id, sessionId: f.a.session.id, requestId: randomUUID() };
    const pendingResult = access.requestCreateTarget(request);
    await waitFor(() => double.createCalls === 1);
    const pending = f.store.browser.targetRequest(f.a.session.id, request.requestId);
    assert.equal(pending?.state, 'pending');
    const cancelled = access.cancelTargetRequest({
      taskId: request.taskId,
      sessionId: request.sessionId,
      requestId: request.requestId,
      expectedStateVersion: pending!.stateVersion,
    });
    assert.equal(cancelled.cancelled, true);
    assert.equal('retireTargetRequest' in f.store.browser, false);
    double.targets.push({ id: 'created-after-cancel', type: 'page', title: 'Late target', url: 'about:blank' });
    double.lastSocket().respondPending('created-after-cancel');
    const late = await pendingResult;
    assert.equal(late.state, 'known');
    assert.equal(late.cancelled, true);
    assert.ok(late.targetRef);
    assert.equal(f.store.browser.binding(f.a.task.id), null);
    await assert.rejects(access.bindTarget({ taskId: f.b.task.id, sessionId: f.b.session.id, targetRef: late.targetRef }),
      /request_conflict/);
    assert.deepEqual(double.methods, ['Target.createTarget']);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 a cancelled late target cannot later be bound', async () => {
  const f = await fixture();
  try {
    const request = {
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      requestId: randomUUID(),
      kind: 'create' as const,
      connectionRef: randomUUID(),
      connectionEpoch: 1,
      profileAlias: 'test-profile',
      scope: 'task_page' as const,
      payloadFingerprint: 'b'.repeat(64),
    };
    const pending = f.store.browser.registerTargetRequest(request);
    const cancelled = f.store.browser.cancelTargetRequest({
      sessionId: request.sessionId,
      requestId: request.requestId,
      expectedStateVersion: pending.stateVersion,
    });
    const targetRef = randomUUID();
    f.store.browser.recordTargetResult({
      sessionId: request.sessionId,
      requestId: request.requestId,
      expectedStateVersion: cancelled.stateVersion,
      state: 'known',
      targetRef,
    });
    assert.throws(() => f.store.browser.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      bindingRef: randomUUID(),
      connectionRef: request.connectionRef,
      connectionEpoch: 1,
      bindingEpoch: 1,
      targetRef,
      profileAlias: 'test-profile',
      scope: 'task_page',
    }));
  } finally {
    await f.close();
  }
});

test('F2 one active target cannot be bound to two tasks', async () => {
  const f = await fixture();
  try {
    const targetRef = randomUUID();
    const targetConnectionRef = randomUUID();
    f.store.browser.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      bindingRef: randomUUID(),
      connectionRef: targetConnectionRef,
      connectionEpoch: 1,
      bindingEpoch: 1,
      targetRef,
      profileAlias: 'test-profile',
      scope: 'task_page',
    });
    assert.throws(() => f.store.browser.bindTarget({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      bindingRef: randomUUID(),
      connectionRef: targetConnectionRef,
      connectionEpoch: 1,
      bindingEpoch: 1,
      targetRef,
      profileAlias: 'test-profile',
      scope: 'task_page',
    }));
  } finally {
    await f.close();
  }
});

test('F2 a target known by another task cannot be bound without that task', async () => {
  const f = await fixture();
  try {
    const targetRef = randomUUID();
    const requestId = randomUUID();
    const request = f.store.browser.registerTargetRequest({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      requestId,
      kind: 'create',
      connectionRef: randomUUID(),
      connectionEpoch: 1,
      profileAlias: 'test-profile',
      scope: 'task_page',
      payloadFingerprint: 'e'.repeat(64),
    });
    f.store.browser.recordTargetResult({
      sessionId: f.a.session.id,
      requestId,
      expectedStateVersion: request.stateVersion,
      state: 'known',
      targetRef,
    });
    assert.throws(() => f.store.browser.bindTarget({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      bindingRef: randomUUID(),
      connectionRef: randomUUID(),
      connectionEpoch: 1,
      bindingEpoch: 1,
      targetRef,
      profileAlias: 'test-profile',
      scope: 'task_page',
    }));
  } finally {
    await f.close();
  }
});

test('F2 disconnect invalidates the owned binding and a late old list cannot become current', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const listing = await access.listTargets();
    const binding = await access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: listing.targets[0]!.targetRef,
    });
    await access.disconnect({ reason: 'connection_lost' });
    const invalid = f.store.browser.binding(f.a.task.id);
    assert.equal(invalid?.valid, false);
    assert.equal(invalid?.targetRef, binding.targetRef);
    await assert.rejects(access.listTargets(), error => error instanceof ChromeAccessError && error.code === 'not_connected');

    const reconnected = await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    assert.equal(reconnected.status, 'connected');
    if (reconnected.status === 'connected') {
      assert.equal(reconnected.connection.connectionEpoch, 2);
      assert.notEqual(reconnected.connection.connectionRef, binding.connectionRef);
    }
    await assert.rejects(access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: listing.targets[0]!.targetRef,
    }));
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 disconnect invalidates a persisted binding that was not created through this instance', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    const connected = await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    assert.equal(connected.status, 'connected');
    if (connected.status !== 'connected') return;
    const listing = await access.listTargets();
    const targetRef = listing.targets[0]!.targetRef;
    const persistent = f.store.browser.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      bindingRef: randomUUID(),
      connectionRef: connected.connection.connectionRef,
      connectionEpoch: connected.connection.connectionEpoch,
      bindingEpoch: 1,
      targetRef,
      profileAlias: 'standalone-test',
      scope: 'task_page',
    });
    await access.disconnect({ reason: 'connection_lost' });
    const invalid = f.store.browser.binding(f.a.task.id);
    assert.equal(invalid?.bindingRef, persistent.bindingRef);
    assert.equal(invalid?.valid, false);
  } finally {
    await f.close();
  }
});

test('F2 a socket loss while listing targets invalidates the current binding', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const listing = await access.listTargets();
    const binding = await access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: listing.targets[0]!.targetRef,
    });
    const releaseList = double.deferNextList();
    const pending = access.listTargets();
    await waitFor(() => double.listCalls === 4);
    double.lastSocket().drop();
    releaseList(double.targets);
    await assert.rejects(pending, error =>
      error instanceof ChromeAccessError && error.code === 'not_connected');
    const invalid = f.store.browser.binding(f.a.task.id);
    assert.equal(invalid?.bindingRef, binding.bindingRef);
    assert.equal(invalid?.valid, false);
    assert.equal(invalid?.invalidReason, 'connection_lost');
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 a socket loss invalidates a binding without a later target listing', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const firstListing = await access.listTargets();
    const firstTargetRef = firstListing.targets[0]!.targetRef;
    await access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: firstTargetRef,
    });
    double.lastSocket().drop();
    await waitFor(() => f.store.browser.binding(f.a.task.id)?.valid === false);
    const invalid = f.store.browser.binding(f.a.task.id);
    assert.equal(invalid?.invalidReason, 'connection_lost');
    await assert.rejects(access.listTargets(), error =>
      error instanceof ChromeAccessError && error.code === 'not_connected');
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 a new access instance invalidates persisted bindings from an earlier connection', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const oldConnectionRef = randomUUID();
  const oldBinding = f.store.browser.bindTarget({
    taskId: f.a.task.id,
    sessionId: f.a.session.id,
    bindingRef: randomUUID(),
    connectionRef: oldConnectionRef,
    connectionEpoch: 1,
    bindingEpoch: 1,
    targetRef: randomUUID(),
    profileAlias: 'standalone-test',
    scope: 'task_page',
  });
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const invalid = f.store.browser.binding(f.a.task.id);
    assert.equal(invalid?.bindingRef, oldBinding.bindingRef);
    assert.equal(invalid?.targetRef, oldBinding.targetRef);
    assert.equal(invalid?.valid, false);
    assert.equal(invalid?.invalidReason, 'connection_replaced');
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 reconnecting to an invalidated binding performs a fresh authorized binding', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const listing = await access.listTargets();
    const firstTargetRef = listing.targets[0]!.targetRef;
    await access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: firstTargetRef,
    });
    await access.disconnect({ reason: 'connection_lost' });
    const invalid = f.store.browser.binding(f.a.task.id);
    assert.equal(invalid?.valid, false);
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const relisted = await access.listTargets();
    const rebound = await access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: relisted.targets.find(target => target.targetRef === firstTargetRef)?.targetRef
        ?? relisted.targets[0]!.targetRef,
    });
    assert.notEqual(rebound.bindingRef, invalid!.bindingRef);
    assert.notEqual(rebound.targetRef, invalid!.targetRef);
    assert.equal(f.store.browser.binding(f.a.task.id)?.bindingRef, rebound.bindingRef);
    assert.equal(f.store.browser.action === undefined, false);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 a replacement binding cannot resurrect the old identity', async () => {
  const f = await fixture();
  try {
    const old = f.store.browser.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      bindingRef: randomUUID(),
      connectionRef: randomUUID(),
      connectionEpoch: 1,
      bindingEpoch: 1,
      targetRef: randomUUID(),
      profileAlias: 'test-profile',
      scope: 'task_page',
    });
    const invalid = f.store.browser.invalidateBinding({
      taskId: old.taskId,
      bindingRef: old.bindingRef,
      expectedStateVersion: old.stateVersion,
      reason: 'connection_lost',
    });
    assert.throws(() => f.store.browser.bindTarget({
      taskId: old.taskId,
      sessionId: old.sessionId,
      bindingRef: old.bindingRef,
      connectionRef: old.connectionRef,
      connectionEpoch: old.connectionEpoch,
      bindingEpoch: old.bindingEpoch,
      targetRef: old.targetRef,
      profileAlias: old.profileAlias,
      scope: old.scope,
    }));
    assert.throws(() => f.store.browser.bindTarget({
      taskId: old.taskId,
      sessionId: old.sessionId,
      bindingRef: randomUUID(),
      connectionRef: old.connectionRef,
      connectionEpoch: old.connectionEpoch,
      bindingEpoch: old.bindingEpoch,
      targetRef: old.targetRef,
      profileAlias: old.profileAlias,
      scope: old.scope,
    }));
    assert.equal(f.store.browser.binding(f.a.task.id)?.bindingRef, invalid.bindingRef);
  } finally {
    await f.close();
  }
});

test('F2 a target known by an earlier connection cannot be bound to the current generation', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  try {
    const connected = await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    assert.equal(connected.status, 'connected');
    if (connected.status !== 'connected') return;
    const listing = await access.listTargets();
    const staleTargetRef = listing.targets[0]!.targetRef;
    const currentTargetRef = listing.targets[1]!.targetRef;

    const stale = f.store.browser.registerTargetRequest({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      requestId: randomUUID(),
      kind: 'create',
      connectionRef: randomUUID(),
      connectionEpoch: connected.connection.connectionEpoch,
      profileAlias: 'standalone-test',
      scope: 'task_page',
      payloadFingerprint: 'f'.repeat(64),
    });
    f.store.browser.recordTargetResult({
      sessionId: stale.sessionId,
      requestId: stale.requestId,
      expectedStateVersion: stale.stateVersion,
      state: 'known',
      targetRef: staleTargetRef,
    });
    await assert.rejects(access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: staleTargetRef,
    }));

    const current = f.store.browser.registerTargetRequest({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      requestId: randomUUID(),
      kind: 'create',
      connectionRef: connected.connection.connectionRef,
      connectionEpoch: connected.connection.connectionEpoch,
      profileAlias: 'standalone-test',
      scope: 'task_page',
      payloadFingerprint: '0'.repeat(64),
    });
    f.store.browser.recordTargetResult({
      sessionId: current.sessionId,
      requestId: current.requestId,
      expectedStateVersion: current.stateVersion,
      state: 'known',
      targetRef: currentTargetRef,
    });
    const binding = await access.bindTarget({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      targetRef: currentTargetRef,
    });
    assert.equal(binding.targetRef, currentTargetRef);
  } finally {
    await access.disconnect();
    await f.close();
  }
});

test('F2 failed binding invalidation blocks access until the explicit retry succeeds', async () => {
  const f = await fixture();
  const double = new ChromeProtocolDouble();
  const facts: Array<{ reason: string }> = [];
  const access = new ChromeAccess({
    store: f.store.browser,
    onFact: value => facts.push(value),
    adapterFactory: options => connectChromeCdp({
      ...double.adapterInput(),
      ...options,
      fetch: double.fetch,
      openSocket: double.openSocket,
    }),
  });
  const invalidate = f.store.browser.invalidateBindingsForConnection.bind(f.store.browser);
  let failInvalidation = true;
  Object.defineProperty(f.store.browser, 'invalidateBindingsForConnection', {
    configurable: true,
    value: (raw: unknown) => {
      if (failInvalidation) throw new Error('synthetic binding invalidation failure');
      return invalidate(raw);
    },
  });
  try {
    const connected = await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' });
    assert.equal(connected.status, 'connected');
    if (connected.status !== 'connected') return;
    const listing = await access.listTargets();
    await access.bindTarget({
      taskId: f.a.task.id,
      sessionId: f.a.session.id,
      targetRef: listing.targets[0]!.targetRef,
    });
    const pendingInput = {
      taskId: f.b.task.id, sessionId: f.b.session.id, requestId: randomUUID(),
    };
    const pending = f.store.browser.registerTargetRequest({
      ...pendingInput,
      kind: 'create',
      connectionRef: connected.connection.connectionRef,
      connectionEpoch: connected.connection.connectionEpoch,
      profileAlias: connected.connection.profileAlias,
      scope: 'task_page',
      payloadFingerprint: 'e'.repeat(64),
    });
    await assert.rejects(access.disconnect({ reason: 'authorization_revoked' }), error =>
      error instanceof ChromeAccessError && error.code === 'invalidation_failed');
    assert.ok(facts.some(value => value.reason === 'invalidation_failed'));
    await assert.rejects(access.requestCreateTarget(pendingInput), error =>
      error instanceof ChromeAccessError && error.code === 'invalidation_failed');
    assert.equal(f.store.browser.targetRequest(f.b.session.id, pendingInput.requestId)?.state, 'pending');
    assert.equal(f.store.browser.targetRequest(f.b.session.id, pendingInput.requestId)?.stateVersion, pending.stateVersion);
    await assert.rejects(access.bindTarget({
      taskId: f.b.task.id,
      sessionId: f.b.session.id,
      targetRef: listing.targets[1]!.targetRef,
    }), error => error instanceof ChromeAccessError && error.code === 'invalidation_failed');
    await assert.rejects(access.listTargets(), error =>
      error instanceof ChromeAccessError && error.code === 'invalidation_failed');
    const blockedConnect = await access.connect({
      endpoint: 'http://127.0.0.1:9333',
      profileAlias: 'standalone-test',
    });
    assert.equal(blockedConnect.status, 'rejected');
    if (blockedConnect.status === 'rejected') assert.equal(blockedConnect.fact.reason, 'invalidation_failed');
    assert.equal(double.openCalls, 1);

    failInvalidation = false;
    assert.deepEqual(await access.disconnect({ reason: 'authorization_revoked' }), { invalidatedBindings: 1 });
    assert.equal(f.store.browser.binding(f.a.task.id)?.valid, false);
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    assert.equal((await access.listTargets()).access, 'metadata_only');
  } finally {
    failInvalidation = false;
    await access.disconnect();
    await f.close();
  }
});

test('F2 concurrent disconnects share one adapter release attempt', async () => {
  const f = await fixture();
  let releases = 0;
  const attempts: Array<() => void> = [];
  const adapter = {
    connectionRef: randomUUID(),
    browser: 'Chrome/142.0.7444.60',
    protocolVersion: '1.3' as const,
    capabilities: {
      targetList: true, backgroundCreate: true, pageContent: false, screenshot: false,
      pageControl: false, activation: false,
    },
    listTargets: async () => [],
    createBackgroundTarget: async () => ({ outcome: 'unknown' as const, code: 'not_used' }),
    disconnect: () => new Promise<void>(resolve => {
      releases += 1;
      attempts.push(resolve);
    }),
  } satisfies ChromeCdpAdapter;
  const access = new ChromeAccess({ store: f.store.browser, adapterFactory: async () => adapter });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const first = access.disconnect({ reason: 'connection_lost' });
    const second = access.disconnect({ reason: 'connection_lost' });
    await waitFor(() => releases >= 1);
    await new Promise<void>(resolvePromise => setImmediate(resolvePromise));
    const started = releases;
    for (const resolvePromise of attempts) resolvePromise();
    await Promise.all([first, second]);
    assert.equal(started, 1);
  } finally {
    for (const resolvePromise of attempts) resolvePromise();
    await access.disconnect();
    await f.close();
  }
});

test('F2 concurrent release failure is retryable without clearing the retry attempt', async () => {
  const f = await fixture();
  let releases = 0;
  let rejectFirst!: (error: Error) => void;
  const adapter = {
    connectionRef: randomUUID(),
    browser: 'Chrome/142.0.7444.60',
    protocolVersion: '1.3' as const,
    capabilities: {
      targetList: true, backgroundCreate: true, pageContent: false, screenshot: false,
      pageControl: false, activation: false,
    },
    listTargets: async () => [],
    createBackgroundTarget: async () => ({ outcome: 'unknown' as const, code: 'not_used' }),
    disconnect: () => {
      releases += 1;
      if (releases === 1) {
        return new Promise<void>((_resolve, reject) => { rejectFirst = reject; });
      }
      return Promise.resolve();
    },
  } satisfies ChromeCdpAdapter;
  const access = new ChromeAccess({ store: f.store.browser, adapterFactory: async () => adapter });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const first = access.disconnect({ reason: 'connection_lost' });
    const second = access.disconnect({ reason: 'connection_lost' });
    await waitFor(() => releases === 1);
    rejectFirst(new Error('synthetic shared release failure'));
    const failed = await Promise.allSettled([first, second]);
    assert.deepEqual(failed.map(result => result.status), ['rejected', 'rejected']);
    for (const result of failed) {
      if (result.status === 'rejected') {
        assert.ok(result.reason instanceof ChromeAccessError);
        assert.equal(result.reason.code, 'adapter_unavailable');
      }
    }
    assert.deepEqual(await access.disconnect({ reason: 'connection_lost' }), { invalidatedBindings: 0 });
    assert.equal(releases, 2);
  } finally {
    await f.close();
  }
});

test('F2 release failure retains the adapter for an explicit retry', async () => {
  const f = await fixture();
  let disconnects = 0;
  const adapter = {
    connectionRef: randomUUID(),
    browser: 'Chrome/142.0.7444.60',
    protocolVersion: '1.3' as const,
    capabilities: {
      targetList: true, backgroundCreate: true, pageContent: false, screenshot: false,
      pageControl: false, activation: false,
    },
    listTargets: async () => [],
    createBackgroundTarget: async () => ({ outcome: 'unknown' as const, code: 'not_used' }),
    disconnect: async () => {
      disconnects += 1;
      if (disconnects === 1) throw new Error('synthetic release failure');
    },
  } satisfies ChromeCdpAdapter;
  const facts: Array<{ reason: string }> = [];
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: async () => adapter,
    onFact: value => facts.push(value),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    await assert.rejects(access.disconnect({ reason: 'connection_lost' }), error =>
      error instanceof ChromeAccessError && error.code === 'adapter_unavailable');
    assert.equal(disconnects, 1);
    assert.ok(facts.some(value => value.reason === 'adapter_unavailable'));
    assert.deepEqual(await access.disconnect({ reason: 'connection_lost' }), { invalidatedBindings: 0 });
    assert.equal(disconnects, 2);
  } finally {
    await f.close();
  }
});

test('F2 a target listing that resolves after disconnect is discarded by generation', async () => {
  const f = await fixture();
  let releaseTargets!: (targets: Array<{ targetRef: string; type: 'page'; title: string; url: string }>) => void;
  let disconnects = 0;
  const adapter = {
    connectionRef: randomUUID(),
    browser: 'Chrome/142.0.7444.60',
    protocolVersion: '1.3' as const,
    capabilities: {
      targetList: true, backgroundCreate: true, pageContent: false, screenshot: false,
      pageControl: false, activation: false,
    },
    listTargets: () => new Promise<Array<{ targetRef: string; type: 'page'; title: string; url: string }>>(
      resolveTargets => { releaseTargets = resolveTargets; },
    ),
    createBackgroundTarget: async () => ({ outcome: 'unknown' as const, code: 'not_used' }),
    disconnect: async () => { disconnects += 1; },
  } satisfies ChromeCdpAdapter;
  const access = new ChromeAccess({ store: f.store.browser, adapterFactory: async () => adapter });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    const pending = access.listTargets();
    await waitFor(() => typeof releaseTargets === 'function');
    await access.disconnect({ reason: 'connection_lost' });
    releaseTargets([{ targetRef: randomUUID(), type: 'page', title: 'stale', url: 'http://127.0.0.1/same' }]);
    await assert.rejects(pending, error => error instanceof ChromeAccessError && error.code === 'stale_generation');
    assert.equal(disconnects, 1);
  } finally {
    await f.close();
  }
});

test('F2 observer calibration distinguishes positive, negative and missing evidence', () => {
  const sample = (
    sequence: number,
    foreground: 'chrome' | 'other',
    activeTabRef: string | null,
    status: 'observed' | 'unavailable' = 'observed',
  ) => ({
    sequence,
    at: new Date(1_700_000_000_000 + sequence).toISOString(),
    platform: 'darwin' as const,
    status,
    foreground: { kind: foreground, ref: `foreground-${foreground}` },
    windowRef: `window-${sequence}`,
    chrome: {
      running: true,
      bundle: 'com.google.Chrome.forTesting',
      version: '142.0.7444.60',
      frontmost: foreground === 'chrome',
      windowRef: 'chrome-window',
      activeTabRef,
    },
    blindSpots: [],
    blindSpotCodes: [],
  });

  const positive = classifyCalibration([
    sample(0, 'other', 'tab-a'),
    sample(1, 'chrome', 'tab-a'),
    sample(2, 'chrome', 'tab-b'),
  ], 'positive');
  assert.equal(positive.verdict, 'passed');
  assert.equal(classifyCalibration([
    sample(0, 'other', 'tab-a'),
    sample(1, 'chrome', 'tab-b'),
  ], 'positive').verdict, 'failed');
  assert.equal(classifyCalibration([
    sample(0, 'chrome', 'tab-a'),
    sample(1, 'chrome', 'tab-b'),
  ], 'positive').verdict, 'failed');

  const negative = classifyCalibration([
    sample(0, 'chrome', 'tab-a'),
    sample(1, 'other', 'tab-a'),
    sample(2, 'other', 'tab-a'),
  ], 'negative');
  assert.equal(negative.verdict, 'passed');
  const contradictoryForeground = sample(1, 'other', 'tab-a');
  contradictoryForeground.chrome.frontmost = true;
  const contradictory = classifyCalibration([
    sample(0, 'chrome', 'tab-a'),
    contradictoryForeground,
  ], 'negative');
  assert.equal(contradictory.verdict, 'inconclusive');
  assert.equal(contradictory.reason, 'foreground_evidence_conflict');
  assert.equal(classifyCalibration([
    sample(0, 'other', 'tab-a'),
    contradictoryForeground,
  ], 'positive').reason, 'foreground_evidence_conflict');

  const missing = classifyCalibration([
    sample(0, 'chrome', 'tab-a'),
    sample(1, 'chrome', 'tab-a', 'unavailable'),
  ], 'positive');
  assert.equal(missing.verdict, 'inconclusive');
  assert.equal(missing.reason, 'missing_evidence');
  assert.ok(missing.blindSpotCodes.includes('target_front_window_only'));
  assert.ok(missing.blindSpotCodes.includes('occlusion_or_minimized_unobservable'));
  assert.ok(missing.blindSpotCodes.includes('profile_identity_unverified'));
  assert.equal(isSupportedChromeBundle('com.google.Chrome'), true);
  assert.equal(isSupportedChromeBundle('com.google.Chrome.forTesting'), true);
  assert.equal(isSupportedChromeBundle('org.chromium.Chromium'), false);
  assert.equal(classifyCalibration([], 'negative').verdict, 'inconclusive');
  assert.equal(classifyCalibration([], 'negative').reason, 'insufficient_samples');
  assert.equal(classifyCalibration([], 'missing').verdict, 'inconclusive');
  const noActiveTab = classifyCalibration([
    sample(0, 'chrome', 'tab-a'),
    sample(1, 'chrome', null),
  ], 'positive');
  assert.equal(noActiveTab.verdict, 'inconclusive');
  assert.equal(noActiveTab.reason, 'active_tab_unavailable');
  const noVersion = sample(0, 'chrome', 'tab-a');
  assert.equal(classifyCalibration([
    { ...noVersion, chrome: { ...noVersion.chrome, version: null } },
    sample(1, 'chrome', 'tab-b'),
  ], 'positive').reason, 'chrome_identity_incomplete');
  const noBundle = sample(0, 'chrome', 'tab-a');
  assert.equal(classifyCalibration([
    { ...noBundle, chrome: { ...noBundle.chrome, bundle: null } },
    sample(1, 'chrome', 'tab-b'),
  ], 'positive').reason, 'chrome_identity_incomplete');
  const firstWindow = sample(0, 'chrome', 'tab-a');
  const secondWindow = sample(1, 'chrome', 'tab-b');
  assert.equal(classifyCalibration([
    { ...firstWindow, chrome: { ...firstWindow.chrome, windowRef: 'window-a' } },
    { ...secondWindow, chrome: { ...secondWindow.chrome, windowRef: 'window-b' } },
  ], 'positive').reason, 'chrome_window_changed');
  assert.equal(classifyCalibration([
    sample(0, 'chrome', 'same-tab'),
    sample(1, 'chrome', 'same-tab'),
  ], 'positive').verdict, 'failed');
  assert.equal(classifyCalibration([
    sample(0, 'other', 'same-tab'),
    sample(1, 'other', 'same-tab'),
  ], 'negative').verdict, 'failed');
  assert.equal(classifyCalibration([
    sample(0, 'chrome', 'same-tab'),
    sample(1, 'other', 'same-tab'),
    sample(2, 'chrome', 'same-tab'),
  ], 'negative').verdict, 'failed');
  assert.equal(classifyCalibration([
    sample(3, 'chrome', 'tab-a'),
    sample(3, 'chrome', 'tab-b'),
  ], 'positive').reason, 'sequence_gap');
  assert.ok(classifyCalibration([
    sample(0, 'chrome', 'tab-a'),
    sample(1, 'other', 'tab-a'),
  ], 'negative').blindSpotCodes.includes('tab_identity_index_only'));
  assert.equal(classifyCalibration([
    { ...sample(0, 'chrome', 'tab-a'), blindSpotCodes: ['chrome_instance_ambiguous'] },
    { ...sample(1, 'chrome', 'tab-b'), blindSpotCodes: ['chrome_instance_ambiguous'] },
  ], 'positive').verdict, 'inconclusive');
  assert.equal(OBSERVER_CAPABILITIES.readOnly, true);
  assert.equal(OBSERVER_CAPABILITIES.canActivateChrome, false);
  assert.equal(OBSERVER_CAPABILITIES.canSendInput, false);
  assert.equal(OBSERVER_CAPABILITIES.actionSource, false);
  assert.equal(observationFailureCode('osascript is not allowed assistive access. (-1719)'),
    'accessibility_permission_denied');
  assert.equal(observationFailureCode('System Events got an error: something else'),
    'system_observation_unavailable');
  assert.equal(chromeVersion('Google Chrome 157.0.8103.79, copyright'), '157.0.8103.79');
  assert.equal(chromeVersion('unknown'), null);
});

test('F2 observer source contains no activation, input, navigation or CDP action path', async () => {
  const source = await readFile(resolve('scripts/browser-supervision-observer.ts'), 'utf8');
  assert.doesNotMatch(source, /Target\.(?:activateTarget|createTarget|closeTarget)/);
  assert.doesNotMatch(source, /Page\.(?:bringToFront|navigate)/);
  assert.doesNotMatch(source, /Browser\.close/);
  assert.doesNotMatch(source, /\bkeystroke\b|\bclick at\b|\bactivate\b/);
  assert.doesNotMatch(source, /tell\s+application\s+"Google Chrome"/);
  assert.match(source, /--chrome-pid/);
  assert.match(source, /AXUIElementCreateApplication/);
  assert.match(source, /NSRunningApplication/);
  assert.match(source, /AXTabGroup/);
  assert.match(source, /AXFocusedWindow/);
  assert.match(source, /AXMainWindow/);
  assert.doesNotMatch(source, /frontWindowTitle|chromeWindowTitle/);
});

test('F2 observer reads the focused Chrome window instead of the first tabbed window', () => {
  const tabWindow = (identifier: string, selected: boolean) => {
    const tab = {
      attrs: {
        AXRole: { js: 'AXRadioButton' },
        AXTitle: { js: 'Same title' },
        AXIdentifier: { js: identifier },
        AXSelected: { js: selected },
      },
    };
    const tabGroup = {
      attrs: {
        AXRole: { js: 'AXTabGroup' },
        AXChildren: { count: 1, objectAtIndex: () => tab },
      },
    };
    return {
      attrs: {
        AXRole: { js: 'AXWindow' },
        AXChildren: { count: 1, objectAtIndex: () => tabGroup },
      },
    };
  };
  const firstWindow = tabWindow('background-tab', true);
  const focusedWindow = tabWindow('focused-tab', true);
  const target = {
    bundleIdentifier: { js: 'com.google.Chrome.forTesting' },
    active: false,
    bundleURL: {},
  };
  const targetApplication = {
    attrs: {
      AXWindows: { count: 2, objectAtIndex: (index: number) => [firstWindow, focusedWindow][index] },
      AXFocusedWindow: focusedWindow,
      AXMainWindow: focusedWindow,
    },
  };
  const foreground = {
    bundleIdentifier: { js: 'com.example.Other' },
    processIdentifier: 77,
  };
  const foregroundApplication = {
    attrs: {
      AXWindows: { count: 1, objectAtIndex: () => ({ attrs: {} }) },
      AXFocusedWindow: { attrs: {} },
      AXMainWindow: { attrs: {} },
    },
  };
  const copyAttribute = (element: { attrs?: Record<string, unknown> }, name: string, value: unknown[]) => {
    const attribute = element.attrs?.[name];
    if (attribute === undefined) return 1;
    value[0] = attribute;
    return 0;
  };
  const objc = { import: () => {}, bindFunction: () => {} };
  const dollar = {
    NSWorkspace: { sharedWorkspace: { frontmostApplication: foreground } },
    NSRunningApplication: {
      runningApplicationWithProcessIdentifier: (pid: number) => pid === 42 ? target : null,
    },
    NSBundle: {
      bundleWithURL: () => ({
        infoDictionary: { objectForKey: () => ({ js: '157.0.8103.79' }) },
      }),
    },
    AXUIElementCreateApplication: (pid: number) => pid === 42 ? targetApplication : foregroundApplication,
    AXUIElementCopyAttributeValue: copyAttribute,
  };
  const execute = new Function('ObjC', '$', 'Ref', `${SYSTEM_OBSERVATION_SCRIPT}
    return run(['42']);`);
  const fields = String(execute(objc, dollar, () => ({}))).split('\u001e');
  assert.equal(fields[7], 'index:2');
  assert.equal(fields[8], 'Same title');
  assert.equal(fields[9], 'id:focused-tab');

  targetApplication.attrs.AXWindows = { count: 0, objectAtIndex: () => undefined };
  const unmapped = String(execute(objc, dollar, () => ({}))).split('\u001e');
  assert.equal(unmapped[7], '');
  assert.equal(unmapped[9], 'id:focused-tab');
});

test('F2 observer JXA compiles with Accessibility and AppKit bindings', { skip: process.platform !== 'darwin' }, async () => {
  const directory = await mkdtemp(join(tmpdir(), 'chrome-observer-'));
  try {
    const output = join(directory, 'observer.scpt');
    const compiled = spawnSync('/usr/bin/osacompile', [
      '-l', 'JavaScript', '-o', output, '-e', SYSTEM_OBSERVATION_SCRIPT,
    ], {
      encoding: 'utf8',
    });
    assert.equal(compiled.status, 0, compiled.stderr);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('F2 Chrome access and adapter contain no process launch or target-close fallback', async () => {
  for (const path of ['src/chrome-access.ts', 'src/chrome-cdp-adapter.ts']) {
    const source = await readFile(resolve(path), 'utf8');
    assert.doesNotMatch(source, /child_process|spawn\(|launcher|worker-local/);
    assert.doesNotMatch(source, /Target\.(?:activateTarget|closeTarget)|Page\.bringToFront|Browser\.close/);
  }
});

test('F2 handshake rejects headless identity, post-connect denial is distinguishable, and redirects are disabled', async () => {
  const headless = new ChromeProtocolDouble();
  headless.browser = 'HeadlessChrome/142.0.7444.60';
  await assert.rejects(connectChromeCdp(headless.adapterInput()), error =>
    error instanceof ChromeCdpError && error.code === 'identity_mismatch');

  const redirect = new ChromeProtocolDouble();
  const adapter = await connectChromeCdp(redirect.adapterInput());
  assert.ok(redirect.fetchInits.length >= 3);
  assert.ok(redirect.fetchInits.every(init => init?.redirect === 'error'));
  await adapter.disconnect();

  const f = await fixture();
  const denied = new ChromeProtocolDouble();
  const facts: Array<{ status: string; reason: string }> = [];
  const access = new ChromeAccess({
    store: f.store.browser,
    adapterFactory: options => connectChromeCdp({
      ...denied.adapterInput(),
      ...options,
      fetch: denied.fetch,
      openSocket: denied.openSocket,
    }),
    onFact: value => facts.push(value),
  });
  try {
    assert.equal((await access.connect({ endpoint: 'http://127.0.0.1:9333', profileAlias: 'standalone-test' })).status, 'connected');
    denied.listStatus = 403;
    await assert.rejects(access.listTargets(), error =>
      error instanceof ChromeAccessError && error.code === 'not_connected');
    assert.ok(facts.some(value => value.status === 'rejected' && value.reason === 'authorization_revoked'));
  } finally {
    await access.disconnect();
    await f.close();
  }
});
