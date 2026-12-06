import type { AgentState, AgentModelSettings, PiModelSelection } from '../pi/pi-contract.ts';
import type { UserAnswer } from '../storage/domain.ts';
import type {
  BrowserBridgeInfo, BrowserTreeSnapshot, FocusBrowserTabInput, OpenBrowserTabInput,
  RespondBrowserPairingInput, RevokeBrowserPairingInput,
} from '../browser/browser-bridge-contract.ts';
import type {
  AppTheme, CompanionEvent, CompanionHandoff, CompanionHotkey, CompanionMode, CompanionWindowState, MainWindowView,
  MoveCompanionInput, OpenMainWindowInput, ResizeCompanionInput, SetAppPreferencesInput, SetCompanionDraftDirtyInput,
  SetCompanionHotkeyInput, SetCompanionModeInput, SetCompanionVisibleInput, SettingsSection, WindowRole,
} from './window-topology.ts';
import type {
  TaskDetail, TaskSubmission, TaskSubmissionCheck, TaskSummary, UsageFilter, UsageSummary, WorkspaceSnapshot,
} from '../storage/workspace-contract.ts';
import type {
  CaptureScreenInput, ScreenPermissionStatus, ScreenSettings, ScreenWindowSource,
  StageImageAttachmentInput, StagedImageView,
} from '../screen/screen-contract.ts';

export type { AppTheme, CompanionEvent, CompanionHandoff, CompanionHotkey, CompanionMode, CompanionWindowState, MainWindowView,
  MoveCompanionInput, OpenMainWindowInput, ResizeCompanionInput, SetAppPreferencesInput, SetCompanionDraftDirtyInput,
  SetCompanionHotkeyInput, SetCompanionModeInput, SetCompanionVisibleInput, SettingsSection, WindowRole };
export type BrowserTarget = FocusBrowserTabInput;
export type OpenExternalUrlInput = { url: string };
export type TestProviderConnectionInput = { provider: string; model: string };
export type ConnectionTestResult = { ok: boolean; latencyMs: number; message: string };
export type RevealAppDirectoryInput = { kind: 'data' | 'logs' };
export type BridgeResult<T> = { ok: true; value: T } | { ok: false; error: { code: string; message: string } };
export type RendererDiagnosticEvent = 'renderer.error' | 'renderer.unhandledrejection';

export interface GoalLeadApi {
  getWorkspace(): Promise<WorkspaceSnapshot>;
  getTask(input: { taskId: string }): Promise<TaskDetail>;
  createTask(input: { title: string; model?: PiModelSelection; operationId?: string }): Promise<TaskSummary>;
  renameTask(input: { taskId: string; title: string }): Promise<TaskSummary>;
  archiveTask(input: { taskId: string; archived: boolean }): Promise<TaskSummary>;
  sendTaskMessage(input: {
    taskId: string; sessionId?: string; text: string; requestId: string; target?: BrowserTarget;
    stagedImageIds?: string[];
  }): Promise<{ runId: string }>;
  getTaskSubmission(input: TaskSubmissionCheck): Promise<TaskSubmission>;
  reviewBrowserOutcome(input: { taskId: string }): Promise<TaskSummary>;
  pauseTask(input: { taskId: string }): Promise<TaskSummary>;
  cancelTask(input: { taskId: string }): Promise<TaskSummary>;
  exitTask(input: { taskId: string }): Promise<void>;
  deleteTask(input: { taskId: string }): Promise<void>;
  interveneTask(input: {
    taskId: string; sessionId?: string; text: string; requestId: string; target?: BrowserTarget;
    stagedImageIds?: string[];
  }): Promise<{ runId: string }>;
  respondToTaskRequest(input: { taskId: string; sessionId: string; requestId: string; answer: UserAnswer }): Promise<void>;
  respondToTaskPlan(input: { taskId: string; sessionId: string; planId: string; revision: number; accepted: boolean }): Promise<void>;
  getTaskScreenshot(input: { taskId: string; sessionId: string; eventId: number; path: string }): Promise<string>;
  getUsage(input?: UsageFilter): Promise<UsageSummary>;
  reportRendererEvent(input: { event: RendererDiagnosticEvent; errorName?: string }): Promise<void>;
  getAgentState(): Promise<AgentState>;
  selectModel(input: AgentModelSettings & { taskId?: string }): Promise<AgentState>;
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
  focusBrowserTab(input: FocusBrowserTabInput): Promise<void>;
  openBrowserTab(input: OpenBrowserTabInput): Promise<{ tabId: number }>;
  getCompanionState(): Promise<CompanionWindowState>;
  setCompanionMode(input: SetCompanionModeInput): Promise<CompanionWindowState>;
  setCompanionHotkey(input: SetCompanionHotkeyInput): Promise<CompanionWindowState>;
  setCompanionVisible(input: SetCompanionVisibleInput): Promise<CompanionWindowState>;
  resetCompanionPosition(): Promise<CompanionWindowState>;
  moveCompanion(input: MoveCompanionInput): Promise<CompanionWindowState>;
  resizeCompanion(input: ResizeCompanionInput): Promise<CompanionWindowState>;
  showCompanionMenu(): Promise<void>;
  setCompanionDraftDirty(input: SetCompanionDraftDirtyInput): Promise<void>;
  setAppPreferences(input: SetAppPreferencesInput): Promise<CompanionWindowState>;
  openMainWindow(input?: OpenMainWindowInput): Promise<void>;
  acknowledgeCompanionHandoff(input: { handoffId: string; ok?: boolean }): Promise<void>;
  openExternalUrl(input: OpenExternalUrlInput): Promise<void>;
  getScreenSettings(): Promise<ScreenSettings>;
  setScreenSettings(input: ScreenSettings): Promise<ScreenSettings>;
  getScreenPermission(): Promise<ScreenPermissionStatus>;
  openScreenPermissionSettings(): Promise<void>;
  listScreenWindows(): Promise<ScreenWindowSource[]>;
  captureScreen(input: CaptureScreenInput): Promise<StagedImageView>;
  stageImageAttachment(input: StageImageAttachmentInput): Promise<StagedImageView>;
  getStagedImages(input: { ids: string[] }): Promise<StagedImageView[]>;
  adoptStagedImages(input: { ids: string[]; discardIds: string[] }): Promise<StagedImageView[]>;
  discardStagedImage(input: { id: string }): Promise<void>;
  getPathForFile(file: File): string;
  onCompanionEvent(listener: (event: CompanionEvent) => void): () => void;
}
