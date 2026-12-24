import type { ExternalDispatch, ExternalSession, NativeResult } from '../storage/external-session-contract.ts';
import type { ExternalState, ExternalUpdate } from '../codex/codex-contract.ts';
import type { AgentState, AgentModelSettings, PiModelSelection } from '../pi/pi-contract.ts';
import type { UserAnswer } from '../storage/domain.ts';
import type {
  BrowserBridgeInfo, BrowserTreeSnapshot, FocusBrowserTabInput, OpenBrowserTabInput,
  RespondBrowserPairingInput, RevokeBrowserPairingInput,
} from '../browser/browser-bridge-contract.ts';
import type {
  AppTheme, CompanionDeliveryAckInput, CompanionEvent, CompanionHandoff, CompanionHotkey, CompanionOfferCollapseInput,
  CompanionWindowState, MainWindowView, OpenMainWindowInput, SetAppPreferencesInput, SetCompanionDraftDirtyInput,
  SetCompanionFocusTaskInput, SetCompanionHoverInput, SetCompanionHotkeyInput, SetCompanionMousePassthroughInput,
  SetCompanionStealthInput, SetCompanionSurfaceInput, SettingsSection, WindowRole,
} from './window-topology.ts';
import type {
  HomeDetail, TaskDetail, TaskSubmission, TaskSubmissionCheck, TaskSummary, UsageFilter, UsageSummary, WorkspaceSnapshot,
} from '../storage/workspace-contract.ts';
import type {
  CaptureScreenInput, ScreenPermissionStatus, ScreenSettings, ScreenSettingsPatch, ScreenWindowSource,
  StageImageAttachmentInput, StagedImageView,
} from '../screen/screen-contract.ts';
import type { AdoptFileContextInput, StagedFileContextView } from '../local/local-contract.ts';
import type {
  StartVoiceCaptureInput, VoiceErrorAction, VoiceHotkey, VoiceLanguageHint, VoiceModelId,
  VoiceModelRuntimeState, VoicePermissionState, VoiceSettings, VoiceStateSnapshot, VoiceTarget,
  VoiceTriggerMode,
} from '../voice/voice-contract.ts';
import type { DesktopPermissions } from '../desktop/desktop-contract.ts';
import type { PickLocalFilesInput, PickLocalFilesResult, StageFileContextInput, StagedFileContextResult } from '../local/local-contract.ts';
import type {
  AddFolderGrantInput, LocalCapabilitiesState, RestoreFileBackupInput, RestoreFileBackupResult,
  RevealLocalPathInput, RevokeFolderGrantInput,
} from '../local/local-contract.ts';
import type { LocalCapabilitiesStateView, SetCommandsEnabledInput } from '../local/command-contract.ts';
import type {
  AddSkillDirInput, RevokeSkillDirInput, SkillsState, ToggleSkillInput,
} from '../local/skill-contract.ts';
import type {
  CognitionActionCommand, CognitionActionResult, CognitionInspectionSnapshot, DreamRunReport,
} from '../core/cognition-contract.ts';
import type { CognitionSettings, CognitionSettingsPatch } from '../core/cognition-settings.ts';
import type {
  MuteScopeKind, OfferHostOutcome, OfferResponseAction, ProactivityActiveState,
} from '../core/proactivity-contract.ts';
import type { ProactivitySettings, ProactivitySettingsPatch } from '../core/proactivity-settings.ts';
import type { McpSnapshot, McpTestResult, McpUpsertInput } from '../mcp/mcp-contract.ts';

export type PermissionSetupStep = {
  kind: 'accessibility' | 'screenRecording' | 'microphone' | 'model';
  title: string;
  description: string;
  actionLabel: string;
  hotkeyLabel?: string;
  restartRequired?: boolean;
};
export type PermissionSetupSnapshot = {
  steps: PermissionSetupStep[];
  totalSteps: number;
  completedCount: number;
  waitingKind?: PermissionSetupStep['kind'];
  completedFlash?: boolean;
};

export type {
  VoiceErrorAction, VoiceHotkey, VoiceLanguageHint, VoiceModelId, VoiceModelRuntimeState,
  VoicePermissionState, VoiceSettings, VoiceStateSnapshot, VoiceTarget, VoiceTriggerMode,
};
export type StartVoiceCaptureRequest = StartVoiceCaptureInput & {
  stagedImageIds?: string[];
  browserTarget?: BrowserTarget;
};
export type VoiceTranscriptDraftEvent = {
  draftId: string;
  text: string;
  target: VoiceTarget;
  reason: 'review' | 'send_failed';
  error?: string;
  // 自动发送失败后把这次投递的身份交给输入框：原样重试必须复用同一 requestId。
  requestId?: string;
  stagedImageIds?: string[];
  /** Lightweight browser target retained for composer handoff and send-failed retry. */
  browserTarget?: BrowserTarget;
};

export type { AppTheme, CompanionEvent, CompanionHandoff, CompanionHotkey, CompanionWindowState, MainWindowView,
  OpenMainWindowInput, SetAppPreferencesInput, SetCompanionDraftDirtyInput,
  SetCompanionHoverInput, SetCompanionHotkeyInput, SetCompanionMousePassthroughInput,
  SetCompanionStealthInput, SetCompanionSurfaceInput, SettingsSection, WindowRole };
export type {
  CognitionActionCommand, CognitionActionResult, CognitionInspectionSnapshot, DreamRunReport,
} from '../core/cognition-contract.ts';
export type { CognitionSettings, CognitionSettingsPatch } from '../core/cognition-settings.ts';
export type {
  MuteScopeKind, OfferHostOutcome, OfferResponseAction, ProactivityActiveState,
} from '../core/proactivity-contract.ts';
export type { ProactivitySettings, ProactivitySettingsPatch } from '../core/proactivity-settings.ts';
export type BrowserTarget = FocusBrowserTabInput;
export type OpenExternalUrlInput = { url: string };
export type TestProviderConnectionInput = { provider: string; model: string };
export type ConnectionTestResult = { ok: boolean; latencyMs: number; message: string };
export type RevealAppDirectoryInput = { kind: 'data' | 'logs' | 'skills' };
export type BridgeResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
export type RendererDiagnosticEvent = 'renderer.error' | 'renderer.unhandledrejection';

export interface WickApi {
  getWorkspace(): Promise<WorkspaceSnapshot>;
  getHome(): Promise<HomeDetail>;
  sendHomeMessage(input: {
    text: string; requestId?: string; target?: BrowserTarget;
    stagedImageIds?: string[]; stagedFileContextIds?: string[];
  }): Promise<HomeDetail>;
  reassignContinuedTask(input: { dispatchId: string }): Promise<{ task: TaskSummary; home: HomeDetail }>;
  getTask(input: { taskId: string }): Promise<TaskDetail>;
  createTask(input: { title: string; model?: PiModelSelection; operationId?: string }): Promise<TaskSummary>;
  renameTask(input: { taskId: string; title: string }): Promise<TaskSummary>;
  archiveTask(input: { taskId: string; archived: boolean }): Promise<TaskSummary>;
  sendTaskMessage(input: {
    taskId: string; sessionId?: string; text: string; requestId: string; target?: BrowserTarget;
    stagedImageIds?: string[]; stagedFileContextIds?: string[];
  }): Promise<{ runId: string }>;
  getTaskSubmission(input: TaskSubmissionCheck): Promise<TaskSubmission>;
  reviewBrowserOutcome(input: { taskId: string; runId: string }): Promise<TaskSummary>;
  pauseTask(input: { taskId: string }): Promise<TaskSummary>;
  cancelTask(input: { taskId: string }): Promise<TaskSummary>;
  exitTask(input: { taskId: string }): Promise<void>;
  deleteTask(input: { taskId: string }): Promise<void>;
  interveneTask(input: {
    taskId: string; sessionId?: string; text: string; requestId: string; target?: BrowserTarget;
    stagedImageIds?: string[]; stagedFileContextIds?: string[];
  }): Promise<{ runId: string }>;
  respondToTaskRequest(input: { taskId: string; sessionId: string; requestId: string; answer: UserAnswer }): Promise<void>;
  respondToTaskPlan(input: { taskId: string; sessionId: string; planId: string; revision: number; accepted: boolean }): Promise<void>;
  respondToTaskApproval(input: { taskId: string; sessionId: string; approvalId: string; approved: boolean;
    grantScope?: 'task' | 'persistent' }): Promise<void>;
  openMaterial(input: import('./material-contract.ts').MaterialSource): Promise<void>;
  listMaterials(input: { query?: string }): Promise<import('./material-contract.ts').MaterialEntry[]>;
  materialPanel(input: import('./material-contract.ts').MaterialAction): Promise<import('./material-contract.ts').MaterialResult>;
  getTaskScreenshot(input: { taskId: string; sessionId: string; eventId: number; path: string }): Promise<string>;
  getUsage(input?: UsageFilter): Promise<UsageSummary>;
  reportRendererEvent(input: { event: RendererDiagnosticEvent; errorName?: string }): Promise<void>;
  getAgentState(): Promise<AgentState>;
  selectModel(input: AgentModelSettings): Promise<AgentState>;
  selectTaskModel(input: PiModelSelection & { taskId: string }): Promise<TaskSummary>;
  refreshProviders(): Promise<AgentState>;
  connectProvider(provider: string, authType: 'api_key' | 'oauth'): Promise<AgentState>;
  replyProviderAuth(value: string): Promise<AgentState>;
  cancelProviderAuth(): Promise<AgentState>;
  dismissProviderAuth(): Promise<AgentState>;
  disconnectProvider(provider: string): Promise<AgentState>;
  openProviderAuth(provider: string): Promise<void>;
  testProviderConnection(input: TestProviderConnectionInput): Promise<ConnectionTestResult>;
  revealAppDirectory(input: RevealAppDirectoryInput): Promise<void>;
  getBrowserTree(): Promise<BrowserTreeSnapshot>;
  getBrowserBridgeInfo(): Promise<BrowserBridgeInfo>;
  respondBrowserPairing(input: RespondBrowserPairingInput): Promise<void>;
  revokeBrowserPairing(input: RevokeBrowserPairingInput): Promise<void>;
  revealBrowserExtension(): Promise<void>;
  restartBrowserBridge(): Promise<BrowserBridgeInfo>;
  focusBrowserTab(input: FocusBrowserTabInput): Promise<void>;
  openBrowserTab(input: OpenBrowserTabInput): Promise<{ tabId: number }>;
  getCompanionState(): Promise<CompanionWindowState>;
  setCompanionStealth(input: SetCompanionStealthInput): Promise<CompanionWindowState>;
  setCompanionMousePassthrough(input: SetCompanionMousePassthroughInput): Promise<CompanionWindowState>;
  setCompanionHover(input: SetCompanionHoverInput): Promise<CompanionWindowState>;
  setCompanionSurface(input: SetCompanionSurfaceInput): Promise<CompanionWindowState>;
  setCompanionHotkey(input: SetCompanionHotkeyInput): Promise<CompanionWindowState>;
  setCompanionDraftDirty(input: SetCompanionDraftDirtyInput): Promise<void>;
  ackCompanionDelivery(input: CompanionDeliveryAckInput): Promise<CompanionWindowState>;
  setCompanionFocusTask(input: SetCompanionFocusTaskInput): Promise<void>;
  collapseCompanionOffer(input: CompanionOfferCollapseInput): Promise<CompanionWindowState>;
  setAppPreferences(input: SetAppPreferencesInput): Promise<CompanionWindowState>;
  openMainWindow(input?: OpenMainWindowInput): Promise<void>;
  acknowledgeCompanionHandoff(input: { handoffId: string; ok?: boolean }): Promise<void>;
  openExternalUrl(input: OpenExternalUrlInput): Promise<void>;
  getScreenSettings(): Promise<ScreenSettings>;
  setScreenSettings(input: ScreenSettingsPatch): Promise<ScreenSettings>;
  getScreenPermission(): Promise<ScreenPermissionStatus>;
  openScreenPermissionSettings(): Promise<void>;
  relaunchApp(): Promise<void>;
  listScreenWindows(): Promise<ScreenWindowSource[]>;
  captureScreen(input: CaptureScreenInput): Promise<StagedImageView>;
  stageImageAttachment(input: StageImageAttachmentInput): Promise<StagedImageView>;
  adoptStagedImages(input: { ids: string[]; discardIds: string[] }): Promise<StagedImageView[]>;
  discardStagedImage(input: { id: string }): Promise<void>;
  stageFileContext(input: StageFileContextInput): Promise<StagedFileContextResult>;
  adoptFileContext(input: AdoptFileContextInput): Promise<StagedFileContextView[]>;
  discardFileContext(input: { id: string }): Promise<void>;
  pickLocalFiles(input: PickLocalFilesInput): Promise<PickLocalFilesResult>;
  getLocalCapabilitiesState(): Promise<LocalCapabilitiesStateView>;
  addFolderGrant(input: AddFolderGrantInput): Promise<LocalCapabilitiesState>;
  revokeFolderGrant(input: RevokeFolderGrantInput): Promise<LocalCapabilitiesState>;
  restoreFileBackup(input: RestoreFileBackupInput): Promise<RestoreFileBackupResult>;
  revealLocalPath(input: RevealLocalPathInput): Promise<void>;
  setCommandsEnabled(input: SetCommandsEnabledInput): Promise<LocalCapabilitiesStateView>;
  getSkills(): Promise<SkillsState>;
  addSkillDir(input: AddSkillDirInput): Promise<SkillsState>;
  revokeSkillDir(input: RevokeSkillDirInput): Promise<SkillsState>;
  toggleSkill(input: ToggleSkillInput): Promise<SkillsState>;
  refreshSkills(): Promise<SkillsState>;
  getDesktopPermissions(): Promise<DesktopPermissions>;
  openAccessibilitySettings(): Promise<void>;
  stopDesktopControl(): Promise<boolean>;
  getVoiceState(): Promise<VoiceStateSnapshot>;
  setVoiceSettings(input: VoiceSettings): Promise<VoiceStateSnapshot>;
  startVoiceCapture(input: StartVoiceCaptureRequest): Promise<VoiceStateSnapshot>;
  stopVoiceCapture(): Promise<VoiceStateSnapshot>;
  cancelVoiceCapture(): Promise<VoiceStateSnapshot>;
  stopVoicePlayback(): Promise<VoiceStateSnapshot>;
  downloadVoiceModel(input: { modelId: VoiceModelId }): Promise<VoiceStateSnapshot>;
  cancelVoiceModelDownload(input: { modelId: VoiceModelId }): Promise<VoiceStateSnapshot>;
  deleteVoiceModel(input: { modelId: VoiceModelId }): Promise<VoiceStateSnapshot>;
  requestVoicePermission(): Promise<VoiceStateSnapshot>;
  openVoicePermissionSettings(input: { kind: 'microphone' | 'speechRecognition' }): Promise<VoiceStateSnapshot>;
  cognitionInspect(): Promise<{ snapshot: CognitionInspectionSnapshot; settings: CognitionSettings }>;
  cognitionApplyAction(input: CognitionActionCommand): Promise<CognitionActionResult>;
  cognitionUpdateSettings(input: CognitionSettingsPatch): Promise<CognitionSettings>;
  cognitionTriggerDream(): Promise<DreamRunReport>;
  externalSessionsRespondApproval(input: { interventionKey: string; approved: boolean } | { interventionKey: string; grant: 'session' | 'persistent' } | { interventionKey: string; answers: string[] }): Promise<void>;
  externalSessionsAck(input: { externalSessionId: string; turnId: string }): Promise<void>;
  externalSessionsList(): Promise<Array<ExternalSession & { canOpenNative: boolean }>>;
  externalSessionsContinue(input: { externalSessionId: string; sourceDispatchId: string } &
    ({ action: 'verify_mobile' } | { action: 'message'; text: string })): Promise<Pick<ExternalDispatch, 'receiptState' | 'deliveryMode'>>;
  externalSessionsRetry(input: { externalSessionId: string; dispatchId: string; receiptState: 'unknown' | 'failed'; withContext?: true }): Promise<ExternalSession['dispatches'][number]['receiptState']>;
  externalSessionsOpenNative(input: { externalSessionId: string }): Promise<NativeResult>;
  externalSessionsSetFollow(input: { externalSessionId: string; followState: ExternalSession['followState'] }): Promise<void>;
  externalAgentsGetState(): Promise<ExternalState>;
  externalAgentsUpdateSettings(input: ExternalUpdate): Promise<ExternalState>;
  proactivityState(): Promise<ProactivityActiveState>;
  proactivityUpdateSettings(input: ProactivitySettingsPatch): Promise<ProactivitySettings>;
  proactivityCancelCommitment(input: { commitmentId: string }): Promise<ProactivityActiveState>;
  proactivityRespondOffer(input: {
    offerId: string;
    action: OfferResponseAction;
  }): Promise<{ snapshot: ProactivityActiveState; outcome: OfferHostOutcome }>;
  proactivityConsumeOffer(input: { offerId: string }): Promise<ProactivityActiveState>;
  proactivityCreateMute(input: {
    scopeKind: MuteScopeKind;
    scopeKey: string;
    label: string;
    durationHours?: number | null;
  }): Promise<ProactivityActiveState>;
  proactivityRevokeMute(input: { muteId: string }): Promise<ProactivityActiveState>;
  mcpList(): Promise<McpSnapshot>;
  mcpUpsert(input: McpUpsertInput): Promise<McpSnapshot>;
  mcpImportJson(input: { json: string }): Promise<McpSnapshot>;
  mcpDelete(input: { serverId: string }): Promise<McpSnapshot>;
  mcpTest(input: { serverId: string }): Promise<McpTestResult>;
  mcpTrustEnable(input: { serverId: string; expectedFingerprint: string }): Promise<McpSnapshot>;
  mcpSetEnabled(input: { serverId: string; enabled: boolean }): Promise<McpSnapshot>;
  mcpSetToolEnabled(input: { serverId: string; toolName: string; enabled: boolean }): Promise<McpSnapshot>;
  getPathForFile(file: File): string;
  onCompanionEvent(listener: (event: CompanionEvent) => void): () => void;
  onVoiceState(listener: (state: VoiceStateSnapshot) => void): () => void;
  onVoiceTranscriptDraft(listener: (draft: VoiceTranscriptDraftEvent) => void): () => void;
  onProactivityChanged(listener: (state: ProactivityActiveState) => void): () => void;
}
