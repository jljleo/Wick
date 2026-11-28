import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { BrowserTreeSnapshot } from '../../../browser/browser-bridge-contract.ts';
import type { BrowserTarget } from '../../../electron/contract.ts';
import type { AgentState, PiModelSelection, ThinkingLevel } from '../../../pi/pi-contract.ts';
import type { TaskDetail, TaskSummary, WorkspaceSnapshot } from '../../../storage/workspace-contract.ts';
import { Button } from '../../components/ui/button.tsx';
import {
  AppIcon,
  ArrowUp,
  ArrowUpRight,
  Check,
  ChevronDown,
  Search,
  X,
} from '../../components/ui/icon.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover.tsx';
import { useConfirmExecution } from '../../hooks/use-confirm-execution.tsx';
import { useUiSettings } from '../../hooks/use-ui-settings.tsx';
import { api } from '../../lib/api.ts';
import { nextThinkingLevel } from '../../lib/model-selection.ts';
import { nextChoiceIndex } from '../../lib/ui-settings.ts';
import { CREATE_DRAFT_KEY, useShell, type SendTransaction } from '../../stores/shell.ts';
import {
  commandDockTaskAction,
  isBrowserOutcomeBlocked,
  isTaskActive,
  taskMessageSubmission,
} from './task-message-gate.ts';
import { safeFaviconDataUrl, tabMonogram } from '../companion/TabPicker.tsx';

const thinkingLabels: Record<string, string> = {
  off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高',
};

const CREATE_UNCERTAIN_KEY = 'codelead-create-uncertain-v1';
const TEXTAREA_MAX_HEIGHT = 120;

function initialCreateUncertain() {
  try {
    return localStorage.getItem(CREATE_UNCERTAIN_KEY)?.trim().slice(0, 160) || null;
  } catch {
    return null;
  }
}

function definitelyNotCreated(cause: unknown) {
  if (!(cause instanceof Error) || !('code' in cause)) return false;
  const code = String((cause as { code?: unknown }).code ?? '');
  return code === 'INVALID_INPUT' || /^GOALLEAD_4\d\d$/.test(code);
}

type ModelChoice = { provider: string; model: string; label: string; levels: ThinkingLevel[]; value: string };

function choices(state: AgentState | undefined): ModelChoice[] {
  return (state?.catalog ?? []).filter(provider => provider.configured).flatMap(provider =>
    provider.models.map(model => ({
      provider: provider.id,
      model: model.id,
      label: `${provider.name} · ${model.name}`,
      levels: model.thinkingLevels,
      value: `${provider.id}/${model.id}`,
    })));
}

function ready(state: AgentState | undefined, selection: PiModelSelection | null) {
  if (!state || !selection?.provider || !selection.model) return false;
  return state.catalog.some(provider =>
    provider.id === selection.provider
    && provider.configured
    && provider.models.some(model => model.id === selection.model));
}

function settledPaused(summary: TaskSummary | undefined | null) {
  return !!summary?.paused && !isTaskActive(summary);
}

/**
 * Unified floating bottom CommandDock: calm Agent composer card with an inline
 * top browser-tab attachment slot, borderless single-row toolbar, and external
 * floating notices for rare transaction/recovery banners.
 */
export function CommandDock({
  workspace,
  task,
  detail,
  detailReady,
  detailError,
  agentState,
  agentLoading = false,
  browserTree,
  hideTargetChip = false,
}: {
  workspace?: WorkspaceSnapshot;
  task: TaskSummary | null;
  detail?: TaskDetail;
  detailReady: boolean;
  detailError: boolean;
  agentState?: AgentState;
  agentLoading?: boolean;
  browserTree?: BrowserTreeSnapshot;
  hideTargetChip?: boolean;
}) {
  const composeNewTask = useShell(state => state.composeNewTask);
  const composeFocusSeq = useShell(state => state.composeFocusSeq);
  const setComposeNewTask = useShell(state => state.setComposeNewTask);
  const enterTaskSpace = useShell(state => state.enterTaskSpace);
  const openSettings = useShell(state => state.openSettings);
  const notify = useShell(state => state.notify);
  const selectedTarget = useShell(state => state.selectedTarget);
  const setSelectedTarget = useShell(state => state.setSelectedTarget);
  const drafts = useShell(state => state.drafts);
  const sendTransactions = useShell(state => state.sendTransactions);
  const sendOperations = useShell(state => state.sendOperations);
  const setDraft = useShell(state => state.setDraft);
  const clearDraft = useShell(state => state.clearDraft);
  const clearDraftIfUnchanged = useShell(state => state.clearDraftIfUnchanged);
  const beginSend = useShell(state => state.beginSend);
  const beginSendOperation = useShell(state => state.beginSendOperation);
  const endSendOperation = useShell(state => state.endSendOperation);
  const updateSend = useShell(state => state.updateSend);
  const clearSend = useShell(state => state.clearSend);

  const confirmExecution = useConfirmExecution();
  const queryClient = useQueryClient();
  const { shouldSend } = useUiSettings();

  const isCreateMode = !task || composeNewTask;

  // Create-mode state (draft persisted in useShell under CREATE_DRAFT_KEY)
  const createDraft = drafts[CREATE_DRAFT_KEY] ?? '';
  const [selection, setSelection] = useState<PiModelSelection | null>(null);
  const [modelOpen, setModelOpen] = useState(false);
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [createError, setCreateError] = useState('');
  const [creating, setCreating] = useState(false);
  const [createUncertain, setCreateUncertain] = useState<string | null>(initialCreateUncertain);

  // Task-mode transient state (drafts & SendTransaction live in useShell)
  const [dockError, setDockError] = useState('');
  const [sending, setSending] = useState(false);
  const [checkingSend, setCheckingSend] = useState(false);
  const [pausing, setPausing] = useState(false);
  const [editorExpanded, setEditorExpanded] = useState(false);

  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const latestWorkspace = useRef(workspace);
  const selectionInitialized = useRef(false);
  const prevCreateModeRef = useRef<boolean | null>(null);
  const taskGenRef = useRef(0);
  const creatingRef = useRef(false);
  const taskSubmitLockRef = useRef<symbol | null>(null);
  const checkingSendRef = useRef<symbol | null>(null);
  const retryingInterveneRef = useRef<symbol | null>(null);
  const liveContextRef = useRef<{ taskId: string | null; isCreateMode: boolean; generation: number }>({
    taskId: task?.id ?? null,
    isCreateMode,
    generation: 0,
  });

  latestWorkspace.current = workspace;

  const models = useMemo(() => choices(agentState), [agentState]);
  const provider = agentState?.catalog.find(item => item.id === selection?.provider);
  const selectedModel = provider?.models.find(item => item.id === selection?.model);
  const usable = ready(agentState, selection);
  const noConfiguredModel = !agentLoading && Boolean(agentState) && !models.length;
  const modelNeedsSetup = !agentLoading && Boolean(agentState) && !usable;
  const levels = selectedModel?.thinkingLevels ?? [];
  const effectiveLevel = nextThinkingLevel(levels, selection?.thinkingLevel);
  const refreshing = !!agentState?.backgroundRefresh;
  const createBlocked = !workspace || !agentState || agentLoading || !!workspace.busy
    || (!!agentState.configurationLocked && !refreshing);
  const createBlockedMessage = workspace?.busy
    ? '另一项任务正在执行。可以先编辑草稿，等它结束或暂停后再创建。'
    : !workspace
      ? '任务列表尚未读取，暂不能创建。'
      : agentLoading
        ? '模型配置加载中，请稍候。'
        : !agentState
          ? '模型配置尚未就绪，请稍候。'
          : agentState.configurationLocked && !refreshing
            ? '模型设置正在保存或认证中；完成或取消后才能创建任务。'
            : '';
  const filteredModels = models.filter(option =>
    `${option.label} ${option.model}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));

  const taskSummary = task && detail?.task.id === task.id ? detail.task : task;
  const primarySessionId = taskSummary?.primarySessionId ?? '';
  const dockAction = commandDockTaskAction(taskSummary ?? undefined, primarySessionId, workspace?.busy ?? false);
  const composerDraftKey = dockAction.draftKey;
  const messageTxKey = taskSummary && primarySessionId ? `${taskSummary.id}/${primarySessionId}` : '';
  const interveneTxKey = taskSummary ? `${taskSummary.id}/intervene` : '';
  const messageTx = messageTxKey ? sendTransactions[messageTxKey] : undefined;
  const interveneTx = interveneTxKey ? sendTransactions[interveneTxKey] : undefined;
  const transaction = dockAction.kind === 'intervention'
    ? (interveneTx ?? messageTx)
    : (messageTx ?? interveneTx);
  const taskDraft = transaction
    ? (drafts[transaction.draftKey] ?? transaction.originalDraft)
    : composerDraftKey
      ? (drafts[composerDraftKey] ?? (interveneTxKey ? drafts[interveneTxKey] : undefined) ?? '')
      : '';
  const sendOperation = transaction ? sendOperations[transaction.requestId] : undefined;
  const selectedBrowser = useMemo(() => {
    if (!selectedTarget || !browserTree) return null;
    return browserTree.browsers.find(item => item.browserId === selectedTarget.browserId) ?? null;
  }, [browserTree, selectedTarget]);
  const selectedTabRecord = useMemo(
    () => selectedBrowser?.tabs.find(tab => tab.tabId === selectedTarget?.tabId) ?? null,
    [selectedBrowser, selectedTarget],
  );
  const targetMeta = useMemo(() => {
    if (!selectedTarget) return '';
    const rawUrl = selectedTarget.url ?? selectedTabRecord?.url ?? '';
    let host = '';
    if (rawUrl) {
      try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          host = parsed.hostname.replace(/^www\./i, '');
        }
      } catch {
        host = '';
      }
    }
    return [selectedBrowser?.browserName ?? '', host].filter(Boolean).join(' · ');
  }, [selectedBrowser, selectedTabRecord, selectedTarget]);

  const safeTargetFavicon = safeFaviconDataUrl(selectedTabRecord?.favIconUrl);
  const targetMonogram = selectedTarget
    ? tabMonogram(selectedTarget.title ?? selectedTabRecord?.title ?? '', selectedTarget.url ?? selectedTabRecord?.url ?? '')
    : null;

  useEffect(() => {
    const generation = ++taskGenRef.current;
    liveContextRef.current = { taskId: task?.id ?? null, isCreateMode, generation };
    taskSubmitLockRef.current = null;
    checkingSendRef.current = null;
    retryingInterveneRef.current = null;
    setDockError('');
    setSending(false);
    setCheckingSend(false);
    setPausing(false);
  }, [task?.id, isCreateMode]);

  useEffect(() => {
    const wasCreate = prevCreateModeRef.current;
    prevCreateModeRef.current = isCreateMode;
    if (!isCreateMode) {
      setModelOpen(false);
      setThinkingOpen(false);
      return;
    }
    if (wasCreate === false || wasCreate === null) {
      setCreateError('');
      setQuery('');
      setSelection(null);
      selectionInitialized.current = false;
    }
  }, [isCreateMode]);

  useEffect(() => {
    if (!isCreateMode) return;
    const next = agentState?.settings.agent ?? null;
    if (!next) return;
    if (!ready(agentState, next)) {
      if (selection !== null && !ready(agentState, selection)) {
        setSelection(null);
      }
      return;
    }
    if (!selectionInitialized.current || !ready(agentState, selection)) {
      setSelection({ ...next });
      selectionInitialized.current = true;
    }
  }, [agentState, isCreateMode, selection]);

  useEffect(() => {
    if (!selection) return;
    const nextLevel = nextThinkingLevel(levels, selection.thinkingLevel);
    if (nextLevel !== selection.thinkingLevel) {
      setSelection(current => current ? { ...current, thinkingLevel: nextLevel as PiModelSelection['thinkingLevel'] } : current);
    }
  }, [levels, selection]);

  useEffect(() => {
    if (!composeFocusSeq) return;
    textareaRef.current?.focus();
  }, [composeFocusSeq]);

  const displayedDraft = isCreateMode ? createDraft : taskDraft;
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    if (!displayedDraft) {
      element.style.height = '32px';
      setEditorExpanded(false);
      return;
    }
    element.style.height = '32px';
    const nextHeight = element.scrollHeight > 0 ? Math.min(element.scrollHeight, TEXTAREA_MAX_HEIGHT) : 32;
    element.style.height = `${nextHeight}px`;
    setEditorExpanded(nextHeight > 40);
  }, [displayedDraft, isCreateMode, selectedTarget?.browserId, selectedTarget?.tabId]);

  function isCurrentTask(targetId: string, generation: number) {
    return liveContextRef.current.generation === generation
      && liveContextRef.current.taskId === targetId
      && !liveContextRef.current.isCreateMode;
  }

  function buttons(selector: string) {
    return [...(document.querySelectorAll<HTMLButtonElement>(selector))];
  }

  function moveMenu(selector: string, key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End') {
    const current = buttons(selector);
    if (!current.length) return;
    const index = nextChoiceIndex(current.indexOf(document.activeElement as HTMLButtonElement), key, current.length);
    current[index]?.focus();
  }

  function handleMenuKey(kind: 'model' | 'thinking', event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    const list = kind === 'model' ? '#model-list [role="option"]' : '#thinking-list [role="option"]';
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (kind === 'model') setModelOpen(false);
      else setThinkingOpen(false);
      requestAnimationFrame(() => document.getElementById(kind === 'model' ? 'model-trigger' : 'thinking-trigger')?.focus());
      return;
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      if (kind === 'model' && !event.shiftKey && document.activeElement?.id !== 'manage-providers') {
        const menu = event.currentTarget;
        setTimeout(() => menu.querySelector<HTMLElement>('#manage-providers')?.focus(), 0);
        return;
      }
      if (kind === 'model') setModelOpen(false);
      else setThinkingOpen(false);
      if (event.shiftKey) {
        document.getElementById(kind === 'model' ? 'model-trigger' : 'thinking-trigger')?.focus();
        return;
      }
      const candidates = kind === 'model'
        ? ['thinking-trigger', 'send', 'message']
        : ['send', 'message'];
      const focusTarget = candidates
        .map(id => document.getElementById(id))
        .find(element => element instanceof HTMLElement && !('disabled' in element && element.disabled));
      focusTarget?.focus();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      moveMenu(list, event.key as 'ArrowDown' | 'ArrowUp' | 'Home' | 'End');
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && (event.target as HTMLElement).getAttribute('role') === 'option') {
      event.preventDefault();
      (event.target as HTMLElement).click();
    }
  }

  function rememberCreateUncertain(title: string) {
    setCreateUncertain(title);
    try { localStorage.setItem(CREATE_UNCERTAIN_KEY, title); } catch { /* The current session still stays blocked. */ }
  }

  function resolveCreateUncertain() {
    try {
      localStorage.removeItem(CREATE_UNCERTAIN_KEY);
      setCreateUncertain(null);
      setCreateError('');
    } catch {
      setCreateError('无法保存核对结果；请清理本地存储或重启应用后再试。');
    }
  }

  function captureTargetSnapshot(): BrowserTarget | undefined {
    const currentTarget = useShell.getState().selectedTarget;
    return currentTarget ? { browserId: currentTarget.browserId, tabId: currentTarget.tabId } : undefined;
  }

  function targetField(target: BrowserTarget | undefined) {
    return target ? { target } : {};
  }

  async function submitCreate() {
    if (creatingRef.current || creating || createUncertain || workspace?.busy) return;
    if (!workspace) {
      setCreateError('任务列表尚未读取，暂不能创建。');
      return;
    }
    if (createBlocked) {
      setCreateError(createBlockedMessage || '模型配置尚未就绪，请稍候。');
      return;
    }
    const value = createDraft.trim();
    if (!value) {
      setCreateError('请填写网页任务');
      return;
    }
    if (value.length > 160) {
      setCreateError('任务内容不能超过 160 字');
      return;
    }
    if (!ready(agentState, selection)) {
      setCreateError('请先连接任务实际使用的 Agent 模型');
      return;
    }
    const originalCreateDraft = createDraft;
    const createDraftRevision = useShell.getState().draftRevisions[CREATE_DRAFT_KEY] ?? 0;
    const capturedTarget = captureTargetSnapshot();
    const operationId = crypto.randomUUID();
    setModelOpen(false);
    setThinkingOpen(false);
    creatingRef.current = true;
    setCreating(true);
    setCreateError('');
    let created: TaskSummary | null = null;
    try {
      if (!await confirmExecution()) {
        textareaRef.current?.focus();
        return;
      }
      while (queryClient.isFetching({ queryKey: ['workspace'] })) {
        await new Promise(resolve => setTimeout(resolve, 16));
      }
      if (createUncertain || latestWorkspace.current?.busy) {
        if (latestWorkspace.current?.busy) setCreateError('另一项任务正在执行，请等待它结束或暂停后再创建。');
        return;
      }
      created = await api.createTask({ title: value, model: selection ?? undefined, operationId });
      const createdTask = created;
      queryClient.setQueryData<WorkspaceSnapshot>(['workspace'], current =>
        current && !current.tasks.some(item => item.id === createdTask.id)
          ? { ...current, tasks: [...current.tasks, createdTask] }
          : current);
      const draftKey = `${created.id}/${created.primarySessionId}`;
      const transactionRecord: SendTransaction = {
        kind: 'message',
        requestId: crypto.randomUUID(),
        taskId: created.id,
        sessionId: created.primarySessionId,
        draftKey,
        text: value,
        originalDraft: originalCreateDraft,
        messageBaseline: 0,
        ...targetField(capturedTarget),
        phase: 'sending',
        error: '',
      };
      setDraft(draftKey, originalCreateDraft);
      const draftRevision = useShell.getState().draftRevisions[draftKey] ?? 0;
      clearDraftIfUnchanged(CREATE_DRAFT_KEY, originalCreateDraft, createDraftRevision);
      if (!beginSend(transactionRecord)) {
        enterTaskSpace(created.id);
        notify('任务已创建，但本地首次发送状态无法保存；原稿已保留，本次消息未发送。');
        return;
      }
      let cause: unknown;
      try {
        await api.sendTaskMessage({
          taskId: created.id,
          sessionId: created.primarySessionId,
          text: value,
          requestId: transactionRecord.requestId,
          ...targetField(transactionRecord.target),
        });
      } catch (error) {
        cause = error;
      }
      const outcome = await taskMessageSubmission(transactionRecord);
      if (outcome === 'applied') {
        if (!clearSend(transactionRecord.draftKey, transactionRecord.requestId)) {
          enterTaskSpace(created.id);
          notify('首次消息已确认提交，但本地发送事务无法清除；请保持任务打开并稍后核对。');
          return;
        }
        clearDraftIfUnchanged(transactionRecord.draftKey, transactionRecord.originalDraft, draftRevision);
        enterTaskSpace(created.id);
        return;
      }
      if (outcome === 'not-applied' && cause) {
        if (!clearSend(transactionRecord.draftKey, transactionRecord.requestId)) {
          enterTaskSpace(created.id);
          notify('任务已创建，但本地首次发送事务无法清除；请保持任务打开并稍后核对。');
          return;
        }
        enterTaskSpace(created.id);
        const failure = cause instanceof Error ? `：${cause.message}` : '';
        notify(`任务已创建，但首次发送未生效${failure}；原稿已保留。`);
        return;
      }
      const failure = cause instanceof Error ? `：${cause.message}` : '';
      const message = outcome === 'not-applied'
        ? `任务已创建，但宿主返回成功后未能确认首次发送${failure}`
        : outcome === 'ambiguous'
          ? `任务已创建，但首次发送证据与当前请求不一致${failure}`
          : `任务已创建，但首次发送结果未确认${failure}`;
      const persisted = updateSend(transactionRecord.draftKey, transactionRecord.requestId, {
        phase: 'uncertain',
        error: message,
      });
      enterTaskSpace(created.id);
      notify(persisted ? `${message}；原稿已保留。` : `${message}；本地事务状态无法保存，请保持当前窗口并稍后核对。`);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '创建任务失败。';
      if (created) {
        enterTaskSpace(created.id);
        notify(`任务已创建，但本地发送状态异常：${message}。先检查该任务记录，再决定是否补发。`);
      } else if (definitelyNotCreated(cause)) {
        setCreateError(message);
      } else {
        rememberCreateUncertain(value);
        setCreateError(`无法确认任务是否创建：${message}。请检查任务列表，再决定是否重新创建。`);
      }
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
  }

  async function refreshTaskQueries(targetId: string) {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['task', targetId] }),
      queryClient.invalidateQueries({ queryKey: ['workspace'] }),
    ]);
  }

  async function settleMessage(nextTx: SendTransaction, generation: number, cause?: unknown, draftRevision?: number) {
    const outcome = await taskMessageSubmission(nextTx);
    const failure = cause instanceof Error ? `：${cause.message}` : '';
    if (outcome === 'applied') {
      if (!clearSend(nextTx.draftKey, nextTx.requestId)) {
        if (isCurrentTask(nextTx.taskId, generation)) {
          setDockError('消息已确认提交，但本地发送事务无法清除。请保持窗口打开并再次核对。');
        }
        return;
      }
      if (draftRevision !== undefined) {
        clearDraftIfUnchanged(nextTx.draftKey, nextTx.originalDraft, draftRevision);
      }
      if (isCurrentTask(nextTx.taskId, generation)) {
        setDockError('');
        void refreshTaskQueries(nextTx.taskId).catch(() => {});
      }
      return;
    }
    if (outcome === 'not-applied' && cause) {
      if (!clearSend(nextTx.draftKey, nextTx.requestId)) {
        const message = `发送未生效，但本地发送事务无法清除${failure}`;
        if (isCurrentTask(nextTx.taskId, generation)) setDockError(message);
        return;
      }
      if (isCurrentTask(nextTx.taskId, generation)) {
        setDockError(cause instanceof Error ? cause.message : '发送失败；原稿已保留。');
      }
      return;
    }
    const message = outcome === 'not-applied'
      ? `宿主返回成功后未能确认任务记录；请核对后再决定是否重发${failure}`
      : outcome === 'ambiguous'
        ? `任务记录中有相同内容，但请求标识不同，不能确认本次发送结果${failure}`
        : `发送结果未确认；请核对任务记录后再决定是否重发${failure}`;
    const persisted = updateSend(nextTx.draftKey, nextTx.requestId, { phase: 'uncertain', error: message });
    if (isCurrentTask(nextTx.taskId, generation)) {
      setDockError(persisted ? '' : `${message}；本地事务状态无法保存，请保持当前窗口并稍后核对。`);
    }
  }

  async function reconcileIntervention(
    nextTx: SendTransaction,
    generation: number,
    cause?: unknown,
    draftRevision?: number,
  ) {
    const resolvedRevision = draftRevision ?? (useShell.getState().draftRevisions[nextTx.draftKey] ?? 0);
    const outcome = await taskMessageSubmission(nextTx);
    if (outcome === 'applied') {
      if (!clearSend(nextTx.draftKey, nextTx.requestId)) {
        if (isCurrentTask(nextTx.taskId, generation)) {
          setDockError('调整已确认提交，但本地发送事务无法清除。请保持窗口打开并再次核对。');
        }
        return;
      }
      clearDraftIfUnchanged(nextTx.draftKey, nextTx.originalDraft, resolvedRevision);
      if (isCurrentTask(nextTx.taskId, generation)) {
        setDockError('');
        void refreshTaskQueries(nextTx.taskId).catch(() => {});
      }
      return;
    }
    const failure = cause instanceof Error ? `：${cause.message}` : '';
    const message = outcome === 'not-applied'
      ? `调整未生效，可使用原标识重试${failure}`
      : outcome === 'ambiguous'
        ? `任务记录中有相同的介入内容，但请求标识不同，不能确认本次调整结果${failure}`
        : `调整结果未确认，请核对任务记录后再决定是否重试${failure}`;
    const persisted = updateSend(nextTx.draftKey, nextTx.requestId, {
      phase: outcome === 'not-applied' ? 'not-applied' : 'uncertain',
      error: message,
    });
    if (isCurrentTask(nextTx.taskId, generation)) {
      setDockError(persisted ? '' : `${message}；本地事务状态无法保存，请保持当前窗口并稍后核对。`);
    }
  }

  async function submitInterventionTx(
    nextTx: SendTransaction,
    generation: number,
    targetId: string,
    draftRevision?: number,
  ) {
    if (!beginSendOperation(nextTx.requestId, 'sending')) return;
    setSending(true);
    setDockError('');
    try {
      await api.interveneTask({
        taskId: nextTx.taskId,
        text: nextTx.text,
        requestId: nextTx.requestId,
        ...targetField(nextTx.target),
      });
      await reconcileIntervention(nextTx, generation, undefined, draftRevision);
    } catch (cause) {
      await reconcileIntervention(nextTx, generation, cause, draftRevision);
    } finally {
      endSendOperation(nextTx.requestId);
      if (isCurrentTask(targetId, generation)) setSending(false);
    }
  }

  async function checkUncertainTransaction() {
    if (!transaction || checkingSendRef.current || checkingSend || sending || pausing) return;
    if (!beginSendOperation(transaction.requestId, 'checking')) return;
    const lock = Symbol('check-send');
    checkingSendRef.current = lock;
    const check = transaction;
    const generation = liveContextRef.current.generation;
    const draftRevision = useShell.getState().draftRevisions[check.draftKey] ?? 0;
    setCheckingSend(true);
    setDockError('');
    try {
      if (check.kind === 'intervention') {
        await reconcileIntervention(check, generation, undefined, draftRevision);
        return;
      }
      const outcome = await taskMessageSubmission(check);
      if (!isCurrentTask(check.taskId, generation)) return;
      if (outcome === 'unknown') {
        setDockError('发送结果未确认。请继续核对任务记录后再决定是否重发。');
        return;
      }
      if (outcome === 'applied') {
        if (!clearSend(check.draftKey, check.requestId)) {
          setDockError('消息已确认提交，但本地发送事务无法清除。请保持窗口打开并再次核对。');
          return;
        }
        clearDraftIfUnchanged(check.draftKey, check.originalDraft, draftRevision);
        setDockError('发送响应丢失；最新任务记录已确认消息提交成功。');
        void refreshTaskQueries(check.taskId).catch(() => {});
      } else if (outcome === 'not-applied') {
        if (!clearSend(check.draftKey, check.requestId)) {
          setDockError('任务记录未发现本次消息，但本地发送事务无法清除。请保持窗口打开并稍后重试核对。');
          return;
        }
        setDockError('最新任务记录未发现本次消息，发送未生效。');
      } else {
        const message = '发送结果未确认：任务记录中有相同文本，但请求标识不同。';
        const persisted = updateSend(check.draftKey, check.requestId, { phase: 'uncertain', error: message });
        setDockError(persisted ? message : `${message}；本地事务状态无法保存，请保持当前窗口并稍后核对。`);
      }
    } finally {
      if (checkingSendRef.current === lock) checkingSendRef.current = null;
      endSendOperation(check.requestId);
      if (isCurrentTask(check.taskId, generation)) setCheckingSend(false);
    }
  }

  async function retryNotAppliedIntervention() {
    if (!taskSummary?.paused || !transaction || transaction.kind !== 'intervention' || transaction.phase !== 'not-applied') return;
    if (taskSummary.archivedAt || isBrowserOutcomeBlocked(taskSummary) || retryingInterveneRef.current || sending || pausing) return;
    const lock = Symbol('retry-intervene');
    retryingInterveneRef.current = lock;
    try {
      const generation = liveContextRef.current.generation;
      const retryTx = transaction;
      const txDraftRevision = useShell.getState().draftRevisions[retryTx.draftKey] ?? 0;
      if (!updateSend(retryTx.draftKey, retryTx.requestId, { phase: 'sending', error: '' })) {
        setDockError('无法保存本次重试事务，尚未重新提交。请稍后再次核对。');
        return;
      }
      await submitInterventionTx({ ...retryTx, phase: 'sending', error: '' }, generation, taskSummary.id, txDraftRevision);
    } finally {
      if (retryingInterveneRef.current === lock) retryingInterveneRef.current = null;
    }
  }

  async function submitTaskCommand() {
    if (taskSubmitLockRef.current) return;
    if (!taskSummary || !dockAction.allowed || !detailReady || detailError) return;
    if (sending || pausing || transaction || !taskDraft.trim()) return;
    const text = taskDraft.trim();
    if (dockAction.kind === 'intervention' && text.length > 4000) {
      setDockError('介入内容不能超过 4000 字');
      return;
    }

    const lock = Symbol('task-submit');
    taskSubmitLockRef.current = lock;
    try {
      const targetId = taskSummary.id;
      const generation = liveContextRef.current.generation;
      const originalDraft = taskDraft;
      const capturedTarget = captureTargetSnapshot();
      const transactionKey = dockAction.transactionKey;
      const sourceDraftKey = composerDraftKey && drafts[composerDraftKey] !== undefined
        ? composerDraftKey
        : interveneTxKey && drafts[interveneTxKey] !== undefined
          ? interveneTxKey
          : composerDraftKey;
      const sourceRevision = sourceDraftKey ? (useShell.getState().draftRevisions[sourceDraftKey] ?? 0) : 0;
      setDockError('');

      if (dockAction.mode === 'send') {
        let nextTx: SendTransaction | null = null;
        try {
          if (!await confirmExecution()) {
            textareaRef.current?.focus();
            return;
          }
          if (!isCurrentTask(targetId, generation)) return;
          nextTx = {
            kind: 'message',
            requestId: crypto.randomUUID(),
            taskId: targetId,
            sessionId: taskSummary.primarySessionId,
            draftKey: transactionKey,
            text,
            originalDraft,
            messageBaseline: detail?.messageCursor ?? 0,
            ...targetField(capturedTarget),
            phase: 'sending',
            error: '',
          };
          if (!beginSend(nextTx)) {
            if (isCurrentTask(targetId, generation)) setDockError('无法保存发送事务，本次消息未发送。');
            return;
          }
          beginSendOperation(nextTx.requestId, 'sending');
          setSending(true);
          await api.sendTaskMessage({
            taskId: targetId,
            sessionId: taskSummary.primarySessionId,
            text,
            requestId: nextTx.requestId,
            ...targetField(nextTx.target),
          });
          await settleMessage(nextTx, generation, undefined, sourceRevision);
        } catch (cause) {
          if (!nextTx) {
            if (isCurrentTask(targetId, generation)) {
              setDockError(cause instanceof Error ? cause.message : '发送失败。');
            }
            return;
          }
          await settleMessage(nextTx, generation, cause, sourceRevision);
        } finally {
          if (nextTx) endSendOperation(nextTx.requestId);
          if (isCurrentTask(targetId, generation)) setSending(false);
        }
        return;
      }

      // Steer (running -> pause -> settle -> intervene) or direct paused intervene
      if (!await confirmExecution()) {
        textareaRef.current?.focus();
        return;
      }
      if (!isCurrentTask(targetId, generation)) return;

      let settledSummary: TaskSummary = taskSummary;
      let messageBaseline = detail?.messageCursor ?? 0;

      if (dockAction.mode === 'steer') {
        setPausing(true);
        let pausedResponse: TaskSummary;
        try {
          pausedResponse = await api.pauseTask({ taskId: targetId });
        } catch (cause) {
          if (isCurrentTask(targetId, generation)) {
            setPausing(false);
            setDockError(cause instanceof Error ? `暂停失败，草稿已保留：${cause.message}` : '暂停任务失败，草稿已保留。');
          }
          return;
        }
        if (!isCurrentTask(targetId, generation)) {
          setPausing(false);
          return;
        }
        settledSummary = pausedResponse;

        let freshDetail: TaskDetail | null = null;
        try {
          freshDetail = await api.getTask({ taskId: targetId });
          if (freshDetail.task.id === targetId) {
            messageBaseline = freshDetail.messageCursor;
            if (settledPaused(freshDetail.task) || !settledPaused(settledSummary)) {
              settledSummary = freshDetail.task;
            }
          }
        } catch {
          freshDetail = null;
        }

        if (!settledPaused(settledSummary)) {
          for (let attempt = 0; attempt < 15; attempt++) {
            await new Promise(resolve => setTimeout(resolve, 100));
            if (!isCurrentTask(targetId, generation)) {
              setPausing(false);
              return;
            }
            try {
              const polled = await api.getTask({ taskId: targetId });
              if (polled.task.id === targetId) {
                freshDetail = polled;
                messageBaseline = polled.messageCursor;
                settledSummary = polled.task;
                if (settledPaused(settledSummary)) break;
              }
            } catch {
              // Bounded wait for pause settle.
            }
          }
        }

        if (!isCurrentTask(targetId, generation)) {
          setPausing(false);
          return;
        }
        setPausing(false);

        if (!settledPaused(settledSummary)) {
          setDockError('任务尚未确认进入暂停状态，草稿已保留；请稍后重试。');
          return;
        }

        if (freshDetail && settledPaused(freshDetail.task)) {
          queryClient.setQueryData<TaskDetail>(['task', targetId], freshDetail);
        }
        queryClient.setQueryData<WorkspaceSnapshot>(['workspace'], current => current
          ? { ...current, tasks: current.tasks.map(item => item.id === settledSummary.id ? settledSummary : item) }
          : current);

        if (settledSummary.archivedAt || isBrowserOutcomeBlocked(settledSummary) || settledSummary.pending.length > 0) {
          setDockError(settledSummary.archivedAt
            ? '任务已归档，请先取消归档。'
            : isBrowserOutcomeBlocked(settledSummary)
              ? '浏览器动作结果待核对；先查看工作记录与截图，确认后才能继续。'
              : '请先处理待办后再继续。');
          return;
        }
      }

      const nextTx: SendTransaction = {
        kind: 'intervention',
        requestId: crypto.randomUUID(),
        taskId: targetId,
        sessionId: settledSummary.primarySessionId,
        draftKey: transactionKey,
        text,
        originalDraft,
        messageBaseline,
        ...targetField(capturedTarget),
        phase: 'sending',
        error: '',
      };
      if (!beginSend(nextTx)) {
        if (isCurrentTask(targetId, generation)) setDockError('无法保存发送事务，本次调整未提交。');
        return;
      }
      setDraft(nextTx.draftKey, originalDraft);
      const txDraftRevision = useShell.getState().draftRevisions[nextTx.draftKey] ?? 0;
      if (sourceDraftKey && sourceDraftKey !== nextTx.draftKey) {
        clearDraftIfUnchanged(sourceDraftKey, originalDraft, sourceRevision);
      }
      await submitInterventionTx(nextTx, generation, targetId, txDraftRevision);
    } finally {
      if (taskSubmitLockRef.current === lock) taskSubmitLockRef.current = null;
    }
  }

  const textareaLocked = isCreateMode
    ? creating
    : sending || pausing || (!!transaction && transaction.phase !== 'not-applied');
  const checking = sendOperation === 'checking' || checkingSend;
  const showTxBanner = Boolean(transaction && transaction.phase !== 'sending' && !sending && sendOperation !== 'sending');

  const taskStatusMessage = sending || sendOperation === 'sending'
    ? '正在发送，等待任务记录确认…'
    : pausing
      ? '正在暂停当前执行…'
      : checking
          ? '正在核对发送结果…'
          : detailError
            ? '任务记录读取失败，暂不可发送'
            : !detailReady
              ? '任务记录读取中，暂不可发送'
              : '';

  const hasPending = Boolean(
    taskSummary && taskSummary.pending.length > 0 && !taskSummary.archivedAt && !isBrowserOutcomeBlocked(taskSummary),
  );
  const taskSubmitDisabled = !dockAction.allowed || !detailReady || detailError
    || sending || pausing || !!transaction || !taskDraft.trim();

  const submitLabel = dockAction.mode === 'steer'
    ? (pausing ? '暂停中…' : sending ? '提交中…' : '暂停并纠偏')
    : dockAction.mode === 'intervene'
      ? (sending ? '提交中…' : '调整并继续')
      : (sending ? '发送中…' : '发送');

  const taskPlaceholder = hasPending
    ? '可暂存草稿，待办完成后再发送…'
    : dockAction.mode === 'steer'
      ? '输入新要求，发送前会先暂停当前执行并按此纠偏…'
      : dockAction.mode === 'intervene'
        ? '任务已暂停：输入调整要求，提交后立即继续…'
        : selectedTarget
          ? '针对所选标签输入下一步要求…'
          : '输入下一步指令…';

  const createDescribedBy = [
    'new-task-description',
    createBlockedMessage ? 'new-task-busy' : '',
    noConfiguredModel && !createBlockedMessage && !createUncertain ? 'new-task-model-missing' : '',
  ].filter(Boolean).join(' ');

  const hasCreateAlerts = Boolean(
    createBlockedMessage
    || (noConfiguredModel && !createBlockedMessage && !createUncertain)
    || (createError && !createUncertain),
  );
  const hasCreateNotices = Boolean(createUncertain || hasCreateAlerts);
  const hasTaskTxBanner = Boolean(showTxBanner && transaction);
  const hasTaskAlert = Boolean(dockError || (!showTxBanner && taskStatusMessage));
  const hasTaskNotices = hasTaskTxBanner || hasTaskAlert;
  const showModeHint = dockAction.mode === 'steer' || dockAction.mode === 'intervene';
  const createSubmitLabel = creating ? '创建中…' : '创建并发送';

  const targetChip = !hideTargetChip && selectedTarget && targetMonogram ? (
    <span className="command-dock__chip" title={selectedTarget.url || selectedTarget.title || ''}>
      {safeTargetFavicon ? (
        <img className="command-dock__chip-favicon" src={safeTargetFavicon} alt="" aria-hidden="true" />
      ) : (
        <span className={`command-dock__chip-monogram tab-picker__monogram--${targetMonogram.tone}`} aria-hidden="true">
          {targetMonogram.label}
        </span>
      )}
      <span className="command-dock__chip-label">
        目标 · {selectedTarget.title || selectedTarget.url || `标签页 #${selectedTarget.tabId}`}
      </span>
      {targetMeta ? (
        <span className="command-dock__chip-meta">· {targetMeta}</span>
      ) : null}
      <button
        type="button"
        className="command-dock__chip-clear"
        aria-label="清除目标标签"
        disabled={creating || sending || pausing}
        onClick={() => setSelectedTarget(null)}
      >
        <AppIcon icon={X} />
      </button>
    </span>
  ) : null;

  return (
    <section
      id="command-dock"
      className="command-dock"
      data-mode={isCreateMode ? 'create' : 'task'}
      data-editor-expanded={editorExpanded}
      aria-label={isCreateMode ? '新建任务命令栏' : '当前任务命令栏'}
    >
      {isCreateMode ? (
        <form
          id="chat-form"
          className="command-dock__form"
          aria-label="创建新任务"
          onSubmit={event => {
            event.preventDefault();
            void submitCreate();
          }}
        >
          <span id="new-task-description" className="sr-only">
            创建后进入任务空间。Browser Agent 可以先澄清问题或提交计划。
          </span>

          <div className="command-dock__floating-notices" hidden={!hasCreateNotices}>
            <div id="new-task-uncertain" className="command-dock__uncertain" role="alert" hidden={!createUncertain}>
              <div>
                <strong>上次创建“{createUncertain}”的结果未确认。</strong>
                <p>{createError || '请先在任务历史核对是否已有该任务；确认没有后才能再次创建。'}</p>
              </div>
              <button id="dismiss-create-uncertain" type="button" disabled={creating} onClick={resolveCreateUncertain}>
                我已核对，没有该任务
              </button>
            </div>

            <div className="command-dock__alerts" hidden={!hasCreateAlerts}>
              <p id="new-task-busy" className="command-dock__status" role="status" hidden={!createBlockedMessage}>
                {createBlockedMessage}
              </p>
              <p id="new-task-model-missing" className="command-dock__status" role="status" hidden={!noConfiguredModel || !!createBlockedMessage || !!createUncertain}>
                尚未连接可用模型，草稿会保留。
              </p>
              <p id="new-task-error" className="command-dock__error" role="alert" hidden={!createError || !!createUncertain}>
                <span>{createError}</span>
                {modelNeedsSetup ? (
                  <button
                    type="button"
                    className="command-dock__error-action"
                    onClick={() => openSettings('providers')}
                  >
                    连接模型
                  </button>
                ) : null}
              </p>
            </div>
          </div>

          <div className="command-dock__bar">
            <div className="command-dock__main-row">
              {targetChip ? (
                <div className="command-dock__context-row">
                  {targetChip}
                </div>
              ) : null}

              <div className="command-dock__input-wrap">
                <textarea
                  ref={textareaRef}
                  id="message"
                  rows={1}
                  maxLength={160}
                  className="command-dock__textarea"
                  placeholder="例如：对比三家产品的公开定价与试用限制…"
                  aria-label="新任务内容"
                  readOnly={textareaLocked}
                  value={createDraft}
                  onChange={event => {
                    setDraft(CREATE_DRAFT_KEY, event.target.value);
                    setCreateError('');
                  }}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (event.key === 'Escape' && task && !creating && !modelOpen && !thinkingOpen) {
                      event.preventDefault();
                      event.stopPropagation();
                      setComposeNewTask(false);
                      return;
                    }
                    if (shouldSend(event)) {
                      event.preventDefault();
                      void submitCreate();
                    }
                  }}
                />
              </div>

              <div className="command-dock__toolbar">
                <div className="command-dock__pickers">
                  <div className="model-picker" id="model-picker">
                    <span id="model-field-label" className="sr-only">模型</span>
                    <Popover open={modelOpen} onOpenChange={next => { setModelOpen(next); if (next) setThinkingOpen(false); }}>
                      <PopoverTrigger asChild>
                        <Button
                          id="model-trigger"
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="model-trigger command-dock__picker-btn"
                          aria-haspopup="dialog"
                          aria-expanded={modelOpen}
                          aria-controls="model-popover"
                          aria-labelledby="model-field-label model-trigger-label"
                          aria-busy={agentLoading}
                          disabled={createBlocked || creating}
                          onKeyDown={event => {
                            if (event.nativeEvent.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
                            event.preventDefault();
                            setModelOpen(true);
                            requestAnimationFrame(() => document.getElementById('model-search')?.focus());
                          }}
                          aria-describedby={createBlockedMessage ? 'new-task-busy' : undefined}
                        >
                          <strong id="model-trigger-label">
                            {agentLoading
                              ? '加载模型…'
                              : !models.length
                                ? '无可用模型'
                                : usable && selectedModel
                                  ? selectedModel.name
                                  : selection?.model
                                    ? `不可用 · ${selectedModel?.name ?? selection.model}`
                                    : '尚未选择模型'}
                          </strong>
                          <AppIcon icon={ChevronDown} className="model-caret" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        id="model-popover"
                        className="model-popover"
                        hidden={!modelOpen}
                        onOpenAutoFocus={event => {
                          event.preventDefault();
                          document.getElementById('model-search')?.focus();
                        }}
                        onKeyDown={event => handleMenuKey('model', event)}
                        side="top"
                        sideOffset={8}
                        align="start"
                        collisionPadding={8}
                      >
                        <label className="model-search">
                          <AppIcon icon={Search} />
                          <input
                            id="model-search"
                            type="search"
                            placeholder="搜索模型"
                            autoComplete="off"
                            aria-label="搜索模型"
                            value={query}
                            onChange={event => setQuery(event.target.value)}
                            onKeyDown={event => {
                              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                              if (event.key === 'Escape') {
                                event.preventDefault();
                                event.stopPropagation();
                                setModelOpen(false);
                                document.getElementById('model-trigger')?.focus();
                              }
                            }}
                          />
                        </label>
                        <div id="model-list" className="model-list" role="listbox" aria-label="可用模型">
                          {filteredModels.length ? filteredModels.map(option => {
                            const selected = option.value === `${selection?.provider}/${selection?.model}`;
                            return (
                              <button
                                id={`model-option-${models.indexOf(option)}`}
                                className={`model-option${selected ? ' selected' : ''}`}
                                key={option.value}
                                type="button"
                                role="option"
                                aria-selected={selected}
                                data-provider={option.provider}
                                data-model={option.model}
                                onClick={() => {
                                  const nextLevel = nextThinkingLevel(option.levels, selection?.thinkingLevel);
                                  selectionInitialized.current = true;
                                  setSelection({
                                    provider: option.provider,
                                    model: option.model,
                                    thinkingLevel: nextLevel as PiModelSelection['thinkingLevel'],
                                  });
                                  setModelOpen(false);
                                }}
                              >
                                <span className="model-option-name">{option.label}</span>
                                <span className="model-check">{selected ? <AppIcon icon={Check} /> : null}</span>
                              </button>
                            );
                          }) : (
                            <div className="model-empty">
                              {query ? '没有匹配的模型' : '还没有已连接的模型'}
                              {!query ? (
                                <button
                                  type="button"
                                  id="connect-first-provider"
                                  onClick={() => {
                                    setModelOpen(false);
                                    openSettings('providers');
                                  }}
                                >
                                  连接供应商 <AppIcon icon={ArrowUpRight} />
                                </button>
                              ) : null}
                            </div>
                          )}
                        </div>
                        <button
                          id="manage-providers"
                          className="model-manage"
                          type="button"
                          onClick={() => {
                            setModelOpen(false);
                            openSettings('providers');
                          }}
                        >
                          模型设置 <AppIcon icon={ArrowUpRight} />
                        </button>
                      </PopoverContent>
                    </Popover>
                  </div>

                  <div className="thinking-picker" id="thinking-picker">
                    <span id="thinking-field-label" className="sr-only">思考等级</span>
                    <Popover open={thinkingOpen} onOpenChange={next => { setThinkingOpen(next); if (next) setModelOpen(false); }}>
                      <PopoverTrigger asChild>
                        <Button
                          id="thinking-trigger"
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="thinking-trigger command-dock__picker-btn"
                          aria-haspopup="dialog"
                          aria-expanded={thinkingOpen}
                          aria-controls="thinking-popover"
                          aria-labelledby="thinking-field-label thinking-trigger-value"
                          aria-busy={agentLoading}
                          disabled={createBlocked || creating || !selectedModel || levels.length <= 1}
                          onKeyDown={event => {
                            if (event.nativeEvent.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
                            event.preventDefault();
                            setThinkingOpen(true);
                            requestAnimationFrame(() => document.querySelector<HTMLElement>('#thinking-list .selected')?.focus());
                          }}
                          aria-describedby={createBlockedMessage ? 'new-task-busy' : undefined}
                        >
                          <span className="thinking-trigger__label">
                            <span className="thinking-trigger__prefix" aria-hidden="true">思考</span>
                            <span id="thinking-trigger-value">{thinkingLabels[effectiveLevel] ?? effectiveLevel}</span>
                          </span>
                          <AppIcon icon={ChevronDown} className="model-caret" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        id="thinking-popover"
                        className="thinking-popover"
                        hidden={!thinkingOpen}
                        onOpenAutoFocus={event => {
                          event.preventDefault();
                          document.querySelector<HTMLElement>('#thinking-list .selected')?.focus();
                        }}
                        onKeyDown={event => handleMenuKey('thinking', event)}
                        side="top"
                        sideOffset={8}
                        align="start"
                        collisionPadding={8}
                      >
                        <div className="thinking-heading">思考等级</div>
                        <div id="thinking-list" className="thinking-list" role="listbox" aria-label="思考等级">
                          {levels.map(level => (
                            <button
                              id={`thinking-option-${level}`}
                              className={`thinking-option${level === effectiveLevel ? ' selected' : ''}`}
                              key={level}
                              type="button"
                              role="option"
                              aria-selected={level === effectiveLevel}
                              data-thinking-level={level}
                              onClick={() => {
                                setSelection(current => current ? { ...current, thinkingLevel: level as PiModelSelection['thinkingLevel'] } : current);
                                setThinkingOpen(false);
                              }}
                            >
                              <span>{thinkingLabels[level] ?? level}</span>
                              <span>{level === effectiveLevel ? <AppIcon icon={Check} /> : null}</span>
                            </button>
                          ))}
                        </div>
                      </PopoverContent>
                    </Popover>
                  </div>
                </div>

                <div className="command-dock__submit-group">
                  {task ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="command-dock__ghost-btn"
                      data-close="command-dock-create"
                      aria-label="取消新建任务"
                      disabled={creating}
                      onClick={() => setComposeNewTask(false)}
                    >
                      取消
                    </Button>
                  ) : null}
                  {noConfiguredModel ? (
                    <Button
                      id="dock-connect-model"
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="command-dock__connect-btn"
                      onClick={() => openSettings('providers')}
                    >
                      连接模型
                      <AppIcon icon={ArrowUpRight} />
                    </Button>
                  ) : null}
                  <Button
                    id="send"
                    type="submit"
                    size="sm"
                    className="command-dock__send command-dock__send--circle"
                    aria-label={createSubmitLabel}
                    title={createSubmitLabel}
                    aria-busy={creating}
                    aria-describedby={createDescribedBy}
                    disabled={creating || createBlocked || !!createUncertain || !!workspace?.busy || noConfiguredModel || !createDraft.trim()}
                  >
                    <span className="sr-only">{createSubmitLabel}</span>
                    <AppIcon icon={ArrowUp} />
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </form>
      ) : (
        <form
          id="chat-form"
          className="command-dock__form"
          aria-label="任务命令框"
          onSubmit={event => {
            event.preventDefault();
            void submitTaskCommand();
          }}
        >
          {hasTaskNotices ? (
            <div className="command-dock__floating-notices">
              {hasTaskTxBanner && transaction ? (
                <div className="command-dock__tx-banner" role="status" aria-live="polite">
                  <span>{transaction.error || '发送结果未确认，请先核对任务记录'}</span>
                  <div className="command-dock__tx-actions">
                    <button
                      id="dock-check-send"
                      type="button"
                      className="command-dock__tx-btn"
                      disabled={checking || pausing}
                      onClick={() => void checkUncertainTransaction()}
                    >
                      {checking ? '核对中…' : '核对发送结果'}
                    </button>
                    {transaction.kind === 'intervention' && transaction.phase === 'not-applied' ? (
                      <button
                        id="dock-retry-intervene"
                        type="button"
                        className="command-dock__tx-btn command-dock__tx-btn--primary"
                        disabled={!taskSummary?.paused || sending || pausing || !!taskSummary?.archivedAt || isBrowserOutcomeBlocked(taskSummary)}
                        onClick={() => void retryNotAppliedIntervention()}
                      >
                        使用原标识重试
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : null}

              {hasTaskAlert ? (
                <div className="command-dock__alerts">
                  {dockError ? (
                    <p id="dock-error" className="command-dock__error" role="alert">{dockError}</p>
                  ) : (
                    <p id="dock-status" className="command-dock__status" role="status">{taskStatusMessage}</p>
                  )}
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="command-dock__bar">
            <div className="command-dock__main-row">
              {targetChip ? (
                <div className="command-dock__context-row">
                  {targetChip}
                </div>
              ) : null}

              <div className="command-dock__input-wrap">
                <textarea
                  ref={textareaRef}
                  id="message"
                  rows={1}
                  maxLength={dockAction.kind === 'intervention' ? 4000 : 20000}
                  className="command-dock__textarea"
                  placeholder={taskPlaceholder}
                  aria-label="当前任务消息"
                  readOnly={textareaLocked}
                  value={taskDraft}
                  onChange={event => {
                    if (textareaLocked || !composerDraftKey) return;
                    if (transaction?.phase === 'not-applied') {
                      if (!clearSend(transaction.draftKey, transaction.requestId)) {
                        setDockError('无法清除旧发送事务，请保持当前窗口并稍后再试。');
                        return;
                      }
                      if (transaction.draftKey !== composerDraftKey) {
                        clearDraft(transaction.draftKey);
                      }
                    }
                    setDraft(composerDraftKey, event.target.value);
                    if (interveneTxKey && interveneTxKey !== composerDraftKey && drafts[interveneTxKey] !== undefined) {
                      clearDraft(interveneTxKey);
                    }
                    if (dockError) setDockError('');
                  }}
                  onKeyDown={event => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                    if (shouldSend(event)) {
                      event.preventDefault();
                      void submitTaskCommand();
                    }
                  }}
                />
              </div>

              <div className="command-dock__toolbar">
                <div className="command-dock__toolbar-meta">
                  {showModeHint ? (
                    <span className="command-dock__mode-hint">
                      {dockAction.mode === 'steer' ? '运行中' : '已暂停'}
                    </span>
                  ) : null}
                </div>
                <div className="command-dock__submit-group">
                  {showModeHint ? (
                    <Button
                      id="send"
                      type="submit"
                      size="sm"
                      className="command-dock__send command-dock__send--pill"
                      aria-busy={sending || pausing}
                      disabled={taskSubmitDisabled}
                    >
                      {submitLabel}
                      <AppIcon icon={ArrowUp} />
                    </Button>
                  ) : (
                    <Button
                      id="send"
                      type="submit"
                      size="sm"
                      className="command-dock__send command-dock__send--circle"
                      aria-label={submitLabel}
                      title={hasPending ? '请先完成上方待办' : submitLabel}
                      aria-busy={sending || pausing}
                      disabled={taskSubmitDisabled}
                    >
                      <span className="sr-only">{submitLabel}</span>
                      <AppIcon icon={ArrowUp} />
                    </Button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </form>
      )}
    </section>
  );
}
