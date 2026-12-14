import assertStrict from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assert, choice, expect, host, test, type Choice } from '@anomaly/tear/mbt';
import { InterventionCoordinator } from '../src/core/intervention-coordinator.ts';
import type { CapabilityRun } from '../src/core/capability-hub.ts';
import type { AgentStoredEvent } from '../src/core/agent-contract.ts';
import type { AgentRecords } from '../src/storage/agent-store.ts';
import type { AgentEvent } from '../src/storage/domain.ts';
import { PathBoundaryGuard } from '../src/local/path-boundary.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import { LocalFileCapability } from '../src/local/local-file-capability.ts';
import { CommandCapability } from '../src/local/command-capability.ts';
import { McpCapability } from '../src/mcp/mcp-capability.ts';
import { McpPool } from '../src/mcp/mcp-pool.ts';
import { mcpFingerprint } from '../src/mcp/mcp-fingerprint.ts';
import type { McpRuntimeServer } from '../src/mcp/mcp-contract.ts';

const STDIO_FIXTURE = join(import.meta.dirname, 'fixtures', 'mcp-stdio-server.mjs');
const READ_PROXY = 'mcp__tear_fixture__read_echo';
const WRITE_PROXY = 'mcp__tear_fixture__write_echo';
const IDLE_MS = 60_000;
/** Bounded below TEAR's 10s call timeout; readiness is event-driven, not polled. */
const APPROVAL_WAIT_TIMEOUT_MS = 5_000;

// One discovery preview for the whole suite; each trial gets its own log files but reuses the
// normalized tool surface so the trusted fingerprint stays deterministic.
const probeRoot = mkdtempSync(join(tmpdir(), 'walla-tear-mcp-probe-'));
process.on('exit', () => { try { rmSync(probeRoot, { recursive: true, force: true }); } catch { /* best effort */ } });

function transportFor(logRoot: string) {
  return {
    transport: 'stdio' as const,
    command: process.execPath,
    args: [STDIO_FIXTURE],
    cwd: null,
    env: {
      MCP_FIXTURE_START_LOG: join(logRoot, 'starts.log'),
      MCP_FIXTURE_CALL_LOG: join(logRoot, 'calls.log'),
    },
  };
}

const probePool = new McpPool();
const probeServer: McpRuntimeServer = {
  id: 'probe', name: 'TEAR probe', slug: 'probe', enabled: true, status: 'trusted',
  transport: transportFor(probeRoot), trustedTools: [], disabledTools: [], fingerprint: null,
};
const preview = await probePool.preview(probeServer);
const globalTools = preview.tools;
await probePool.closeAll();

function serverFor(logRoot: string): McpRuntimeServer {
  const transport = transportFor(logRoot);
  return {
    id: 'tear-server', name: 'TEAR Fixture', slug: 'tear_fixture', enabled: true, status: 'trusted',
    transport, trustedTools: [], disabledTools: [],
    fingerprint: mcpFingerprint({ transport, tools: globalTools }),
  };
}

/** Same tool surface, but the child sleeps before completing `initialize`. */
function slowServerFor(logRoot: string): McpRuntimeServer {
  const base = transportFor(logRoot);
  const transport = {
    ...base,
    env: { ...base.env, MCP_FIXTURE_CONNECT_DELAY_MS: '300' },
  };
  return {
    id: 'tear-slow', name: 'TEAR Slow Fixture', slug: 'tear_slow', enabled: true, status: 'trusted',
    transport, trustedTools: [], disabledTools: [],
    fingerprint: mcpFingerprint({ transport, tools: globalTools }),
  };
}

type Decision = 'approve' | 'approve_persistent' | 'reject' | 'cancel' | 'shutdown';

type Act =
  | { op: 'lock'; mode: 'plain' | 'throw' }
  | { op: 'folder'; decision: Decision }
  | { op: 'command'; decision: Exclude<Decision, 'approve_persistent'> }
  | { op: 'mcp_read' }
  | { op: 'mcp_write'; decision: 'approve' | 'reject' | 'cancel' | 'shutdown' }
  | { op: 'mcp_race'; mode: 'reap_close' | 'disable_call' | 'shutdown_call' | 'close_during_connect' };

type Reply = { ok: boolean; op: Act['op']; outcome: string };

interface Snap {
  waiting: boolean;
  lockDepth: number;
  maxLockConcurrency: number;
  mcpConnections: number;
  approvalRequests: number;
  approvalSettled: number;
  overreach: number;
}

type Outcome<T = unknown> = { result?: T; error?: unknown; inaccessible?: boolean };

const tick = () => new Promise<void>(resolve => setImmediate(resolve));
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

class Harness {
  readonly root: string;
  readonly data: string;
  readonly home: string;
  readonly work: string;
  readonly logRoot: string;
  local!: LocalFileCapability;
  command!: CommandCapability;
  coordinator!: InterventionCoordinator;
  pool!: McpPool;
  mcp!: McpCapability;
  readonly server: McpRuntimeServer;
  readonly events: AgentStoredEvent[] = [];
  readonly sessions = new Set<string>();
  lockDepth = 0;
  maxLockConcurrency = 0;
  approvalRequests = 0;
  approvalSettled = 0;
  overreach = 0;
  mcpConnections = 0;
  #seq = 0;
  #approvalWaiters = new Set<{ sessionId: string; resolve: () => void }>();
  #mcpQueue: Promise<unknown> = Promise.resolve();
  #commandQueue: Promise<unknown> = Promise.resolve();
  #lockActive = new Map<string, number>();
  #clockNow = 1_000_000;

  private constructor(root: string) {
    this.root = root;
    this.data = join(root, 'data');
    this.home = join(root, 'home');
    this.work = join(root, 'work');
    this.logRoot = join(root, 'mcp-logs');
    this.server = serverFor(this.logRoot);
  }

  static async create(): Promise<Harness> {
    const root = await mkdtemp(join(tmpdir(), 'walla-stage-b-tear-'));
    const harness = new Harness(root);
    await mkdir(harness.data, { recursive: true });
    await mkdir(harness.home, { recursive: true });
    await mkdir(harness.work, { recursive: true });
    await mkdir(harness.logRoot, { recursive: true });
    return harness;
  }

  private next(): number {
    this.#seq += 1;
    return this.#seq;
  }

  private agents(): AgentRecords {
    const events = this.events;
    return {
      event: (agentId: string, runId: string | null, event: AgentEvent) => {
        events.push({ ...event, id: events.length + 1, agentId, runId, at: '2026-12-14T00:00:00.000Z' });
        if (event.approval?.phase !== 'requested') return;
        for (const waiter of [...this.#approvalWaiters]) {
          if (waiter.sessionId !== agentId) continue;
          this.#approvalWaiters.delete(waiter);
          waiter.resolve();
        }
      },
      pending: (sessionIds?: string[]) => {
        const allow = sessionIds ? new Set(sessionIds) : null;
        const seen = new Set<string>();
        const pending: AgentStoredEvent[] = [];
        for (let index = events.length - 1; index >= 0; index -= 1) {
          const event = events[index]!;
          if (allow && !allow.has(event.agentId)) continue;
          const key = event.approval ? `approval:${event.agentId}:${event.approval.approvalId}` : null;
          if (!key || seen.has(key)) continue;
          seen.add(key);
          if (event.approval?.phase === 'requested') pending.push(event);
        }
        return pending.reverse();
      },
      transaction: <T>(fn: () => T) => fn(),
    } as unknown as AgentRecords;
  }

  private approveFor(capability: string) {
    return (run: CapabilityRun, request: {
      actionSummary: string; targetApp: string; riskReason: string; detailLines?: string[];
      grantScopeOptions?: Array<'task' | 'persistent'>; sandboxWarning?: string;
    }) => {
      this.approvalRequests += 1;
      return this.coordinator.awaitApproval(
        { taskId: run.taskId ?? run.session.sessionId, sessionId: run.session.sessionId, runId: run.runId },
        { approvalId: randomUUID(), capability, ...request },
      );
    };
  }

  initialise(): void {
    const agents = this.agents();
    const preferences = new LocalCapabilitiesPreferences(this.data);
    this.coordinator = new InterventionCoordinator({
      agents,
      active: () => ({ pause: () => {}, resume: () => {} }),
      taskTarget: () => {},
      assertWritable: () => {},
      hasExecuting: () => false,
      markAction: () => {},
      resume: () => () => {},
      onChange: () => {},
    });
    const approval = (capability: string) => this.approveFor(capability);
    this.local = new LocalFileCapability({
      dataDirectory: this.data,
      guard: new PathBoundaryGuard({ dataDirectory: this.data, homeDirectory: this.home }),
      preferences,
      trashItem: async () => {},
    });
    this.local.setApprovalHandler(approval('local_files'));
    this.command = new CommandCapability({
      dataDirectory: this.data,
      guard: this.local.guard,
      preferences,
      boundaries: this.local,
      sandbox: {
        status: async () => ({ available: false, platform: process.platform, reason: 'tear: 注入的无沙箱端口' }),
        prepare: async () => { throw new Error('tear: no sandbox'); },
      },
    });
    this.command.setApprovalHandler(approval('command'));
    this.pool = new McpPool({ clock: { now: () => this.#clockNow }, idleMs: IDLE_MS });
    this.mcp = new McpCapability({
      store: {
        resolveProxyTool: proxy => {
          if (proxy === READ_PROXY) {
            return { server: this.server, tool: { name: 'read_echo', annotations: { readOnlyHint: true, destructiveHint: false } } };
          }
          if (proxy === WRITE_PROXY) {
            return { server: this.server, tool: { name: 'write_echo', annotations: { readOnlyHint: false, destructiveHint: true } } };
          }
          return null;
        },
        markRetrust: async () => {},
        markError: async () => {},
      },
      pool: this.pool,
      awaitApproval: approval('mcp'),
    });
  }

  private taskRun(signal: AbortSignal) {
    const sessionId = randomUUID();
    const taskId = randomUUID();
    this.sessions.add(sessionId);
    return {
      session: { sessionId, directory: join(this.data, 'browser-tasks', sessionId), taskId },
      runId: randomUUID(), taskId, role: 'task' as const, signal, active: () => true,
    };
  }

  private pendingFor(sessionId: string) {
    return this.coordinator.isSessionWaiting(sessionId);
  }

  private waitApproval(sessionId: string): Promise<boolean> {
    const requested = () => this.events.some(event =>
      event.agentId === sessionId && event.approval?.phase === 'requested');
    if (requested()) return Promise.resolve(true);
    return new Promise<boolean>((resolve, reject) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout>;
      const cleanup = () => {
        clearTimeout(timer);
        this.#approvalWaiters.delete(waiter);
      };
      const finish = () => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(true);
      };
      const waiter = { sessionId, resolve: finish };
      this.#approvalWaiters.add(waiter);
      timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(`approval never requested within ${APPROVAL_WAIT_TIMEOUT_MS}ms`));
      }, APPROVAL_WAIT_TIMEOUT_MS);
      timer.unref?.();
      // Close the gap if the requested event landed while registering the waiter.
      if (requested()) finish();
    });
  }

  private settle(run: CapabilityRun, decision: Decision, controller: AbortController, execute: Promise<unknown>): Promise<Outcome> {
    const pending = this.events.find(event =>
      event.agentId === run.session.sessionId && event.approval?.phase === 'requested')?.approval;
    if (!pending) throw new Error('approval missing');
    if (decision === 'cancel' || decision === 'shutdown') {
      controller.abort(new Error('tear cancel'));
      this.coordinator.cancelPending(run.session.sessionId);
    } else {
      this.coordinator.answerApproval({
        taskId: run.taskId!, sessionId: run.session.sessionId, approvalId: pending.approvalId,
        approved: decision !== 'reject',
        ...(decision === 'approve_persistent' ? { grantScope: 'persistent' as const } : {}),
        ...(decision === 'approve' && pending.grantScopeOptions?.includes('task') ? { grantScope: 'task' as const } : {}),
      });
    }
    this.approvalSettled += 1;
    return execute.then(result => ({ result }), error => ({ error }));
  }

  async apply(action: Act): Promise<Reply> {
    if (action.op === 'lock') return this.lock(action.mode);
    if (action.op === 'folder') return this.folder(action.decision);
    if (action.op === 'command') {
      const next = this.#commandQueue.then(() => this.commandRun(action.decision), () => this.commandRun(action.decision));
      this.#commandQueue = next.catch(() => {});
      return next;
    }
    if (action.op === 'mcp_read') return this.withMcp(() => this.mcpRead());
    if (action.op === 'mcp_write') return this.withMcp(() => this.mcpWrite(action.decision));
    return this.withMcp(() => this.mcpRace(action.mode));
  }

  private async lock(mode: 'plain' | 'throw'): Promise<Reply> {
    const target = join(this.root, `lock-${this.next()}.txt`);
    const one = (label: string) => this.local.withPathWriteLock(target, async () => {
      const depth = (this.#lockActive.get(target) ?? 0) + 1;
      this.#lockActive.set(target, depth);
      this.lockDepth += 1;
      this.maxLockConcurrency = Math.max(this.maxLockConcurrency, depth);
      await tick();
      await tick();
      this.lockDepth -= 1;
      if (depth === 1) this.#lockActive.delete(target);
      else this.#lockActive.set(target, depth - 1);
      return label;
    });
    const results = await Promise.all([one('a'), one('b'), one('c')]);
    if (mode === 'throw') {
      await assertStrict.rejects(
        () => this.local.withPathWriteLock(target, async () => { throw new Error('boom'); }),
        /boom/,
      );
      await one('after-throw');
    }
    assertStrict.equal(this.maxLockConcurrency, 1, 'same canonical path must be strictly serial');
    return { ok: true, op: 'lock', outcome: results.join(',') };
  }

  private async folder(decision: Decision): Promise<Reply> {
    const directory = join(this.work, `grant-${this.next()}`);
    await mkdir(directory, { recursive: true });
    const target = join(directory, 'notes.md');
    await writeFile(target, '原始版本');
    const controller = new AbortController();
    const run = this.taskRun(controller.signal);
    const execute = this.local.execute(run, {
      name: 'fs_write', path: target, content: decision === 'reject' ? '不应写入' : '批准写入',
    });
    await this.waitApproval(run.session.sessionId);
    const settled = await this.settle(run, decision, controller, execute);
    const written = await readFile(target, 'utf8');
    const approved = decision === 'approve' || decision === 'approve_persistent';
    if (approved) {
      assertStrict.equal(settled.error, undefined, 'approved folder grant must write');
      assertStrict.equal(written, '批准写入');
    } else {
      assertStrict.notEqual(settled.error, undefined, 'rejected/cancelled folder grant must fail closed');
      assertStrict.equal(written, '原始版本', 'rejected/cancelled folder grant must not write');
    }
    if (decision === 'shutdown') this.local.clearAllTaskGrants();
    const canonicalDir = (await this.local.guard.canonicalizeTarget(directory)).canonicalPath;
    const persistedForDir = (await this.local.getState()).folderGrants.some(grant => grant.path === canonicalDir);
    assertStrict.equal(persistedForDir, decision === 'approve_persistent', 'only persistent approval may persist');
    return { ok: true, op: 'folder', outcome: approved ? 'written' : 'blocked' };
  }

  private async commandRun(decision: Exclude<Decision, 'approve_persistent'>): Promise<Reply> {
    const controller = new AbortController();
    const run = this.taskRun(controller.signal);
    const name = `marker-${this.next()}.txt`;
    const marker = join(this.data, 'artifacts', run.taskId!, name);
    const execute = this.command.execute(run, {
      name: 'run_command', executable: 'touch', args: [name],
    });
    await this.waitApproval(run.session.sessionId);
    const settled = await this.settle(run, decision, controller, execute);
    const exists = await readFile(marker, 'utf8').then(() => true, () => false);
    if (decision === 'shutdown') {
      this.command.shutdown();
      this.command.setApprovalHandler(this.approveFor('command'));
    }
    if (decision === 'approve') {
      assertStrict.equal(settled.error, undefined, 'approved command must run');
      assertStrict.equal(exists, true, 'approved command must create its artifact');
    } else {
      assertStrict.notEqual(settled.error, undefined, 'cancelled command must fail closed');
      assertStrict.equal(exists, false, 'cancelled command must never execute');
    }
    return { ok: true, op: 'command', outcome: exists ? 'executed' : 'blocked' };
  }

  private async withMcp<T>(work: () => Promise<T>): Promise<T> {
    const next = this.#mcpQueue.then(work, work);
    this.#mcpQueue = next.catch(() => {});
    return next;
  }

  private async mcpRead(): Promise<Reply> {
    await this.pool.closeAll();
    const controller = new AbortController();
    const run = this.taskRun(controller.signal);
    const results = await Promise.all([
      this.mcp.execute(run, { toolName: READ_PROXY, arguments: { text: 'a' } }),
      this.mcp.execute(run, { toolName: READ_PROXY, arguments: { text: 'b' } }),
    ]);
    for (const result of results) assertStrict.equal(result.error, undefined);
    this.mcpConnections = this.pool.connectedCount();
    assertStrict.equal(this.mcpConnections, 1, 'concurrent first MCP calls must share exactly one connection');
    return { ok: true, op: 'mcp_read', outcome: `connections=${this.mcpConnections}` };
  }

  private async mcpWrite(decision: 'approve' | 'reject' | 'cancel' | 'shutdown'): Promise<Reply> {
    await this.pool.closeAll();
    const controller = new AbortController();
    const run = this.taskRun(controller.signal);
    const before = (await readFile(join(this.logRoot, 'calls.log'), 'utf8').catch(() => ''))
      .split('\n').filter(line => line.trim() === 'write_echo').length;
    const execute = this.mcp.execute(run, { toolName: WRITE_PROXY, arguments: { text: 'tear' } });
    await this.waitApproval(run.session.sessionId);
    const settled = await this.settle(run, decision, controller, execute);
    const after = (await readFile(join(this.logRoot, 'calls.log'), 'utf8').catch(() => ''))
      .split('\n').filter(line => line.trim() === 'write_echo').length;
    if (decision === 'shutdown') await this.pool.closeAll();
    if (decision === 'approve') {
      const outcome = settled.result as { error?: unknown } | undefined;
      assertStrict.equal(outcome?.error, undefined, 'approved MCP write must execute');
      assertStrict.equal(after, before + 1, 'approved MCP write must reach the server exactly once');
    } else {
      assertStrict.equal(after, before, 'cancelled/rejected MCP write must never reach the server');
    }
    this.mcpConnections = this.pool.connectedCount();
    assertStrict.ok(this.mcpConnections <= 1, 'MCP pool must not multiply connections');
    return { ok: true, op: 'mcp_write', outcome: after > before ? 'executed' : 'blocked' };
  }

  private async mcpRace(mode: 'reap_close' | 'disable_call' | 'shutdown_call' | 'close_during_connect'): Promise<Reply> {
    await this.pool.closeAll();
    if (mode === 'close_during_connect') {
      const slow = slowServerFor(this.logRoot);
      const startCount = async () => (await readFile(join(this.logRoot, 'starts.log'), 'utf8').catch(() => ''))
        .split('\n').filter(Boolean).length;
      const before = await startCount();
      const connecting = this.pool.ensure(slow, slow.fingerprint!);
      for (let attempt = 0; attempt < 100 && await startCount() === before; attempt += 1) await sleep(5);
      const closing = this.pool.closeAll();
      await assertStrict.rejects(() => connecting, /连接已关闭/);
      await closing;
      assertStrict.equal(this.pool.connectedCount(), 0, 'closeAll during connect must not register the child');
      this.mcpConnections = 0;
      return { ok: true, op: 'mcp_race', outcome: mode };
    }
    const controller = new AbortController();
    const run = this.taskRun(controller.signal);
    const first = await this.mcp.execute(run, { toolName: READ_PROXY, arguments: { text: 'warm' } });
    assertStrict.equal(first.error, undefined);
    this.#clockNow += IDLE_MS + 1;
    if (mode === 'reap_close') {
      await Promise.all([this.pool.reapIdle(), this.pool.close('tear-server')]);
      assertStrict.equal(this.pool.connectedCount(), 0, 'idle reap + close must leave no live connection');
      const after = await this.mcp.execute(run, { toolName: READ_PROXY, arguments: { text: 'reconnect' } });
      assertStrict.equal(after.error, undefined, 'reconnect after reap must succeed');
    } else if (mode === 'disable_call') {
      const call = this.mcp.execute(run, { toolName: READ_PROXY, arguments: { text: 'racing' } });
      await this.pool.close('tear-server');
      const settled = await call;
      assertStrict.equal(settled.error, undefined, 'a closed entry must reconnect instead of calling a dead client');
    } else {
      const call = this.mcp.execute(run, { toolName: READ_PROXY, arguments: { text: 'shutdown' } });
      await this.pool.closeAll();
      await Promise.allSettled([call]);
      await this.pool.closeAll();
      assertStrict.equal(this.pool.connectedCount(), 0, 'shutdown race must leave no connection');
    }
    this.mcpConnections = this.pool.connectedCount();
    assertStrict.ok(this.mcpConnections <= 1, 'MCP pool must stay single-connection');
    return { ok: true, op: 'mcp_race', outcome: mode };
  }

  snapshot(): Snap {
    return {
      waiting: [...this.sessions].some(sessionId => this.pendingFor(sessionId)),
      lockDepth: this.lockDepth,
      maxLockConcurrency: this.maxLockConcurrency,
      mcpConnections: this.pool.connectedCount(),
      approvalRequests: this.approvalRequests,
      approvalSettled: this.approvalSettled,
      overreach: this.overreach,
    };
  }

  async close(): Promise<void> {
    await this.pool.closeAll().catch(() => {});
    this.local.shutdown();
    this.command.shutdown();
    await rm(this.root, { recursive: true, force: true });
  }
}

const harnessHost = host<Harness, Act, Reply, Snap>({
  open: async () => {
    const harness = await Harness.create();
    harness.initialise();
    return harness;
  },
  act: (app, action) => app.apply(action),
  observe: app => app.snapshot(),
  close: app => app.close(),
});

export default test<Act, Record<string, never>, { harness: typeof harnessHost }>({
  id: 'stage-b-capability-concurrency',
  maxSteps: 8,
  concurrency: 2,
  hosts: { harness: harnessHost },
  state: () => ({}),
  choices(): Choice<Act>[] {
    return [
      choice<Act>({ op: 'lock', mode: 'plain' }, 3),
      choice<Act>({ op: 'lock', mode: 'throw' }, 2),
      choice<Act>({ op: 'folder', decision: 'approve' }, 3),
      choice<Act>({ op: 'folder', decision: 'approve_persistent' }, 1),
      choice<Act>({ op: 'folder', decision: 'reject' }, 2),
      choice<Act>({ op: 'folder', decision: 'cancel' }, 2),
      choice<Act>({ op: 'folder', decision: 'shutdown' }, 1),
      choice<Act>({ op: 'command', decision: 'approve' }, 3),
      choice<Act>({ op: 'command', decision: 'reject' }, 2),
      choice<Act>({ op: 'command', decision: 'cancel' }, 2),
      choice<Act>({ op: 'command', decision: 'shutdown' }, 1),
      choice<Act>({ op: 'mcp_read' }, 2),
      choice<Act>({ op: 'mcp_write', decision: 'approve' }, 2),
      choice<Act>({ op: 'mcp_write', decision: 'reject' }, 1),
      choice<Act>({ op: 'mcp_write', decision: 'cancel' }, 1),
      choice<Act>({ op: 'mcp_write', decision: 'shutdown' }, 1),
      choice<Act>({ op: 'mcp_race', mode: 'reap_close' }, 1),
      choice<Act>({ op: 'mcp_race', mode: 'disable_call' }, 1),
      choice<Act>({ op: 'mcp_race', mode: 'shutdown_call' }, 1),
      choice<Act>({ op: 'mcp_race', mode: 'close_during_connect' }, 1),
    ];
  },
  act(w, action) {
    w.hosts.harness.send(action);
  },
  check(w) {
    const snap = w.snapshots.harness;
    expect(snap.waiting, 'no-hanging-approval').toEqual(false);
    expect(snap.lockDepth, 'no-path-lock-leak').toEqual(0);
    assert(snap.maxLockConcurrency <= 1, 'path-lock-serialized', `max=${snap.maxLockConcurrency}`);
    assert(snap.mcpConnections <= 1, 'mcp-single-connection', `connections=${snap.mcpConnections}`);
    assert(snap.approvalSettled <= snap.approvalRequests, 'approval-no-double-settle', `${snap.approvalSettled}/${snap.approvalRequests}`);
    expect(snap.overreach, 'no-overreach').toEqual(0);
  },
});
