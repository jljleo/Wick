import { create } from 'zustand';
import type {
  BrowserTarget, CognitionActionCommand, CognitionActionResult, CognitionInspectionSnapshot, CognitionSettings,
  CognitionSettingsPatch, CompanionEvent, CompanionHandoff, CompanionWindowState, DreamRunReport,
  MainWindowView, MuteScopeKind, OfferHostOutcome, OfferResponseAction, ProactivityActiveState,
  ProactivitySettings, ProactivitySettingsPatch, SettingsSection,
  VoiceStateSnapshot, VoiceTranscriptDraftEvent,
} from '../../electron/contract.ts';
import type { AgentState } from '../../pi/pi-contract.ts';
import type { BrowserBridgeInfo, BrowserTreeSnapshot } from '../../browser/browser-bridge-contract.ts';
import type { HomeDetail, TaskDetail, TaskSummary, WorkspaceSnapshot } from '../../storage/workspace-contract.ts';
import type {
  CaptureScreenInput,
  ScreenPermissionStatus,
  ScreenWindowSource,
  StagedImageSource,
  StagedImageView,
} from '../../screen/screen-contract.ts';
import type { RejectedFileContext, StagedFileContextView } from '../../local/local-contract.ts';
import { applyDocumentTheme, getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { evictTaskScreenshots } from '../lib/screenshot-cache.ts';

const clearedError = { lastError: null, lastErrorScope: null } as const;
export const HOME_TITLE = 'Wick · 专属对话';

export interface PendingInterventionItem {
  interventionKey: string;
  taskId: string;
  taskTitle: string;
  sessionId: string;
  kind: 'plan' | 'input' | 'approval' | 'needs_review';
  updatedAt: string;
  summary: string;
  requestId?: string;
  planId?: string;
  revision?: number;
  approvalId?: string;
  capability?: string;
  targetApp?: string;
  targetElement?: string;
  riskReason?: string;
  detailLines?: string[];
  sandboxWarning?: string;
  grantScopeOptions?: Array<'task' | 'persistent'>;
  grantedScope?: 'task' | 'persistent';
}

export function needsBrowserOutcomeReview(
  task: Pick<TaskSummary, 'browserOutcomeUncertain' | 'latestRun' | 'browserOutcomeReviewedRunId'>,
): boolean {
  return task.browserOutcomeUncertain === true && task.latestRun !== null
    && task.browserOutcomeReviewedRunId !== task.latestRun.id;
}

export const needsOutcomeReview = needsBrowserOutcomeReview;

export function selectWorkTasks(tasks: TaskSummary[], homeTaskId: string | null): TaskSummary[] {
  return tasks.filter(task => task.id !== homeTaskId);
}

export function selectPendingInterventions(tasks: TaskSummary[], homeTaskId: string | null = null): PendingInterventionItem[] {
  return selectWorkTasks(tasks, homeTaskId).filter(task => task.archivedAt === null)
    .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
    .flatMap(task => {
      const base = { taskId: task.id, taskTitle: task.title, updatedAt: task.updatedAt };
      const items: PendingInterventionItem[] = [];
      for (const pending of task.pending) {
        const { interventionKey } = pending;
        if (!interventionKey) continue;
        if (pending.plan) items.push({ ...base, interventionKey, sessionId: pending.sessionId, kind: 'plan', summary: pending.plan.summary,
          planId: pending.plan.planId, revision: pending.plan.revision });
        if (pending.request) items.push({ ...base, interventionKey, sessionId: pending.sessionId, kind: 'input', summary: pending.request.prompt,
          requestId: pending.request.requestId });
        if (pending.approval) items.push({ ...base, interventionKey, sessionId: pending.sessionId, kind: 'approval',
          summary: pending.approval.actionSummary, approvalId: pending.approval.approvalId,
          capability: pending.approval.capability,
          targetApp: pending.approval.targetApp, targetElement: pending.approval.targetElement,
          riskReason: pending.approval.riskReason,
          ...(pending.approval.detailLines ? { detailLines: [...pending.approval.detailLines] } : {}),
          ...(pending.approval.sandboxWarning ? { sandboxWarning: pending.approval.sandboxWarning } : {}),
          ...(pending.approval.grantScopeOptions ? { grantScopeOptions: [...pending.approval.grantScopeOptions] } : {}),
          ...(pending.approval.grantedScope ? { grantedScope: pending.approval.grantedScope } : {}) });
      }
      if (needsOutcomeReview(task) && task.latestRun && task.reviewInterventionKey) {
        items.push({ ...base, interventionKey: task.reviewInterventionKey, sessionId: task.latestRun.agentId,
          kind: 'needs_review', summary: '请核对外部执行结果' });
      }
      return items;
    });
}

export function sameStagedImageIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

type SyncScope = 'workspace' | 'agent' | 'browser' | 'preferences' | 'voice';
type Navigation = { view: MainWindowView; taskId?: string; settingsSection?: SettingsSection; resetTask?: boolean };
export type ScreenInputScope = 'companion' | `companion:${string}` | 'permanent' | 'draft' | `task:${string}`;
type TransferBatch = { images: File[]; others: File[] };

export interface ScreenContextState {
  stagedImages: StagedImageView[];
  windows: ScreenWindowSource[];
  busy: boolean;
  error: string | null;
  permissionError: boolean;
  /** 每次清空/整体换图都前进；异步暂存完成时据此判断自己是否已过期。 */
  stagingEpoch: number;
  submitted?: { taskId: string; runId: string; imageIds: string[] };
}

export interface FileContextState {
  items: StagedFileContextView[];
  rejected: RejectedFileContext[];
  pending: number;
  busy: boolean;
  error: string | null;
  /** Advanced on a full clear/scope switch so late host responses cannot land in a new draft. */
  stagingEpoch: number;
}

/** Locally held `refine` context: the host owns the reference, the renderer owns the prefilled text. */
export interface OfferRefineDraft {
  offerId: string;
  taskId: string | null;
  title: string;
  reason: string;
  actionLabel: string | null;
  text: string;
}

interface AppStore {
  hydrated: boolean;
  bootstrapFailed: boolean;
  companionState: CompanionWindowState | null;
  workspace: WorkspaceSnapshot | null;
  homeDetail: HomeDetail | null;
  submittedByRun: Record<string, { scope: ScreenInputScope; taskId: string; runId: string; imageIds: string[] }>;
  agentState: AgentState | null;
  browserTree: BrowserTreeSnapshot | null;
  browserBridgeInfo: BrowserBridgeInfo | null;
  screenContexts: Record<string, ScreenContextState>;
  fileContexts: Record<string, FileContextState>;
  taskDetails: Record<string, TaskDetail>;
  activeNavigation: Navigation | null;
  proactivity: ProactivityActiveState | null;
  proactivityBusy: boolean;
  proactivityError: string | null;
  proactivityNotice: string | null;
  offerRefine: OfferRefineDraft | null;
  cognitionOpen: boolean;
  cognitionSnapshot: CognitionInspectionSnapshot | null;
  cognitionSettings: CognitionSettings | null;
  cognitionBusy: boolean;
  cognitionError: string | null;
  cognitionNotice: string | null;
  companionHandoff: CompanionHandoff | null;
  voiceState: VoiceStateSnapshot | null;
  voiceDrafts: VoiceTranscriptDraftEvent[];
  voiceDraft: VoiceTranscriptDraftEvent | null;
  lastError: string | null;
  lastErrorScope: SyncScope | null;
  bootstrap(): Promise<() => void>;
  reloadAll(): Promise<void>;
  retryLastError(): Promise<void>;
  reportError(scope: SyncScope, error: unknown): void;
  refreshWorkspace(): Promise<WorkspaceSnapshot>;
  refreshHome(): Promise<HomeDetail>;
  sendHomeMessage(input: { text: string; requestId?: string; target?: BrowserTarget; stagedImageIds?: string[]; stagedFileContextIds?: string[] }): Promise<HomeDetail>;
  reassignContinuedTask(dispatchId: string): Promise<{ task: TaskSummary; home: HomeDetail }>;
  refreshTask(taskId: string): Promise<TaskDetail>;
  respondToTaskApproval(input: { taskId: string; sessionId: string; approvalId: string; approved: boolean;
    grantScope?: 'task' | 'persistent' }): Promise<void>;
  refreshAgent(): Promise<AgentState>;
  refreshBrowser(): Promise<void>;
  refreshCompanion(): Promise<CompanionWindowState>;
  captureScreen(scope: ScreenInputScope, input: CaptureScreenInput): Promise<void>;
  listScreenWindows(scope: ScreenInputScope): Promise<boolean>;
  stageImageFiles(scope: ScreenInputScope, files: File[], source: Extract<StagedImageSource, 'paste' | 'drop'>): Promise<void>;
  stageFileContextPaths(scope: ScreenInputScope, paths: string[], taskId?: string): Promise<boolean>;
  stageFileContextFiles(scope: ScreenInputScope, files: File[], taskId?: string): Promise<boolean>;
  stageTransfer(scope: ScreenInputScope, source: 'paste' | 'drop', batch: Promise<TransferBatch>): Promise<(TransferBatch & { stagedFiles: boolean }) | null>;
  pickLocalFiles(scope: ScreenInputScope, mode: 'file' | 'directory', taskId?: string): Promise<void>;
  adoptFileContext(scope: ScreenInputScope, ids: string[], taskId?: string, replace?: boolean): Promise<boolean>;
  discardFileContext(scope: ScreenInputScope, id: string): Promise<void>;
  clearFileContextsForScope(scope: ScreenInputScope, ids?: string[]): void;
  moveCreatedTaskAttachments(taskId: string, imageIds: string[], fileIds: string[]): void;
  clearFileContextError(scope: ScreenInputScope): void;
  trackImageSubmission(scope: ScreenInputScope, submission: { taskId: string; runId: string; imageIds: string[] }): void;
  discardStagedImage(scope: ScreenInputScope, id: string): Promise<void>;
  adoptStagedImages(scope: ScreenInputScope, imageIds: string[]): Promise<boolean>;
  clearStagedImagesForScope(scope: ScreenInputScope, imageIds?: string[]): void;
  clearScreenError(scope: ScreenInputScope): void;
  clearNavigation(): void;
  refreshProactivity(): Promise<ProactivityActiveState | null>;
  updateProactivitySettings(patch: ProactivitySettingsPatch): Promise<ProactivitySettings>;
  cancelProactivityCommitment(commitmentId: string): Promise<void>;
  createProactivityMute(input: {
    scopeKind: MuteScopeKind; scopeKey: string; label: string; durationHours?: number | null;
  }): Promise<void>;
  revokeProactivityMute(muteId: string): Promise<void>;
  setProactivityNotice(notice: string | null): void;
  setProactivityError(error: string | null): void;
  clearProactivityFeedback(): void;
  respondToOffer(offerId: string, action: OfferResponseAction): Promise<OfferHostOutcome>;
  consumeProactivityOffer(offerId: string): Promise<void>;
  ackDelivery(taskId: string): Promise<void>;
  setFocusedTask(taskId: string | null): Promise<void>;
  clearOfferRefine(): void;
  openCognition(): Promise<void>;
  closeCognition(): void;
  refreshCognition(): Promise<void>;
  applyCognitionAction(command: CognitionActionCommand): Promise<CognitionActionResult>;
  updateCognitionSettings(patch: CognitionSettingsPatch): Promise<CognitionSettings>;
  triggerCognitionDream(): Promise<DreamRunReport>;
  setCognitionNotice(notice: string | null): void;
  setCognitionError(error: string | null): void;
  clearCognitionFeedback(): void;
  consumeCompanionHandoff(): CompanionHandoff | null;
  refreshVoice(): Promise<VoiceStateSnapshot>;
  consumeVoiceDraft(match?: (draft: VoiceTranscriptDraftEvent) => boolean): VoiceTranscriptDraftEvent | null;
  forgetTask(taskId: string): void;
  clearError(): void;
  resetForTest(): void;
}

const initial = () => ({
  hydrated: false, bootstrapFailed: false, companionState: null, workspace: null, homeDetail: null, submittedByRun: {}, agentState: null,
  browserTree: null, browserBridgeInfo: null, screenContexts: {}, fileContexts: {}, taskDetails: {}, activeNavigation: null,
  proactivity: null, proactivityBusy: false, proactivityError: null, proactivityNotice: null,
  offerRefine: null,
  cognitionOpen: false, cognitionSnapshot: null, cognitionSettings: null, cognitionBusy: false,
  cognitionError: null, cognitionNotice: null,
  companionHandoff: null, voiceState: null, voiceDrafts: [], voiceDraft: null, ...clearedError,
});

const emptyScreenContext = (): ScreenContextState => ({
  stagedImages: [],
  windows: [],
  busy: false,
  error: null,
  permissionError: false,
  stagingEpoch: 0,
});

const emptyFileContext = (): FileContextState => ({ items: [], rejected: [], pending: 0, busy: false, error: null, stagingEpoch: 0 });

const stagedMimeTypes = new Set<StagedImageView['mimeType']>([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);

const mimeByExtension: Record<string, StagedImageView['mimeType']> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
};

function stagedMimeType(file: File): StagedImageView['mimeType'] {
  if (stagedMimeTypes.has(file.type as StagedImageView['mimeType'])) {
    return file.type as StagedImageView['mimeType'];
  }
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const mimeType = mimeByExtension[extension];
  if (!mimeType) throw new Error('仅支持 PNG、JPEG、GIF 或 WebP 图片。');
  return mimeType;
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(reader.error ?? new Error('无法读取图片。'));
    reader.onload = () => {
      if (typeof reader.result !== 'string') {
        reject(new Error('无法读取图片。'));
        return;
      }
      const comma = reader.result.indexOf(',');
      resolve(comma >= 0 ? reader.result.slice(comma + 1) : reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function permissionFailure(error: unknown): boolean {
  const failure = formatUiError(error);
  return failure.code === 'WICK_403'
    || /屏幕录制|录屏|screen recording|permission|denied|not-determined/i.test(failure.message);
}

function permissionGuidance(status: ScreenPermissionStatus): string | null {
  if (status === 'restricted') {
    return '系统策略限制了屏幕录制权限，请检查设备管理设置后重试。';
  }
  return null;
}

function hasTaskChanged(previous: TaskSummary, current: TaskSummary): boolean {
  return previous.updatedAt !== current.updatedAt
    || previous.status !== current.status
    || previous.action !== current.action
    || previous.latestRun?.id !== current.latestRun?.id
    || previous.latestRun?.status !== current.latestRun?.status
    || previous.pending.length !== current.pending.length
    || previous.browserOutcomeReviewedRunId !== current.browserOutcomeReviewedRunId;
}

const TASK_DETAIL_LIMIT = 12;

function cognitionActionNotice(command: CognitionActionCommand): string {
  if (command.action === 'remember') return '已记住这条偏好。';
  if (command.action === 'correct') return '偏好已更新。';
  if (command.action === 'retract') return '已停止使用该偏好，原对话记录仍保留。';
  if (command.action === 'track_attention') return '已加入关注。';
  return '关注状态已更新。';
}

function cognitionDreamNotice(report: DreamRunReport): string {
  switch (report.status) {
    case 'committed':
      return `整理完成：新增 ${report.addedInferred} 条，收窄 ${report.narrowedCount} 条，过期 ${report.expiredCount} 条。`;
    case 'skipped_no_delta': return '暂时没有新的对话需要整理。';
    case 'skipped_disabled': return '个人认知或空闲整理已关闭。';
    case 'skipped_daily_cap': return '今天的整理次数已达上限。';
    case 'skipped_power': return '当前不满足空闲或电源条件。';
    case 'aborted': return '整理已中断，未提交任何草稿。';
    case 'discarded_conflict': return '整理草稿与最新修改冲突，已丢弃。';
    case 'failed': return report.error ?? '整理失败，请稍后再试。';
  }
}

export const useAppStore = create<AppStore>((set, get) => {
  const inFlightSync = new Set<SyncScope>();
  const queuedSync = new Set<SyncScope>();
  const inFlightTasks = new Map<string, Promise<TaskDetail>>();
  let inspectedArchivedId: string | null = null;
  // 同一个任务先后两次拉取可能乱序返回，只允许最新一次写回。
  const taskGenerations = new Map<string, number>();
  // 只有真正在快照里出现过、随后又消失的任务才算“已删除”，否则新提交会在落库前被误清。
  const seenTaskIds = new Set<string>();
  let reloadGeneration = 0;
let retrying = false;

  /** 详情上限：按写入顺序淘汰最早的条目，长期不关窗口不会无限增长。 */
  const trimTaskDetails = (details: Record<string, TaskDetail>): Record<string, TaskDetail> => {
    const ids = Object.keys(details);
    if (ids.length <= TASK_DETAIL_LIMIT) return details;
    const keep = new Set(ids.slice(-TASK_DETAIL_LIMIT));
    return Object.fromEntries(Object.entries(details).filter(([id]) => keep.has(id)));
  };

  const patchScreenContext = (
    scope: ScreenInputScope,
    patch: Partial<ScreenContextState> | ((current: ScreenContextState) => Partial<ScreenContextState>),
  ) => {
    set(state => {
      const current = state.screenContexts[scope] ?? emptyScreenContext();
      return {
        screenContexts: {
          ...state.screenContexts,
          [scope]: { ...current, ...(typeof patch === 'function' ? patch(current) : patch) },
        },
      };
    });
  };

  const patchFileContext = (
    scope: ScreenInputScope,
    patch: Partial<FileContextState> | ((current: FileContextState) => Partial<FileContextState>),
  ) => {
    set(state => {
      const current = state.fileContexts[scope] ?? emptyFileContext();
      return {
        fileContexts: {
          ...state.fileContexts,
          [scope]: { ...current, ...(typeof patch === 'function' ? patch(current) : patch) },
        },
      };
    });
  };

  // 选择、粘贴和拖入可以重叠。旧草稿的回调不能解锁新草稿。
  const beginFilePreparation = (scope: ScreenInputScope) => {
    const epoch = get().fileContexts[scope]?.stagingEpoch ?? 0;
    patchFileContext(scope, current => ({ pending: current.pending + 1, busy: true, error: null }));
    const finish = () => {
      if (get().fileContexts[scope]?.stagingEpoch !== epoch) return;
      patchFileContext(scope, current => ({ pending: current.pending - 1, busy: current.pending > 1 }));
    };
    return { epoch, finish };
  };

  const fileHostScope = (scope: ScreenInputScope, taskId?: string) => {
    if (scope === 'companion' || scope.startsWith('companion:')) return { scope: 'companion' as const };
    if (scope.startsWith('task:')) {
      return { scope: 'task' as const, taskId: taskId ?? scope.slice('task:'.length) };
    }
    return { scope: 'workbench' as const };
  };

  const runScopeSync = async (scope: SyncScope, isActive: () => boolean) => {    if (inFlightSync.has(scope)) {
      queuedSync.add(scope);
      return;
    }
    inFlightSync.add(scope);
    try {
      const api = getDesktopApi();
      if (scope === 'workspace') {
        const [workspace, homeDetail] = await Promise.all([
          api.getWorkspace(),
          api.getHome().catch(() => null),
        ]);
        if (!isActive()) return;
        const currentDetails = get().taskDetails;
        const allIds = new Set(workspace.tasks.map(task => task.id));
        const activeIds = new Set(workspace.tasks.filter(task => task.archivedAt === null).map(task => task.id));
        const nextDetails: Record<string, TaskDetail> = {};
        for (const [id, detail] of Object.entries(currentDetails)) {
          if (activeIds.has(id) || (allIds.has(id) && id === inspectedArchivedId)) nextDetails[id] = detail;
        }
        const changedTasks = workspace.tasks.filter(task => {
          if (task.archivedAt !== null && task.id !== inspectedArchivedId) return false;
          const cached = nextDetails[task.id];
          return cached ? (task.status === 'running' || hasTaskChanged(cached.task, task)) : false;
        });
        set(state => ({ workspace, ...(homeDetail ? { homeDetail } : {}), taskDetails: trimTaskDetails(nextDetails), ...clearedError }));
        await reconcileImageSubmissions(workspace);
        if (changedTasks.length) {
          // One deleted or unreadable task must not drop the whole refresh.
          const results = await Promise.allSettled(changedTasks.map(task => api.getTask({ taskId: task.id })));
          const details = results.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []));
          if (isActive()) {
            set(state => ({
              taskDetails: trimTaskDetails({
                ...state.taskDetails,
                ...Object.fromEntries(details
                  .filter(detail => allIds.has(detail.task.id))
                  .map(detail => [detail.task.id, detail])),
              }),
              lastError: null,
              lastErrorScope: null,
            }));
          }
        }
        // 对话里的 manage_memory 写入会触发 workspace 同步；面板打开时顺手刷新投影。
        if (isActive() && get().cognitionOpen) await get().refreshCognition();
      } else if (scope === 'agent') {
        const agentState = await api.getAgentState();
        if (isActive()) set({ agentState, ...clearedError });
      } else if (scope === 'browser') {
        const [browserTree, browserBridgeInfo] = await Promise.all([api.getBrowserTree(), api.getBrowserBridgeInfo()]);
        if (isActive()) set({ browserTree, browserBridgeInfo, ...clearedError });
      } else if (scope === 'voice') {
        // 语音失败的重试必须重新问语音状态；伴侣状态里没有 phase/error 字段。
        const voiceState = await api.getVoiceState();
        if (isActive()) set({ voiceState, ...clearedError });
      } else {
        const companionState = await api.getCompanionState();
        if (isActive()) {
          applyDocumentTheme(companionState.theme, companionState.reduceMotion);
          set({ companionState, ...clearedError });
        }
        // The island projection and the proactivity control surface are fed by different host events;
        // a preferences check-in is the cheap place to re-align both.
        if (isActive()) void get().refreshProactivity();
      }
    } catch (error) {
      if (isActive()) set({ lastError: formatUiError(error).message, lastErrorScope: scope });
    } finally {
      inFlightSync.delete(scope);
      if (queuedSync.has(scope) && isActive()) {
        queuedSync.delete(scope);
        void runScopeSync(scope, isActive);
      } else {
        queuedSync.delete(scope);
      }
    }
  };

  const remainingSubmittedForScope = (
    submittedByRun: AppStore['submittedByRun'],
    scope: ScreenInputScope,
  ): ScreenContextState['submitted'] => {
    const entries = Object.values(submittedByRun).filter(entry => entry.scope === scope);
    const latest = entries.at(-1);
    return latest ? { taskId: latest.taskId, runId: latest.runId, imageIds: latest.imageIds } : undefined;
  };

  const reconcileImageSubmissions = async (workspace: WorkspaceSnapshot) => {
    const home = workspace.home ?? get().homeDetail?.home;
    const allTasks = [...workspace.tasks, ...(home ? [home] : [])];
    for (const task of allTasks) seenTaskIds.add(task.id);
    for (const [runId, submitted] of Object.entries(get().submittedByRun)) {
      const task = allTasks.find(candidate => candidate.id === submitted.taskId);
      const scope = submitted.scope;
      if (!task && seenTaskIds.delete(submitted.taskId)) {
        // 任务确实存在过又被删除：提交记录必须立即清掉，否则每次同步都会重试一个不存在的任务。
        let nextByRun: AppStore['submittedByRun'] = {};
        set(state => {
          const { [runId]: _removed, ...rest } = state.submittedByRun;
          nextByRun = rest;
          return { submittedByRun: rest };
        });
        patchScreenContext(scope, current => ({
          submitted: current.submitted?.runId === submitted.runId
            ? remainingSubmittedForScope(nextByRun, scope)
            : current.submitted,
        }));
        continue;
      }
      if (!task) continue;
      let detail: TaskDetail | null = null;
      let run = task.latestRun;
      if (run?.id !== submitted.runId) {
        try {
          detail = await getDesktopApi().getTask({ taskId: task.id });
          run = detail.runs.find(candidate => candidate.id === submitted.runId) ?? null;
        } catch {
          continue;
        }
      }
      if (!run || run.id !== submitted.runId || run.status === 'running') continue;
      let committed = run.status === 'succeeded';
      if (!committed) {
        if (!detail) {
          try {
            detail = await getDesktopApi().getTask({ taskId: task.id });
          } catch {
            continue;
          }
        }
        committed = detail.events.some(event =>
          event.runId === submitted.runId && Boolean(event.screenAttachments?.length));
      }
      let nextByRun: AppStore['submittedByRun'] = {};
      set(state => {
        const { [runId]: _removed, ...rest } = state.submittedByRun;
        nextByRun = rest;
        return { submittedByRun: rest };
      });
      if (scope) {
        patchScreenContext(scope as ScreenInputScope, current => ({
          stagedImages: committed
            ? current.stagedImages.filter(image => !submitted.imageIds.includes(image.id))
            : current.stagedImages,
          submitted: current.submitted?.runId === submitted.runId
            ? remainingSubmittedForScope(nextByRun, scope)
            : current.submitted,
        }));
      }
    }
  };

  return {
    ...initial(),
    async bootstrap() {
      const api = getDesktopApi();
      let active = true;
      inFlightSync.clear();
      queuedSync.clear();
      inspectedArchivedId = null;
      const changed = new Set<'state' | SyncScope>();
      const unsubscribe = api.onCompanionEvent((event: CompanionEvent) => {
        if (!active) return;
        if (event.kind === 'state') {
          changed.add('state');
          applyDocumentTheme(event.state.theme, event.state.reduceMotion);
          set({ companionState: event.state });
        } else if (event.kind === 'navigate') {
          set({
            activeNavigation: { view: event.view, taskId: event.taskId, settingsSection: event.settingsSection, resetTask: event.resetTask },
            cognitionOpen: false,
            ...(event.handoff ? { companionHandoff: event.handoff } : {}),
          });
        } else if (event.kind === 'sync') {
          changed.add(event.scope);
          void runScopeSync(event.scope, () => active);
        } else if (event.kind === 'voice-submitted') {
          const staged = event.scope === 'companion' && event.imageIds.length
            ? Object.entries(get().screenContexts).find(([key, context]) => key.startsWith('companion:')
              && context.stagedImages.some(image => event.imageIds.includes(image.id))) : undefined;
          get().trackImageSubmission((staged?.[0] as ScreenInputScope | undefined) ?? event.scope, {
            taskId: event.taskId,
            runId: event.runId,
            imageIds: event.imageIds,
          });
        }
      });
      const unsubscribeVoice = api.onVoiceState(state => {
        if (!active) return;
        const shouldClearVoiceBanner = state.phase !== 'error' && get().lastErrorScope === 'voice';
        set({
          voiceState: state,
          ...(shouldClearVoiceBanner ? clearedError : {}),
        });
      });
      const unsubscribeDraft = api.onVoiceTranscriptDraft(draft => {
        if (!active) return;
        if (draft.target.kind === 'task' && draft.reason === 'send_failed' && draft.stagedImageIds?.length) {
          get().moveCreatedTaskAttachments(draft.target.taskId, draft.stagedImageIds, []);
        }
        const voiceDrafts = [...get().voiceDrafts, draft].slice(-20);
        set({ voiceDrafts, voiceDraft: voiceDrafts[0] ?? null });
      });
      const unsubscribeProactivity = api.onProactivityChanged(state => {
        if (!active) return;
        const refine = get().offerRefine;
        const stillActive = refine ? state.activeOffers.some(offer => offer.id === refine.offerId) : false;
        set({
          proactivity: state,
          ...(refine && !stillActive ? { offerRefine: null } : {}),
        });
      });
      try {
        const [companionState, workspace, agentState, browserTree, browserBridgeInfo, voiceState, homeDetail, proactivity] = await Promise.all([
          api.getCompanionState(), api.getWorkspace(), api.getAgentState(), api.getBrowserTree(), api.getBrowserBridgeInfo(), api.getVoiceState(),
          api.getHome().catch(() => null),
          api.proactivityState().catch(() => null),
        ]);
        if (active) {
          if (!changed.has('state') && !changed.has('preferences')) applyDocumentTheme(companionState.theme, companionState.reduceMotion);
          const pendingNav = companionState.pendingNavigation;
          set({
            ...(!changed.has('state') && !changed.has('preferences') ? { companionState } : {}),
            ...(!changed.has('workspace') ? { workspace } : {}),
            ...(!changed.has('agent') ? { agentState } : {}),
            ...(!changed.has('browser') ? { browserTree, browserBridgeInfo } : {}),
            voiceState,
            ...(homeDetail ? { homeDetail } : {}),
            ...(proactivity && !get().proactivity ? { proactivity } : {}),
            ...(pendingNav && !get().activeNavigation
              ? {
                activeNavigation: {
                  view: pendingNav.view ?? 'workbench',
                  taskId: pendingNav.taskId,
                  settingsSection: pendingNav.settingsSection,
                  resetTask: pendingNav.resetTask,
                },
                cognitionOpen: false,
                ...(pendingNav.handoff ? { companionHandoff: pendingNav.handoff } : {}),
              }
              : {}),
            hydrated: true,
            bootstrapFailed: false,
            lastError: null,
          });
        }
      } catch (error) {
        if (active) set({ hydrated: true, bootstrapFailed: true, lastError: formatUiError(error).message });
      }
      return () => { active = false; unsubscribe(); unsubscribeVoice(); unsubscribeDraft(); unsubscribeProactivity(); };
    },
    async reloadAll() {
      const api = getDesktopApi();
      // 只让最新一次 reloadAll 落地：手动刷新与重试可能并发，旧快照不得覆盖新快照。
      const generation = ++reloadGeneration;
      try {
        const [companionState, workspace, agentState, browserTree, browserBridgeInfo, voiceState, homeDetail, proactivity] = await Promise.all([
          api.getCompanionState(), api.getWorkspace(), api.getAgentState(), api.getBrowserTree(), api.getBrowserBridgeInfo(), api.getVoiceState(),
          api.getHome().catch(() => null),
          api.proactivityState().catch(() => null),
        ]);
        if (generation !== reloadGeneration) return;
        applyDocumentTheme(companionState.theme, companionState.reduceMotion);
        const pendingNav = companionState.pendingNavigation;
        set({
          companionState,
          workspace,
          agentState,
          browserTree,
          browserBridgeInfo,
          voiceState,
          ...(homeDetail ? { homeDetail } : {}),
          ...(proactivity ? { proactivity } : {}),
          ...(pendingNav && !get().activeNavigation
            ? {
              activeNavigation: {
                view: pendingNav.view ?? 'workbench',
                taskId: pendingNav.taskId,
                settingsSection: pendingNav.settingsSection,
                resetTask: pendingNav.resetTask,
              },
              ...(pendingNav.handoff ? { companionHandoff: pendingNav.handoff } : {}),
            }
            : {}),
          hydrated: true,
          bootstrapFailed: false,
          lastError: null,
          lastErrorScope: null,
        });
        await reconcileImageSubmissions(workspace);
      } catch (error) {
        if (generation !== reloadGeneration) return;
        set({ hydrated: true, bootstrapFailed: true, lastError: formatUiError(error).message, lastErrorScope: null });
      }
    },
    reportError(scope, error) {
      set({ lastError: formatUiError(error).message, lastErrorScope: scope });
    },
    async retryLastError() {
      // 连点“重试”不该堆叠请求；上一轮收尾前直接返回。
      if (retrying) return;
      retrying = true;
      // 重试结果的写入只对发起时的快照有效，用户已经在别处刷新过就别再覆盖。
      const generation = reloadGeneration;
      try {
        const scope = get().lastErrorScope;
        if (scope) {
          await runScopeSync(scope, () => generation === reloadGeneration);
          return;
        }
        await get().refreshWorkspace();
      } finally {
        retrying = false;
      }
    },
    async refreshWorkspace() {
      const workspace = await getDesktopApi().getWorkspace();
      set({ workspace, ...clearedError });
      await reconcileImageSubmissions(workspace);
      if (get().cognitionOpen) await get().refreshCognition();
      return workspace;
    },
    async refreshHome() {
      const homeDetail = await getDesktopApi().getHome();
      set({ homeDetail, ...clearedError });
      return homeDetail;
    },
    async sendHomeMessage(input) {
      const homeDetail = await getDesktopApi().sendHomeMessage(input);
      set({ homeDetail, ...clearedError });
      await get().refreshWorkspace();
      return homeDetail;
    },
    async reassignContinuedTask(dispatchId) {
      const result = await getDesktopApi().reassignContinuedTask({ dispatchId });
      set({ homeDetail: result.home, ...clearedError });
      await get().refreshWorkspace();
      return result;
    },
    async refreshTask(taskId) {
      const inFlight = inFlightTasks.get(taskId);
      if (inFlight) return inFlight;
      const generation = (taskGenerations.get(taskId) ?? 0) + 1;
      taskGenerations.set(taskId, generation);
      const request = getDesktopApi().getTask({ taskId }).then(detail => {
        if (taskGenerations.get(taskId) !== generation) return detail;
        // 只有归档任务才更新“正在查看的归档”；普通任务刷新不得把它清空。
        if (detail.task.archivedAt !== null) inspectedArchivedId = detail.task.id;
        set(state => ({ taskDetails: trimTaskDetails({ ...state.taskDetails, [taskId]: detail }), ...clearedError }));
        return detail;
      }).finally(() => { if (taskGenerations.get(taskId) === generation) inFlightTasks.delete(taskId); });
      inFlightTasks.set(taskId, request);
      return request;
    },
    async respondToTaskApproval(input) {
      await getDesktopApi().respondToTaskApproval(input);
    },
    async refreshAgent() {
      const agentState = await getDesktopApi().getAgentState();
      set({ agentState, ...clearedError });
      return agentState;
    },
    async refreshBrowser() {
      const [browserTree, browserBridgeInfo] = await Promise.all([getDesktopApi().getBrowserTree(), getDesktopApi().getBrowserBridgeInfo()]);
      set({ browserTree, browserBridgeInfo, ...clearedError });
    },
    async refreshCompanion() {
      const companionState = await getDesktopApi().getCompanionState();
      applyDocumentTheme(companionState.theme, companionState.reduceMotion);
      set({ companionState, ...clearedError });
      return companionState;
    },
    trackImageSubmission(scope, submitted) {
      patchScreenContext(scope, { submitted });
      set(state => ({
        submittedByRun: { ...state.submittedByRun, [submitted.runId]: { ...submitted, scope } },
      }));
      const workspace = get().workspace;
      if (workspace) void reconcileImageSubmissions(workspace);
    },
    async captureScreen(scope, input) {
      patchScreenContext(scope, { busy: true, error: null, permissionError: false });
      try {
        const permission: ScreenPermissionStatus = await getDesktopApi().getScreenPermission();
        const guidance = permissionGuidance(permission);
        if (guidance) {
          patchScreenContext(scope, {
            busy: false,
            error: guidance,
            permissionError: true,
          });
          return;
        }
        const image = await getDesktopApi().captureScreen(input);
        patchScreenContext(scope, current => ({
          stagedImages: [...current.stagedImages, image],
          busy: false,
          error: null,
          permissionError: false,
        }));
      } catch (error) {
        patchScreenContext(scope, {
          busy: false,
          error: formatUiError(error).message,
          permissionError: permissionFailure(error),
        });
      }
    },
    async listScreenWindows(scope) {
      patchScreenContext(scope, { busy: true, error: null, permissionError: false });
      try {
        const permission: ScreenPermissionStatus = await getDesktopApi().getScreenPermission();
        const guidance = permissionGuidance(permission);
        if (guidance) {
          patchScreenContext(scope, {
            busy: false,
            windows: [],
            error: guidance,
            permissionError: true,
          });
          return false;
        }
        const windows = await getDesktopApi().listScreenWindows();
        patchScreenContext(scope, { busy: false, windows, error: null, permissionError: false });
        return true;
      } catch (error) {
        patchScreenContext(scope, {
          busy: false,
          windows: [],
          error: formatUiError(error).message,
          permissionError: permissionFailure(error),
        });
        return false;
      }
    },
    async stageImageFiles(scope, files, source) {
      if (!files.length) return;
      const epoch = get().screenContexts[scope]?.stagingEpoch ?? 0;
      patchScreenContext(scope, { busy: true, error: null, permissionError: false });
      const settled = await Promise.allSettled(files.map(async file => {
        const mimeType = stagedMimeType(file);
        const dataBase64 = await readBase64(file);
        return getDesktopApi().stageImageAttachment({
          source,
          label: file.name || (source === 'paste' ? '粘贴图片' : '拖入图片'),
          mimeType,
          dataBase64,
        });
      }));
      const images = settled.flatMap(result => result.status === 'fulfilled' ? [result.value] : []);
      if ((get().screenContexts[scope]?.stagingEpoch ?? 0) !== epoch) {
        // 草稿已经被清空或被整体换图：这批迟到的暂存图不能落进新草稿，交还宿主。
        for (const image of images) void getDesktopApi().discardStagedImage({ id: image.id }).catch(() => {});
        return;
      }
      const failure = settled.find((result): result is PromiseRejectedResult => result.status === 'rejected');
      patchScreenContext(scope, current => ({
        stagedImages: [...current.stagedImages, ...images],
        busy: false,
        error: failure ? formatUiError(failure.reason).message : null,
        permissionError: false,
      }));
    },
    async discardStagedImage(scope, id) {
      try {
        await getDesktopApi().discardStagedImage({ id });
        patchScreenContext(scope, current => ({
          stagedImages: current.stagedImages.filter(image => image.id !== id),
          error: null,
          permissionError: false,
        }));
      } catch (error) {
        const failure = formatUiError(error);
        if (failure.code === 'WICK_404') {
          // 暂存已被宿主回收：芯片必须立刻消失，否则用户只能反复点到同一个 404。
          patchScreenContext(scope, current => ({
            stagedImages: current.stagedImages.filter(image => image.id !== id),
            error: null,
            permissionError: false,
          }));
          return;
        }
        patchScreenContext(scope, { error: failure.message, permissionError: false });
      }
    },
    async stageTransfer(scope, source, batch) {
      const imageEpoch = get().screenContexts[scope]?.stagingEpoch ?? 0;
      const { epoch, finish } = beginFilePreparation(scope);
      const current = () => get().fileContexts[scope]?.stagingEpoch === epoch
        && (get().screenContexts[scope]?.stagingEpoch ?? 0) === imageEpoch;
      try {
        const { images, others } = await batch;
        if (!current()) return null;
        const [, stagedFiles] = await Promise.all([
          get().stageImageFiles(scope, images, source),
          get().stageFileContextFiles(scope, others),
        ]);
        return current() ? { images, others, stagedFiles } : null;
      } catch (error) {
        if (current()) patchFileContext(scope, { error: formatUiError(error).message });
        return null;
      } finally {
        finish();
      }
    },
    async stageFileContextPaths(scope, paths, taskId) {
      if (!paths.length) return false;
      const current = get().fileContexts[scope]?.items ?? [];
      if (current.length + paths.length > 20) {
        patchFileContext(scope, { error: '单条消息最多附带 20 项本地文件，请先移除多余项。', rejected: [] });
        return false;
      }
      const { epoch, finish } = beginFilePreparation(scope);
      try {
        const result = await getDesktopApi().stageFileContext({ ...fileHostScope(scope, taskId), paths });
        const files = get().fileContexts[scope];
        if (files?.stagingEpoch !== epoch || files.items.length + result.items.length > 20) {
          if (files?.stagingEpoch === epoch) {
            patchFileContext(scope, { error: '单条消息最多附带 20 项本地文件，请先移除多余项。', rejected: result.rejected });
          }
          for (const item of result.items) {
            void getDesktopApi().discardFileContext({ id: item.id }).catch(() => {});
          }
          return false;
        }
        patchFileContext(scope, current => ({
          items: [...current.items, ...result.items],
          rejected: result.rejected,
          error: null,
        }));
        return result.items.length > 0;
      } catch (error) {
        if ((get().fileContexts[scope]?.stagingEpoch ?? 0) === epoch) {
          patchFileContext(scope, { error: formatUiError(error).message, rejected: [] });
        }
        return false;
      } finally {
        finish();
      }
    },
    async stageFileContextFiles(scope, files, taskId) {
      if (!files.length) return false;
      const api = getDesktopApi();
      const paths = files.flatMap(file => {
        const path = api.getPathForFile(file);
        return path ? [path] : [];
      });
      if (!paths.length) {
        patchFileContext(scope, { error: '无法获取这些文件的本地路径，请改用「选择文件」。' });
        return false;
      }
      return get().stageFileContextPaths(scope, paths, taskId);
    },
    async pickLocalFiles(scope, mode, taskId) {
      const { epoch, finish } = beginFilePreparation(scope);
      const imageEpoch = get().screenContexts[scope]?.stagingEpoch ?? 0;
      const imagesChanged = () => mode === 'file' && (get().screenContexts[scope]?.stagingEpoch ?? 0) !== imageEpoch;
      try {
        const api = getDesktopApi();
        const { items, rejected, images = [] } = await api.pickLocalFiles({ ...fileHostScope(scope, taskId), mode });
        const files = get().fileContexts[scope] ?? emptyFileContext();
        const stale = files.stagingEpoch !== epoch || imagesChanged();
        const overflow = files.items.length + items.length > 20;
        if (stale || overflow) {
          if (!stale) {
            patchFileContext(scope, {
              rejected, error: '单条消息最多附带 20 项本地文件，请先移除多余项。',
            });
          }
          await Promise.allSettled([
            ...items.map(({ id }) => api.discardFileContext({ id })),
            ...images.map(({ id }) => api.discardStagedImage({ id })),
          ]);
          return;
        }
        const screen = get().screenContexts[scope] ?? emptyScreenContext();
        set(state => ({
          fileContexts: {
            ...state.fileContexts,
            [scope]: { ...files, items: [...files.items, ...items], rejected, error: null },
          },
          ...(images.length && { screenContexts: {
            ...state.screenContexts,
            [scope]: { ...screen, stagedImages: [...screen.stagedImages, ...images], error: null, permissionError: false },
          } }),
        }));
      } catch (error) {
        if (get().fileContexts[scope]?.stagingEpoch === epoch && !imagesChanged()) {
          patchFileContext(scope, { error: formatUiError(error).message, rejected: [] });
        }
      } finally {
        finish();
      }
    },
    async adoptFileContext(scope, ids, taskId, replace = false) {
      if (!ids.length) return true;
      const current = get().fileContexts[scope]?.items ?? [];
      if (!replace && current.length + ids.length > 20) {
        patchFileContext(scope, { error: '单条消息最多附带 20 项本地文件，请先移除多余项。' });
        return false;
      }
      const { epoch, finish } = beginFilePreparation(scope);
      try {
        const adopted = await getDesktopApi().adoptFileContext({
          ids,
          ...(replace && current.length ? { discardIds: current.map(item => item.id) } : {}),
          ...fileHostScope(scope, taskId),
        });
        if ((get().fileContexts[scope]?.stagingEpoch ?? 0) !== epoch) {
          // The target draft disappeared while adoption was in flight; do not leak the re-scoped ids.
          for (const item of adopted) {
            void getDesktopApi().discardFileContext({ id: item.id }).catch(() => {});
          }
          return false;
        }
        patchFileContext(scope, current => ({
          items: replace
            ? adopted
            : [...current.items.filter(item => !ids.includes(item.id)), ...adopted],
          rejected: [],
          error: null,
        }));
        return true;
      } catch (error) {
        if ((get().fileContexts[scope]?.stagingEpoch ?? 0) === epoch) {
          patchFileContext(scope, { error: formatUiError(error).message });
        }
        return false;
      } finally {
        finish();
      }
    },
    async discardFileContext(scope, id) {
      try {
        await getDesktopApi().discardFileContext({ id });
        patchFileContext(scope, current => ({
          items: current.items.filter(item => item.id !== id), error: null,
        }));
      } catch (error) {
        const failure = formatUiError(error);
        if (failure.code === 'WICK_404') {
          patchFileContext(scope, current => ({ items: current.items.filter(item => item.id !== id), error: null }));
          return;
        }
        patchFileContext(scope, { error: failure.message });
      }
    },
    moveCreatedTaskAttachments(taskId, imageIds, fileIds) {
      // Both scopes belong to this same island window. Move only the items in the failed first send.
      const from = 'companion:__new_task__';
      const to = `companion:${taskId}` as const;
      set(state => {
        const source = state.screenContexts[from];
        const files = state.fileContexts[from];
        const moveImages = source?.stagedImages.filter(item => imageIds.includes(item.id)) ?? [];
        const moveFiles = files?.items.filter(item => fileIds.includes(item.id)) ?? [];
        const target = state.screenContexts[to] ?? emptyScreenContext();
        const targetFiles = state.fileContexts[to] ?? emptyFileContext();
        return {
          ...(source && moveImages.length && { screenContexts: {
            ...state.screenContexts,
            [from]: { ...source, stagedImages: source.stagedImages.filter(item => !imageIds.includes(item.id)) },
            [to]: { ...target, stagedImages: [...target.stagedImages, ...moveImages] },
          } }),
          ...(files && moveFiles.length && { fileContexts: {
            ...state.fileContexts,
            [from]: { ...files, items: files.items.filter(item => !fileIds.includes(item.id)) },
            [to]: { ...targetFiles, items: [...targetFiles.items, ...moveFiles] },
          } }),
        };
      });
    },
    clearFileContextsForScope(scope, ids) {
      if (!ids) {
        patchFileContext(scope, current => ({ ...emptyFileContext(), stagingEpoch: current.stagingEpoch + 1 }));
        return;
      }
      patchFileContext(scope, current => ({
        items: current.items.filter(item => !ids.includes(item.id)),
        rejected: [], error: null,
      }));
    },
    clearFileContextError(scope) {
      patchFileContext(scope, { error: null, rejected: [] });
    },
    async adoptStagedImages(scope, imageIds) {      const previous = get().screenContexts[scope];
      const previousIds = (previous?.stagedImages ?? []).map(image => image.id);
      const epoch = (previous?.stagingEpoch ?? 0) + 1;
      // 先推进代际再等宿主：此刻仍在路上的暂存图属于旧草稿，完成后会自行交还。
      patchScreenContext(scope, { stagingEpoch: epoch, busy: true, error: null, permissionError: false });
      try {
        const stagedImages = await getDesktopApi().adoptStagedImages({ ids: imageIds, discardIds: previousIds });
        if ((get().screenContexts[scope]?.stagingEpoch ?? 0) !== epoch) return false;
        patchScreenContext(scope, current => ({
          // 换图期间新暂存的图不在旧图清单里，保留它们，避免被整体覆盖。
          stagedImages: [
            ...stagedImages,
            ...current.stagedImages.filter(image => !previousIds.includes(image.id) && !imageIds.includes(image.id)),
          ],
          busy: false,
          error: null,
          permissionError: false,
        }));
        return true;
      } catch (error) {
        if ((get().screenContexts[scope]?.stagingEpoch ?? 0) === epoch) {
          patchScreenContext(scope, { busy: false, error: formatUiError(error).message, permissionError: false });
        }
        return false;
      }
    },
    clearStagedImagesForScope(scope, imageIds) {
      patchScreenContext(scope, current => ({
        stagedImages: imageIds
          ? current.stagedImages.filter(image => !imageIds.includes(image.id))
          : [],
        // 同步推进代际，让还在宿主路上的暂存图完成时自行作废。
        stagingEpoch: current.stagingEpoch + 1,
        busy: false,
        error: null,
        permissionError: false,
      }));
    },
    clearScreenError(scope) {
      patchScreenContext(scope, { error: null, permissionError: false });
    },
    clearNavigation() { set({ activeNavigation: null, cognitionOpen: false }); },
    async refreshProactivity() {
      try {
        const proactivity = await getDesktopApi().proactivityState();
        set({ proactivity });
        return proactivity;
      } catch {
        // A transient host error must not erase a still-valid snapshot; the next event refreshes it.
        return get().proactivity;
      }
    },
    async updateProactivitySettings(patch) {
      set({ proactivityBusy: true, proactivityError: null });
      try {
        const settings = await getDesktopApi().proactivityUpdateSettings(patch);
        const current = get().proactivity;
        set({
          proactivityBusy: false,
          proactivityNotice: '主动提醒设置已保存。',
          proactivityError: null,
          ...(current ? {
            proactivity: {
              ...current,
              settings: {
                ...current.settings,
                enabled: settings.enabled,
                sources: settings.sources,
                maxGateCallsPerDay: settings.maxGateCallsPerDay,
                mcpSources: settings.mcpSources,
              },
            },
          } : {}),
        });
        return settings;
      } catch (error) {
        set({ proactivityBusy: false, proactivityError: formatUiError(error).message });
        throw error;
      }
    },
    async cancelProactivityCommitment(commitmentId) {
      try {
        const proactivity = await getDesktopApi().proactivityCancelCommitment({ commitmentId });
        set({ proactivity, proactivityNotice: '已取消这次守约。', proactivityError: null });
      } catch (error) {
        set({ proactivityError: formatUiError(error).message });
        throw error;
      }
    },
    async createProactivityMute(input) {
      try {
        const proactivity = await getDesktopApi().proactivityCreateMute(input);
        set({ proactivity, proactivityNotice: '已创建静音规则。', proactivityError: null });
      } catch (error) {
        set({ proactivityError: formatUiError(error).message });
        throw error;
      }
    },
    async revokeProactivityMute(muteId) {
      try {
        const proactivity = await getDesktopApi().proactivityRevokeMute({ muteId });
        set({ proactivity, proactivityNotice: '已撤销静音规则。', proactivityError: null });
      } catch (error) {
        set({ proactivityError: formatUiError(error).message });
        throw error;
      }
    },
    setProactivityNotice(notice) { set({ proactivityNotice: notice }); },
    setProactivityError(error) { set({ proactivityError: error }); },
    clearProactivityFeedback() { set({ proactivityNotice: null, proactivityError: null }); },
    async respondToOffer(offerId, action) {
      const api = getDesktopApi();
      const { snapshot, outcome } = await api.proactivityRespondOffer({ offerId, action });
      const offer = get().proactivity?.activeOffers.find(item => item.id === offerId);
      set({
        proactivity: snapshot,
        ...(outcome.kind === 'refine'
          ? {
            offerRefine: {
              offerId,
              taskId: outcome.taskId ?? offer?.taskId ?? null,
              title: offer?.title ?? '主动提醒',
              reason: offer?.reason ?? '',
              actionLabel: outcome.actionLabel,
              text: outcome.text,
            },
          }
          : {}),
      });
      // Responding changes the projection host-side (withdrawn offer, accepted intent); pull it now
      // instead of waiting for the next workspace tick so the card converges immediately.
      await get().refreshCompanion().catch(() => {});
      return outcome;
    },
    async ackDelivery(taskId) {
      const companionState = await getDesktopApi().ackCompanionDelivery({ taskId });
      applyDocumentTheme(companionState.theme, companionState.reduceMotion);
      set({ companionState, ...clearedError });
    },
    async consumeProactivityOffer(offerId) {
      const proactivity = await getDesktopApi().proactivityConsumeOffer({ offerId });
      set({ proactivity });
    },
    async setFocusedTask(taskId) {
      await getDesktopApi().setCompanionFocusTask({ taskId });
    },
    clearOfferRefine() { set({ offerRefine: null }); },
    async openCognition() {
      set({ cognitionOpen: true, cognitionError: null, cognitionNotice: null });
      await get().refreshCognition();
    },
    closeCognition() {
      set({ cognitionOpen: false, cognitionError: null, cognitionNotice: null });
    },
    async refreshCognition() {
      try {
        const { snapshot, settings } = await getDesktopApi().cognitionInspect();
        set({ cognitionSnapshot: snapshot, cognitionSettings: settings, cognitionError: null });
      } catch (error) {
        set({ cognitionError: formatUiError(error).message });
      }
    },
    async applyCognitionAction(command) {
      try {
        const result = await getDesktopApi().cognitionApplyAction(command);
        if (result.ok) {
          set({ cognitionSnapshot: result.snapshot, cognitionNotice: cognitionActionNotice(command),
            cognitionError: null });
        } else if (result.code === 'version_conflict') {
          set({ cognitionSnapshot: result.snapshot,
            cognitionNotice: '偏好已在对话中更新，已为你刷新最新内容。', cognitionError: null });
        } else {
          set({ cognitionSnapshot: result.snapshot, cognitionError: result.message });
        }
        return result;
      } catch (error) {
        // 撤回/保存失败时刷新一次，避免界面继续显示已被别处替换的旧版本。
        await get().refreshCognition().catch(() => {});
        set({ cognitionError: formatUiError(error).message });
        throw error;
      }
    },
    async updateCognitionSettings(patch) {
      try {
        const settings = await getDesktopApi().cognitionUpdateSettings(patch);
        set({ cognitionSettings: settings, cognitionNotice: '设置已保存。', cognitionError: null });
        return settings;
      } catch (error) {
        set({ cognitionError: formatUiError(error).message });
        throw error;
      }
    },
    async triggerCognitionDream() {
      set({ cognitionBusy: true, cognitionError: null, cognitionNotice: null });
      try {
        const report = await getDesktopApi().cognitionTriggerDream();
        set({ cognitionNotice: cognitionDreamNotice(report) });
        await get().refreshCognition();
        return report;
      } catch (error) {
        set({ cognitionError: formatUiError(error).message });
        throw error;
      } finally {
        set({ cognitionBusy: false });
      }
    },
    clearCognitionFeedback() { set({ cognitionError: null, cognitionNotice: null }); },
    setCognitionNotice(notice) { set({ cognitionNotice: notice, cognitionError: null }); },
    setCognitionError(error) { set({ cognitionError: error, cognitionNotice: null }); },
    consumeCompanionHandoff() {
      const next = get().companionHandoff;
      if (next) set({ companionHandoff: null });
      return next;
    },
    async refreshVoice() {
      try {
        const voiceState = await getDesktopApi().getVoiceState();
        set({ voiceState, ...clearedError });
        return voiceState;
      } catch (error) {
        set({ lastError: formatUiError(error).message, lastErrorScope: 'voice' });
        throw error;
      }
    },
    consumeVoiceDraft(match) {
      const drafts = get().voiceDrafts;
      const index = match ? drafts.findIndex(match) : 0;
      if (index < 0 || index >= drafts.length) return null;
      const next = drafts[index];
      if (!next) return null;
      const voiceDrafts = drafts.filter((_, current) => current !== index);
      set({ voiceDrafts, voiceDraft: voiceDrafts[0] ?? null });
      return next;
    },
    forgetTask(taskId) {
      evictTaskScreenshots(taskId);
      if (inspectedArchivedId === taskId) inspectedArchivedId = null;
      taskGenerations.delete(taskId);
      inFlightTasks.delete(taskId);
      const affectedScopes = new Set<ScreenInputScope>();
      let nextByRun: AppStore['submittedByRun'] | null = null;
      set(state => {
        const hasDetails = taskId in state.taskDetails;
        const remainingEntries = Object.entries(state.submittedByRun).filter(([, entry]) => {
          if (entry.taskId !== taskId) return true;
          affectedScopes.add(entry.scope);
          return false;
        });
        const hasSubmitted = affectedScopes.size > 0;
        if (!hasDetails && !hasSubmitted) return state;
        const nextDetails = hasDetails ? (() => { const copy = { ...state.taskDetails }; delete copy[taskId]; return copy; })() : state.taskDetails;
        if (hasSubmitted) nextByRun = Object.fromEntries(remainingEntries);
        return {
          ...(hasDetails ? { taskDetails: nextDetails } : {}),
          ...(nextByRun ? { submittedByRun: nextByRun } : {}),
        };
      });
      if (nextByRun) {
        const byRun = nextByRun;
        for (const scope of affectedScopes) {
          patchScreenContext(scope, current => ({
            submitted: current.submitted?.taskId === taskId
              ? remainingSubmittedForScope(byRun, scope)
              : current.submitted,
          }));
        }
      }
    },
    clearError() { set({ ...clearedError }); },
    resetForTest() { inFlightSync.clear(); queuedSync.clear(); inFlightTasks.clear(); inspectedArchivedId = null; set(initial()); },
  };
});
