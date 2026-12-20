import { CodexCoordinator } from '../codex/codex-coordinator.ts';
import { createCodexPort, type CodexPort } from '../codex/codex-port.ts';
import { ExternalAgents } from '../codex/codex-settings.ts';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { z } from 'zod';
import type { IpcMainInvokeEvent } from 'electron';
import { UserError } from '../storage/domain.ts';
import { Store, TASK_DATABASE } from '../storage/store.ts';
import { Workbench } from '../core/workbench.ts';
import { PiHost } from '../pi/pi-host.ts';
import type { PiModelSelection } from '../pi/pi-contract.ts';
import type { BridgeResult, StartVoiceCaptureRequest, VoiceTranscriptDraftEvent } from './contract.ts';
import { createStructuredLogger } from '../core/logging.ts';
import type { StructuredLogger } from '../core/logging.ts';
import { registerIpcActions } from './ipc-actions.ts';
import { HomeCoordinator } from './home-coordinator.ts';
import { VoiceCoordinator } from './voice-coordinator.ts';
import type { VoiceOrigin } from './voice-coordinator.ts';
import type { IpcInvokeMeta, VoiceIpcPort } from './ipc-actions.ts';
import { IPC_EVENTS, IPC_MANIFEST } from './ipc-manifest.ts';
import type { IpcMethod } from './ipc-manifest.ts';
import { DEFAULT_BRIDGE_PORT } from '../browser/browser-bridge-contract.ts';
import type { BrowserBridgeInfo } from '../browser/browser-bridge-contract.ts';
import { BrowserBridgeServer } from '../browser/browser-bridge.ts';
import { BrowserPeerSession } from '../browser/browser-peer.ts';
import { resolveLegacyUserDataDir } from './profile-paths.ts';
import type { Rect } from './window-topology.ts';
import { DualWindowController } from './window-topology.ts';
import { computeVoiceErrorHitRect } from './island-machine.ts';
import { WindowShell } from './window-shell.ts';
import { HotkeyArbiter } from './hotkey-arbiter.ts';
import type { DesktopControlBanner } from './companion-state.ts';
import { createDeliveryObserver, mergeIslandPendingInterventions } from './island-projector.ts';
import type { IslandTaskSnapshot } from './island-projector.ts';
import { MacosHelperSupervisor, resolveMacosHelperBinaryPath } from './macos-helper.ts';
import { MacosHelperDesktopOsPort, type DesktopOsPort } from '../desktop/desktop-os-port.ts';
import type { DesktopStopReason } from '../desktop/desktop-capability.ts';
import { AutoContextCoordinator, createAutoContextSubmitter, type AutoContextSubmitter } from '../screen/auto-context.ts';
import type { MacosHelperChildProcess } from './macos-helper.ts';
import type { AgentRuntime } from '../core/agent-contract.ts';
import type { IpcAgentRuntime } from './ipc-actions.ts';
import type { ScreenOsPort } from '../screen/screen-contract.ts';
import { ScreenCapability } from '../screen/screen-capability.ts';
import { ScreenPreferences } from '../screen/screen-preferences.ts';
import { LocalFileCapability } from '../local/local-file-capability.ts';
import { CommandCapability } from '../local/command-capability.ts';
import { SeatbeltSandbox } from '../local/seatbelt-profile.ts';
import { LocalCapabilitiesPreferences } from '../local/local-preferences.ts';
import { PathBoundaryGuard } from '../local/path-boundary.ts';
import { SkillRegistry } from '../local/skill-registry.ts';
import { VoicePreferences } from '../voice/voice-preferences.ts';
import { VoiceModelManager } from '../voice/voice-models.ts';
import { VoiceWorkerClient } from '../voice/voice-worker-client.ts';
import { VoiceService } from '../voice/voice-service.ts';
import type {
  VoiceAudioPort,
  VoiceStateSnapshot,
} from '../voice/voice-contract.ts';
import { resolveBrowserTargetContext } from '../browser/browser-capability.ts';
import type { HelperStatus } from './macos-helper-contract.ts';
import { CognitionPreferences, DEFAULT_COGNITION_SETTINGS, type CognitionSettings } from '../core/cognition-settings.ts';
import { createCognitionModule } from '../core/cognition-module.ts';
import type {
  CognitionModule, CognitionUsage, ModelInferencePort, ModelUsageTag,
} from '../core/cognition-contract.ts';
import { ElectronPowerAdapter } from './power-adapter.ts';
import type { PowerMonitorPort } from './power-adapter.ts';
import { CognitionIdleScheduler } from './cognition-scheduler.ts';
import { ProactivityScheduler } from './proactivity-scheduler.ts';
import { createProactivityModule, cancelProactivityCommitment } from '../core/proactivity-module.ts';
import { DEFAULT_PROACTIVITY_SETTINGS, ProactivityPreferences, type ProactivitySettings } from '../core/proactivity-settings.ts';
import type {
  OfferRecord, OfferResponseAction, ProactivityActiveState, ProactivityModule,
} from '../core/proactivity-contract.ts';
import { collectCommitmentEvidence } from '../core/proactivity-evidence.ts';
import { McpConfigStore } from '../mcp/mcp-store.ts';
import { McpPool } from '../mcp/mcp-pool.ts';
import {
  McpProactiveSourceAdapter, validateProactiveSourceBindings,
} from '../mcp/mcp-proactive-source.ts';
import type { McpIpcPort, McpSnapshot } from '../mcp/mcp-contract.ts';
const scheme = 'wick';
/** Delay before coalesced workspace syncs reach the renderer. */
const WORKSPACE_SYNC_INTERVAL_MS = 90;

/**
 * Island offer feed for `observeWorkspace`. The live module owns the deterministic sweep, so a bound
 * task starting a new Run withdraws its offer immediately instead of waiting for the 30s tick. The
 * store read remains only for minimal runtimes that observe before the module is constructed.
 */
export function islandActiveOffers(input: {
  proactivity: ProactivityModule | null;
  store: Pick<Store, 'proactivity'> | null;
  now: string;
}): OfferRecord[] {
  if (input.proactivity) return input.proactivity.listActiveState().activeOffers;
  return input.store?.proactivity.listActiveOffers(input.now) ?? [];
}

/** Composite convergence: withdraw active offers bound to the viewed/acked tasks (no cooldown). */
export function withdrawTaskOffers(input: {
  store: Pick<Store, 'proactivity'>;
  taskIds: Iterable<string>;
  now: string;
}): boolean {
  const ids = new Set(input.taskIds);
  if (!ids.size) return false;
  let changed = false;
  for (const offer of input.store.proactivity.listActiveOffers(input.now)) {
    if (!offer.taskId || !ids.has(offer.taskId)) continue;
    if (input.store.proactivity.updateOfferStatus(offer.id, 'withdrawn', null)) changed = true;
  }
  return changed;
}

/** Narrow port over the OS: window lifecycle, tray/menu, dialogs, shortcuts, IPC routing and process forking. */
export type HostWindow = {
  loadURL(url: string): Promise<void>;
  isDestroyed(): boolean;
  isVisible(): boolean;
  isMinimized(): boolean;
  isMaximized(): boolean;
  getBounds(): Rect;
  setBounds(bounds: Rect): void;
  show(): void;
  hide(): void;
  focus(): void;
  restore(): void;
  showInactive(): void;
  moveTop(): void;
  setAlwaysOnTop(value: boolean, level?: string): void;
  setVisibleOnAllWorkspaces(value: boolean, options?: Record<string, unknown>): void;
  setIgnoreMouseEvents(ignore: boolean, options?: { forward?: boolean }): void;
  setHiddenInMissionControl?(hidden: boolean): void;
  destroy?(): void;
  on(event: string, listener: (...args: never[]) => void): void;
  webContents: {
    id: number;
    mainFrame: { url: string };
    isDestroyed(): boolean;
    isDevToolsFocused(): boolean;
    focus(): void;
    send(channel: string, payload: unknown): void;
    setWindowOpenHandler(handler: () => { action: 'deny' }): void;
    session?: {
      webRequest: {
        onHeadersReceived(filter: { urls: string[] }, listener: (
          details: { url: string; responseHeaders?: Record<string, string[]> },
          callback: (response: { responseHeaders: Record<string, string[]> }) => void,
        ) => void): void;
      };
    };
    on(event: string, listener: (...args: never[]) => void): void;
    once(event: string, listener: (...args: never[]) => void): void;
  };
};

export type HostMenuItem = {
  label?: string; type?: string; role?: string; click?: () => void; accelerator?: string;
  submenu?: HostMenuItem[];
};
export type HostMenu = { popup?(options: { window?: HostWindow }): void };
export type HostTray = {
  setToolTip(tip: string): void;
  setContextMenu(menu: unknown): void;
  on(event: string, listener: () => void): void;
  destroy(): void;
};
export type HostChildProcess = {
  postMessage(message: unknown): void;
  on(event: 'message', listener: (message: unknown) => void): void;
  once(event: 'spawn' | 'exit', listener: (value: never) => void): void;
  pid?: number;
  stdout?: { resume(): void } | null;
  stderr?: { resume(): void } | null;
  kill(): void;
};
export type HostOs = {
  app: {
    isPackaged: boolean;
    setName(name: string): void;
    getPath(name: string): string;
    setPath(name: string, value: string): void;
    getAppPath(): string;
    requestSingleInstanceLock(): boolean;
    whenReady(): Promise<void>;
    quit(): void;
    on(event: string, listener: (...args: never[]) => void): unknown;
    removeListener(event: string, listener: (...args: never[]) => void): unknown;
    resourcesPath?: string;
  };
  protocol: {
    registerSchemesAsPrivileged(schemes: unknown[]): void;
    handle(scheme: string, handler: (request: Request) => Promise<Response> | Response): void;
  };
  createWindow(options: Record<string, unknown>): HostWindow;
  createTray(icon: unknown): HostTray;
  nativeImage: { createFromBitmap(buffer: Buffer, size: { width: number; height: number }): { setTemplateImage?(value: boolean): void } };
  menu: { build(template: HostMenuItem[]): HostMenu; setApplicationMenu(menu: unknown): void };
  dialog: { showErrorBox(title: string, message: string): void };
  globalShortcut: { register(accelerator: string, callback: () => void): boolean; unregister(accelerator: string): void };
  ipcMain: { handle(channel: string, handler: (event: IpcMainInvokeEvent, raw: unknown) => Promise<BridgeResult<unknown>>): void; removeHandler(channel: string): void };
  display: {
    on(event: string, listener: () => void): void;
    removeListener(event: string, listener: () => void): void;
    getPrimaryDisplay(): { id: number; bounds: Rect; workArea: Rect };
    getDisplayMatching(bounds: Rect): { id: number; bounds: Rect; workArea: Rect };
    getCursorScreenPoint(): { x: number; y: number };
    getDisplayNearestPoint(point: { x: number; y: number }): { id: number; bounds: Rect; workArea: Rect };
    getAllDisplays(): Array<{ id: number; bounds: Rect; workArea: Rect }>;
  };
  screen: ScreenOsPort;
  /** Optional native desktop port override; production uses the macOS helper when ready. */
  desktop?: DesktopOsPort;
  shell: { openExternal(url: string): Promise<void>; openPath?(path: string): Promise<string>; showItemInFolder?(path: string): void };
  /** Moves a file or directory to the OS Trash; never hard-deletes user data. */
  trashItem(filePath: string): Promise<void>;
  /** Native selection dialog; always resolves to a flat path list. */
  showOpenDialog(options: { title?: string; properties: Array<'openFile' | 'openDirectory' | 'multiSelections'> }): Promise<string[]>;
  /** Host secure storage for credentials at rest. */
  safeStorage: {
    isEncryptionAvailable(): boolean;
    encryptString(plain: string): Buffer;
    decryptString(encrypted: Buffer): string;
  };
  forkUtilityProcess(input: { entry: string; args: string[]; env: Record<string, string>; serviceName: string }): HostChildProcess;
  spawnNativeHelper?(binaryPath: string): MacosHelperChildProcess;
  fetchFn?(url: string, init?: { signal?: AbortSignal }): Promise<Response>;
  voicePermission?: {
    requestMicrophonePermission(): Promise<'granted' | 'denied' | 'unknown'>;
    openPermissionSettings(kind: 'microphone' | 'speechRecognition'): Promise<void>;
  };
  platform: NodeJS.Platform;
  /** Electron `powerMonitor`; omitted by tests and non-macOS shells to degrade idle dreaming quietly. */
  powerMonitor?: PowerMonitorPort;
};

export type HostAgentRuntime = AgentRuntime & IpcAgentRuntime & {
  load(): Promise<void>;
  shutdown(): Promise<void>;
  /** One-shot Dreamer/proactivity inference; absent in minimal test runtimes. */
  modelInferencePort?(onUsage: (usage: CognitionUsage, selection: PiModelSelection, usageTag: ModelUsageTag) => void): ModelInferencePort;
};

export type HostAppOptions = {
  createCodexPort?: () => CodexPort;
  /** Overrides the Pi runtime factory; production uses the real `PiHost`. */
  createAgentRuntime?: (input: {
    directory: string;
    hasActiveExecution: () => boolean;
    onChange: () => void;
    forkWorker: (marker: string, entry: 'control' | 'session') => HostChildProcess;
    logFile: string;
  }) => HostAgentRuntime;
  env?: Record<string, string | undefined>;
  /** Test/embedding override for the proactivity tick interval; production keeps 30s. */
  proactivityIntervalMs?: number;
};

function parseBridgePort(raw: string | undefined): number {
  const trimmed = raw?.trim();
  if (!trimmed) return DEFAULT_BRIDGE_PORT;
  if (!/^\d+$/.test(trimmed)) throw new UserError('WICK_BRIDGE_PORT 必须是 0 到 65535 之间的整数。', 400);
  const parsed = Number(trimmed);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 65535) {
    throw new UserError('WICK_BRIDGE_PORT 必须是 0 到 65535 之间的整数。', 400);
  }
  return parsed;
}

function formatZodError(error: z.ZodError): string {
  const customIssue = error.issues.find(issue => {
    if (issue.code !== 'custom') return false;
    const message = issue.message.trim();
    return Boolean(message) && message !== 'Invalid input';
  });
  return customIssue?.message.trim() || '输入格式无效，请检查后重试。';
}

/**
 * A crashed or missing helper must never leave the island stuck in listening or speaking.
 * Exported for the electron-ipc regression test.
 */
export function applyHelperStatusToVoice(
  status: HelperStatus,
  voice: Pick<VoiceService, 'getState' | 'handleNativeSttError' | 'handlePlaybackEnded'> | null,
): void {
  if (!voice || status === 'ready') return;
  const { phase } = voice.getState();
  if (phase === 'starting' || phase === 'listening' || phase === 'transcribing') {
    voice.handleNativeSttError({ code: 'helper_unavailable', message: '本地语音助手意外断开，请重试。' });
  } else if (phase === 'speaking') {
    voice.handlePlaybackEnded('error');
  }
}

/**
 * Host-side MCP management surface. Shared by `HostApp` and the headless capability tests so the
 * "disconnect before disable/delete/change" rules are proven once, not re-implemented.
 */
export function createMcpIpcPort(input: { store: McpConfigStore; pool: McpPool }): McpIpcPort {
  const { store, pool } = input;
  const snapshot = (): McpSnapshot => {
    const current = store.snapshot();
    return {
      ...current,
      servers: current.servers.map(server => ({ ...server, connected: pool.isConnected(server.id) })),
    };
  };
  return {
    snapshot,
    upsert: async upsert => {
      const view = await store.upsert(upsert);
      // Any configuration change invalidates trust; the live connection must not survive it.
      await pool.close(view.id);
      return snapshot();
    },
    importJson: async json => {
      await store.importJson(json);
      return snapshot();
    },
    delete: async serverId => {
      await pool.close(serverId);
      await store.delete(serverId);
      return snapshot();
    },
    test: async serverId => {
      const server = store.runtimeServer(serverId);
      const preview = await pool.preview(server);
      return {
        tools: preview.tools.map(tool => ({
          name: tool.name,
          description: tool.description ?? '',
          readOnly: tool.annotations?.readOnlyHint === true,
          destructive: tool.annotations?.destructiveHint === true,
          enabled: !server.disabledTools.includes(tool.name),
        })),
        fingerprint: preview.fingerprint,
        latencyMs: preview.latencyMs,
      };
    },
    trustEnable: async (serverId, expectedFingerprint) => {
      const server = store.runtimeServer(serverId);
      // Re-verify live: the list the user reviewed must still be the list they trust.
      const preview = await pool.preview(server);
      if (preview.fingerprint !== expectedFingerprint) {
        throw new UserError('MCP Server 的工具清单已变化，请重新测试后再信任。', 409);
      }
      await store.trust(serverId, preview.fingerprint, preview.tools);
      await store.setEnabled(serverId, true);
      return snapshot();
    },
    setEnabled: async (serverId, enabled) => {
      if (!enabled) await pool.close(serverId);
      await store.setEnabled(serverId, enabled);
      return snapshot();
    },
    setToolEnabled: async (serverId, toolName, enabled) => {
      await store.setToolEnabled(serverId, toolName, enabled);
      return snapshot();
    },
  };
}

/**
 * Host composition seam: every Electron OS primitive arrives through `os`, every piece of
 * mutable state lives in this instance, and nothing runs at module load.
 */
export class HostApp {
  #os: HostOs;
  #options: HostAppOptions;
  #env: Record<string, string | undefined>;
  #handlers = new Set<string>();
  #windows: { companion: HostWindow | null; main: HostWindow | null } = { companion: null, main: null };
  #shell: WindowShell;
  #lead: Workbench | null = null;
  #companion: DualWindowController | null = null;
  #helper: MacosHelperSupervisor | null = null;
  #displayChangeListener: (() => void) | null = null;
  #cursorTimer: ReturnType<typeof setInterval> | null = null;
  #appHidden = false;
  #appListeners: Array<{ event: string; listener: (...args: never[]) => void }> = [];
  #beforeQuitListener: ((event: unknown) => void) | null = null;
  #store: Store | null = null;
  #agentRuntime: HostAgentRuntime | null = null;
  #screen: ScreenCapability | null = null;
  #local: LocalFileCapability | null = null;
  #command: CommandCapability | null = null;
  #skills: SkillRegistry | null = null;
  #desktopPort: DesktopOsPort | null = null;
  #desktopTakeoverOff: (() => void) | null = null;
  #autoContext: AutoContextSubmitter | null = null;
  #browserBridge: BrowserBridgeServer | null = null;
  #ready = false;
  #closing: Promise<void> | null = null;
  #closed = false;
  #logger: StructuredLogger | null = null;
  #devRendererUrl: URL | null = null;
  #cspNonce = '';
  #workspaceSyncTimer: ReturnType<typeof setTimeout> | null = null;
  #workspaceSyncedAt = 0;
  #appDirectories: { data: string; logs: string } | null = null;
  #delivery = createDeliveryObserver();
  #voice: VoiceService | null = null;
  #voiceModels: VoiceModelManager | null = null;
  #voiceUnsubscribers: Array<() => void> = [];
  #voiceHotkeyApplied: string | null = null;
  #voiceWakeTimer: ReturnType<typeof setTimeout> | null = null;
  #outsideClickGuardKey: string | null = null;
  #arbiter: HotkeyArbiter;
  externalSessions!: CodexCoordinator;
  #externalAgents!: ExternalAgents;
  #home: HomeCoordinator | null = null;
  #voiceCoordinator: VoiceCoordinator | null = null;
  #cognition: CognitionModule | null = null;
  #cognitionPreferences: CognitionPreferences | null = null;
  #cognitionSettings: CognitionSettings = { ...DEFAULT_COGNITION_SETTINGS };
  #powerAdapter: ElectronPowerAdapter | null = null;
  #cognitionScheduler: CognitionIdleScheduler | null = null;
  #cognitionInterruptOff: (() => void) | null = null;
  #proactivity: ProactivityModule | null = null;
  #proactivityPreferences: ProactivityPreferences | null = null;
  #proactivitySettings: ProactivitySettings = { ...DEFAULT_PROACTIVITY_SETTINGS };
  #proactivityScheduler: ProactivityScheduler | null = null;
  #proactivityInterruptOff: (() => void) | null = null;
  #mcpStore: McpConfigStore | null = null;
  #mcpPool: McpPool | null = null;
  #scheme = scheme;

  constructor(os: HostOs, options: HostAppOptions = {}) {
    this.#os = os;
    this.#options = options;
    this.#env = options.env ?? process.env;
    this.#shell = new WindowShell({
      os,
      scheme,
      windows: this.#windows,
      companion: () => this.#companion,
      cspNonce: () => this.#cspNonce,
      devRendererUrl: () => this.#devRendererUrl,
      isAppUrl: url => this.isAppUrl(url),
      isClosed: () => this.#closed,
      isAppHidden: () => this.#appHidden,
      warn: detail => this.#logger?.warn('tray.init.failed', detail),
    });
    this.#arbiter = new HotkeyArbiter({
      globalShortcut: {
        register: (accelerator, callback) => os.globalShortcut.register(accelerator, callback),
        unregister: accelerator => { os.globalShortcut.unregister(accelerator); },
      },
      setHelperVoiceHotkey: async input => {
        const helper = this.#helper;
        if (!helper || helper.getStatus() !== 'ready') return;
        await helper.setVoiceHotkey(input);
      },
    });
  }

  get lead(): Workbench | null { return this.#lead; }
  get agentRuntime(): HostAgentRuntime | null { return this.#agentRuntime; }
  get windowHandles() { return { ...this.#windows }; }

  #listenApp(event: string, listener: (...args: never[]) => void) {
    this.#os.app.on(event, listener);
    this.#appListeners.push({ event, listener });
  }

  async start(): Promise<void> {
    const { app, os } = { app: this.#os.app, os: this.#os };
    os.protocol.registerSchemesAsPrivileged([{ scheme: this.#scheme, privileges: { standard: true, secure: true } }]);
    const isolatedProfile = this.#env.WICK_USER_DATA_DIR;
    if (!isolatedProfile && typeof app.getPath === 'function') {
      const legacyDir = resolveLegacyUserDataDir(app.getPath('appData'));
      if (legacyDir) app.setPath('userData', legacyDir);
    }
    app.setName('Wick');
    if (!app.isPackaged && this.#env.ELECTRON_RENDERER_URL) {
      const url = new URL(this.#env.ELECTRON_RENDERER_URL);
      if (url.protocol !== 'http:' || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) {
        throw new UserError('ELECTRON_RENDERER_URL 必须是本机 HTTP 开发服务地址。');
      }
      this.#devRendererUrl = url;
    }
    this.#cspNonce = this.#devRendererUrl ? this.#env.WICK_DEV_CSP_NONCE || randomUUID() : randomUUID();
    if (isolatedProfile) {
      if (!isAbsolute(isolatedProfile)) throw new UserError('WICK_USER_DATA_DIR 必须是绝对路径。');
      await mkdir(isolatedProfile, { recursive: true, mode: 0o700 });
      app.setPath('userData', isolatedProfile);
    }
    if (!app.requestSingleInstanceLock()) { app.quit(); return; }
    this.#listenApp('second-instance', () => {
      if (this.#windows.main && !this.#windows.main.isDestroyed()) this.#companion?.openMainWindow();
      else this.#companion?.openMainWindow({ view: 'workbench' });
    });
    await app.whenReady();
    this.#shell.setupApplicationMenu();
    const logDirectory = join(app.getPath('userData'), 'logs');
    await mkdir(logDirectory, { recursive: true, mode: 0o700 });
    this.#logger = createStructuredLogger({ service: 'main', destination: join(logDirectory, 'main.log') });
    this.#logger.info('app.ready', { packaged: app.isPackaged });
    os.protocol.handle(this.#scheme, request => this.#shell.loadAppResource(request));
    const dataDirectory = join(app.getPath('userData'), 'data');
    await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
    this.#appDirectories = { data: dataDirectory, logs: logDirectory };
    this.#companion = new DualWindowController({
      directory: dataDirectory,
      screen: {
        getPrimaryDisplay: () => os.display.getPrimaryDisplay(),
        getDisplayMatching: bounds => os.display.getDisplayMatching(bounds),
        getDisplayAtCursor: () => os.display.getDisplayNearestPoint(os.display.getCursorScreenPoint()),
        getAllDisplays: () => os.display.getAllDisplays(),
        getCursorScreenPoint: () => os.display.getCursorScreenPoint(),
      },
      shortcuts: this.#arbiter.shortcutsPort(),
      onEnsureCompanionPanel: () => { void this.#shell.openCompanionWindow(); },
      onEnsureMainWindow: () => {
        void this.#shell.openMainWindowInstance({ focusMain: true }).catch(error => {
          this.#logger?.warn('main_window.open.failed', {
            errorName: error instanceof Error ? error.name : typeof error,
            message: error instanceof Error ? error.message : String(error),
          });
        });
      },
      onVisibilityChanged: () => this.#shell.updateTrayMenu(),
      onHotkeyChanged: () => this.#shell.updateTrayMenu(),
      onSummonTarget: active => {
        if (active) void this.#autoContext?.noteSummonTarget?.();
        else this.#autoContext?.clearSummonTarget?.();
      },
      onCompanionDismiss: () => { this.#dismissVoiceOnBlur(); },
    });
    await this.#companion.load();
    const hotkeyState = this.#companion.registerHotkey();
    if (hotkeyState.hotkeyConflict) {
      this.#logger.warn('companion.hotkey.conflict', { hotkey: hotkeyState.hotkey });
    }
    const controller = this.#companion;
    const refreshHelperGeometry = async () => {
      if (!this.#helper || !this.#companion) return;
      const displays = await this.#helper.getDisplays();
      this.#companion.setHelperDisplays(displays);
      await this.#helper.setDragZones(this.#companion.getDragWakeZones());
    };
    this.#helper = new MacosHelperSupervisor({
      platform: os.platform,
      binaryPath: resolveMacosHelperBinaryPath({
        isPackaged: app.isPackaged,
        resourcesPath: app.resourcesPath,
        appPath: app.getAppPath(),
      }),
      ...(os.spawnNativeHelper
        ? { spawn: binaryPath => os.spawnNativeHelper!(binaryPath) }
        : {}),
      onDisplaysChanged: displays => {
        this.#companion?.setHelperDisplays(displays);
        void this.#helper?.setDragZones(this.#companion?.getDragWakeZones() ?? []).catch(() => {});
      },
      onDragState: state => { this.#companion?.setDragState(state); this.#syncDragZones(); },
      onStatusChanged: status => {
        this.#companion?.setHelperStatus(status);
        this.#outsideClickGuardKey = null;
        if (status === 'ready') {
          this.#voiceHotkeyApplied = null;
          this.#syncVoiceHotkey();
          void refreshHelperGeometry().catch(() => {});
          this.#syncOutsideClickGuard();
        }
        applyHelperStatusToVoice(status, this.#voice);
      },
      logger: event => {
        const details = { message: event.message, ...event.details };
        if (event.level === 'error') this.#logger?.error('macos_helper', details);
        else if (event.level === 'warn') this.#logger?.warn('macos_helper', details);
        else this.#logger?.info('macos_helper', details);
      },
    });
    controller.setHelperStatus(this.#helper.getStatus());
    // 烟测专用的急停条：必须同时给出独立数据目录，避免污染真实用户状态的观察。
    if (this.#env.WICK_DESKTOP_SMOKE_MOCK === '1' && this.#env.WICK_USER_DATA_DIR) {
      this.updateDesktopControl({
        taskId: 'smoke-desktop',
        targetApp: 'Keynote',
        actionSummary: '点击「导出」并选择 PDF',
      });
    }
    void this.#helper.start().catch(error => {
      this.#logger?.warn('macos_helper.start.failed', {
        errorName: error instanceof Error ? error.name : typeof error,
      });
    });
    const forkWorker = (marker: string, entry: 'control' | 'session') => os.forkUtilityProcess({
      entry: entry === 'session' ? 'pi-session-worker.mjs' : 'pi-control-worker.mjs',
      args: ['--wick-agent', marker],
      env: { ...this.#env, WICK_LOG_FILE: join(logDirectory, 'pi-worker.log') } as Record<string, string>,
      serviceName: entry === 'session' ? 'Wick Agent Session' : 'Wick Agent Runtime',
    });
    const createRuntime = this.#options.createAgentRuntime ?? ((input) => new PiHost({
      directory: input.directory,
      hasActiveExecution: input.hasActiveExecution,
      onChange: input.onChange,
      spawn: (marker, entry) => {
        const child = input.forkWorker(marker, entry);
        child.stdout?.resume(); child.stderr?.resume();
        return {
          send: message => child.postMessage(message),
          onMessage: listener => { child.on('message', listener); },
          onSpawn: listener => { child.once('spawn', () => { this.#logger?.info('agent.spawn', { pid: child.pid }); if (child.pid) listener(child.pid as never); }); },
          onExit: listener => { child.once('exit', code => { this.#logger?.info('agent.exit', { code }); listener(code as never); }); },
          kill: () => { child.kill(); },
        };
      },
    }));
    this.#agentRuntime = createRuntime({
      directory: join(dataDirectory, 'pi'),
      hasActiveExecution: () => this.#lead?.hasRunningRun() ?? false,
      onChange: () => { if (!this.#closing && !this.#closed) this.#companion?.broadcastSync('agent'); },
      forkWorker,
      logFile: join(logDirectory, 'pi-worker.log'),
    });
    await this.#agentRuntime.load();
    this.#logger.info('agent.loaded');
    this.#store = new Store(join(dataDirectory, TASK_DATABASE));
    const runtime = this.#agentRuntime;
    this.#cognitionPreferences = new CognitionPreferences(dataDirectory);
    this.#cognitionSettings = await this.#cognitionPreferences.load().catch(error => {
      this.#logger?.warn('cognition.settings.invalid', {
        errorName: error instanceof Error ? error.name : typeof error,
      });
      // Keep the corrupt file untouched; the settings IPC will surface the same error until fixed.
      return { ...DEFAULT_COGNITION_SETTINGS };
    });
    this.#proactivityPreferences = new ProactivityPreferences(dataDirectory);
    this.#proactivitySettings = await this.#proactivityPreferences.load().catch(error => {
      this.#logger?.warn('proactivity.settings.invalid', {
        errorName: error instanceof Error ? error.name : typeof error,
      });
      // Keep the corrupt file untouched and stay on calm defaults until the user fixes it.
      return { ...DEFAULT_PROACTIVITY_SETTINGS };
    });
    this.#powerAdapter = new ElectronPowerAdapter({ monitor: os.powerMonitor ?? null });
    // One control-plane port for both background consumers; accounting chooses the synthetic owner by tag.
    const backgroundInference: ModelInferencePort = runtime.modelInferencePort?.((usage, selection, usageTag) => {
      try {
        const entry = {
          entryId: randomUUID(), timestamp: new Date().toISOString(),
          provider: selection.provider, model: selection.model,
          input: usage.inputTokens, output: usage.outputTokens,
          cacheRead: 0, cacheWrite: 0, totalTokens: usage.totalTokens,
        };
        if (usageTag === 'proactivity:gate') this.#store?.workspace.recordProactiveUsage(entry);
        else this.#store?.workspace.recordCognitiveUsage(entry);
      } catch (error) {
        this.#logger?.warn('cognition.usage.failed', {
          errorName: error instanceof Error ? error.name : typeof error,
        });
      }
    }) ?? {
      completeJson: async () => { throw new UserError('后台整理模型不可用。', 503); },
    };
    this.#cognition = createCognitionModule({
      store: this.#store,
      clock: { now: () => new Date() },
      power: this.#powerAdapter,
      model: backgroundInference,
      settings: () => this.#cognitionSettings,
    });
    this.#proactivity = createProactivityModule({
      store: this.#store,
      clock: { now: () => new Date() },
      power: this.#powerAdapter,
      model: backgroundInference,
      settings: () => this.#proactivitySettings,
    });
    const desktop = this.#os.desktop ?? (this.#helper ? new MacosHelperDesktopOsPort(this.#helper) : null);
    this.#desktopPort = desktop;
    const screenPreferences = new ScreenPreferences(dataDirectory);
    const screen = new ScreenCapability({
      port: os.screen,
      desktop,
      preferences: screenPreferences,
      createThumbnail: async (bytes, mimeType) => os.screen.createThumbnail?.(bytes, mimeType) ?? null,
    });
    this.#screen = screen;
    const localPreferences = new LocalCapabilitiesPreferences(dataDirectory);
    // Secrets come from host safe storage; a corrupt config is preserved and surfaced, never reset.
    const mcpStore = new McpConfigStore(dataDirectory, os.safeStorage);
    await mcpStore.load().catch(error => {
      this.#logger?.warn('mcp.store.load.failed', {
        errorName: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message : String(error),
      });
    });
    const mcpPool = new McpPool({
      clock: { now: () => Date.now() },
      logger: { warn: (event, detail) => this.#logger?.warn(event, detail) },
    });
    mcpPool.startIdleReaper();
    this.#mcpStore = mcpStore;
    this.#mcpPool = mcpPool;
    this.#local = new LocalFileCapability({
      dataDirectory,
      guard: new PathBoundaryGuard({ dataDirectory }),
      preferences: localPreferences,
      trashItem: path => os.trashItem(path),
    });
    this.#command = new CommandCapability({
      dataDirectory,
      guard: this.#local.guard,
      preferences: localPreferences,
      boundaries: this.#local,
      // The real macOS port: unavailable on other platforms, never silently unsandboxed.
      sandbox: new SeatbeltSandbox(),
    });
    this.#skills = new SkillRegistry({ dataDirectory, preferences: localPreferences });
    // Best-effort first scan: a corrupt config or unreadable directory must not block startup.
    await this.#skills.refresh();
    const codexPort = this.#options.createCodexPort?.() ?? createCodexPort(this.#local);
    this.#externalAgents = new ExternalAgents(dataDirectory, codexPort);
    this.externalSessions = new CodexCoordinator(codexPort, this.#externalAgents, this.#store.externalSessions,
      () => this.syncWorkspace(true));
    this.#lead = new Workbench({
      external: codexPort.connect ? { sessions: this.externalSessions, settings: this.#externalAgents } : undefined,
      routeDeveloper: request => this.#externalAgents.route(request),
      store: this.#store,
      agent: runtime,
      directory: dataDirectory,
      settings: () => runtime.snapshot().settings,
      screen,
      mcp: { store: mcpStore, pool: mcpPool },
      local: this.#local,
      command: this.#command ?? undefined,
      skills: this.#skills,
      ...(desktop ? {
        desktop: {
          port: desktop,
          preferences: screenPreferences,
          onChange: holder => this.updateDesktopControl(holder && {
            taskId: holder.taskId, targetApp: holder.targetApp, actionSummary: holder.actionSummary,
          }),
        },
      } : {}),
      supportsImage: model => runtime.snapshot().catalog.some(provider =>
        provider.id === model.provider
        && provider.models.some(item => item.id === model.model && item.supportsImage)),
      cognition: this.#cognition ?? undefined,
      proactivity: this.#proactivity ?? undefined,
      onUserSend: () => this.#cognitionScheduler?.notifyUserActive(),
      onChange: urgent => this.syncWorkspace(urgent),
      onRunCompleted: event => {
        this.#voiceCoordinator?.handleCompletedTurn({
          scope: 'task', taskId: event.taskId, runId: event.runId, text: event.text,
        });
      },
      onRunSettled: event => {
        this.#voiceCoordinator?.forgetRun(event.runId);
        this.#proactivityScheduler?.notifyTaskSettled(event.taskId, event.runId, event.sessionId);
      },
      onProactivityChanged: () => this.#broadcastProactivityChanged(),
      browser: directory => {
        if (!this.#browserBridge) throw new UserError('浏览器桥接服务不可用。', 503);
        return new BrowserPeerSession(this.#browserBridge, directory);
      },
      activeForegroundTab: () => this.#browserBridge?.getActiveForegroundTab() ?? null,
    });
    await this.#lead.recover();
    if (this.#cognition && this.#powerAdapter) {
      this.#cognitionScheduler = new CognitionIdleScheduler({
        cognition: this.#cognition,
        settings: () => this.#cognitionSettings,
        power: this.#powerAdapter,
        hasActiveRun: () => this.#lead?.hasRunningRun() ?? false,
        onError: error => this.#logger?.warn('cognition.dream.failed', {
          errorName: error instanceof Error ? error.name : typeof error,
        }),
        // Piggybacked candidates only reach the gates after a successful commit; no extra model call.
      });
      this.#cognitionScheduler.start();
      this.#cognitionInterruptOff = this.#powerAdapter.onInterrupt(reason => {
        // Stage A semantics stay intact: `unlock` and `user_active` both interrupt an idle dream.
        if (reason === 'suspend') this.#cognitionScheduler?.notifySuspend();
        else this.#cognitionScheduler?.notifyUserActive();
      });
    }
    if (this.#proactivity && this.#powerAdapter && this.#store) {
      const proactivityStore = this.#store;
      const readTaskOutcome = this.#lead.readTaskOutcome.bind(this.#lead);
      const proactivityPreferences = this.#proactivityPreferences;
      const guard = this.#local?.guard ?? new PathBoundaryGuard({ dataDirectory });
      const mcpSource = new McpProactiveSourceAdapter({
        store: {
          runtimeServers: () => mcpStore.runtimeServers(),
          markRetrust: serverId => mcpStore.markRetrust(serverId),
        },
        pool: mcpPool,
        meta: proactivityStore.cognition,
        settings: () => this.#proactivitySettings,
        // Rug Pull: durable pause first, then the settings broadcast reaches the workbench panel.
        pauseSource: async sourceId => {
          if (!proactivityPreferences) return;
          const current = this.#proactivitySettings;
          const next = await proactivityPreferences.set({
            mcpSources: current.mcpSources.map(item => item.id === sourceId
              ? { ...item, enabled: false } : item),
          });
          this.#proactivitySettings = next;
          this.#broadcastProactivityChanged();
        },
        logger: { warn: (event, detail) => this.#logger?.warn(event, detail) },
      });
      this.#proactivityScheduler = new ProactivityScheduler({
        proactivity: this.#proactivity,
        store: proactivityStore,
        power: this.#powerAdapter,
        settings: () => this.#proactivitySettings,
        clock: { now: () => new Date() },
        ...(this.#options.proactivityIntervalMs !== undefined
          ? { intervalMs: this.#options.proactivityIntervalMs } : {}),
        externalSource: mcpSource,
        readEvidence: (commitment, signal) => collectCommitmentEvidence(commitment, signal, {
          store: proactivityStore, guard, readOutcome: readTaskOutcome,
          assertReadablePath: ({ taskId, path }) => {
            const local = this.#local;
            if (!local) throw new UserError('本地文件能力暂不可用。', 503);
            return local.assertRevealable({ ...(taskId ? { taskId } : {}), path });
          },
          readMcpSource: (sourceId, evidenceSignal) => mcpSource.readSnapshot(sourceId, evidenceSignal),
        }),
        readTaskOutcome,
        isTaskEligible: taskId => {
          try { return !proactivityStore.workspace.task(taskId).home; } catch { return false; }
        },
        onEvaluated: () => {
          // Gate-produced offers (CommitmentDue/ExternalFacts) complete after the workspace sync
          // that triggered them; refresh the island projection alongside the control snapshot.
          this.#broadcastProactivityChanged();
          this.observeWorkspace();
        },
        onError: error => this.#logger?.warn('proactivity.scheduler.failed', {
          errorName: error instanceof Error ? error.name : typeof error,
        }),
      });
      this.#proactivityScheduler.start();
      this.#proactivityInterruptOff = this.#powerAdapter.onInterrupt(reason => {
        if (reason === 'suspend') this.#proactivityScheduler?.notifySuspend();
        else if (reason === 'unlock') {
          void this.#proactivityScheduler?.notifyUnlock().catch(error => {
            this.#logger?.warn('proactivity.sweep.failed', {
              errorName: error instanceof Error ? error.name : typeof error,
            });
          });
        }
      });
    }
    // Partial desktop ports in tests/older helpers may omit the takeover feed.
    this.#desktopTakeoverOff = desktop?.onUserTakeover?.(() => {
      void this.emergencyStopDesktopControl('user_takeover');
    }) ?? null;
    this.#autoContext = createAutoContextSubmitter({
      coordinator: new AutoContextCoordinator({
        preferences: screen.preferences,
        desktop,
        selfPid: process.pid,
        captureFrame: ({ excludePid }) => screen.captureSingleFrame({ excludePid }),
      }),
      stageFrame: image => screen.stageEphemeralAutoFrame(image),
    });
    this.#home = new HomeCoordinator({
      lead: this.#lead,
      autoContext: this.#autoContext,
      legacyHomeTaskId: () => this.#companion?.getState().homeTaskId ?? null,
      onMigrated: taskId => { void this.#companion?.setPreferences({ homeTaskId: taskId }).catch(() => {}); },
    });
    try { this.#home.ensureMigrated(); } catch (error) {
      // No default model yet: Home is created lazily on the first visit or voice turn.
      this.#logger?.warn('home.migrate.deferred', {
        errorName: error instanceof Error ? error.name : typeof error,
      });
    }
    this.#voiceCoordinator = new VoiceCoordinator({
      voice: () => this.#voice,
      home: this.#home,
      lead: this.#lead,
      wake: () => this.#wakeForVoice(),
      draft: (draft, origin) => this.#deliverVoiceDraft(draft, origin),
      submitted: event => this.#dispatchVoiceSubmitted(event),
      canAutoSend: () => runtime.snapshot().available,
      autoContext: this.#autoContext ?? undefined,
      resolveBrowserTarget: target => resolveBrowserTargetContext(this.#browserBridge?.getTree(), target),
    });
    this.#delivery.reset(this.#lead.workspace().tasks);
    await this.#initVoice(dataDirectory, logDirectory);
    this.observeWorkspace();
    this.#logger.info('workspace.recovered');
    const resourceRoot = app.isPackaged && typeof process.resourcesPath === 'string' && process.resourcesPath
      ? process.resourcesPath
      : app.getAppPath();
    const extensionPath = join(resourceRoot, 'extensions', 'chromium');
    this.#browserBridge = new BrowserBridgeServer({
      directory: dataDirectory,
      extensionPath,
      port: parseBridgePort(this.#env.WICK_BRIDGE_PORT),
    });
    try {
      const bridgePort = await this.#browserBridge.start();
      this.#logger.info('browser_bridge.started', { port: bridgePort });
    } catch (error) {
      this.#logger.warn('browser_bridge.start.failed', {
        errorName: error instanceof Error ? error.name : typeof error,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    this.#browserBridge.onChange(() => { if (!this.#closing && !this.#closed) this.#companion?.broadcastSync('browser'); });
    this.#ready = true;
    void this.externalSessions.recover().catch(() => { /* Disabled or unavailable: keep the last confirmed facts. */ });
    await this.registerHandlers();
    await this.#shell.openCompanionWindow();
    await this.#shell.openMainWindowInstance();
    this.#shell.setupTray();
    this.#displayChangeListener = () => {
      this.#companion?.handleDisplayChange(this.#os.display.getAllDisplays());
      this.#syncCursorTimer();
      this.#syncDragZones();
      this.#syncOutsideClickGuard();
    };
    os.display.on('display-metrics-changed', this.#displayChangeListener);
    os.display.on('display-added', this.#displayChangeListener);
    os.display.on('display-removed', this.#displayChangeListener);
    this.#syncCursorTimer();
    this.#listenApp('did-resign-active', () => {
      const window = this.#windows.companion;
      if (!this.#closed && window && !window.isDestroyed() && !window.webContents.isDevToolsFocused()) {
        this.#companion?.handleCompanionBlur();
      }
    });
    // Restore the UI from cache first, then check configured providers in the background.
    void runtime.refresh({ force: false });
    this.#listenApp('activate', () => {
      if (this.#closed) return;
      if (this.#windows.main && !this.#windows.main.isDestroyed()) this.#companion?.openMainWindow();
      else this.#companion?.openMainWindow({ view: 'workbench' });
    });
    // macOS 隐藏应用时不要再把伴侣窗 showInactive 回来，否则会让 Cmd+H 失效。
    this.#listenApp('hide', () => { this.#appHidden = true; this.#companion?.setAppHidden(true); });
    this.#listenApp('show', () => { this.#appHidden = false; this.#companion?.setAppHidden(false); });
    this.#listenApp('window-all-closed', () => { if (os.platform !== 'darwin') app.quit(); });
    this.#beforeQuitListener = (event: unknown) => {
      if (this.#closed) return;
      (event as { preventDefault?: () => void }).preventDefault?.();
      void this.shutdown().then(() => {
        // Let the native quit request unwind before reissuing it after a fast shutdown.
        setImmediate(() => app.quit());
      }, error => {
        os.dialog.showErrorBox('Wick 退出尚未确认', error instanceof Error ? error.message : '退出失败，请重试。');
      });
    };
    app.on('before-quit', this.#beforeQuitListener);
  }

  /** Startup failure path: log, surface to the OS and release the bridge before quitting. */
  async startFailure(error: unknown) {
    this.#logger?.error('app.start.failed', { errorName: error instanceof Error ? error.name : typeof error });
    this.#os.dialog.showErrorBox('Wick 启动失败', error instanceof Error ? error.message : '无法启动本地应用。');
    await this.#closeResources(true);
    this.#os.app.quit();
  }

  /** Releases every host-owned resource; native quit is requested only by before-quit. */
  shutdown(): Promise<void> {
    if (!this.#closing) {
      if (this.#workspaceSyncTimer) clearTimeout(this.#workspaceSyncTimer);
      this.#workspaceSyncTimer = null;
      this.#closing = this.#closeResources().catch(error => {
        this.#closing = null;
        this.#ready = true;
        this.#logger?.error('app.shutdown.failed', { errorName: error instanceof Error ? error.name : typeof error });
        throw error;
      });
    }
    return this.#closing;
  }

  async #closeResources(bestEffort = false): Promise<void> {
    const { app, ...os } = this.#os;
    this.#logger?.info('app.shutdown.start');
    this.#ready = false;
    const attempt = async (resource: string, operation: () => Promise<void> | void) => {
      try {
        await operation();
      } catch (error) {
        if (!bestEffort) throw error;
        this.#logger?.warn('app.shutdown.resource.failed', {
          resource,
          errorName: error instanceof Error ? error.name : typeof error,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    };
    // Phase 1 — retryable teardown. Everything here may fail transiently, so nothing irreversible
    // (voice/helper/tray/hotkeys/listeners) is released until all of it has succeeded.
    // Stop proactivity first: in-flight gate inference aborts immediately and workbench shutdown
    // cancellations cannot enqueue TaskSettled offers while resources are being released.
    await attempt('proactivity_scheduler', async () => {
      this.#proactivityInterruptOff?.();
      this.#proactivityInterruptOff = null;
      await this.#proactivityScheduler?.stop();
      this.#proactivityScheduler = null;
    });
    // The shared pool owns real child processes and sockets: release them before the workbench.
    await attempt('mcp_pool', async () => {
      this.#mcpPool?.stopIdleReaper();
      await this.#mcpPool?.closeAll();
    });
    await attempt('codex', () => this.externalSessions?.disconnect());
    await attempt('workbench', () => this.#lead?.shutdown());
    await attempt('cognition_scheduler', async () => {
      this.#cognitionInterruptOff?.();
      this.#cognitionInterruptOff = null;
      await this.#cognitionScheduler?.stop();
      this.#cognitionScheduler = null;
      this.#powerAdapter?.dispose();
      this.#powerAdapter = null;
    });
    await attempt('agent_runtime', () => this.#agentRuntime?.shutdown());
    await attempt('browser_bridge', () => this.#browserBridge?.close());
    await attempt('store', () => this.#store?.close());

    // Phase 2 — irreversible disposal; the host cannot serve IPC afterwards.
    // The helper must go down before voice teardown: its pending requests would otherwise
    // wait out the handshake timeout and keep restarting the helper mid-rollback.
    const helper = this.#helper;
    this.#helper = null;
    this.#desktopTakeoverOff?.();
    this.#desktopTakeoverOff = null;
    await helper?.shutdown().catch(error => {
      this.#logger?.warn('macos_helper.shutdown.failed', {
        errorName: error instanceof Error ? error.name : typeof error,
      });
    });
    await attempt('voice', async () => {
      this.#voiceHotkeyApplied = null;
      if (this.#voiceWakeTimer) clearTimeout(this.#voiceWakeTimer);
      this.#voiceWakeTimer = null;
      this.#outsideClickGuardKey = null;
      for (const unsubscribe of this.#voiceUnsubscribers) unsubscribe();
      this.#voiceUnsubscribers = [];
      this.#voiceCoordinator?.dispose();
      const voice = this.#voice;
      this.#voice = null;
      await voice?.shutdown().catch(error => {
        this.#logger?.warn('voice.shutdown.failed', {
          errorName: error instanceof Error ? error.name : typeof error,
        });
      });
      const models = this.#voiceModels;
      this.#voiceModels = null;
      // 下载中的模型包也要随宿主退出收干净，否则下次启动会看到半成品目录。
      await models?.shutdown().catch(error => {
        this.#logger?.warn('voice.models.shutdown.failed', {
          errorName: error instanceof Error ? error.name : typeof error,
        });
      });
    });
    this.#clearCursorTimer();
    if (this.#displayChangeListener) {
      os.display.removeListener('display-metrics-changed', this.#displayChangeListener);
      os.display.removeListener('display-added', this.#displayChangeListener);
      os.display.removeListener('display-removed', this.#displayChangeListener);
      this.#displayChangeListener = null;
    }
    for (const { event, listener } of this.#appListeners) app.removeListener(event, listener);
    this.#appListeners = [];
    await attempt('companion', () => this.#companion?.dispose());
    this.#arbiter.dispose();
    this.#shell.dispose();
    for (const channel of this.#handlers) os.ipcMain.removeHandler(channel);
    this.#handlers.clear();
    this.#logger?.info('app.shutdown.end');
    await attempt('logger', () => this.#logger?.flush());
    if (this.#beforeQuitListener) {
      app.removeListener('before-quit', this.#beforeQuitListener);
      this.#beforeQuitListener = null;
    }
    this.#closed = true;
  }

  #clearCursorTimer(): void {
    if (!this.#cursorTimer) return;
    clearInterval(this.#cursorTimer);
    this.#cursorTimer = null;
  }

  #syncCursorTimer(): void {
    if (this.#os.display.getAllDisplays().length < 2) {
      this.#clearCursorTimer();
      return;
    }
    if (this.#cursorTimer) return;
    this.#cursorTimer = setInterval(() => { this.#companion?.followCursor(); }, 300);
    this.#cursorTimer.unref?.();
  }

  #syncDragZones(): void {
    if (!this.#helper || !this.#companion) return;
    void this.#helper.setDragZones(this.#companion.getDragWakeZones()).catch(() => {});
  }

  // ---- Voice -----------------------------------------------

  async #initVoice(dataDirectory: string, logDirectory: string): Promise<void> {
    const voicePreferences = new VoicePreferences(dataDirectory);
    const voiceModels = new VoiceModelManager({
      userDataDir: this.#os.app.getPath('userData'),
      fetchFn: this.#os.fetchFn ?? ((url, init) => fetch(url, init)),
    });
    const voiceWorker = new VoiceWorkerClient({
      forkWorker: () => this.#os.forkUtilityProcess({
        entry: 'voice-worker.mjs',
        args: [],
        env: { ...this.#env, WICK_LOG_FILE: join(logDirectory, 'voice-worker.log') } as Record<string, string>,
        serviceName: 'Wick Voice Worker',
      }),
    });
    const voice = new VoiceService({
      audioPort: this.#createVoiceAudioPort(),
      inferencePort: voiceWorker,
      preferences: voicePreferences,
      models: voiceModels,
      nativeSpeechRequiresPackagedApp: this.#os.platform === 'darwin'
        && !this.#os.app.isPackaged
        && this.#env.WICK_VOICE_SMOKE_MOCK !== '1',
      onTranscriptReady: delivery => { void this.#voiceCoordinator?.handleTranscript(delivery); },
      onStateChanged: snapshot => this.#broadcastVoiceState(snapshot),
    });
    this.#voice = voice;
    this.#voiceModels = voiceModels;
    // Load only the persisted preset before exposing the first interactive window. The remaining
    // permission/model probing stays in the background, so startup remains responsive.
    await voice.loadPreferences().catch(error => {
      this.#logger?.warn('voice.load.failed', { errorName: error instanceof Error ? error.name : typeof error });
    });
    void voice.load().catch(error => {
      this.#logger?.warn('voice.load.failed', { errorName: error instanceof Error ? error.name : typeof error });
    });
    const helper = this.#helper;
    if (helper) {
      this.#voiceUnsubscribers.push(
        helper.onVoiceHotkey(action => {
          if (action === 'ptt_prepare') {
            this.#wakeForVoice();
            return;
          }
          if (action === 'ptt_start' || action === 'hands_free_toggle') {
            this.#voiceCoordinator?.prepareHotkeyCapture();
            this.#wakeForVoice();
          }
          if (action === 'cancel') this.#companion?.setVoiceListeningActive(false);
          voice.handleVoiceHotkey(action);
        }),
        helper.onAudioChunk(chunk => {
          void voice.handleAudioChunk({
            pcm16: chunk.pcm16, sampleRate: chunk.sampleRate, rmsLevel: chunk.rmsLevel,
          }).catch(() => {});
        }),
        helper.onAudioLevel(level => { voice.handleAudioLevel(level); }),
        helper.onNativeSttPartial(text => { voice.handleNativeSttPartial(text); }),
        helper.onNativeSttFinal(text => { void voice.handleNativeSttFinal(text).catch(() => {}); }),
        helper.onNativeSttError(error => { voice.handleNativeSttError(error); }),
        helper.onPlaybackEnded(reason => { voice.handlePlaybackEnded(reason); }),
        helper.onOutsideClick(() => {
          this.#dismissVoiceOnBlur();
        }),
      );
    }
    this.#syncVoiceHotkey();
  }

  #createVoiceAudioPort(): VoiceAudioPort {
    if (this.#env.WICK_VOICE_SMOKE_MOCK === '1' && this.#env.WICK_USER_DATA_DIR) {
      return this.#createSmokeVoiceAudioPort();
    }
    const helper = this.#helper;
    if (!helper) throw new UserError('语音输入组件尚未就绪。', 503);
    return helper.createVoiceAudioPort({
      requestMicrophonePermission: () => this.#os.voicePermission?.requestMicrophonePermission() ?? Promise.resolve('unknown'),
      openPermissionSettings: kind => this.#os.voicePermission?.openPermissionSettings(kind) ?? Promise.resolve(),
    });
  }

  /** Deterministic in-memory capture used only by the isolated UI smoke run (no TCC prompts). */
  #createSmokeVoiceAudioPort(): VoiceAudioPort {
    const voice = () => this.#voice;
    let fakeAudio: ReturnType<typeof setInterval> | null = null;
    const stopFake = () => { if (fakeAudio) clearInterval(fakeAudio); fakeAudio = null; };
    return {
      isAvailable: () => true,
      getPermissions: async () => ({ microphone: 'granted', speechRecognition: 'granted' }),
      requestMicrophonePermission: async () => 'granted' as const,
      openPermissionSettings: async () => {},
      startCapture: async () => {
        stopFake();
        let tick = 0;
        fakeAudio = setInterval(() => {
          tick += 1;
          voice()?.handleAudioLevel(0.42);
          voice()?.handleNativeSttPartial('你好，Wick，这是语音输入的冒烟测试。');
          if (tick > 3) voice()?.handleNativeSttFinal('你好，Wick，这是语音输入的冒烟测试。');
        }, 400);
        fakeAudio.unref?.();
      },
      stopCapture: async () => {
        stopFake();
        voice()?.handleNativeSttFinal('你好，Wick，这是语音输入的冒烟测试。');
      },
      cancelCapture: async () => { stopFake(); },
      speakNative: async () => {},
      playPcm: async () => {},
      stopPlayback: async () => {},
    };
  }

  #voicePort(): VoiceIpcPort {
    const voice = this.#voice;
    if (!voice) throw new UserError('语音服务尚未就绪。', 503);
    const snapshot = () => voice.getState();
    return {
      getState: async () => {
        await voice.getPermissions().catch(() => {});
        return snapshot();
      },
      setSettings: async (settings: Parameters<VoiceService['setSettings']>[0]) => {
        await voice.setSettings(settings);
        return snapshot();
      },
      startCapture: async (input: StartVoiceCaptureRequest, meta: IpcInvokeMeta) => {
        if (this.#helper && this.#helper.getStatus() !== 'ready') {
          await this.#helper.recover().catch(() => {});
        }
        const coordinator = this.#voiceCoordinator;
        if (!coordinator) throw new UserError('语音服务尚未就绪。', 503);
        // Keep the lightweight ids through draft/retry contracts; resolution happens only at send time.
        return coordinator.startCapture({
          ...input,
          source: meta.senderIsMain ? 'workbench' : 'companion',
        }, meta);
      },
      stopCapture: async () => { await voice.stopCapture(); return snapshot(); },
      cancelCapture: async () => {
        this.#voiceCoordinator?.clearPendingContext();
        await voice.cancelCapture();
        return snapshot();
      },
      stopPlayback: async () => { await voice.stopPlayback(); return snapshot(); },
      downloadModel: async (modelId: Parameters<VoiceService['downloadModel']>[0]) => {
        await voice.downloadModel(modelId);
        return snapshot();
      },
      cancelModelDownload: async (modelId: Parameters<VoiceService['cancelModelDownload']>[0]) => {
        await voice.cancelModelDownload(modelId);
        return snapshot();
      },
      deleteModel: async (modelId: Parameters<VoiceService['deleteModel']>[0]) => {
        await voice.deleteModel(modelId);
        return snapshot();
      },
      requestPermission: async () => { await voice.requestPermission(); return snapshot(); },
      openPermissionSettings: async (kind: Parameters<VoiceService['openPermissionSettings']>[0]) => {
        await voice.openPermissionSettings(kind);
        return snapshot();
      },
      interruptPlayback: () => voice.stopPlayback(),
    };
  }

   #wakeForVoice(): void {
    this.#companion?.setVoiceListeningActive(true);
    if (this.#voiceWakeTimer) clearTimeout(this.#voiceWakeTimer);
    this.#voiceWakeTimer = setTimeout(() => {
      this.#voiceWakeTimer = null;
      if (this.#voice?.getState().phase === 'idle') this.#companion?.setVoiceListeningActive(false);
    }, 700);
  }

  #handleVoiceHotkey(): void {
    if (this.#closed || this.#closing) return;
    const voice = this.#voice;
    if (!voice) return;
    const phase = voice.getState().phase;
    const capturing = phase === 'starting' || phase === 'listening' || phase === 'transcribing';
    if (capturing) void voice.stopCapture();
    else {
      this.#voiceCoordinator?.prepareHotkeyCapture();
      // startCapture publishes `starting` synchronously before its first await.
      // Publish that phase before waking the island so the first frame is complete.
      void voice.startCapture({ target: { kind: 'home' }, triggerMode: 'hands_free' });
      this.#wakeForVoice();
    }
  }

  #syncVoiceHotkey(): void {
    const voice = this.#voice;
    if (!voice) return;
    const settings = voice.getState().settings;
    const key = settings.voiceHotkey;
    const applied = JSON.stringify({ key, recorded: settings.recordedVoiceHotkey ?? null });
    if (this.#voiceHotkeyApplied === applied) return;
    this.#voiceHotkeyApplied = applied;
    void this.#arbiter.setVoiceHotkey(key, () => this.#handleVoiceHotkey(), settings.recordedVoiceHotkey).catch(() => { this.#voiceHotkeyApplied = null; });
  }

  #broadcastProactivityChanged(state?: ProactivityActiveState): void {
    const snapshot = state ?? this.#proactivity?.listActiveState();
    if (!snapshot) return;
    for (const window of [this.#windows.companion, this.#windows.main]) {
      if (window && !window.isDestroyed()) window.webContents.send(IPC_EVENTS.proactivityChanged, snapshot);
    }
  }

  /** Composite delivery+offer convergence for a viewed/acked task set. */
  #convergeOffersForTasks(taskIds: Iterable<string>): void {
    const ids = [...taskIds].filter(Boolean);
    if (!ids.length || !this.#store) return;
    withdrawTaskOffers({ store: this.#store, taskIds: ids, now: new Date().toISOString() });
    const state = this.#proactivity?.listActiveState();
    if (state) this.#broadcastProactivityChanged(state);
    else this.#broadcastProactivityChanged();
    this.observeWorkspace();
  }

  #broadcastVoiceState(snapshot: VoiceStateSnapshot): void {
    // 语音错误短时在灵动岛展示引导，ESC 也必须能立即清掉错误态。
    const captureActive = snapshot.phase === 'starting'
      || snapshot.phase === 'listening'
      || snapshot.phase === 'transcribing';
    const replyActive = snapshot.phase === 'replying' || snapshot.phase === 'speaking';
    const errorActive = snapshot.phase === 'error' && Boolean(snapshot.error);
    const islandActive = captureActive || replyActive || errorActive;
    this.#companion?.setVoiceListeningActive(islandActive && snapshot.target?.kind !== 'codex_answer');
    this.#syncOutsideClickGuard(snapshot);
    this.#syncVoiceEscapeShortcut(captureActive, replyActive, errorActive);
    for (const window of [this.#windows.companion, this.#windows.main]) {
      if (window && !window.isDestroyed()) window.webContents.send(IPC_EVENTS.voiceState, snapshot);
    }
    this.#syncVoiceHotkey();
  }

  #dismissVoiceError(): boolean {
    const voice = this.#voice;
    if (!voice || !voice.dismissError()) return false;
    this.#voiceCoordinator?.clearPendingContext();
    return true;
  }

  #cancelVoiceInteraction(): void {
    const voice = this.#voice;
    if (!voice) return;
    const phase = voice.getState().phase;
    if (phase === 'error') {
      this.#dismissVoiceError();
      return;
    }
    if (phase === 'starting' || phase === 'listening' || phase === 'transcribing'
      || phase === 'replying' || phase === 'speaking') {
      void voice.cancelCapture();
    }
  }

  #dismissVoiceOnBlur(): void {
    const voice = this.#voice;
    if (!voice) return;
    const phase = voice.getState().phase;
    if (phase === 'error') {
      this.#dismissVoiceError();
      return;
    }
    if (phase === 'starting' || phase === 'listening' || phase === 'transcribing') {
      void voice.cancelCapture();
    }
  }

  #syncOutsideClickGuard(snapshot = this.#voice?.getState()): void {
    const helper = this.#helper;
    if (!helper || helper.getStatus() !== 'ready') {
      this.#outsideClickGuardKey = null;
      return;
    }
    const state = this.#companion?.getState();
    const captureActive = snapshot?.phase === 'starting'
      || snapshot?.phase === 'listening'
      || snapshot?.phase === 'transcribing';
    const shouldArm = Boolean(
      !this.#closed
      && !this.#closing
      && (captureActive || (snapshot?.phase === 'error' && snapshot.error))
      && state?.surface === 'voice_listening',
    );
    if (!shouldArm) {
      if (this.#outsideClickGuardKey !== null) {
        this.#outsideClickGuardKey = null;
        void helper.setOutsideClickGuard({ active: false }).catch(() => {});
      }
      return;
    }
    const excludeRect = computeVoiceErrorHitRect(state!.bounds, state!.displayGeometry);
    const key = `${excludeRect.x},${excludeRect.y},${excludeRect.width},${excludeRect.height}`;
    if (this.#outsideClickGuardKey === key) return;
    this.#outsideClickGuardKey = key;
    void helper.setOutsideClickGuard({ active: true, excludeRect }).catch(() => {
      if (this.#outsideClickGuardKey === key) this.#outsideClickGuardKey = null;
    });
  }

  #syncVoiceEscapeShortcut(captureActive: boolean, replyActive: boolean, errorActive: boolean): void {
    this.#arbiter.setEscapeLayer('voice_capture', captureActive || replyActive || errorActive, () => {
      this.#cancelVoiceInteraction();
    });
  }

  #deliverVoiceDraft(draft: VoiceTranscriptDraftEvent, origin: VoiceOrigin): void {
    const needsModelSetup = draft.reason === 'send_failed' && /尚未配置可用模型/.test(draft.error ?? '');
    if (origin.window === 'companion' && draft.target.kind !== 'codex_answer' && !needsModelSetup) {
      this.#companion?.handleSurface({ action: 'open_drawer', tab: 'chat', focus: true });
    }
    const owner = origin.window === 'companion' ? this.#windows.companion : this.#windows.main;
    if (owner && !owner.isDestroyed()) owner.webContents.send(IPC_EVENTS.voiceTranscriptDraft, draft);
  }

  #dispatchVoiceSubmitted(event: { scope: string; taskId: string; runId: string; imageIds: string[] }): void {
    if (!event.imageIds.length) return;
    const main = event.scope === 'permanent' || event.scope === 'draft' || event.scope.startsWith('task:');
    const owner = main ? this.#windows.main : this.#windows.companion;
    if (!owner || owner.isDestroyed()) return;
    owner.webContents.send(IPC_EVENTS.companionEvent, {
      kind: 'voice-submitted',
      scope: event.scope,
      taskId: event.taskId,
      runId: event.runId,
      imageIds: event.imageIds,
    });
  }

  async restartBrowserBridge(): Promise<BrowserBridgeInfo> {
    const bridge = this.#browserBridge;
    if (!bridge) throw new UserError('浏览器桥接尚未就绪。', 503);
    await bridge.close().catch(() => {});
    await bridge.start();
    return bridge.getBridgeInfo();
  }

  #arrival = 0;
  #arrivals = new Map<string, number>();

  observeWorkspace() {
    if (!this.#lead || !this.#companion) return;
    const snapshot = this.#lead.workspace();
    const tasks = snapshot.tasks;
    const homeTaskId = snapshot.home?.id ?? this.#lead.getHome()?.home.id ?? this.#companion.getState().homeTaskId;
    this.#companion.pruneUnreadTasks(new Set(tasks.filter(task => !task.archivedAt).map(task => task.id)));
    // Per-item read: a visible workbench only consumes the task it is actually focused on.
    const { unreadIds } = this.#delivery.observe(tasks as IslandTaskSnapshot[], {
      homeTaskId,
      workbenchFocused: this.#companion.isMainFocused(),
      focusedTaskId: this.#companion.getFocusedTaskId(),
    });
    if (unreadIds.length) this.#companion.markTasksUnread(unreadIds);
    // Merge live monotonic FIFO interventions (covering Home and all background Tasks) with any
    // pre-restart persisted Plan/Input/review entries that have no live waiter.
    const persistedCandidates = [...tasks, ...(snapshot.home ? [snapshot.home] : [])];
    // Assign both producers one host sequence, retaining live keys across refreshes.
    const arrivals = new Map<string, number>();
    const liveInterventions = [...this.#lead.liveInterventions(), ...this.externalSessions.pending()].map(item => {
      const arrivalSeq = this.#arrivals.get(item.interventionKey) ?? ++this.#arrival;
      arrivals.set(item.interventionKey, arrivalSeq);
      return { ...item, arrivalSeq };
    });
    this.#arrivals = arrivals;
    const pendingInterventions = mergeIslandPendingInterventions({
      tasks: persistedCandidates,
      liveInterventions,
    });
    // Single proactivity provider call site: live module state runs the deterministic sweep so a
    // settled run/commitment invalidates its offer before the next 30s scheduler tick. The store
    // read remains the fallback only for minimal runtimes that never construct the module.
    const activeOffers = islandActiveOffers({
      proactivity: this.#proactivity,
      store: this.#store,
      now: new Date().toISOString(),
    });
    this.#companion.setIslandContent({
      tasks: tasks as IslandTaskSnapshot[],
      externalReceipts: this.externalSessions.receipts(),
      externalDeliveries: this.externalSessions.deliveries(),
      pendingInterventions,
      activeOffers,
      dueCommitments: [],
    });
  }

  syncWorkspace(urgent: boolean) {
    if (!this.#ready || this.#closing || this.#closed) return;
    this.observeWorkspace();
    if (urgent) {
      if (this.#workspaceSyncTimer) clearTimeout(this.#workspaceSyncTimer);
      this.#workspaceSyncTimer = null;
      this.#workspaceSyncedAt = Date.now();
      this.#companion?.broadcastSync('workspace');
      return;
    }
    // Trailing throttle: a busy run cannot postpone the first sync forever.
    if (this.#workspaceSyncTimer) return;
    const wait = Math.max(0, WORKSPACE_SYNC_INTERVAL_MS - (Date.now() - this.#workspaceSyncedAt));
    this.#workspaceSyncTimer = setTimeout(() => {
      this.#workspaceSyncTimer = null;
      this.#workspaceSyncedAt = Date.now();
      if (!this.#closing && !this.#closed) this.#companion?.broadcastSync('workspace');
    }, wait);
  }

  // ---- IPC -----------------------------------------------------------------

  #mcpPort(): McpIpcPort | undefined {
    const store = this.#mcpStore;
    const pool = this.#mcpPool;
    if (!store || !pool) return undefined;
    return createMcpIpcPort({ store, pool });
  }

  async registerHandlers() {
    const { lead, companion, store, agentRuntime, browserBridge } = {
      lead: this.#lead!, companion: this.#companion!, store: this.#store!, agentRuntime: this.#agentRuntime!, browserBridge: this.#browserBridge!,
    };
    if (!lead || !companion || !agentRuntime || !store || !browserBridge) throw new Error('应用服务尚未创建。');
    const os = this.#os;
    registerIpcActions(
      (method, schema, operation) => this.register(method, schema, operation as (input: unknown) => unknown),
      {
        lead, companion, store, agentRuntime, browserBridge,
        onTaskViewed: taskId => this.#convergeOffersForTasks([taskId]),
        screen: this.#screen ?? undefined,
        local: this.#local ?? undefined,
        command: this.#command ?? undefined,
        skills: this.#skills ?? undefined,
        showOpenDialog: options => os.showOpenDialog(options),
        revealLocalPath: async input => {
          const local = this.#local;
          if (!local) throw new UserError('本地文件能力暂不可用。', 503);
          const canonical = await local.assertRevealable(input);
          if (input.mode === 'open') {
            const openPath = os.shell.openPath;
            if (typeof openPath !== 'function') {
              throw new UserError('系统快速预览暂不可用。', 503);
            }
            const failure = await openPath(canonical);
            if (failure) throw new UserError('无法预览该文件，请改用访达定位。', 503);
            return;
          }
          const showItemInFolder = os.shell.showItemInFolder;
          if (typeof showItemInFolder !== 'function') {
            throw new UserError('系统访达定位暂不可用。', 503);
          }
          showItemInFolder(canonical);
        },
        desktop: this.#desktopPort ?? undefined,
        stopDesktopControl: reason => this.emergencyStopDesktopControl(reason),
        autoContext: this.#autoContext ?? undefined,
        voice: this.#voicePort(),
        home: this.#home ?? undefined,
        cognition: this.#cognition && this.#cognitionPreferences && this.#cognitionScheduler ? {
          inspect: () => ({ snapshot: this.#cognition!.inspect(), settings: this.#cognitionSettings }),
          apply: command => this.#cognition!.applyUserAction(command),
          updateSettings: async patch => {
            const settings = await this.#cognitionPreferences!.set(patch);
            this.#cognitionSettings = settings;
            return settings;
          },
          triggerDream: () => this.#cognitionScheduler!.triggerManual(),
        } : undefined,
        externalAgents: this.#externalAgents,
        externalSessions: this.externalSessions,
        proactivity: this.#proactivity && this.#proactivityPreferences ? {
          state: () => this.#proactivity!.listActiveState(),
          updateSettings: async patch => {
            // Save-time trust gate: added/changed MCP bindings must be enabled + trusted + read-only.
            if (patch.mcpSources && this.#mcpStore) {
              validateProactiveSourceBindings({
                store: this.#mcpStore,
                current: this.#proactivitySettings.mcpSources,
                next: patch.mcpSources,
              });
            }
            const settings = await this.#proactivityPreferences!.set(patch);
            const wasEnabled = this.#proactivitySettings.enabled;
            this.#proactivitySettings = settings;
            if (wasEnabled && !settings.enabled) {
              // Global disable aborts in-flight gate work and drops queued evaluations without
              // touching pending Commitment rows; re-enabling resumes the normal sweep/tick loop.
              this.#proactivityScheduler?.notifySuspend();
            } else if (!wasEnabled && settings.enabled) {
              void this.#proactivityScheduler?.notifyUnlock().catch(error => {
                this.#logger?.warn('proactivity.sweep.failed', {
                  errorName: error instanceof Error ? error.name : typeof error,
                });
              });
            }
            this.#broadcastProactivityChanged();
            return settings;
          },
          cancelCommitment: commitmentId => {
            cancelProactivityCommitment({
              store: this.#store!, proactivity: this.#proactivity!, commitmentId,
            });
            const state = this.#proactivity!.listActiveState();
            this.#broadcastProactivityChanged(state);
            return state;
          },
          respondOffer: (offerId: string, action: OfferResponseAction) => {
            // Accept/refine/dismiss all persist through the module; the host routes the intent afterwards.
            const result = this.#proactivity!.respondToOffer(offerId, action);
            if (result.ok) {
              if (result.action === 'ignore') {
                // Ignore only quiets the Tier-1 popup; the offer stays active in the queue.
                this.#companion?.collapseOffer(result.offer.id);
              } else if ((result.action === 'accept' || result.action === 'dismissOnce'
                || result.action === 'muteCategory') && result.offer.taskId) {
                // Composite convergence: a decision on a task-bound offer also clears its delivery.
                this.#companion?.ackDelivery(result.offer.taskId);
              }
            }
            this.#broadcastProactivityChanged(result.state);
            if (result.ok) this.observeWorkspace();
            return result;
          },
          consumeOffer: offerId => {
            const current = this.#store!.proactivity.offer(offerId);
            if (!current) throw new UserError('找不到这条主动提醒。', 404);
            if (current.status === 'active') {
              this.#store!.proactivity.updateOfferStatus(offerId, 'accepted', new Date().toISOString());
            }
            const state = this.#proactivity!.listActiveState();
            this.#broadcastProactivityChanged(state);
            this.observeWorkspace();
            return state;
          },
          createMute: input => {
            this.#store!.proactivity.createMute({
              scopeKind: input.scopeKind,
              scopeKey: input.scopeKey,
              label: input.label,
              durationHours: input.durationHours ?? null,
            }, new Date());
            const state = this.#proactivity!.listActiveState();
            this.#broadcastProactivityChanged(state);
            return state;
          },
          revokeMute: muteId => {
            this.#store!.proactivity.revokeMute(muteId, new Date().toISOString());
            const state = this.#proactivity!.listActiveState();
            this.#broadcastProactivityChanged(state);
            return state;
          },
        } : undefined,
        mcp: this.#mcpPort(),
        openExternal: url => os.shell.openExternal(url),
        revealDirectory: async kind => {
          if (!this.#appDirectories) throw new UserError('应用目录尚未初始化。');
          const target = kind === 'logs' ? this.#appDirectories.logs
            : kind === 'skills' ? join(this.#appDirectories.data, 'skills')
              : this.#appDirectories.data;
          await mkdir(target, { recursive: true, mode: 0o700 });
          if (typeof os.shell.openPath === 'function') await os.shell.openPath(target);
          else os.shell.showItemInFolder?.(target);
        },
        revealBrowserExtension: async () => {
          os.shell.showItemInFolder?.(browserBridge.getBridgeInfo().extensionPath);
        },
        restartBrowserBridge: () => this.restartBrowserBridge(),
        reportRendererEvent: (event, errorName) => {
          this.#logger?.warn('renderer.event', { event, errorName });
        },
      },
    );
  }

  register(method: IpcMethod, schema: z.ZodType, operation: (input: never, meta: IpcInvokeMeta) => unknown | Promise<unknown>) {
    const channel = IPC_MANIFEST[method].channel;
    const os = this.#os;
    os.ipcMain.handle(channel, async (event, raw): Promise<BridgeResult<unknown>> => {
      const senderIsMain = event.sender === this.#windows.main?.webContents;
      const requestId = randomUUID();
      const startedAt = Date.now();
      const log = channel.endsWith(':get') || channel === IPC_MANIFEST.getAgentState.channel || channel === IPC_MANIFEST.getBrowserTree.channel
        ? this.#logger?.debug : this.#logger?.info;
      log?.('ipc.start', { channel, requestId });
      try {
        this.trusted(event);
        if (!this.#ready) throw new UserError(this.#closing || this.#closed ? 'Wick 正在退出。' : 'Wick 正在恢复，请稍候。', 503);
        const value = await operation(schema.parse(raw) as never, { senderIsMain });
        if (channel === IPC_MANIFEST.getCompanionState.channel && event.sender === this.#windows.main?.webContents as never) {
          this.#companion?.consumePendingNavigation();
        }
        if ('syncScope' in IPC_MANIFEST[method] && IPC_MANIFEST[method].syncScope === 'workspace') this.observeWorkspace();
        log?.('ipc.end', { channel, requestId, durationMs: Date.now() - startedAt, ok: true });
        return { ok: true, value };
      } catch (error) {
        const message = error instanceof z.ZodError ? formatZodError(error) : error instanceof Error ? error.message : '请求失败。';
        if (method === 'externalAgentsUpdateSettings' && error instanceof z.ZodError) {
          error = new UserError(message, 400);
        }
        const code = error instanceof UserError ? `WICK_${error.status}` : error instanceof z.ZodError ? 'INVALID_INPUT' : 'INTERNAL_ERROR';
        this.#logger?.warn('ipc.end', {
          channel, requestId, durationMs: Date.now() - startedAt, ok: false, code,
          errorName: error instanceof Error ? error.name : typeof error,
        });
        return { ok: false, error: { code, message } };
      }
    });
    this.#handlers.add(channel);
  }

  // ---- OS-bound helpers ----------------------------------------------------

  trusted(event: IpcMainInvokeEvent) {
    const windows = Object.values(this.#windows).filter((item): item is HostWindow => Boolean(item));
    const win = windows.find(item => !item.isDestroyed() && event.sender === item.webContents as never);
    const frame = event.senderFrame as unknown as HostWindow['webContents']['mainFrame'] | null;
    if (!win || !frame || frame !== win.webContents.mainFrame || !this.isAppUrl(frame.url)) {
      throw new UserError('拒绝来自未授权窗口或 frame 的请求。', 403);
    }
  }

  isAppUrl(value: string) {
    try {
      const url = new URL(value);
      if (url.username || url.password) return false;
      return this.#devRendererUrl
        ? url.origin === this.#devRendererUrl.origin
        : url.protocol === `${this.#scheme}:` && url.host === 'app';
    } catch { return false; }
  }

  // ---- Window and tray construction ---------------------------------------

  /** Single funnel for the desktop-control banner: island state and the emergency-stop accelerator move together. */
  updateDesktopControl(banner: Omit<DesktopControlBanner, 'stopShortcutLabel'> | null): void {
    // 注册急停键必须先于灵动岛挂载：审批可能在任何窗口就绪前到达。
    const stop = this.#arbiter.setDesktopControlActive(banner !== null, () => {
      // 先同步收起横幅再异步停 Run：键盘输入必须先看到急停生效。
      this.updateDesktopControl(null);
      void this.emergencyStopDesktopControl('hotkey');
    });
    this.#companion?.setDesktopControl(banner ? { ...banner, stopShortcutLabel: stop.label } : null);
  }

  async emergencyStopDesktopControl(reason: DesktopStopReason = 'user_request'): Promise<boolean> {
    const stopped = await this.#lead?.emergencyStopDesktopControl(reason).catch(error => {
      this.#logger?.warn('desktop.stop.failed', { errorName: error instanceof Error ? error.name : typeof error });
      return false;
    }) ?? false;
    // 没有活跃操控段时也要收起横幅，避免急停按钮看起来没反应。
    if (!stopped) this.updateDesktopControl(null);
    return stopped;
  }
}

export function createHostApp(os: HostOs, options: HostAppOptions = {}) {
  const app = new HostApp(os, options);
  return {
    app,
    start: () => app.start(),
    shutdown: () => app.shutdown(),
  };
}
