import { create } from 'zustand';
import type { CompanionEvent, CompanionHandoff, CompanionWindowState, MainWindowView, SettingsSection } from '../../electron/contract.ts';
import type { AgentState } from '../../pi/pi-contract.ts';
import type { BrowserBridgeInfo, BrowserTreeSnapshot } from '../../browser/browser-bridge-contract.ts';
import type { TaskDetail, TaskSummary, WorkspaceSnapshot } from '../../storage/workspace-contract.ts';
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

type SyncScope = 'workspace' | 'agent' | 'browser' | 'preferences';
type Navigation = { view: MainWindowView; taskId?: string; settingsSection?: SettingsSection };

interface AppStore {
  hydrated: boolean;
  bootstrapFailed: boolean;
  companionState: CompanionWindowState | null;
  workspace: WorkspaceSnapshot | null;
  agentState: AgentState | null;
  browserTree: BrowserTreeSnapshot | null;
  browserBridgeInfo: BrowserBridgeInfo | null;
  taskDetails: Record<string, TaskDetail>;
  activeNavigation: Navigation | null;
  companionHandoff: CompanionHandoff | null;
  lastError: string | null;
  bootstrap(): Promise<() => void>;
  reloadAll(): Promise<void>;
  refreshWorkspace(): Promise<WorkspaceSnapshot>;
  refreshTask(taskId: string): Promise<TaskDetail>;
  refreshAgent(): Promise<AgentState>;
  refreshBrowser(): Promise<void>;
  refreshCompanion(): Promise<CompanionWindowState>;
  clearNavigation(): void;
  consumeCompanionHandoff(): CompanionHandoff | null;
  clearError(): void;
  resetForTest(): void;
}

const initial = () => ({
  hydrated: false, bootstrapFailed: false, companionState: null, workspace: null, agentState: null,
  browserTree: null, browserBridgeInfo: null, taskDetails: {}, activeNavigation: null, companionHandoff: null, lastError: null,
});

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
  let inspectedArchivedId: string | null = null;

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
        if (changedTasks.length) {
          const details = await Promise.all(changedTasks.map(task => api.getTask({ taskId: task.id })));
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
      if (isActive()) set({ lastError: formatUiError(error).message });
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
            activeNavigation: { view: event.view, taskId: event.taskId, settingsSection: event.settingsSection },
            ...(event.handoff ? { companionHandoff: event.handoff } : {}),
          });
        } else if (event.kind === 'sync') {
          changed.add(event.scope);
          void runScopeSync(event.scope, () => active);
        }
      });
      try {
        const [companionState, workspace, agentState, browserTree, browserBridgeInfo] = await Promise.all([
          api.getCompanionState(), api.getWorkspace(), api.getAgentState(), api.getBrowserTree(), api.getBrowserBridgeInfo(),
        ]);
        if (active) {
          if (!changed.has('state') && !changed.has('preferences')) applyDocumentTheme(companionState.theme, companionState.reduceMotion);
          const pendingNav = companionState.pendingNavigation;
          set({
            ...(!changed.has('state') && !changed.has('preferences') ? { companionState } : {}),
            ...(!changed.has('workspace') ? { workspace } : {}),
            ...(!changed.has('agent') ? { agentState } : {}),
            ...(!changed.has('browser') ? { browserTree, browserBridgeInfo } : {}),
            ...(pendingNav && !get().activeNavigation
              ? {
                activeNavigation: { view: pendingNav.view ?? 'workbench', taskId: pendingNav.taskId, settingsSection: pendingNav.settingsSection },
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
      return () => { active = false; unsubscribe(); };
    },
    async reloadAll() {
      const api = getDesktopApi();
      try {
        const [companionState, workspace, agentState, browserTree, browserBridgeInfo] = await Promise.all([
          api.getCompanionState(), api.getWorkspace(), api.getAgentState(), api.getBrowserTree(), api.getBrowserBridgeInfo(),
        ]);
        applyDocumentTheme(companionState.theme, companionState.reduceMotion);
        const pendingNav = companionState.pendingNavigation;
        set({
          companionState,
          workspace,
          agentState,
          browserTree,
          browserBridgeInfo,
          ...(pendingNav && !get().activeNavigation
            ? {
              activeNavigation: { view: pendingNav.view ?? 'workbench', taskId: pendingNav.taskId, settingsSection: pendingNav.settingsSection },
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
    async refreshWorkspace() {
      const workspace = await getDesktopApi().getWorkspace();
      set({ workspace, lastError: null });
      return workspace;
    },
    async refreshTask(taskId) {
      const detail = await getDesktopApi().getTask({ taskId });
      inspectedArchivedId = detail.task.archivedAt !== null ? detail.task.id : null;
      set(state => ({ taskDetails: { ...state.taskDetails, [taskId]: detail }, lastError: null }));
      return detail;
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
    clearNavigation() { set({ activeNavigation: null }); },
    consumeCompanionHandoff() {
      const next = get().companionHandoff;
      if (next) set({ companionHandoff: null });
      return next;
    },
    clearError() { set({ lastError: null }); },
    resetForTest() { inFlightSync.clear(); queuedSync.clear(); inspectedArchivedId = null; set(initial()); },
  };
});
