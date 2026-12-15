import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Store } from '../src/storage/store.ts';
import { Workbench } from '../src/core/workbench.ts';
import type { AgentOpen, AgentProcess, AgentRuntime } from '../src/core/agent-contract.ts';
import { defaultPiSettings } from '../src/pi/pi-contract.ts';
import { ScreenCapability } from '../src/screen/screen-capability.ts';
import type { ScreenOsPort } from '../src/screen/screen-contract.ts';
import { ScreenPreferences } from '../src/screen/screen-preferences.ts';
import type { DesktopOsPort } from '../src/desktop/desktop-os-port.ts';
import type { McpConfigStore } from '../src/mcp/mcp-store.ts';
import type { McpPool } from '../src/mcp/mcp-pool.ts';
import { LocalFileCapability } from '../src/local/local-file-capability.ts';
import { CommandCapability } from '../src/local/command-capability.ts';
import type { CommandSandboxPort } from '../src/local/seatbelt-profile.ts';
import { LocalCapabilitiesPreferences } from '../src/local/local-preferences.ts';
import type { SkillRegistry } from '../src/local/skill-registry.ts';
import type { ProactivityModule } from '../src/core/proactivity-contract.ts';
import type { BrowserPeer } from '../src/browser/browser-peer.ts';

export type TurnInput = Parameters<AgentProcess['run']>[0];
export type RunHandler = (turn: TurnInput, agent: AgentOpen) => Promise<{ text: string }>;
export const tick = () => new Promise<void>(resolve => setImmediate(resolve));
export const settings = () => ({
  ...defaultPiSettings(),
  agent: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' as const },
});

export class FakeRuntime implements AgentRuntime {
  opens: AgentOpen[] = [];
  closes: string[] = [];
  pids = new Map<string, number>();
  onRun: RunHandler;
  failOpen: Error | null = null;
  failReady: Error | null = null;

  constructor(onRun: RunHandler = async turn => ({ text: `回复：${turn.text}` })) {
    this.onRun = onRun;
  }

  openAgent(input: AgentOpen, onExit: (error: string | null) => void, onSpawn?: (pid: number) => void): AgentProcess {
    if (this.failOpen) throw this.failOpen;
    this.opens.push(input);
    const pid = 40000 + this.opens.length;
    this.pids.set(input.agentId, pid);
    queueMicrotask(() => onSpawn?.(pid));
    let closed = false;
    return {
      ready: this.failReady
        ? Promise.reject(this.failReady)
        : Promise.resolve({ pid, sessionFile: input.sessionFile ?? join(input.sessionDirectory, 'session.jsonl') }),
      run: turn => this.onRun(turn, input),
      close: async () => {
        if (closed) return;
        closed = true;
        this.closes.push(input.agentId);
        onExit(null);
      },
    };
  }
}

export async function fixture(
  runtime = new FakeRuntime(),
  idleMs = 600000,
  options: {
    browser?: (directory: string) => BrowserPeer;
    screenPort?: ScreenOsPort; supportsImage?: () => boolean; desktopPort?: DesktopOsPort; local?: boolean;
    /** Adds the controlled command capability; defaults to an injected unavailable OS sandbox. */
    command?: boolean; commandSandbox?: CommandSandboxPort;
    /** Registry instance or a factory that receives the isolated data dir before Workbench wiring. */
    skills?: SkillRegistry | ((ctx: { root: string; data: string }) => SkillRegistry);
    mcp?: { store: McpConfigStore; pool: McpPool }
      | ((ctx: { root: string; data: string }) => { store: McpConfigStore; pool: McpPool });
    /** Stage C proactivity module; passed through to the Workbench Home tool routing. */
    proactivity?: ProactivityModule | ((ctx: { root: string; data: string; store: Store }) => ProactivityModule);
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), 'goallead-browser-task-'));
  const repo = join(root, 'repo');
  await mkdir(repo);
  const data = join(root, 'data');
  const db = join(data, 'tasks.sqlite');
  const store = new Store(db);
  const skills = typeof options.skills === 'function' ? options.skills({ root, data }) : options.skills;
  const mcp = typeof options.mcp === 'function' ? options.mcp({ root, data }) : options.mcp;
  const proactivity = typeof options.proactivity === 'function'
    ? options.proactivity({ root, data, store })
    : options.proactivity;
  const trashed: string[] = [];
  const local = options.local
    ? new LocalFileCapability({
      dataDirectory: data,
      preferences: new LocalCapabilitiesPreferences(data),
      trashItem: async path => { trashed.push(path); },
    })
    : undefined;
  const command = options.command && local
    ? new CommandCapability({
      dataDirectory: data,
      guard: local.guard,
      preferences: new LocalCapabilitiesPreferences(data),
      boundaries: local,
      sandbox: options.commandSandbox ?? {
        status: async () => ({ available: false, platform: process.platform, reason: 'fixture: 无 OS 沙箱' }),
        prepare: async () => { throw new Error('fixture: no sandbox'); },
      },
    })
    : undefined;
  const screen = options.screenPort
    ? new ScreenCapability({
      port: options.screenPort,
      preferences: new ScreenPreferences(data),
    })
    : undefined;
  const lead = new Workbench({
    store,
    agent: runtime,
    directory: data,
    settings,
    idleMs,
    ...(options.browser ? { browser: options.browser } : {}),
    screen,
    local,
    skills,
    command,
    supportsImage: options.supportsImage,
    proactivity,
    ...(options.desktopPort ? {
      desktop: { port: options.desktopPort, preferences: new ScreenPreferences(data) },
    } : {}),
    ...(mcp ? { mcp } : {}),
  });
  const task = lead.createTask({ title: '浏览器任务' });
  return {
    root,
    repo,
    db,
    store,
    lead,
    task,
    sessionId: task.primarySessionId,
    runtime,
    screen,
    local,
    command,
    trashed,
    async close() {
      await lead.shutdown();
      store.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}

export function waitForAbort(signal: AbortSignal): Promise<never> {
  signal.throwIfAborted();
  return new Promise((_, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  });
}
