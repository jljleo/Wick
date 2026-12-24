import { materialSourceSchema, materialActionSchema } from './material-contract.ts';
import type { HostWindow } from './host-app.ts';
import type { MaterialWindows } from './material-windows.ts';
import { externalUpdateSchema } from '../codex/codex-contract.ts';
import type { ExternalAgents } from '../codex/codex-settings.ts';
import { z } from 'zod';
import { UserError, taskTitleSchema, userAnswerSchema } from '../storage/domain.ts';
import { piModelSelectionSchema, piSettingsSchema, type PiModelSelection } from '../pi/pi-contract.ts';
import {
  focusBrowserTabInputSchema,
  openBrowserTabInputSchema,
  respondBrowserPairingInputSchema,
  revokeBrowserPairingInputSchema,
  type BrowserBridgeInfo,
  type FocusBrowserTabInput,
} from '../browser/browser-bridge-contract.ts';
import type { BrowserBridgeServer } from '../browser/browser-bridge.ts';
import { resolveBrowserTargetContext } from '../browser/browser-capability.ts';
import type { WickApi, RendererDiagnosticEvent } from './contract.ts';
import { usageFilterSchema } from '../storage/workspace-contract.ts';
import type { AgentState, PiSettings } from '../pi/pi-contract.ts';
import type { ConnectionTestResult } from './contract.ts';
import type { Store } from '../storage/store.ts';
import type { BrowserTargetContext, Workbench } from '../core/workbench.ts';
import type { HomeCoordinatorPort } from './home-coordinator.ts';
import type { DualWindowController } from './window-topology.ts';
import { setCompanionHotkeyInputSchema,
  setCompanionDraftDirtyInputSchema, setAppPreferencesInputSchema,
  openMainWindowInputSchema, setCompanionStealthInputSchema, setCompanionMousePassthroughInputSchema,
  setCompanionHoverInputSchema, setCompanionSurfaceInputSchema,
  companionDeliveryAckInputSchema, setCompanionFocusTaskInputSchema, companionOfferCollapseInputSchema } from './window-topology.ts';
import { IPC_MANIFEST } from './ipc-manifest.ts';
import type { IpcManifestEntry, IpcMethod } from './ipc-manifest.ts';
import {
  captureScreenInputSchema,
  screenSettingsPatchSchema,
  stageImageAttachmentInputSchema,
} from '../screen/screen-contract.ts';
import type { ScreenCapability } from '../screen/screen-capability.ts';
import type { DesktopOsPort } from '../desktop/desktop-os-port.ts';
import type { DesktopStopReason } from '../desktop/desktop-capability.ts';
import type { PermissionSetupStep } from './contract.ts';
import { taskAutoContext, type AutoContextSubmitter } from '../screen/auto-context.ts';
import {
  addFolderGrantInputSchema,
  adoptFileContextInputSchema,
  discardFileContextInputSchema,
  pickLocalFilesInputSchema,
  restoreFileBackupInputSchema,
  revealLocalPathInputSchema,
  revokeFolderGrantInputSchema,
  stageFileContextInputSchema,
} from '../local/local-contract.ts';
import type { LocalFileCapability } from '../local/local-file-capability.ts';
import type { CommandCapability } from '../local/command-capability.ts';
import {
  localCapabilitiesStateViewSchema,
  setCommandsEnabledInputSchema,
  type LocalCapabilitiesStateView,
} from '../local/command-contract.ts';
import type { RevealLocalPathInput } from '../local/local-contract.ts';
import {
  addSkillDirInputSchema,
  revokeSkillDirInputSchema,
  toggleSkillInputSchema,
} from '../local/skill-contract.ts';
import type { SkillRegistry } from '../local/skill-registry.ts';
import {
  openVoicePermissionSettingsInputSchema,
  voiceModelIdInputSchema,
  voiceSettingsSchema,
  voiceTargetSchema,
  voiceTriggerModeSchema,
} from '../voice/voice-contract.ts';
import type {
  VoiceModelId,
  VoiceSettings,
  VoiceStateSnapshot,
} from '../voice/voice-contract.ts';
import type { StartVoiceCaptureRequest } from './contract.ts';
import { cognitionActionSchema } from '../core/cognition-contract.ts';
import type {
  CognitionActionCommand, CognitionActionResult, CognitionInspectionSnapshot, DreamRunReport,
} from '../core/cognition-contract.ts';
import { cognitionSettingsPatchSchema } from '../core/cognition-settings.ts';
import type { CognitionSettings, CognitionSettingsPatch } from '../core/cognition-settings.ts';
import {
  muteScopeKindSchema, offerResponseActionSchema,
} from '../core/proactivity-contract.ts';
import type {
  MuteScopeKind, OfferAction, OfferHostOutcome, OfferRecord, OfferResponseAction, ProactivityActiveState,
  RespondToOfferResult,
} from '../core/proactivity-contract.ts';
import { proactivitySettingsPatchSchema } from '../core/proactivity-settings.ts';
import type { ProactivitySettings, ProactivitySettingsPatch } from '../core/proactivity-settings.ts';
import {
  mcpImportJsonInputSchema,
  mcpServerInputSchema,
  mcpSetEnabledInputSchema,
  mcpSetToolEnabledInputSchema,
  mcpTrustEnableInputSchema,
  mcpUpsertInputSchema,
} from '../mcp/mcp-contract.ts';
import type { McpIpcPort } from '../mcp/mcp-contract.ts';

type ApiResult<K extends IpcMethod> = Awaited<ReturnType<WickApi[K]>>;
type IpcWireInput<K extends IpcMethod> =
  K extends 'connectProvider' ? { provider: string; authType: 'api_key' | 'oauth' } :
  K extends 'replyProviderAuth' ? { value: string } :
  K extends 'disconnectProvider' | 'openProviderAuth' ? { provider: string } :
  Parameters<WickApi[K]> extends [] ? undefined : Parameters<WickApi[K]>[0];

/** Per-invocation metadata known at the IPC boundary; never read from request bodies. */
export type IpcInvokeMeta = { senderIsMain: boolean; materialWindow?: HostWindow };

export type RegisterIpcAction = <K extends IpcMethod, T extends IpcWireInput<K>>(
  method: K,
  schema: z.ZodType<T>,
  operation: (input: T, meta: IpcInvokeMeta) => ApiResult<K> | Promise<ApiResult<K>>,
) => void;

export const openExternalUrlInputSchema = z.object({
  url: z.string().trim().min(1).max(2048).refine(value => {
    try {
      const parsed = new URL(value);
      return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && !parsed.username && !parsed.password;
    } catch { return false; }
  }, '仅支持打开安全的 HTTP/HTTPS 外部链接。'),
}).strict();

export const testProviderConnectionInputSchema = z.object({
  provider: z.string().trim().min(1).max(160),
  model: z.string().trim().min(1).max(200),
}).strict();

export const revealAppDirectoryInputSchema = z.object({
  kind: z.enum(['data', 'logs', 'skills']),
}).strict();

/** Narrow port over the Pi runtime host; the host composition root supplies the real `PiHost`. */
export type IpcAgentRuntime = {
  snapshot(): AgentState;
  configure(input: PiSettings): AgentState | Promise<AgentState>;
  normalizeModelSelection(model: PiModelSelection): PiModelSelection;
  refresh(options?: { force?: boolean }): AgentState | Promise<AgentState>;
  startLogin(provider: string, authType: 'api_key' | 'oauth'): AgentState | Promise<AgentState>;
  replyLogin(value: string): AgentState | Promise<AgentState>;
  cancelLogin(): AgentState | Promise<AgentState>;
  dismissAuth(): AgentState | Promise<AgentState>;
  disconnect(provider: string): AgentState | Promise<AgentState>;
  testConnection(input: { provider: string; model: string }): Promise<ConnectionTestResult>;
};

/** Narrow port over the host-owned voice pipeline; the composition root supplies the real `VoiceService`. */
export type VoiceIpcPort = {
  getState(): VoiceStateSnapshot | Promise<VoiceStateSnapshot>;
  setSettings(settings: VoiceSettings): Promise<VoiceStateSnapshot>;
  startCapture(input: StartVoiceCaptureRequest, meta: IpcInvokeMeta): Promise<VoiceStateSnapshot>;
  stopCapture(): Promise<VoiceStateSnapshot>;
  cancelCapture(): Promise<VoiceStateSnapshot>;
  stopPlayback(): Promise<VoiceStateSnapshot>;
  downloadModel(modelId: VoiceModelId): Promise<VoiceStateSnapshot>;
  cancelModelDownload(modelId: VoiceModelId): Promise<VoiceStateSnapshot>;
  deleteModel(modelId: VoiceModelId): Promise<VoiceStateSnapshot>;
  requestPermission(): Promise<VoiceStateSnapshot>;
  openPermissionSettings(kind: 'microphone' | 'speechRecognition'): Promise<VoiceStateSnapshot>;
  interruptPlayback(): void | Promise<void>;
};

export interface IpcActionDependencies {
  materials?: MaterialWindows;
  lead: Workbench;
  companion: Pick<DualWindowController, 'getState' | 'setHotkey' | 'setDraftDirty' | 'setPreferences' | 'openMainWindow' | 'acknowledgeHandoff' | 'broadcastSync' | 'setStealth' | 'setMousePassthrough' | 'setHover' | 'handleSurface' | 'ackDelivery' | 'setFocusedTask' | 'collapseOffer'>;
  store: Store;
  agentRuntime: IpcAgentRuntime;
  browserBridge: BrowserBridgeServer;
  screen?: ScreenCapability;
  local?: LocalFileCapability;
  command?: CommandCapability;
  skills?: SkillRegistry;
  /** Native file/folder picker; returns an already-flattened absolute path list. */
  showOpenDialog?: (options: {
    title?: string; properties: Array<'openFile' | 'openDirectory' | 'multiSelections'>;
  }) => Promise<string[]>;
  /** Host-owned Finder reveal / default-app preview; validates through `assertRevealable` first. */
  revealLocalPath?: (input: RevealLocalPathInput) => Promise<void>;
  desktop?: DesktopOsPort;
  /** Host-owned funnel: also retracts the island banner when no Run is active. */
  stopDesktopControl?: (reason: DesktopStopReason) => Promise<boolean>;
  autoContext?: AutoContextSubmitter;
  voice?: VoiceIpcPort;
  home?: HomeCoordinatorPort;
  cognition?: CognitionIpcPort;
  externalSessions?: import('../codex/codex-coordinator.ts').CodexCoordinator;
  externalAgents?: ExternalAgents;
  /** Host-built proactivity surface; absent only in minimal test compositions. */
  proactivity?: ProactivityIpcPort;
  /** Composite convergence hook: viewing/acking a task also withdraws offers bound to it. */
  onTaskViewed?: (taskId: string) => void;
  /** Host-built MCP management surface; absent only in minimal test compositions. */
  mcp?: McpIpcPort;
  openExternal(url: string): Promise<void>;
  revealDirectory?: (kind: 'data' | 'logs' | 'skills') => Promise<void>;
  revealBrowserExtension(): Promise<void>;
  restartBrowserBridge(): Promise<BrowserBridgeInfo>;
  reportRendererEvent(event: RendererDiagnosticEvent, errorName?: string): void;
  relaunchApp?: () => Promise<void> | void;
  onPermissionSettingsChanged?: (input?: { desktopControlEnabled?: boolean; clearKinds?: PermissionSetupStep['kind'][] }) => void;
  onPermissionActionStarted?: (kind: PermissionSetupStep['kind']) => void;
  onPermissionDismissed?: () => void;
  onPermissionBlocked?: (kind: 'screenRecording' | 'microphone') => void;
}

/** Host-owned cognition surface; the conversation tool and this IPC share `applyUserAction`. */
export type CognitionIpcPort = {
  inspect(): { snapshot: CognitionInspectionSnapshot; settings: CognitionSettings }
  | Promise<{ snapshot: CognitionInspectionSnapshot; settings: CognitionSettings }>;
  apply(command: CognitionActionCommand): CognitionActionResult | Promise<CognitionActionResult>;
  updateSettings(patch: CognitionSettingsPatch): CognitionSettings | Promise<CognitionSettings>;
  triggerDream(): DreamRunReport | Promise<DreamRunReport>;
};

/** Shared refine selection so the host's prefilled label matches the IPC routing outcome. */
export function selectOfferRefineAction(
  offer: Pick<OfferRecord, 'actions'>,
  action: OfferResponseAction,
): OfferAction | undefined {
  const actionId = action.kind === 'refine' ? action.actionId ?? null : null;
  return (actionId ? offer.actions.find(item => item.id === actionId) : undefined)
    ?? offer.actions.find(item => item.kind !== 'open_workbench')
    ?? offer.actions[0];
}

/** Host-owned proactivity surface; Offer accept routing stays inside `ipc-actions` via `Workbench`. */
export type ProactivityIpcPort = {
  state(): ProactivityActiveState;
  updateSettings(patch: ProactivitySettingsPatch): Promise<ProactivitySettings>;
  cancelCommitment(commitmentId: string): ProactivityActiveState;
  respondOffer(offerId: string, action: OfferResponseAction): RespondToOfferResult;
  /** Marks a refined Offer consumed after its edited instruction was sent; never dispatches again. */
  consumeOffer(offerId: string): ProactivityActiveState;
  createMute(input: {
    scopeKind: MuteScopeKind;
    scopeKey: string;
    label: string;
    durationHours?: number | null;
  }): ProactivityActiveState;
  revokeMute(muteId: string): ProactivityActiveState;
};

export function registerIpcActions(registerAction: RegisterIpcAction, dependencies: IpcActionDependencies) {
  const { lead, companion, store, agentRuntime, browserBridge } = dependencies;
  const screen = dependencies.screen;
  const desktop = dependencies.desktop;
  const requireScreen = (): ScreenCapability => {
    if (!screen) throw new UserError('屏幕与图片能力暂不可用。', 503);
    return screen;
  };
  const requireLocal = (): LocalFileCapability => {
    if (!dependencies.local) throw new UserError('本地文件能力暂不可用。', 503);
    return dependencies.local;
  };
  const requireCommand = (): CommandCapability => {
    if (!dependencies.command) throw new UserError('受控命令能力暂不可用。', 503);
    return dependencies.command;
  };
  const localStateView = async (): Promise<LocalCapabilitiesStateView> => {
    const state = await requireLocal().getState();
    const commandSandbox = dependencies.command
      ? await dependencies.command.sandboxStatus()
      : { available: false, platform: process.platform, reason: '受控命令未启用' };
    return localCapabilitiesStateViewSchema.parse({ ...state, commandSandbox });
  };
  const requireSkills = (): SkillRegistry => {
    if (!dependencies.skills) throw new UserError('技能能力暂不可用。', 503);
    return dependencies.skills;
  };
  const notifyTasksViewed = (taskIds: Iterable<string | null | undefined>) => {
    const seen = new Set<string>();
    for (const id of taskIds) {
      if (!id || seen.has(id)) continue;
      seen.add(id);
      dependencies.onTaskViewed?.(id);
    }
  };
  // The bridge must expose the same three desktop channels the island banner and settings page use.
  const requireDesktop = (): DesktopOsPort => {
    if (!desktop) throw new UserError('桌面操控能力暂不可用。', 503);
    return desktop;
  };
  // The manifest's syncScope drives post-success broadcasts; no per-method bookkeeping here.
  const register: RegisterIpcAction = <K extends IpcMethod, T extends IpcWireInput<K>>(
    method: K, schema: z.ZodType<T>, operation: (input: T, meta: IpcInvokeMeta) => ApiResult<K> | Promise<ApiResult<K>>,
  ) => registerAction(method, schema, async (input, meta): Promise<ApiResult<K>> => {
    const result: ApiResult<K> = await operation(input, meta);
    const entry: IpcManifestEntry = IPC_MANIFEST[method];
    const scope = entry.syncScope;
    if (scope) companion.broadcastSync(scope);
    return result;
  });
  const empty = z.undefined().optional();
  const providerInput = z.object({ provider: z.string().min(1).max(160) }).strict();
  const taskInput = z.object({ taskId: z.uuid() }).strict();
  const participantInput = taskInput.extend({ sessionId: z.uuid() });
  const stagedImageIds = z.array(z.uuid()).optional();
  const stagedFileContextIds = z.array(z.uuid()).max(20).optional();
  const configIdle = () => {
    if (agentRuntime.snapshot().configurationLocked) throw new UserError('设置或认证进行中，请完成后重试。', 409);
  };
  const providerInUse = (provider: string) => {
    const workspace = lead.workspace();
    const tasks = [...workspace.tasks, ...(workspace.home ? [workspace.home] : [])];
    return tasks.some(task => (task.status === 'running' || task.status === 'waiting')
      && task.participants.some(participant => participant.model.provider === provider));
  };
  const resolveBrowserTarget = (target: FocusBrowserTabInput | undefined): BrowserTargetContext | undefined => {
    return target ? resolveBrowserTargetContext(browserBridge.getTree(), target) : undefined;
  };

  register('getAgentState', empty, () => agentRuntime.snapshot());
  register('selectModel', piSettingsSchema, async input => {
    configIdle();
    const next = await agentRuntime.configure(input);
    companion.broadcastSync('agent');
    dependencies.onPermissionSettingsChanged?.({ clearKinds: ['model'] });
    return next;
  });
  // 任务级模型只改目标任务，绝不写全局 data/pi/settings.json。
  register('selectTaskModel', piModelSelectionSchema.extend({ taskId: z.uuid() }).strict(), input => {
    const { taskId, ...model } = input;
    return lead.selectTaskModel(taskId, agentRuntime.normalizeModelSelection(model));
  });
  register('refreshProviders', empty, () => { configIdle(); return agentRuntime.refresh(); });
  register('connectProvider', providerInput.extend({ authType: z.enum(['api_key', 'oauth']) }), input => {
    configIdle();
    return agentRuntime.startLogin(input.provider, input.authType);
  });
  register('replyProviderAuth', z.object({ value: z.string().max(16000) }).strict(), input => agentRuntime.replyLogin(input.value));
  register('cancelProviderAuth', empty, () => agentRuntime.cancelLogin());
  register('dismissProviderAuth', empty, () => agentRuntime.dismissAuth());
  register('disconnectProvider', providerInput, async input => {
    configIdle();
    if (providerInUse(input.provider)) throw new UserError('该供应商正在被运行中的任务使用，请先停止任务。', 409);
    const next = await agentRuntime.disconnect(input.provider);
    companion.broadcastSync('agent');
    dependencies.onPermissionSettingsChanged?.({ clearKinds: ['model'] });
    return next;
  });
  register('openProviderAuth', providerInput, async input => {
    const state = agentRuntime.snapshot();
    const auth = state.auth;
    if (auth.state !== 'running' || !auth.url || state.authProvider !== input.provider) throw new UserError('暂无该供应商的验证链接。');
    const url = new URL(auth.url);
    if (url.protocol !== 'https:' || url.username || url.password) throw new UserError('验证链接无效。');
    await dependencies.openExternal(url.href);
  });
  register('testProviderConnection', testProviderConnectionInputSchema, input => { configIdle(); return agentRuntime.testConnection(input); });
  register('revealAppDirectory', revealAppDirectoryInputSchema, async input => {
    await dependencies.revealDirectory?.(input.kind);
  });
  register('getWorkspace', empty, () => lead.workspace());
  const requireHome = (): HomeCoordinatorPort => {
    if (!dependencies.home) throw new UserError('专属对话尚未就绪。', 503);
    return dependencies.home;
  };
  register('getHome', empty, () => requireHome().getHomeDetail());
  register('sendHomeMessage', z.object({
    text: z.string().max(20000),
    requestId: z.uuid().optional(),
    target: focusBrowserTabInputSchema.optional(),
    stagedImageIds,
    stagedFileContextIds,
  }).strict().superRefine((input, context) => {
    if (!input.text.trim() && !input.stagedImageIds?.length && !input.stagedFileContextIds?.length) {
      context.addIssue({ code: 'custom', path: ['text'], message: '消息内容不能为空。' });
    }
  }), async (input, meta) => {
    void dependencies.voice?.interruptPlayback();
    const surface = meta.senderIsMain ? 'workbench' : 'island_text';
    return (await requireHome().sendHomeMessage({
      ...input,
      target: input.target ? () => resolveBrowserTarget(input.target) : undefined,
      surface,
    })).detail;
  });
  register('reassignContinuedTask', z.object({ dispatchId: z.uuid() }).strict(),
    input => requireHome().reassignContinuedTask(input));
  register('createTask', z.object({
    title: taskTitleSchema,
    model: piModelSelectionSchema.optional(),
    operationId: z.uuid().optional(),
  }).strict(), input => {
    if (input.operationId) {
      const existing = lead.findCreateOperation(input.operationId, input);
      if (existing) return existing;
    }
    const state = agentRuntime.snapshot();
    if (state.configurationLocked && !state.backgroundRefresh) {
      throw new UserError('设置或认证进行中，请完成后重试。', 409);
    }
    return lead.createTask(input);
  });
  register('getTask', taskInput, input => lead.getTask(input.taskId));
  register('renameTask', taskInput.extend({ title: taskTitleSchema }), input => lead.renameTask(input));
  register('archiveTask', taskInput.extend({ archived: z.boolean() }), input => input.archived && dependencies.materials
    ? dependencies.materials.withTaskClosed(input.taskId, () => lead.archiveTask(input)) : lead.archiveTask(input));
  register('sendTaskMessage', z.object({
    taskId: z.uuid(),
    sessionId: z.uuid().optional(),
    text: z.string().max(20000),
    requestId: z.uuid(),
    target: focusBrowserTabInputSchema.optional(),
    stagedImageIds,
    stagedFileContextIds,
  }).strict().superRefine((input, context) => {
    if (!input.text.trim() && !input.stagedImageIds?.length && !input.stagedFileContextIds?.length) {
      context.addIssue({ code: 'custom', path: ['text'], message: '消息内容不能为空。' });
    }
  }), async (input, meta) => {
    if (input.target) {
      throw new UserError('后台任务不能绑定日常浏览器前台标签页，请在专属对话中直接操作。', 403);
    }
    void dependencies.voice?.interruptPlayback();
    const surface = meta.senderIsMain ? 'workbench' : 'island_text';
    const auto = await taskAutoContext(dependencies.autoContext, input.text, surface, input.stagedImageIds);
    return lead.sendTaskMessage({
      ...input,
      stagedImageIds: auto?.stagedImageIds ?? input.stagedImageIds,
      autoRuntimeContext: auto?.runtimeContextBlock ?? undefined,
      target: undefined,
    });
  });
  register('reviewBrowserOutcome', taskInput.extend({ runId: z.uuid() }).strict(),
    input => lead.reviewBrowserOutcome(input.taskId, input.runId));
  register('getTaskSubmission', participantInput.extend({
    requestId: z.uuid(),
    kind: z.enum(['message', 'intervention']),
    text: z.string().trim().max(20000),
    stagedImageIds,
    stagedFileContextIds,
    messageBaseline: z.number().int().nonnegative(),
  }).strict().superRefine((input, context) => {
    if (input.kind === 'intervention' && input.text.length > 4000) {
      context.addIssue({ code: 'custom', message: '介入内容不能超过 4000 字。' });
    }
    if (!input.text && !input.stagedImageIds?.length && !input.stagedFileContextIds?.length) {
      context.addIssue({ code: 'custom', path: ['text'], message: '消息内容不能为空。' });
    }
  }), input => lead.taskSubmission(input));
  register('pauseTask', taskInput, input => lead.pauseTask(input.taskId));
  register('cancelTask', taskInput, input => lead.cancelTask(input.taskId));
  register('exitTask', taskInput, input => lead.exitTask(input.taskId));
  register('deleteTask', taskInput, input => dependencies.materials
    ? dependencies.materials.withTaskClosed(input.taskId, () => lead.deleteTask(input.taskId)) : lead.deleteTask(input.taskId));
  register('interveneTask', taskInput.extend({
    sessionId: z.uuid().optional(),
    text: z.string().max(4000),
    requestId: z.uuid(),
    target: focusBrowserTabInputSchema.optional(),
    stagedImageIds,
    stagedFileContextIds,
  }).strict().superRefine((input, context) => {
    if (!input.text.trim() && !input.stagedImageIds?.length && !input.stagedFileContextIds?.length) {
      context.addIssue({ code: 'custom', path: ['text'], message: '介入内容不能为空。' });
    }
  }), input => {
    if (input.target && !lead.getTask(input.taskId).task.home) {
      throw new UserError('后台任务不能绑定日常浏览器前台标签页，请在专属对话中直接操作。', 403);
    }
    void dependencies.voice?.interruptPlayback();
    return lead.interveneTask({
      ...input,
      target: input.target ? () => resolveBrowserTarget(input.target) : undefined,
    });
  });
  register('respondToTaskPlan', participantInput.extend({ planId: z.uuid(), revision: z.number().int().min(1), accepted: z.boolean() }), input => lead.answerTaskPlan(input));
  register('respondToTaskApproval', participantInput.extend({
    approvalId: z.string().min(1).max(120), approved: z.boolean(),
    grantScope: z.enum(['task', 'persistent']).optional(),
  }), input => lead.answerTaskApproval(input));
  register('respondToTaskRequest', participantInput.extend({ requestId: z.uuid(), answer: userAnswerSchema }), input => lead.answerTaskRequest(input));
  const materials = () => {
    if (!dependencies.materials) throw new UserError('资料窗暂不可用。', 503);
    return dependencies.materials;
  };
  register('openMaterial', materialSourceSchema, input => materials().open(input));
  register('listMaterials', z.object({ query: z.string().max(200).optional() }).strict(), input => materials().list(input.query));
  register('materialPanel', materialActionSchema, (input, meta) => {
    if (!meta.materialWindow) throw new UserError('请在原资料窗操作。', 403);
    return materials().action(meta.materialWindow, input);
  });
  register('getTaskScreenshot', participantInput.extend({ eventId: z.number().int().positive(), path: z.string().min(1).max(1000) }), input => lead.taskScreenshot(input));
  register('getUsage', usageFilterSchema, input => store.workspace.usage(input));
  register('reportRendererEvent', z.object({
    event: z.enum(['renderer.error', 'renderer.unhandledrejection']),
    errorName: z.string().max(80).optional(),
  }).strict(), input => {
    dependencies.reportRendererEvent(input.event, input.errorName);
  });
  register('getBrowserTree', empty, () => browserBridge.getTree());
  register('getBrowserBridgeInfo', empty, () => browserBridge.getBridgeInfo());
  register('respondBrowserPairing', respondBrowserPairingInputSchema, input => browserBridge.respondPairing(input.requestId, input.approved));
  register('revokeBrowserPairing', revokeBrowserPairingInputSchema, input => browserBridge.revokePairing(input.browserId));
  register('revealBrowserExtension', empty, () => dependencies.revealBrowserExtension());
  register('restartBrowserBridge', empty, () => dependencies.restartBrowserBridge());
  register('focusBrowserTab', focusBrowserTabInputSchema, input => browserBridge.focusTab(input.browserId, input.tabId));
  register('openBrowserTab', openBrowserTabInputSchema, input => browserBridge.openTab(input.browserId, input.url));
  register('getCompanionState', empty, () => companion.getState());
  register('setCompanionStealth', setCompanionStealthInputSchema, input => companion.setStealth(input.stealth));
  register('setCompanionMousePassthrough', setCompanionMousePassthroughInputSchema, input => companion.setMousePassthrough(input));
  register('setCompanionHover', setCompanionHoverInputSchema, input => companion.setHover(input.hovering));
  register('setCompanionSurface', setCompanionSurfaceInputSchema, input => {
    if (input.action === 'collapse' && companion.getState().surface === 'permission_setup') {
      dependencies.onPermissionDismissed?.();
    }
    if (input.action === 'open_drawer') {
      // Island text entry: remember the frontmost app now, capture only when the user submits.
      dependencies.autoContext?.clearSummonTarget?.();
      void dependencies.autoContext?.noteSummonTarget?.();
    }
    // Composite convergence: viewing/consuming a task also withdraws its bound active offer.
    if (input.action === 'open_preview' || input.action === 'open_drawer') {
      notifyTasksViewed([input.taskId, ...(input.clearUnreadTaskIds ?? [])]);
    } else if (input.action !== 'show_item' && input.clearUnreadTaskIds?.length) {
      notifyTasksViewed(input.clearUnreadTaskIds);
    }
    return companion.handleSurface(input);
  });
  register('setCompanionHotkey', setCompanionHotkeyInputSchema, async input => {
    const voiceHotkey: string | undefined = (await dependencies.voice?.getState())?.settings.voiceHotkey;
    if (input.hotkey !== 'disabled' && voiceHotkey && voiceHotkey !== 'disabled' && voiceHotkey === input.hotkey) {
      throw new UserError('该快捷键已被语音输入占用，请更换。', 409);
    }
    return companion.setHotkey(input.hotkey);
  });
  register('setCompanionDraftDirty', setCompanionDraftDirtyInputSchema, input => companion.setDraftDirty(input.dirty));
  register('ackCompanionDelivery', companionDeliveryAckInputSchema, input => {
    // Converge before ack so the returned CompanionWindowState already reflects both states.
    notifyTasksViewed([input.taskId]);
    return companion.ackDelivery(input.taskId);
  });
  register('setCompanionFocusTask', setCompanionFocusTaskInputSchema, input => {
    if (input.taskId) notifyTasksViewed([input.taskId]);
    companion.setFocusedTask(input.taskId);
  });
  register('collapseCompanionOffer', companionOfferCollapseInputSchema, input => companion.collapseOffer(input.offerId));
  register('setAppPreferences', setAppPreferencesInputSchema, input => companion.setPreferences(input));
  register('openMainWindow', openMainWindowInputSchema.optional(), async input => {
    const stagedImageIds = input?.handoff?.stagedImageIds;
    if (stagedImageIds?.length) requireScreen().getStaged(stagedImageIds);
    await companion.openMainWindow(input);
  });
  register('acknowledgeCompanionHandoff', z.object({ handoffId: z.uuid(), ok: z.boolean().optional() }).strict(),
    input => companion.acknowledgeHandoff(input.handoffId, input.ok));
  register('openExternalUrl', openExternalUrlInputSchema, input => dependencies.openExternal(input.url));
  register('getScreenSettings', empty, () => requireScreen().getSettings());
  register('setScreenSettings', screenSettingsPatchSchema, async input => {
    const previousScreen = await requireScreen().getSettings();
    const settings = await requireScreen().setSettings(input);
    const clearKinds: PermissionSetupStep['kind'][] = [];
    if (!previousScreen.autoContextEnabled && settings.autoContextEnabled) clearKinds.push('screenRecording');
    if (!previousScreen.desktopControlEnabled && settings.desktopControlEnabled) clearKinds.push('accessibility');
    if (previousScreen.autoContextEnabled !== settings.autoContextEnabled
      || previousScreen.desktopControlEnabled !== settings.desktopControlEnabled) {
      dependencies.onPermissionSettingsChanged?.({ clearKinds, desktopControlEnabled: settings.desktopControlEnabled });
    }
    return settings;
  });
  register('getScreenPermission', empty, () => requireScreen().getPermissionStatus());
  register('openScreenPermissionSettings', empty, async () => {
    await requireScreen().openPermissionSettings();
    dependencies.onPermissionActionStarted?.('screenRecording');
  });
  register('relaunchApp', empty, async () => {
    if (!dependencies.relaunchApp) throw new UserError('当前环境不支持自动重启，请手动重启 Wick。', 503);
    await dependencies.relaunchApp();
  });
  register('listScreenWindows', empty, () => requireScreen().listWindows());
  register('captureScreen', captureScreenInputSchema, async input => {
    try {
      return await requireScreen().stageCapture(input);
    } catch (error) {
      if (error instanceof UserError && error.status === 403 && error.message.includes('屏幕录制')) {
        dependencies.onPermissionBlocked?.('screenRecording');
      }
      throw error;
    }
  });
  register('stageImageAttachment', stageImageAttachmentInputSchema, input => {
    return requireScreen().stageRawImage({
      source: input.source,
      label: input.label,
      mimeType: input.mimeType,
      bytes: Buffer.from(input.dataBase64, 'base64'),
    });
  });
  register('adoptStagedImages', z.object({ ids: z.array(z.uuid()), discardIds: z.array(z.uuid()) }).strict(),
    input => requireScreen().adopt(input.ids, input.discardIds));
  register('discardStagedImage', z.object({ id: z.uuid() }).strict(), input => requireScreen().discard(input.id));
  register('stageFileContext', stageFileContextInputSchema, async input => {
    if (input.taskId) store.workspace.task(input.taskId);
    return requireLocal().stage(input);
  });
  register('adoptFileContext', adoptFileContextInputSchema, input => {
    if (input.taskId) store.workspace.task(input.taskId);
    return requireLocal().adopt(input.ids, input.discardIds ?? [], input.scope, input.taskId);
  });
  register('discardFileContext', discardFileContextInputSchema, input => requireLocal().discard(input.id));
  register('pickLocalFiles', pickLocalFilesInputSchema, async input => {
    if (input.taskId) store.workspace.task(input.taskId);
    const picker = dependencies.showOpenDialog;
    if (!picker) throw new UserError('系统文件选择器暂不可用。', 503);
    return requireLocal().pick(input, picker, (label, bytes) =>
      requireScreen().stageRawImage({ source: 'picker', label, bytes }));
  });
  register('getLocalCapabilitiesState', empty, () => localStateView());
  register('addFolderGrant', addFolderGrantInputSchema, async input => {
    let path = input.path;
    if (!path) {
      const picker = dependencies.showOpenDialog;
      if (!picker) throw new UserError('系统文件选择器暂不可用。', 503);
      const picked = await picker({ title: '选择要长期授权的文件夹', properties: ['openDirectory', 'multiSelections'] });
      path = picked[0];
    }
    if (!path) return requireLocal().getState();
    return lead.addLocalFolderGrant(path);
  });
  register('revokeFolderGrant', revokeFolderGrantInputSchema,
    input => lead.revokeLocalFolderGrant(input.grantId));
  register('restoreFileBackup', restoreFileBackupInputSchema, input => lead.restoreLocalFileBackup(input));
  register('revealLocalPath', revealLocalPathInputSchema, async input => {
    const reveal = dependencies.revealLocalPath;
    if (!reveal) throw new UserError('本地路径定位暂不可用。', 503);
    await reveal(input);
  });
  register('setCommandsEnabled', setCommandsEnabledInputSchema, async input => {
    await requireCommand().setCommandsEnabled(input.enabled);
    return localStateView();
  });
  register('getSkills', empty, () => requireSkills().state());
  register('addSkillDir', addSkillDirInputSchema, async input => {
    const registry = requireSkills();
    if (input.path) return registry.addExternalDirs([input.path]);
    const picker = dependencies.showOpenDialog;
    if (!picker) throw new UserError('系统目录选择器暂不可用。', 503);
    const paths = await picker({
      title: '选择只读技能目录',
      properties: ['openDirectory', 'multiSelections'],
    });
    return paths.length ? registry.addExternalDirs(paths) : registry.state();
  });
  register('revokeSkillDir', revokeSkillDirInputSchema, input => requireSkills().revokeExternalDir(input.dirId));
  register('toggleSkill', toggleSkillInputSchema, input => requireSkills().setEnabled(input.skillId, input.enabled));
  register('refreshSkills', empty, () => requireSkills().refresh());
  register('getDesktopPermissions', empty, () => requireDesktop().getPermissions());
  register('openAccessibilitySettings', empty, async () => {
    await requireDesktop().openAccessibilitySettings();
    dependencies.onPermissionActionStarted?.('accessibility');
  });
  register('stopDesktopControl', empty, () => (dependencies.stopDesktopControl ?? (reason => lead.emergencyStopDesktopControl(reason)))('user_request'));
  const requireVoice = (): VoiceIpcPort => {
    const voice = dependencies.voice;
    if (!voice) throw new UserError('语音服务尚未就绪。', 503);
    return voice;
  };
  register('getVoiceState', empty, () => requireVoice().getState());
  register('setVoiceSettings', voiceSettingsSchema, async input => {
    const previousVoice = await Promise.resolve(requireVoice().getState()).catch(() => null);
    const companionHotkey: string = companion.getState().hotkey;
    const requestedVoiceAccelerator = input.voiceHotkey === 'Custom' ? input.recordedVoiceHotkey?.accelerator : input.voiceHotkey;
    if (requestedVoiceAccelerator !== 'disabled' && companionHotkey !== 'disabled' && requestedVoiceAccelerator === companionHotkey) {
      throw new UserError('语音快捷键与伴侣窗快捷键冲突，请更换其中一个。', 409);
    }
    const state = await requireVoice().setSettings(input);
    const hotkeyChanged = !previousVoice
      || previousVoice.settings.dictationHotkey !== state.settings.dictationHotkey
      || previousVoice.settings.voiceHotkey !== state.settings.voiceHotkey
      || previousVoice.settings.recordedVoiceHotkey?.accelerator !== state.settings.recordedVoiceHotkey?.accelerator
      || previousVoice.settings.recordedVoiceHotkey?.modifier !== state.settings.recordedVoiceHotkey?.modifier;
    if (hotkeyChanged) {
      const clearKinds: PermissionSetupStep['kind'][] = state.settings.voiceHotkey !== 'disabled' || (state.settings.dictationHotkey && state.settings.dictationHotkey !== 'disabled')
        ? ['accessibility', 'microphone']
        : [];
      dependencies.onPermissionSettingsChanged?.(clearKinds.length ? { clearKinds } : undefined);
    }
    return state;
  });
  register('startVoiceCapture', z.object({
    target: voiceTargetSchema,
    triggerMode: voiceTriggerModeSchema.optional(),
    stagedImageIds,
    browserTarget: focusBrowserTabInputSchema.optional(),
  }).strict(), (input, meta) => requireVoice().startCapture(input, meta));
  register('stopVoiceCapture', empty, () => requireVoice().stopCapture());
  register('cancelVoiceCapture', empty, () => requireVoice().cancelCapture());
  register('stopVoicePlayback', empty, () => requireVoice().stopPlayback());
  register('downloadVoiceModel', voiceModelIdInputSchema, input => requireVoice().downloadModel(input.modelId));
  register('cancelVoiceModelDownload', voiceModelIdInputSchema, input => requireVoice().cancelModelDownload(input.modelId));
  register('deleteVoiceModel', voiceModelIdInputSchema, input => requireVoice().deleteModel(input.modelId));
  register('requestVoicePermission', empty, async () => {
    const state = await requireVoice().requestPermission();
    dependencies.onPermissionSettingsChanged?.({ clearKinds: ['microphone'] });
    return state;
  });
  register('openVoicePermissionSettings', openVoicePermissionSettingsInputSchema, async input => {
    const state = await requireVoice().openPermissionSettings(input.kind);
    if (input.kind === 'microphone') dependencies.onPermissionActionStarted?.('microphone');
    return state;
  });
  const requireCognition = (): CognitionIpcPort => {
    const cognition = dependencies.cognition;
    if (!cognition) throw new UserError('个人认知尚未就绪。', 503);
    return cognition;
  };
  register('cognitionInspect', empty, () => requireCognition().inspect());
  register('cognitionApplyAction', cognitionActionSchema, input => requireCognition().apply(input));
  register('cognitionUpdateSettings', cognitionSettingsPatchSchema, input => requireCognition().updateSettings(input));
  register('cognitionTriggerDream', empty, () => requireCognition().triggerDream());
  const requireProactivity = (): ProactivityIpcPort => {
    const proactivity = dependencies.proactivity;
    if (!proactivity) throw new UserError('主动提醒尚未就绪。', 503);
    return proactivity;
  };
  const routeOfferOutcome = async (
    result: Extract<RespondToOfferResult, { ok: true }>,
    action: OfferResponseAction,
  ): Promise<OfferHostOutcome> => {
    if (result.action === 'accept') {
      const intent = result.intent;
      if (intent.kind === 'open_workbench') {
        companion.openMainWindow({ view: 'workbench', taskId: intent.taskId });
        return { kind: 'navigation', taskId: intent.taskId, offerId: intent.offerId, actionLabel: intent.actionLabel };
      }
      if (intent.kind === 'dispatch_home') {
        const detail = await lead.sendHomeMessage({ text: intent.prompt });
        const runId = detail.run.id;
        if (!runId) throw new UserError('无法启动专属对话执行。', 503);
        return {
          kind: 'home_run', taskId: detail.home.id, runId,
          offerId: intent.sourceOfferId, actionLabel: intent.actionLabel,
        };
      }
      const taskId = intent.taskId;
      if (!taskId) throw new UserError('该提醒缺少目标任务，无法执行。', 400);
      // Normal Workbench path: every write/command/MCP approval red line stays in force.
      const { runId } = lead.sendTaskMessage({ taskId, text: intent.prompt });
      return {
        kind: 'task_run', taskId, runId,
        offerId: intent.sourceOfferId, actionLabel: intent.actionLabel,
      };
    }
    if (result.action === 'refine') {
      const selected = selectOfferRefineAction(result.offer, action);
      const text = selected?.prompt?.trim() || result.offer.preview.trim() || result.offer.reason;
      return {
        kind: 'refine', offerId: result.offer.id, taskId: result.offer.taskId,
        actionId: selected?.id ?? null, actionLabel: selected?.label ?? null, text,
      };
    }
    return { kind: 'none' };
  };
  register('externalAgentsGetState', empty, () => dependencies.externalAgents!.state());
  register('externalAgentsUpdateSettings', externalUpdateSchema, async input => {
    const state = await dependencies.externalAgents!.update(input);
    if (input.codex?.enabled === false) await dependencies.externalSessions!.disconnect();
    return state;
  });
  const externalId = z.object({ externalSessionId: z.uuid() }).strict();
  register('externalSessionsRespondApproval', z.union([
    z.strictObject({ interventionKey: z.uuid(), grant: z.enum(['session','persistent']) }),
    z.strictObject({ interventionKey: z.uuid(), approved: z.boolean() }),
    z.strictObject({ interventionKey: z.uuid(), answers: z.array(z.string().min(1).max(20000)).min(1).max(50) }),
  ]), input => dependencies.externalSessions!.respondApproval(input.interventionKey, 'answers' in input ? input.answers : 'grant' in input ? input.grant : input.approved));
  register('externalSessionsAck', externalId.extend({ turnId: z.string().min(1) }).strict(),
    input => dependencies.externalSessions!.acknowledge(input.externalSessionId, input.turnId));
  register('externalSessionsList', empty, () => dependencies.externalSessions!.list());
  const source = externalId.extend({ sourceDispatchId: z.uuid() });
  register('externalSessionsContinue', z.union([
    source.extend({ action: z.literal('verify_mobile') }).strict(),
    source.extend({ action: z.literal('message'), text: z.string().max(20000).refine(text => !!text.trim()) }).strict(),
  ]), input => dependencies.externalSessions!.continueSession(input));
  register('externalSessionsRetry', externalId.extend({ dispatchId: z.uuid(), receiptState: z.enum(['unknown','failed']), withContext: z.literal(true).optional() }).strict(),
    input => dependencies.externalSessions!.retry(input));
  register('externalSessionsOpenNative', externalId, input => dependencies.externalSessions!.openNative(input.externalSessionId));
  register('externalSessionsSetFollow', externalId.extend({ followState: z.enum(['following', 'stopped']) }).strict(),
    input => dependencies.externalSessions!.setFollow(input.externalSessionId, input.followState));
  register('proactivityState', empty, () => requireProactivity().state());
  register('proactivityUpdateSettings', proactivitySettingsPatchSchema,
    input => requireProactivity().updateSettings(input));
  register('proactivityCancelCommitment', z.object({ commitmentId: z.uuid() }).strict(),
    input => requireProactivity().cancelCommitment(input.commitmentId));
  register('proactivityRespondOffer',
    z.object({ offerId: z.uuid(), action: offerResponseActionSchema }).strict(),
    async input => {
      const result = requireProactivity().respondOffer(input.offerId, input.action);
      if (!result.ok) {
        const status = result.code === 'not_found' ? 404 : result.code === 'invalid_action' ? 400 : 409;
        throw new UserError(result.message, status);
      }
      const outcome = await routeOfferOutcome(result, input.action);
      return { snapshot: result.state, outcome };
    });
  register('proactivityConsumeOffer', z.object({ offerId: z.uuid() }).strict(),
    input => requireProactivity().consumeOffer(input.offerId));
  register('proactivityCreateMute', z.object({
    scopeKind: muteScopeKindSchema,
    scopeKey: z.string().trim().min(1).max(200),
    label: z.string().trim().min(1).max(120),
    durationHours: z.number().int().min(1).max(24 * 365).nullable().optional(),
  }).strict(), input => requireProactivity().createMute(input));
  register('proactivityRevokeMute', z.object({ muteId: z.uuid() }).strict(),
    input => requireProactivity().revokeMute(input.muteId));
  const requireMcp = (): McpIpcPort => {
    const mcp = dependencies.mcp;
    if (!mcp) throw new UserError('MCP Server 管理尚未就绪。', 503);
    return mcp;
  };
  register('mcpList', empty, () => requireMcp().snapshot());
  register('mcpUpsert', mcpUpsertInputSchema, input => requireMcp().upsert(input));
  register('mcpImportJson', mcpImportJsonInputSchema, input => requireMcp().importJson(input.json));
  register('mcpDelete', mcpServerInputSchema, input => requireMcp().delete(input.serverId));
  register('mcpTest', mcpServerInputSchema, input => requireMcp().test(input.serverId));
  register('mcpTrustEnable', mcpTrustEnableInputSchema,
    input => requireMcp().trustEnable(input.serverId, input.expectedFingerprint));
  register('mcpSetEnabled', mcpSetEnabledInputSchema, input => requireMcp().setEnabled(input.serverId, input.enabled));
  register('mcpSetToolEnabled', mcpSetToolEnabledInputSchema,
    input => requireMcp().setToolEnabled(input.serverId, input.toolName, input.enabled));
}
