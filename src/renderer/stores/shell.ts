import { create } from 'zustand';
import { z } from 'zod';
import type {
  BrowserTarget,
  CompanionHotkey,
  CompanionMode,
  CompanionWindowState,
} from '../../electron/contract.ts';

export type Page = 'taskspace' | 'usage';
export type SettingsPage = 'general' | 'appearance' | 'providers';
export type TargetSelectionMode = 'auto' | 'manual' | 'none';
export type SelectedBrowserTarget = {
  browserId: string;
  tabId: number;
  browserName?: string;
  title?: string;
  url?: string;
};
export type SendTransaction = {
  kind: 'message' | 'intervention';
  requestId: string;
  taskId: string;
  sessionId: string;
  draftKey: string;
  text: string;
  originalDraft: string;
  messageBaseline: number;
  target?: BrowserTarget;
  phase: 'sending' | 'uncertain' | 'not-applied';
  error: string;
};
export type SendOperation = 'sending' | 'checking';

type ShellState = {
  page: Page;
  taskSpaceId: string | null;
  settingsOpen: boolean;
  settingsPage: SettingsPage;
  composeNewTask: boolean;
  composeFocusSeq: number;
  historyOpen: boolean;
  companionMode: CompanionMode;
  companionHotkey: CompanionHotkey;
  companionHotkeyConflict: boolean;
  companionSummonSeq: number;
  selectedTarget: SelectedBrowserTarget | null;
  targetMode: TargetSelectionMode;
  drafts: Record<string, string>;
  draftRevisions: Record<string, number>;
  sendTransactions: Record<string, SendTransaction>;
  sendOperations: Record<string, SendOperation>;
  answers: Record<string, Array<{ questionId: string; optionId?: string; text?: string }>>;
  toast: string;
  toastSequence: number;
  setPage: (page: Page) => void;
  enterTaskSpace: (id: string) => void;
  openSettings: (page?: SettingsPage) => void;
  setSettingsOpen: (open: boolean) => void;
  setComposeNewTask: (compose: boolean) => void;
  startNewTask: (options?: { clearTarget?: boolean }) => void;
  setHistoryOpen: (open: boolean) => void;
  setCompanionMode: (mode: CompanionMode) => void;
  applyCompanionWindowState: (windowState: CompanionWindowState) => void;
  handleCompanionSummon: (mode: 'command' | 'expanded') => void;
  setSelectedTarget: (target: SelectedBrowserTarget | null, source?: TargetSelectionMode) => void;
  resetTargetToAuto: () => void;
  reconcileTaskSpace: (id: string | null) => void;
  setDraft: (key: string, text: string) => void;
  clearDraftIfUnchanged: (key: string, text: string, revision: number) => void;
  beginSend: (transaction: SendTransaction) => boolean;
  beginSendOperation: (requestId: string, operation: SendOperation) => boolean;
  endSendOperation: (requestId: string) => void;
  updateSend: (key: string, requestId: string, patch: Partial<Pick<SendTransaction, 'phase' | 'error'>>) => boolean;
  clearSend: (key: string, requestId: string) => boolean;
  clearDraft: (key: string) => void;
  clearDrafts: (prefix: string) => boolean;
  setAnswers: (key: string, answers: Array<{ questionId: string; optionId?: string; text?: string }>) => void;
  clearAnswers: (key: string) => void;
  notify: (message: string) => void;
};

export const LAST_TASK_KEY = 'codelead-last-task-v1';
export const SEND_TRANSACTIONS_KEY = 'codelead-send-transactions-v1';
export const DRAFTS_KEY = 'codelead-drafts-v1';
export const ANSWERS_KEY = 'codelead-answers-v1';
export const CREATE_DRAFT_KEY = 'create';

const MAX_PERSISTED_ENTRIES = 100;
const uuidSchema = z.uuid();

function initialTaskId() {
  try {
    return localStorage.getItem(LAST_TASK_KEY);
  } catch {
    return null;
  }
}

const browserTargetSchema = z.object({
  browserId: z.string().trim().min(1),
  tabId: z.number().int().nonnegative(),
}).strict();

const sendTransactionSchema = z.object({
  kind: z.enum(['message', 'intervention']),
  requestId: z.uuid(),
  taskId: z.uuid(),
  sessionId: z.uuid(),
  draftKey: z.string().min(1),
  text: z.string().trim().min(1).max(20000),
  originalDraft: z.string().max(20000),
  messageBaseline: z.number().int().nonnegative(),
  target: browserTargetSchema.optional(),
  phase: z.enum(['sending', 'uncertain', 'not-applied']),
  error: z.string().max(20000),
}).strict().superRefine((value, context) => {
  const expectedDraftKey = value.kind === 'message'
    ? `${value.taskId}/${value.sessionId}`
    : `${value.taskId}/intervene`;
  if (value.draftKey !== expectedDraftKey) {
    context.addIssue({ code: 'custom', message: '发送事务的目标与草稿键不一致。' });
  }
  if (value.kind === 'intervention' && value.text.length > 4000) {
    context.addIssue({ code: 'custom', message: '介入内容不能超过 4000 字。' });
  }
});

const draftTextSchema = z.string().min(1).max(20000);
const answerItemSchema = z.object({
  questionId: z.string().max(200),
  optionId: z.string().min(1).max(200).optional(),
  text: z.string().max(4000).optional(),
}).strict().refine(value => value.optionId !== undefined || value.text !== undefined);
const answerListSchema = z.array(answerItemSchema).min(1).max(100);

function isValidDraftKey(key: string): boolean {
  if (key === CREATE_DRAFT_KEY) return true;
  const parts = key.split('/');
  if (parts.length !== 2) return false;
  const [taskId, second] = parts;
  if (!uuidSchema.safeParse(taskId).success) return false;
  return second === 'intervene' || uuidSchema.safeParse(second).success;
}

function isValidAnswerKey(key: string): boolean {
  const parts = key.split('/');
  if (parts.length !== 3) return false;
  const [taskId, sessionId, requestPart] = parts;
  if (!uuidSchema.safeParse(taskId).success || !uuidSchema.safeParse(sessionId).success) return false;
  return Boolean(requestPart && requestPart.length <= 200);
}

function storeJsonMap(storageKey: string, value: Record<string, unknown>) {
  try {
    if (Object.keys(value).length) localStorage.setItem(storageKey, JSON.stringify(value));
    else localStorage.removeItem(storageKey);
    return true;
  } catch {
    return false;
  }
}

function initialSendTransactions() {
  try {
    const raw = localStorage.getItem(SEND_TRANSACTIONS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      storeSendTransactions({});
      return {};
    }
    const transactions: Record<string, SendTransaction> = {};
    let changed = false;
    for (const [key, value] of Object.entries(parsed)) {
      const result = sendTransactionSchema.safeParse(value);
      if (!result.success || result.data.draftKey !== key) {
        changed = true;
        continue;
      }
      transactions[key] = result.data;
    }
    if (changed) storeSendTransactions(transactions);
    return transactions;
  } catch {
    try { localStorage.removeItem(SEND_TRANSACTIONS_KEY); } catch { /* Storage is optional. */ }
    return {};
  }
}

function storeSendTransactions(transactions: Record<string, SendTransaction>) {
  return storeJsonMap(SEND_TRANSACTIONS_KEY, transactions);
}

function initialDrafts() {
  try {
    const raw = localStorage.getItem(DRAFTS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      storeDrafts({});
      return {};
    }
    const drafts: Record<string, string> = {};
    let changed = false;
    let count = 0;
    for (const [key, value] of Object.entries(parsed)) {
      if (count >= MAX_PERSISTED_ENTRIES || !isValidDraftKey(key)) {
        changed = true;
        continue;
      }
      const result = draftTextSchema.safeParse(value);
      if (!result.success) {
        changed = true;
        continue;
      }
      drafts[key] = result.data;
      count += 1;
    }
    if (changed) storeDrafts(drafts);
    return drafts;
  } catch {
    try { localStorage.removeItem(DRAFTS_KEY); } catch { /* Storage is optional. */ }
    return {};
  }
}

function storeDrafts(drafts: Record<string, string>) {
  const validEntries = Object.entries(drafts)
    .filter(([key, value]) => isValidDraftKey(key) && draftTextSchema.safeParse(value).success)
    .slice(-MAX_PERSISTED_ENTRIES);
  return storeJsonMap(DRAFTS_KEY, Object.fromEntries(validEntries));
}

function initialAnswers() {
  try {
    const raw = localStorage.getItem(ANSWERS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      storeAnswers({});
      return {};
    }
    const answers: ShellState['answers'] = {};
    let changed = false;
    let count = 0;
    for (const [key, value] of Object.entries(parsed)) {
      if (count >= MAX_PERSISTED_ENTRIES || !isValidAnswerKey(key)) {
        changed = true;
        continue;
      }
      const result = answerListSchema.safeParse(value);
      if (!result.success) {
        changed = true;
        continue;
      }
      answers[key] = result.data;
      count += 1;
    }
    if (changed) storeAnswers(answers);
    return answers;
  } catch {
    try { localStorage.removeItem(ANSWERS_KEY); } catch { /* Storage is optional. */ }
    return {};
  }
}

function storeAnswers(answers: ShellState['answers']) {
  const validEntries = Object.entries(answers)
    .filter(([key, value]) => isValidAnswerKey(key) && answerListSchema.safeParse(value).success)
    .slice(-MAX_PERSISTED_ENTRIES);
  return storeJsonMap(ANSWERS_KEY, Object.fromEntries(validEntries));
}

export function readLastTaskId() {
  return initialTaskId();
}

const restoredSendTransactions = initialSendTransactions();
const restoredDrafts = {
  ...initialDrafts(),
  ...Object.fromEntries(
    Object.values(restoredSendTransactions).map(transaction => [transaction.draftKey, transaction.originalDraft]),
  ),
};
const restoredAnswers = initialAnswers();

export const useShell = create<ShellState>((set, get) => ({
  page: 'taskspace',
  taskSpaceId: initialTaskId(),
  settingsOpen: false,
  settingsPage: 'general',
  composeNewTask: false,
  composeFocusSeq: 0,
  historyOpen: false,
  companionMode: 'pill',
  companionHotkey: 'Alt+Space',
  companionHotkeyConflict: false,
  companionSummonSeq: 0,
  selectedTarget: null,
  targetMode: 'auto',
  drafts: restoredDrafts,
  draftRevisions: {},
  sendTransactions: restoredSendTransactions,
  sendOperations: {},
  answers: restoredAnswers,
  toast: '',
  toastSequence: 0,
  setPage: page => set({ page, historyOpen: false }),
  enterTaskSpace: taskSpaceId => {
    try { localStorage.setItem(LAST_TASK_KEY, taskSpaceId); } catch { /* Storage is optional. */ }
    set({
      page: 'taskspace',
      taskSpaceId,
      composeNewTask: false,
      historyOpen: false,
    });
  },
  openSettings: settingsPage => set({ settingsOpen: true, settingsPage }),
  setSettingsOpen: settingsOpen => set({ settingsOpen }),
  setComposeNewTask: composeNewTask => set({ composeNewTask }),
  startNewTask: options => set(state => ({
    page: 'taskspace',
    composeNewTask: true,
    composeFocusSeq: state.composeFocusSeq + 1,
    historyOpen: false,
    ...(options?.clearTarget ? { selectedTarget: null, targetMode: 'none' as const } : {}),
  })),
  setHistoryOpen: historyOpen => set({ historyOpen }),
  setCompanionMode: companionMode => set({ companionMode }),
  applyCompanionWindowState: windowState => set({
    companionMode: windowState.mode,
    companionHotkey: windowState.hotkey,
    companionHotkeyConflict: windowState.hotkeyConflict,
  }),
  handleCompanionSummon: mode => set(state => ({
    companionMode: mode,
    companionSummonSeq: state.companionSummonSeq + 1,
    ...(mode === 'command' ? { page: 'taskspace' as const } : {}),
  })),
  setSelectedTarget: (selectedTarget, source) => set({
    selectedTarget,
    targetMode: source ?? (selectedTarget ? 'manual' : 'none'),
  }),
  resetTargetToAuto: () => set({ targetMode: 'auto' }),
  reconcileTaskSpace: taskSpaceId => {
    try {
      if (taskSpaceId) localStorage.setItem(LAST_TASK_KEY, taskSpaceId);
      else localStorage.removeItem(LAST_TASK_KEY);
    } catch { /* Storage is optional. */ }
    if (get().taskSpaceId !== taskSpaceId) set({ taskSpaceId });
  },
  setDraft: (key, text) => set(state => {
    const drafts = { ...state.drafts };
    delete drafts[key];
    if (text) drafts[key] = text;
    storeDrafts(drafts);
    return {
      drafts,
      draftRevisions: { ...state.draftRevisions, [key]: (state.draftRevisions[key] ?? 0) + 1 },
    };
  }),
  clearDraftIfUnchanged: (key, text, revision) => set(state => {
    if (state.drafts[key] !== text || (state.draftRevisions[key] ?? 0) !== revision) return state;
    const drafts = { ...state.drafts };
    const draftRevisions = { ...state.draftRevisions };
    delete drafts[key];
    delete draftRevisions[key];
    storeDrafts(drafts);
    return { drafts, draftRevisions };
  }),
  beginSend: transaction => {
    const state = get();
    if (state.sendTransactions[transaction.draftKey]) return false;
    const sendTransactions = { ...state.sendTransactions, [transaction.draftKey]: transaction };
    if (!storeSendTransactions(sendTransactions)) return false;
    set({ sendTransactions });
    return true;
  },
  beginSendOperation: (requestId, operation) => {
    const state = get();
    if (state.sendOperations[requestId]) return false;
    set({ sendOperations: { ...state.sendOperations, [requestId]: operation } });
    return true;
  },
  endSendOperation: requestId => set(state => {
    if (!state.sendOperations[requestId]) return state;
    const sendOperations = { ...state.sendOperations };
    delete sendOperations[requestId];
    return { sendOperations };
  }),
  updateSend: (key, requestId, patch) => {
    const state = get();
    const current = state.sendTransactions[key];
    if (!current || current.requestId !== requestId) return false;
    const sendTransactions = { ...state.sendTransactions, [key]: { ...current, ...patch } };
    if (!storeSendTransactions(sendTransactions)) return false;
    set({ sendTransactions });
    return true;
  },
  clearSend: (key, requestId) => {
    const state = get();
    if (state.sendTransactions[key]?.requestId !== requestId) return false;
    const sendTransactions = { ...state.sendTransactions };
    const sendOperations = { ...state.sendOperations };
    delete sendTransactions[key];
    delete sendOperations[requestId];
    if (!storeSendTransactions(sendTransactions)) return false;
    set({ sendTransactions, sendOperations });
    return true;
  },
  clearDraft: key => set(state => {
    const drafts = { ...state.drafts };
    delete drafts[key];
    storeDrafts(drafts);
    return { drafts };
  }),
  clearDrafts: prefix => {
    const state = get();
    const sendTransactions = Object.fromEntries(
      Object.entries(state.sendTransactions).filter(([key]) => !key.startsWith(prefix)),
    );
    const txChanged = Object.keys(sendTransactions).length !== Object.keys(state.sendTransactions).length;
    if (txChanged && !storeSendTransactions(sendTransactions)) return false;
    const drafts = Object.fromEntries(Object.entries(state.drafts).filter(([key]) => !key.startsWith(prefix)));
    const answers = Object.fromEntries(Object.entries(state.answers).filter(([key]) => !key.startsWith(prefix)));
    const draftsChanged = Object.keys(drafts).length !== Object.keys(state.drafts).length;
    const answersChanged = Object.keys(answers).length !== Object.keys(state.answers).length;
    if (draftsChanged && !storeDrafts(drafts)) {
      if (txChanged) storeSendTransactions(state.sendTransactions);
      return false;
    }
    if (answersChanged && !storeAnswers(answers)) {
      if (draftsChanged) storeDrafts(state.drafts);
      if (txChanged) storeSendTransactions(state.sendTransactions);
      return false;
    }
    set({
      drafts,
      draftRevisions: Object.fromEntries(Object.entries(state.draftRevisions).filter(([key]) => !key.startsWith(prefix))),
      sendTransactions,
      answers,
    });
    return true;
  },
  setAnswers: (key, nextAnswers) => set(state => {
    const answers = { ...state.answers };
    delete answers[key];
    if (nextAnswers.length) answers[key] = nextAnswers;
    storeAnswers(answers);
    return { answers };
  }),
  clearAnswers: key => set(state => {
    const answers = { ...state.answers };
    delete answers[key];
    storeAnswers(answers);
    return { answers };
  }),
  notify: message => set(state => ({ toast: message, toastSequence: state.toastSequence + 1 })),
}));
