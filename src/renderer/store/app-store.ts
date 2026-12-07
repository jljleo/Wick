import { create } from 'zustand';
import type {
  CompanionEvent, CompanionHandoff, CompanionWindowState, MainWindowView, SettingsSection,
  VoiceStateSnapshot, VoiceTranscriptDraftEvent,
} from '../../electron/contract.ts';
import type { AgentState } from '../../pi/pi-contract.ts';
import type { PiModelSelection } from '../../pi/pi-contract.ts';
import type { BrowserBridgeInfo, BrowserTreeSnapshot } from '../../browser/browser-bridge-contract.ts';
import type { TaskDetail, TaskSummary, WorkspaceSnapshot } from '../../storage/workspace-contract.ts';
import type {
  CaptureScreenInput,
  ScreenPermissionStatus,
  ScreenWindowSource,
  StagedImageSource,
  StagedImageView,
} from '../../screen/screen-contract.ts';
import { applyDocumentTheme, getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';

export interface PendingInterventionItem {
  taskId: string;
  taskTitle: string;
  sessionId: string;
  kind: 'plan' | 'input' | 'needs_review';
  updatedAt: string;
  summary: string;
  requestId?: string;
  planId?: string;
  revision?: number;
}

export function needsBrowserOutcomeReview(
  task: Pick<TaskSummary, 'browserOutcomeUncertain' | 'latestRun' | 'browserOutcomeReviewedRunId'>,
): boolean {
  return task.browserOutcomeUncertain === true && task.latestRun !== null
    && task.browserOutcomeReviewedRunId !== task.latestRun.id;
}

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
        if (pending.plan) items.push({ ...base, sessionId: pending.sessionId, kind: 'plan', summary: pending.plan.summary,
          planId: pending.plan.planId, revision: pending.plan.revision });
        if (pending.request) items.push({ ...base, sessionId: pending.sessionId, kind: 'input', summary: pending.request.prompt,
          requestId: pending.request.requestId });
      }
      if (needsBrowserOutcomeReview(task)) items.push({ ...base, sessionId: task.primarySessionId, kind: 'needs_review', summary: '请核对浏览器执行结果' });
      return items;
    });
}

export function sameStagedImageIds(left: string[], right: string[]): boolean {
  return left.length === right.length && left.every((id, index) => id === right[index]);
}

export function modelSupportsImage(agent: AgentState | null, model: PiModelSelection | undefined): boolean {
  if (!agent || !model?.provider || !model.model) return false;
  return agent.catalog
    .find(provider => provider.id === model.provider)
    ?.models.find(candidate => candidate.id === model.model)
    ?.supportsImage ?? false;
}

type SyncScope = 'workspace' | 'agent' | 'browser' | 'preferences';
type Navigation = { view: MainWindowView; taskId?: string; settingsSection?: SettingsSection; resetTask?: boolean };
export type ScreenInputScope = 'companion' | 'permanent' | 'draft' | `task:${string}`;

export interface ScreenContextState {
  stagedImages: StagedImageView[];
  windows: ScreenWindowSource[];
  busy: boolean;
  error: string | null;
  permissionError: boolean;
  submitted?: { taskId: string; runId: string; imageIds: string[] };
}

interface AppStore {
  hydrated: boolean;
  bootstrapFailed: boolean;
  companionState: CompanionWindowState | null;
  workspace: WorkspaceSnapshot | null;
  agentState: AgentState | null;
  browserTree: BrowserTreeSnapshot | null;
  browserBridgeInfo: BrowserBridgeInfo | null;
  screenContexts: Record<string, ScreenContextState>;
  taskDetails: Record<string, TaskDetail>;
  activeNavigation: Navigation | null;
  companionHandoff: CompanionHandoff | null;
  voiceState: VoiceStateSnapshot | null;
  voiceDrafts: VoiceTranscriptDraftEvent[];
  voiceDraft: VoiceTranscriptDraftEvent | null;
  lastError: string | null;
  lastErrorScope: SyncScope | null;
  bootstrap(): Promise<() => void>;
  reloadAll(): Promise<void>;
  retryLastError(): Promise<void>;
  refreshWorkspace(): Promise<WorkspaceSnapshot>;
  refreshTask(taskId: string): Promise<TaskDetail>;
  refreshAgent(): Promise<AgentState>;
  refreshBrowser(): Promise<void>;
  refreshCompanion(): Promise<CompanionWindowState>;
  captureScreen(scope: ScreenInputScope, input: CaptureScreenInput): Promise<void>;
  listScreenWindows(scope: ScreenInputScope): Promise<boolean>;
  stageImageFiles(scope: ScreenInputScope, files: File[], source: Extract<StagedImageSource, 'paste' | 'drop'>): Promise<void>;
  trackImageSubmission(scope: ScreenInputScope, submission: { taskId: string; runId: string; imageIds: string[] }): void;
  discardStagedImage(scope: ScreenInputScope, id: string): Promise<void>;
  adoptStagedImages(scope: ScreenInputScope, imageIds: string[]): Promise<boolean>;
  clearStagedImagesForScope(scope: ScreenInputScope, imageIds?: string[]): void;
  clearScreenError(scope: ScreenInputScope): void;
  clearNavigation(): void;
  consumeCompanionHandoff(): CompanionHandoff | null;
  refreshVoice(): Promise<VoiceStateSnapshot>;
  consumeVoiceDraft(match?: (draft: VoiceTranscriptDraftEvent) => boolean): VoiceTranscriptDraftEvent | null;
  clearVoiceDraft(): void;
  clearError(): void;
  resetForTest(): void;
}

const initial = () => ({
  hydrated: false, bootstrapFailed: false, companionState: null, workspace: null, agentState: null,
  browserTree: null, browserBridgeInfo: null, screenContexts: {}, taskDetails: {}, activeNavigation: null,
  companionHandoff: null, voiceState: null, voiceDrafts: [], voiceDraft: null, lastError: null, lastErrorScope: null,
});

const emptyScreenContext = (): ScreenContextState => ({
  stagedImages: [],
  windows: [],
  busy: false,
  error: null,
  permissionError: false,
});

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
  return failure.code === 'GOALLEAD_403'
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

export const useAppStore = create<AppStore>((set, get) => {
  const inFlightSync = new Set<SyncScope>();
  const queuedSync = new Set<SyncScope>();
  const inFlightTasks = new Map<string, Promise<TaskDetail>>();
  let inspectedArchivedId: string | null = null;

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

  const runScopeSync = async (scope: SyncScope, isActive: () => boolean) => {
    if (inFlightSync.has(scope)) {
      queuedSync.add(scope);
      return;
    }
    inFlightSync.add(scope);
    try {
      const api = getDesktopApi();
      if (scope === 'workspace') {
        const workspace = await api.getWorkspace();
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
        set({ workspace, taskDetails: nextDetails, lastError: null });
        await reconcileImageSubmissions(workspace);
        if (changedTasks.length) {
          // One deleted or unreadable task must not drop the whole refresh.
          const results = await Promise.allSettled(changedTasks.map(task => api.getTask({ taskId: task.id })));
          const details = results.flatMap(result => (result.status === 'fulfilled' ? [result.value] : []));
          if (isActive()) {
            set(state => ({
              taskDetails: {
                ...state.taskDetails,
                ...Object.fromEntries(details.map(detail => [detail.task.id, detail])),
              },
              lastError: null,
            }));
          }
        }
      } else if (scope === 'agent') {
        const agentState = await api.getAgentState();
        if (isActive()) set({ agentState, lastError: null });
      } else if (scope === 'browser') {
        const [browserTree, browserBridgeInfo] = await Promise.all([api.getBrowserTree(), api.getBrowserBridgeInfo()]);
        if (isActive()) set({ browserTree, browserBridgeInfo, lastError: null });
      } else {
        const companionState = await api.getCompanionState();
        if (isActive()) {
          applyDocumentTheme(companionState.theme, companionState.reduceMotion);
          set({ companionState, lastError: null });
        }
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

  const reconcileImageSubmissions = async (workspace: WorkspaceSnapshot) => {
    for (const [scope, context] of Object.entries(get().screenContexts)) {
      const submitted = context.submitted;
      if (!submitted) continue;
      const task = workspace.tasks.find(task => task.id === submitted.taskId);
      let detail: TaskDetail | null = null;
      let run = task?.latestRun;
      if (task && run?.id !== submitted.runId) {
        try {
          detail = await getDesktopApi().getTask({ taskId: task.id });
          run = detail.runs.find(candidate => candidate.id === submitted.runId) ?? null;
        } catch {
          continue;
        }
      }
      if (!run || run.id !== submitted.runId || run.status === 'running') continue;
      let committed = run.status === 'succeeded';
      if (!committed && task) {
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
      patchScreenContext(scope as ScreenInputScope, current => ({
        stagedImages: committed
          ? current.stagedImages.filter(image => !submitted.imageIds.includes(image.id))
          : current.stagedImages,
        submitted: undefined,
      }));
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
            ...(event.handoff ? { companionHandoff: event.handoff } : {}),
          });
        } else if (event.kind === 'sync') {
          changed.add(event.scope);
          void runScopeSync(event.scope, () => active);
        } else if (event.kind === 'voice-submitted') {
          get().trackImageSubmission(event.scope, {
            taskId: event.taskId,
            runId: event.runId,
            imageIds: event.imageIds,
          });
        }
      });
      const unsubscribeVoice = api.onVoiceState(state => { if (active) set({ voiceState: state }); });
      const unsubscribeDraft = api.onVoiceTranscriptDraft(draft => {
        if (!active) return;
        const voiceDrafts = [...get().voiceDrafts, draft].slice(-20);
        set({ voiceDrafts, voiceDraft: voiceDrafts[0] ?? null });
      });
      try {
        const [companionState, workspace, agentState, browserTree, browserBridgeInfo, voiceState] = await Promise.all([
          api.getCompanionState(), api.getWorkspace(), api.getAgentState(), api.getBrowserTree(), api.getBrowserBridgeInfo(), api.getVoiceState(),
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
          });
        }
      } catch (error) {
        if (active) set({ hydrated: true, bootstrapFailed: true, lastError: formatUiError(error).message });
      }
      return () => { active = false; unsubscribe(); unsubscribeVoice(); unsubscribeDraft(); };
    },
    async reloadAll() {
      const api = getDesktopApi();
      try {
        const [companionState, workspace, agentState, browserTree, browserBridgeInfo, voiceState] = await Promise.all([
          api.getCompanionState(), api.getWorkspace(), api.getAgentState(), api.getBrowserTree(), api.getBrowserBridgeInfo(), api.getVoiceState(),
        ]);
        applyDocumentTheme(companionState.theme, companionState.reduceMotion);
        const pendingNav = companionState.pendingNavigation;
        set({
          companionState,
          workspace,
          agentState,
          browserTree,
          browserBridgeInfo,
          voiceState,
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
        });
      } catch (error) {
        set({ hydrated: true, bootstrapFailed: true, lastError: formatUiError(error).message });
      }
    },
    async retryLastError() {
      const scope = get().lastErrorScope;
      if (scope) {
        await runScopeSync(scope, () => true);
        return;
      }
      await get().refreshWorkspace();
    },
    async refreshWorkspace() {
      const workspace = await getDesktopApi().getWorkspace();
      set({ workspace, lastError: null });
      await reconcileImageSubmissions(workspace);
      return workspace;
    },
    async refreshTask(taskId) {
      const inFlight = inFlightTasks.get(taskId);
      if (inFlight) return inFlight;
      const request = getDesktopApi().getTask({ taskId }).then(detail => {
        inspectedArchivedId = detail.task.archivedAt !== null ? detail.task.id : null;
        set(state => ({ taskDetails: { ...state.taskDetails, [taskId]: detail }, lastError: null }));
        return detail;
      }).finally(() => { inFlightTasks.delete(taskId); });
      inFlightTasks.set(taskId, request);
      return request;
    },
    async refreshAgent() {
      const agentState = await getDesktopApi().getAgentState();
      set({ agentState, lastError: null });
      return agentState;
    },
    async refreshBrowser() {
      const [browserTree, browserBridgeInfo] = await Promise.all([getDesktopApi().getBrowserTree(), getDesktopApi().getBrowserBridgeInfo()]);
      set({ browserTree, browserBridgeInfo, lastError: null });
    },
    async refreshCompanion() {
      const companionState = await getDesktopApi().getCompanionState();
      applyDocumentTheme(companionState.theme, companionState.reduceMotion);
      set({ companionState, lastError: null });
      return companionState;
    },
    trackImageSubmission(scope, submitted) {
      patchScreenContext(scope, { submitted });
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
        patchScreenContext(scope, { error: formatUiError(error).message, permissionError: false });
      }
    },
    async adoptStagedImages(scope, imageIds) {
      const previousIds = (get().screenContexts[scope]?.stagedImages ?? []).map(image => image.id);
      patchScreenContext(scope, { busy: true, error: null, permissionError: false });
      try {
        const stagedImages = await getDesktopApi().adoptStagedImages({ ids: imageIds, discardIds: previousIds });
        patchScreenContext(scope, { stagedImages, busy: false, error: null, permissionError: false });
        return true;
      } catch (error) {
        patchScreenContext(scope, { busy: false, error: formatUiError(error).message, permissionError: false });
        return false;
      }
    },
    clearStagedImagesForScope(scope, imageIds) {
      patchScreenContext(scope, {
        stagedImages: imageIds
          ? (get().screenContexts[scope]?.stagedImages ?? []).filter(image => !imageIds.includes(image.id))
          : [],
        busy: false,
        error: null,
        permissionError: false,
      });
    },
    clearScreenError(scope) {
      patchScreenContext(scope, { error: null, permissionError: false });
    },
    clearNavigation() { set({ activeNavigation: null }); },
    consumeCompanionHandoff() {
      const next = get().companionHandoff;
      if (next) set({ companionHandoff: null });
      return next;
    },
    async refreshVoice() {
      try {
        const voiceState = await getDesktopApi().getVoiceState();
        set({ voiceState, lastError: null });
        return voiceState;
      } catch (error) {
        set({ lastError: formatUiError(error).message });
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
    clearVoiceDraft() {
      const drafts = get().voiceDrafts;
      set({ voiceDrafts: drafts.slice(1), voiceDraft: drafts[1] ?? null });
    },
    clearError() { set({ lastError: null, lastErrorScope: null }); },
    resetForTest() { inFlightSync.clear(); queuedSync.clear(); inFlightTasks.clear(); inspectedArchivedId = null; set(initial()); },
  };
});
