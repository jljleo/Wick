import { create } from 'zustand';
import { loadUiSettings, UI_SETTINGS_KEY } from '../lib/ui-settings.ts';

export type Page = 'taskspace' | 'agents' | 'usage';
export type SettingsPage = 'general' | 'appearance' | 'providers';

type ShellState = {
  page: Page;
  selectedProjectId: string;
  taskId: string | null;
  taskSpaceId: string | null;
  taskOrigin: HTMLElement | null;
  settingsOpen: boolean;
  settingsPage: SettingsPage;
  newTaskOpen: boolean;
  taskRailOpen: boolean;
  definitionId: string | null;
  drafts: Record<string, string>;
  answers: Record<string, Array<{ questionId: string; optionId?: string; text?: string }>>;
  toast: string;
  toastSequence: number;
  setPage: (page: Page) => void;
  setSelectedProjectId: (id: string) => void;
  openTask: (id: string, origin?: HTMLElement | null) => void;
  enterTaskSpace: (id: string) => void;
  closeTask: () => void;
  openSettings: (page?: SettingsPage) => void;
  setSettingsOpen: (open: boolean) => void;
  setNewTaskOpen: (open: boolean) => void;
  setTaskRailOpen: (open: boolean) => void;
  reconcileTaskSpace: (id: string | null) => void;
  setDefinitionId: (id: string | null) => void;
  setDraft: (key: string, text: string) => void;
  clearDraft: (key: string) => void;
  clearDrafts: (prefix: string) => void;
  setAnswers: (key: string, answers: Array<{ questionId: string; optionId?: string; text?: string }>) => void;
  clearAnswers: (key: string) => void;
  notify: (message: string) => void;
};

export const LAST_PROJECT_KEY = 'goallead-last-project-v1';
export const LAST_TASK_KEY = 'codelead-last-task-v1';

function initialProjectId() {
  try {
    if (!loadUiSettings().restoreLastProject) return '';
    const current = localStorage.getItem(LAST_PROJECT_KEY);
    if (current) return current;
    // Older builds reused the settings key; move a bare project ID once.
    const legacy = localStorage.getItem(UI_SETTINGS_KEY) ?? '';
    if (legacy && !legacy.startsWith('{')) {
      localStorage.setItem(LAST_PROJECT_KEY, legacy);
      return legacy;
    }
    return '';
  } catch {
    return '';
  }
}

function initialTaskId() {
  try {
    return localStorage.getItem(LAST_TASK_KEY);
  } catch {
    return null;
  }
}

export function readLastTaskId() {
  return initialTaskId();
}

export const useShell = create<ShellState>((set, get) => ({
  page: 'taskspace',
  selectedProjectId: initialProjectId(),
  taskId: null,
  taskSpaceId: initialTaskId(),
  taskOrigin: null,
  settingsOpen: false,
  settingsPage: 'general',
  newTaskOpen: false,
  taskRailOpen: false,
  definitionId: null,
  drafts: {},
  answers: {},
  toast: '',
  toastSequence: 0,
  setPage: page => set({ page, taskRailOpen: false }),
  setSelectedProjectId: selectedProjectId => {
    try {
      if (selectedProjectId) localStorage.setItem(LAST_PROJECT_KEY, selectedProjectId);
      else localStorage.removeItem(LAST_PROJECT_KEY);
    } catch { /* Storage is optional. */ }
    set({ selectedProjectId });
  },
  openTask: (taskId, taskOrigin = null) => set({ taskId, taskOrigin }),
  enterTaskSpace: taskSpaceId => {
    try { localStorage.setItem(LAST_TASK_KEY, taskSpaceId); } catch { /* Storage is optional. */ }
    set({ page: 'taskspace', taskSpaceId, taskId: null, taskOrigin: null, taskRailOpen: false });
  },
  closeTask: () => set({ taskId: null, taskOrigin: null }),
  openSettings: settingsPage => set({ settingsOpen: true, settingsPage }),
  setSettingsOpen: settingsOpen => set({ settingsOpen }),
  setNewTaskOpen: newTaskOpen => set({ newTaskOpen }),
  setTaskRailOpen: taskRailOpen => set({ taskRailOpen }),
  reconcileTaskSpace: taskSpaceId => {
    try {
      if (taskSpaceId) localStorage.setItem(LAST_TASK_KEY, taskSpaceId);
      else localStorage.removeItem(LAST_TASK_KEY);
    } catch { /* Storage is optional. */ }
    if (get().taskSpaceId !== taskSpaceId) set({ taskSpaceId });
  },
  setDefinitionId: definitionId => set({ definitionId }),
  setDraft: (key, text) => set(state => ({ drafts: { ...state.drafts, [key]: text } })),
  clearDraft: key => set(state => {
    const drafts = { ...state.drafts };
    delete drafts[key];
    return { drafts };
  }),
  clearDrafts: prefix => set(state => ({
    drafts: Object.fromEntries(Object.entries(state.drafts).filter(([key]) => !key.startsWith(prefix))),
    answers: Object.fromEntries(Object.entries(state.answers).filter(([key]) => !key.startsWith(prefix))),
  })),
  setAnswers: (key, answers) => set(state => ({ answers: { ...state.answers, [key]: answers } })),
  clearAnswers: key => set(state => {
    const answers = { ...state.answers };
    delete answers[key];
    return { answers };
  }),
  notify: message => set(state => ({ toast: message, toastSequence: state.toastSequence + 1 })),
}));

export const useSelectedProjectId = () => useShell(state => state.selectedProjectId);

export function resetSelectedProjectId() {
  useShell.setState({ selectedProjectId: initialProjectId() });
}
