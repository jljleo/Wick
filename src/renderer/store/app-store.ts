import { create } from 'zustand';
import type { CompanionEvent, CompanionWindowState, MainWindowView, SettingsSection } from '../../electron/contract.ts';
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

type Navigation = { view: MainWindowView; taskId?: string; settingsSection?: SettingsSection };
interface AppStore {
  hydrated: boolean;
  companionState: CompanionWindowState | null;
  workspace: WorkspaceSnapshot | null;
  agentState: AgentState | null;
  browserTree: BrowserTreeSnapshot | null;
  browserBridgeInfo: BrowserBridgeInfo | null;
  taskDetails: Record<string, TaskDetail>;
  activeNavigation: Navigation | null;
  lastError: string | null;
  bootstrap(): Promise<() => void>;
  refreshWorkspace(): Promise<WorkspaceSnapshot>;
  refreshTask(taskId: string): Promise<TaskDetail>;
  refreshAgent(): Promise<AgentState>;
  refreshBrowser(): Promise<void>;
  refreshCompanion(): Promise<CompanionWindowState>;
  clearNavigation(): void;
  resetForTest(): void;
}

const initial = () => ({ hydrated: false, companionState: null, workspace: null, agentState: null,
  browserTree: null, browserBridgeInfo: null, taskDetails: {}, activeNavigation: null, lastError: null });

export const useAppStore = create<AppStore>((set, get) => ({
  ...initial(),
  async bootstrap() {
    const api = getDesktopApi();
    let active = true;
    const changed = new Set<'state' | 'workspace' | 'agent' | 'browser' | 'preferences'>();
    const unsubscribe = api.onCompanionEvent((event: CompanionEvent) => {
      if (!active) return;
      if (event.kind === 'state') {
        changed.add('state');
        applyDocumentTheme(event.state.theme, event.state.reduceMotion);
        set({ companionState: event.state });
      } else if (event.kind === 'navigate') {
        set({ activeNavigation: { view: event.view, taskId: event.taskId, settingsSection: event.settingsSection } });
      } else if (event.kind === 'sync') {
        changed.add(event.scope);
        const refresh = async () => {
          if (event.scope === 'workspace') {
            const workspace = await api.getWorkspace();
            if (!active) return;
            set({ workspace });
            const tasks = workspace.tasks.filter(task => task.archivedAt === null && get().taskDetails[task.id]);
            const details = await Promise.all(tasks.map(task => api.getTask({ taskId: task.id })));
            if (active) set(state => ({ taskDetails: { ...state.taskDetails, ...Object.fromEntries(details.map(detail => [detail.task.id, detail])) } }));
          } else if (event.scope === 'agent') {
            const agentState = await api.getAgentState(); if (active) set({ agentState });
          } else if (event.scope === 'browser') {
            const [browserTree, browserBridgeInfo] = await Promise.all([api.getBrowserTree(), api.getBrowserBridgeInfo()]);
            if (active) set({ browserTree, browserBridgeInfo });
          } else {
            const companionState = await api.getCompanionState();
            if (active) { applyDocumentTheme(companionState.theme, companionState.reduceMotion); set({ companionState }); }
          }
        };
        void refresh().catch(error => { if (active) set({ lastError: formatUiError(error).message }); });
      }
    });
    try {
      const [companionState, workspace, agentState, browserTree, browserBridgeInfo] = await Promise.all([
        api.getCompanionState(), api.getWorkspace(), api.getAgentState(), api.getBrowserTree(), api.getBrowserBridgeInfo(),
      ]);
      if (active) {
        if (!changed.has('state') && !changed.has('preferences')) applyDocumentTheme(companionState.theme, companionState.reduceMotion);
        set({ ...(!changed.has('state') && !changed.has('preferences') ? { companionState } : {}),
          ...(!changed.has('workspace') ? { workspace } : {}), ...(!changed.has('agent') ? { agentState } : {}),
          ...(!changed.has('browser') ? { browserTree, browserBridgeInfo } : {}), hydrated: true, lastError: null });
      }
    } catch (error) {
      if (active) set({ hydrated: true, lastError: formatUiError(error).message });
    }
    return () => { active = false; unsubscribe(); };
  },
  async refreshWorkspace() {
    const workspace = await getDesktopApi().getWorkspace(); set({ workspace }); return workspace;
  },
  async refreshTask(taskId) {
    const detail = await getDesktopApi().getTask({ taskId });
    set(state => ({ taskDetails: { ...state.taskDetails, [taskId]: detail } })); return detail;
  },
  async refreshAgent() {
    const agentState = await getDesktopApi().getAgentState(); set({ agentState }); return agentState;
  },
  async refreshBrowser() {
    const [browserTree, browserBridgeInfo] = await Promise.all([getDesktopApi().getBrowserTree(), getDesktopApi().getBrowserBridgeInfo()]);
    set({ browserTree, browserBridgeInfo });
  },
  async refreshCompanion() {
    const companionState = await getDesktopApi().getCompanionState();
    applyDocumentTheme(companionState.theme, companionState.reduceMotion); set({ companionState }); return companionState;
  },
  clearNavigation() { set({ activeNavigation: null }); },
  resetForTest() { set(initial()); },
}));
