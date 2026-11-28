import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import type { AgentStoredEvent } from '../../../core/agent-contract.ts';
import type { BrowserTreeSnapshot, PendingBrowserPairing } from '../../../browser/browser-bridge-contract.ts';
import type { BrowserTarget, CompanionMode } from '../../../electron/contract.ts';
import type { AgentState, PiModelSelection } from '../../../pi/pi-contract.ts';
import type { TaskDetail, TaskSummary, WorkspaceSnapshot } from '../../../storage/workspace-contract.ts';
import { Badge } from '../../components/ui/badge.tsx';
import { Button } from '../../components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog.tsx';
import {
  AppIcon,
  ArrowUp,
  ChartBar,
  ChevronDown,
  History,
  Image as ImageIcon,
  Pause,
  Plus,
  Settings,
  Stop,
  X,
} from '../../components/ui/icon.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover.tsx';
import { useBrowserTree } from '../../hooks/use-browser-tree.ts';
import { useConfirmExecution } from '../../hooks/use-confirm-execution.tsx';
import { useUiSettings } from '../../hooks/use-ui-settings.tsx';
import { api } from '../../lib/api.ts';
import { formatTime, taskStatusLabels } from '../../lib/format.ts';
import { stripMarkdownInline } from '../../lib/markdown.tsx';
import { shouldSendOnKeydown } from '../../lib/ui-settings.ts';
import { UsagePage } from '../../pages/UsagePage.tsx';
import { CREATE_DRAFT_KEY, useShell, type SendTransaction } from '../../stores/shell.ts';
import { CommandDock } from '../tasks/CommandDock.tsx';
import { hasTaskDeliverable, ResultCard, type RecordsTab } from '../tasks/ResultCard.tsx';
import { TaskHistory } from '../tasks/TaskHistory.tsx';
import {
  buildCompanionTimeline,
  commandDockTaskAction,
  isTaskActive,
  taskMessageSubmission,
  type CompanionTimeline,
} from '../tasks/task-message-gate.ts';
import { CompanionPill } from './CompanionPill.tsx';
import { findActiveBrowserTab, formatTabHost, safeFaviconDataUrl, TabPicker, tabMonogram, useAutoSenseBrowserTab } from './TabPicker.tsx';

export { buildCompanionTimeline, type CompanionTimeline };

export interface CompanionTaskTab {
  browserId: string;
  tabId: number;
  browserName: string;
  title: string;
  url: string;
  favIconUrl?: string;
  derived: boolean;
  isLatest: boolean;
  connected: boolean;
}

export interface CompanionScreenshotItem {
  key: string;
  event: AgentStoredEvent;
  path: string;
  label: string;
  at: string;
}

const CREATE_UNCERTAIN_KEY = 'codelead-create-uncertain-v1';

function initialCreateUncertain(): string | null {
  try {
    return localStorage.getItem(CREATE_UNCERTAIN_KEY)?.trim().slice(0, 160) || null;
  } catch {
    return null;
  }
}

function definitelyNotCreated(cause: unknown): boolean {
  if (!(cause instanceof Error) || !('code' in cause)) return false;
  const code = String((cause as { code?: unknown }).code ?? '');
  return code === 'INVALID_INPUT' || /^GOALLEAD_4\d\d$/.test(code);
}

function readyModelSelection(state: AgentState | undefined, selection: PiModelSelection | null | undefined): selection is PiModelSelection {
  if (!state || !selection?.provider || !selection.model) return false;
  return state.catalog.some(provider =>
    provider.id === selection.provider
    && provider.configured
    && provider.models.some(model => model.id === selection.model));
}

function statusTone(task: TaskSummary): 'live' | 'warn' | 'danger' | 'ok' | 'idle' {
  if (task.status === 'waiting' || task.status === 'paused') return 'warn';
  if (task.status === 'failed' || task.status === 'cancelled' || task.status === 'interrupted') return 'danger';
  if (task.status === 'succeeded') return 'ok';
  if (task.status === 'running') return 'live';
  return 'idle';
}

/**
 * Derives ordered unique Chrome tabs actually touched or spawned (`openedTabId`) by a task's events.
 * Pure-chat tasks with zero `browserAction` events return `[]`.
 */
export function deriveTaskTabs(
  detail: TaskDetail | undefined,
  browserTree: BrowserTreeSnapshot | undefined,
): CompanionTaskTab[] {
  const ordered = new Map<string, { browserId: string; tabId: number; derived: boolean }>();
  let latestKey = '';

  for (const event of detail?.events ?? []) {
    const action = event.browserAction;
    if (!action?.browserId) continue;
    if (action.tabId) {
      const key = `${action.browserId}:${action.tabId}`;
      if (!ordered.has(key)) {
        ordered.set(key, { browserId: action.browserId, tabId: action.tabId, derived: false });
      }
      latestKey = key;
    }
    if (action.openedTabId) {
      const key = `${action.browserId}:${action.openedTabId}`;
      if (!ordered.has(key)) {
        ordered.set(key, { browserId: action.browserId, tabId: action.openedTabId, derived: true });
      }
      latestKey = key;
    }
  }

  return [...ordered.entries()].map(([key, item]) => {
    const browser = browserTree?.browsers.find(entry => entry.browserId === item.browserId);
    const tab = browser?.tabs.find(entry => entry.tabId === item.tabId);
    return {
      browserId: item.browserId,
      tabId: item.tabId,
      browserName: browser?.browserName ?? item.browserId,
      title: tab?.title || formatTabHost(tab?.url) || `标签 #${item.tabId}`,
      url: tab?.url ?? '',
      favIconUrl: tab?.favIconUrl,
      derived: item.derived,
      isLatest: key === latestKey,
      connected: Boolean(tab),
    };
  });
}

/** Extracts deduplicated milestone screenshot descriptors from `browserAction.screenshot` and `browser.screenshots`. */
export function extractMilestoneScreenshots(
  taskId: string,
  events: AgentStoredEvent[] | undefined,
): CompanionScreenshotItem[] {
  const seen = new Set<string>();
  const items: CompanionScreenshotItem[] = [];

  for (const event of events ?? []) {
    const paths = [
      ...(event.browser?.screenshots ?? []),
      ...(event.browserAction?.screenshot ? [event.browserAction.screenshot] : []),
    ];
    for (const path of paths) {
      const dedupeKey = `${event.id}:${path}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      items.push({
        key: `${taskId}/${event.agentId}/${event.id}/${path}`,
        event,
        path,
        label: event.browserAction?.summary || event.text || '关键节点截图',
        at: event.at,
      });
    }
  }
  return items;
}

/**
 * Single lightweight floating companion coordinating all 4 window modes
 * (`pill` / `command` / `expanded` / `wide`), active Chrome tab sensing,
 * task-associated Chrome tab jumps, noise-folded steps, ResultCard/PendingForms/records,
 * Usage, Settings, and milestone HD PNG previews.
 */
export function CompanionShell({
  workspace,
  loading = false,
  error,
  agentState,
  agentLoading = false,
}: {
  workspace?: WorkspaceSnapshot;
  loading?: boolean;
  error?: Error | null;
  agentState?: AgentState;
  agentLoading?: boolean;
}) {
  const queryClient = useQueryClient();
  const page = useShell(state => state.page);
  const setPage = useShell(state => state.setPage);
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const historyOpen = useShell(state => state.historyOpen);
  const settingsOpen = useShell(state => state.settingsOpen);
  const openSettings = useShell(state => state.openSettings);
  const enterTaskSpace = useShell(state => state.enterTaskSpace);
  const startNewTask = useShell(state => state.startNewTask);
  const companionMode = useShell(state => state.companionMode);
  const companionHotkey = useShell(state => state.companionHotkey);
  const companionHotkeyConflict = useShell(state => state.companionHotkeyConflict);
  const companionSummonSeq = useShell(state => state.companionSummonSeq);
  const setCompanionMode = useShell(state => state.setCompanionMode);
  const applyCompanionWindowState = useShell(state => state.applyCompanionWindowState);
  const handleCompanionSummon = useShell(state => state.handleCompanionSummon);
  const drafts = useShell(state => state.drafts);
  const sendOperations = useShell(state => state.sendOperations);
  const setDraft = useShell(state => state.setDraft);
  const clearDraftIfUnchanged = useShell(state => state.clearDraftIfUnchanged);
  const beginSend = useShell(state => state.beginSend);
  const updateSend = useShell(state => state.updateSend);
  const clearSend = useShell(state => state.clearSend);
  const notify = useShell(state => state.notify);

  const confirmExecution = useConfirmExecution();
  const { shouldSend } = useUiSettings();
  const browserTree = useBrowserTree();
  useAutoSenseBrowserTab(browserTree.data);

  const task = workspace?.tasks.find(item => item.id === taskSpaceId) ?? null;

  const [freshDetailFor, setFreshDetailFor] = useState<string | null>(null);
  const [lastRead, setLastRead] = useState<{ taskId: string; at: Date } | null>(null);
  const [recordsOpen, setRecordsOpen] = useState(false);
  const [recordsTab, setRecordsTab] = useState<RecordsTab>('records');
  const [dismissedResultSig, setDismissedResultSig] = useState<string | null>(null);
  const [pendingHiddenSig, setPendingHiddenSig] = useState<string | null>(null);
  const [titleTruncated, setTitleTruncated] = useState(false);
  const [fullTitleOpen, setFullTitleOpen] = useState(false);
  const [tabPickerOpen, setTabPickerOpen] = useState(false);
  const [pairingOpen, setPairingOpen] = useState(false);
  const [commandError, setCommandError] = useState('');
  const [commandSending, setCommandSending] = useState(false);
  const [createUncertain, setCreateUncertain] = useState<string | null>(initialCreateUncertain);
  const [screenshots, setScreenshots] = useState<Record<string, string>>({});
  const [shotErrors, setShotErrors] = useState<Record<string, string>>({});
  const [lightboxShot, setLightboxShot] = useState<{ src: string; label: string; at: string } | null>(null);
  const [taskAction, setTaskAction] = useState<'pause' | 'stop' | null>(null);
  const [taskActionError, setTaskActionError] = useState('');
  const [pairingBusyId, setPairingBusyId] = useState<string | null>(null);
  const [pairingError, setPairingError] = useState('');

  const titleRef = useRef<HTMLHeadingElement>(null);
  const commandInputRef = useRef<HTMLTextAreaElement>(null);
  const pendingAtTriggerRef = useRef(false);
  const commandSubmitLockRef = useRef(false);
  const actionLockRef = useRef(false);
  const latestWorkspaceRef = useRef(workspace);
  const taskGenRef = useRef(0);
  const currentTaskRef = useRef<string | null>(task?.id ?? null);
  const requestedShotsRef = useRef<Set<string>>(new Set());
  const prevRenderTaskIdRef = useRef<string | null>(null);
  const cachedOnEntryRef = useRef<{ taskId: string; updatedAt: number } | null>(null);

  latestWorkspaceRef.current = workspace;

  if (prevRenderTaskIdRef.current !== (task?.id ?? null)) {
    prevRenderTaskIdRef.current = task?.id ?? null;
    if (task?.id) {
      const cachedState = queryClient.getQueryState<TaskDetail>(['task', task.id]);
      cachedOnEntryRef.current = cachedState?.status === 'success' && cachedState.data?.task.id === task.id
        ? { taskId: task.id, updatedAt: cachedState.dataUpdatedAt }
        : null;
    } else {
      cachedOnEntryRef.current = null;
    }
  }

  const detail = useQuery({
    queryKey: ['task', task?.id],
    queryFn: () => api.getTask({ taskId: task!.id }),
    enabled: Boolean(task?.id),
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
    retry: false,
  });

  useEffect(() => {
    if (!task?.id) {
      setFreshDetailFor(null);
      setRecordsOpen(false);
      return;
    }
    const targetId = task.id;
    setFreshDetailFor(null);
    setRecordsOpen(false);
    setRecordsTab('records');

    const entryCache = cachedOnEntryRef.current;
    const currentState = queryClient.getQueryState<TaskDetail>(['task', targetId]);
    if (currentState?.status === 'success' && currentState.fetchStatus === 'idle' && currentState.data?.task.id === targetId) {
      if (entryCache?.taskId === targetId && currentState.dataUpdatedAt <= entryCache.updatedAt) {
        void detail.refetch({ cancelRefetch: true }).then(result => {
          if (!result.isError && result.data?.task.id === targetId && useShell.getState().taskSpaceId === targetId) {
            setFreshDetailFor(targetId);
          }
        }).catch(() => {});
      } else {
        setFreshDetailFor(targetId);
      }
    }

    return queryClient.getQueryCache().subscribe(event => {
      if (
        event.type === 'updated'
        && event.action.type === 'success'
        && !event.action.manual
        && event.query.queryKey[0] === 'task'
        && event.query.queryKey[1] === targetId
      ) {
        const next = queryClient.getQueryData<TaskDetail>(['task', targetId]);
        if (next?.task.id === targetId && useShell.getState().taskSpaceId === targetId) {
          setFreshDetailFor(targetId);
        }
      }
    });
  }, [queryClient, task?.id]);

  useEffect(() => {
    if (task?.id && detail.data?.task.id === task.id && !detail.isError && detail.dataUpdatedAt) {
      setLastRead({ taskId: task.id, at: new Date(detail.dataUpdatedAt) });
    }
  }, [task?.id, detail.data?.task.id, detail.isError, detail.dataUpdatedAt]);

  useEffect(() => {
    taskGenRef.current += 1;
    currentTaskRef.current = task?.id ?? null;
    actionLockRef.current = false;
    requestedShotsRef.current.clear();
    setScreenshots({});
    setShotErrors({});
    setLightboxShot(null);
    setFullTitleOpen(false);
    setTaskAction(null);
    setTaskActionError('');
  }, [task?.id]);

  const resolvedDetail = task && detail.data?.task.id === task.id ? detail.data : undefined;
  const effectiveTask = resolvedDetail?.task ?? task;
  const detailReady = Boolean(task && resolvedDetail && freshDetailFor === task.id && !detail.isError);
  const lastReadForTask = task && lastRead?.taskId === task.id ? lastRead.at : null;

  useLayoutEffect(() => {
    const element = titleRef.current;
    if (!element || !effectiveTask || page !== 'taskspace' || companionMode === 'pill' || companionMode === 'command') {
      setTitleTruncated(false);
      return;
    }
    const check = () => {
      const truncated = element.scrollWidth > element.clientWidth + 1;
      setTitleTruncated(truncated);
      if (!truncated) setFullTitleOpen(false);
    };
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [companionMode, effectiveTask?.id, effectiveTask?.title, page]);

  const changeMode = useCallback(async (nextMode: CompanionMode) => {
    setCompanionMode(nextMode);
    setTabPickerOpen(false);
    if (nextMode === 'pill') {
      setLightboxShot(null);
      setPairingOpen(false);
      setFullTitleOpen(false);
    }
    try {
      const updated = await api.setCompanionMode?.({ mode: nextMode });
      if (updated) applyCompanionWindowState(updated);
    } catch {
      // Keep UI responsive when running against partial mocks.
    }
  }, [applyCompanionWindowState, setCompanionMode]);

  useEffect(() => {
    let cancelled = false;
    void api.getCompanionState?.().then(state => {
      if (!cancelled && state) applyCompanionWindowState(state);
    }).catch(() => {});
    const unsubscribe = api.onCompanionEvent?.(event => {
      if (cancelled) return;
      if (event.kind === 'state') {
        applyCompanionWindowState(event.state);
      } else if (event.kind === 'summon') {
        handleCompanionSummon(event.mode);
      }
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [applyCompanionWindowState, handleCompanionSummon]);

  useEffect(() => {
    if (companionMode !== 'command') return;
    setCommandError('');
    const frame = requestAnimationFrame(() => {
      if (document.querySelector('#tab-picker-popover')) return;
      commandInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [companionMode, companionSummonSeq]);

  // Note: NEVER collapse `expanded`/`wide` on window blur; users regularly click into Chrome for logins/captchas.
  useEffect(() => {
    if (companionMode === 'pill') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.keyCode === 229 || event.key !== 'Escape') return;
      const shell = useShell.getState();
      if (
        lightboxShot
        || tabPickerOpen
        || pairingOpen
        || fullTitleOpen
        || recordsOpen
        || historyOpen
        || settingsOpen
        || commandSending
        || shell.historyOpen
        || shell.settingsOpen
        || shell.composeNewTask
        || Object.values(shell.sendOperations).some(Boolean)
      ) {
        return;
      }
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="listbox"], #command-dock [aria-busy="true"], #command-dock [data-close="command-dock-create"]:disabled, #model-popover, #thinking-popover')) return;
      event.preventDefault();
      void changeMode('pill');
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [changeMode, commandSending, companionMode, fullTitleOpen, historyOpen, lightboxShot, pairingOpen, recordsOpen, settingsOpen, tabPickerOpen]);

  const timeline = useMemo(
    () => buildCompanionTimeline(resolvedDetail?.events),
    [resolvedDetail?.events],
  );
  const taskTabs = useMemo(
    () => deriveTaskTabs(resolvedDetail, browserTree.data),
    [browserTree.data, resolvedDetail],
  );
  const allShots = useMemo(
    () => task ? extractMilestoneScreenshots(task.id, resolvedDetail?.events) : [],
    [resolvedDetail?.events, task],
  );
  const recentShots = useMemo(() => allShots.slice(-4), [allShots]);

  const loadScreenshot = useCallback(async (item: CompanionScreenshotItem) => {
    if (!task) return;
    const requestedId = task.id;
    const generation = taskGenRef.current;
    if (requestedShotsRef.current.has(item.key)) return;
    requestedShotsRef.current.add(item.key);
    setShotErrors(current => {
      if (!current[item.key]) return current;
      const next = { ...current };
      delete next[item.key];
      return next;
    });
    try {
      const src = await api.getTaskScreenshot({
        taskId: requestedId,
        sessionId: item.event.agentId,
        eventId: item.event.id,
        path: item.path,
      });
      if (taskGenRef.current !== generation || currentTaskRef.current !== requestedId) return;
      if (!/^data:image\/png;base64,/i.test(src)) {
        setShotErrors(current => ({ ...current, [item.key]: '截图格式不受支持，仅展示经核验的静态 PNG 截图。' }));
        return;
      }
      setScreenshots(current => ({ ...current, [item.key]: src }));
    } catch (cause) {
      if (taskGenRef.current === generation && currentTaskRef.current === requestedId) {
        setShotErrors(current => ({
          ...current,
          [item.key]: cause instanceof Error ? cause.message : '截图读取失败。',
        }));
      }
    }
  }, [task]);

  useEffect(() => {
    if ((companionMode !== 'expanded' && companionMode !== 'wide') || recordsOpen || page !== 'taskspace') return;
    for (const shot of recentShots) {
      if (!requestedShotsRef.current.has(shot.key)) {
        void loadScreenshot(shot);
      }
    }
  }, [companionMode, loadScreenshot, page, recentShots, recordsOpen]);

  const refreshAll = useCallback(async () => {
    if (!task) return;
    await Promise.all([
      detail.refetch({ cancelRefetch: true }),
      queryClient.invalidateQueries({ queryKey: ['workspace'] }),
    ]);
  }, [detail, queryClient, task]);

  const confirmedResult = resolvedDetail?.runs.find(run => run.status === 'succeeded' && run.result) ?? null;
  const latestReply = resolvedDetail?.messages.findLast(message => message.role === 'assistant') ?? null;
  const resultSig = task
    ? `${task.id}:${confirmedResult?.id ?? ''}:${confirmedResult?.result ?? ''}:${latestReply?.id ?? ''}`
    : '';
  const pendingSig = task
    ? `${task.id}:${task.pending.map(item => item.request?.requestId ?? `${item.plan?.planId}:${item.plan?.revision}`).join(',')}`
    : '';
  const resultAvailable = Boolean(effectiveTask && hasTaskDeliverable(effectiveTask, resolvedDetail));
  const resultDismissed = Boolean(resultSig && dismissedResultSig === resultSig);
  const pendingHidden = Boolean(pendingSig && pendingHiddenSig === pendingSig);

  function openRecords(tab: RecordsTab = 'records') {
    setRecordsTab(tab);
    setRecordsOpen(true);
  }

  function hidePending() {
    setPendingHiddenSig(pendingSig);
    requestAnimationFrame(() => (
      document.querySelector<HTMLElement>('#companion-pending-reopen')
      ?? document.querySelector<HTMLElement>('#companion-records-toggle')
    )?.focus());
  }

  function dismissResult() {
    setDismissedResultSig(resultSig);
    requestAnimationFrame(() => (
      document.querySelector<HTMLElement>('#companion-result-reopen')
      ?? document.querySelector<HTMLElement>('#companion-records-toggle')
    )?.focus());
  }

  function reopenResult() {
    setDismissedResultSig(null);
    setRecordsOpen(false);
    requestAnimationFrame(() => (
      document.querySelector<HTMLElement>('#result-card button')
      ?? document.querySelector<HTMLElement>('.companion-status-strip button[aria-label="收起结果卡"]')
    )?.focus());
  }

  function focusPending() {
    setPendingHiddenSig(null);
    setRecordsOpen(false);
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(
        '#task-pending input:not(:disabled), #task-pending textarea:not(:disabled)',
      )
        ?? document.querySelector<HTMLElement>('#task-pending button:not(:disabled)')
        ?? document.querySelector<HTMLElement>('#task-pending .pending-form');
      target?.scrollIntoView?.({ block: 'nearest' });
      target?.focus();
    });
  }

  async function respondPairing(request: PendingBrowserPairing, approved: boolean) {
    if (pairingBusyId) return;
    setPairingBusyId(request.requestId);
    setPairingError('');
    try {
      await api.respondBrowserPairing({ requestId: request.requestId, approved });
      notify(approved ? `已授权 ${request.browserName} 连接` : `已拒绝 ${request.browserName} 的连接请求`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['browser-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['browser-bridge-info'] }),
      ]);
    } catch (cause) {
      setPairingError(cause instanceof Error ? cause.message : '浏览器授权操作失败。');
    } finally {
      setPairingBusyId(null);
    }
  }

  async function runTaskControl(kind: 'pause' | 'stop') {
    if (!effectiveTask || !isTaskActive(effectiveTask) || actionLockRef.current || taskAction || commandBusy) return;
    const generation = taskGenRef.current;
    actionLockRef.current = true;
    setTaskAction(kind);
    setTaskActionError('');
    try {
      if (kind === 'pause') await api.pauseTask({ taskId: effectiveTask.id });
      else await api.cancelTask({ taskId: effectiveTask.id });
      if (taskGenRef.current === generation) {
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ['task', effectiveTask.id] }),
          queryClient.invalidateQueries({ queryKey: ['workspace'] }),
        ]).catch(() => {});
      }
    } catch (cause) {
      if (taskGenRef.current !== generation) return;
      const message = cause instanceof Error ? cause.message : kind === 'pause' ? '暂停任务失败。' : '停止任务失败。';
      setTaskActionError(message);
      notify(message);
    } finally {
      if (taskGenRef.current === generation) {
        actionLockRef.current = false;
        setTaskAction(null);
      }
    }
  }

  async function handleFocusTab(tab: CompanionTaskTab) {
    try {
      await api.focusBrowserTab({ browserId: tab.browserId, tabId: tab.tabId });
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : '无法在浏览器中定位该标签页。');
    }
  }

  const commandDraft = drafts[CREATE_DRAFT_KEY] ?? '';
  const defaultModel = agentState?.settings.agent;
  const modelReady = readyModelSelection(agentState, defaultModel);
  const configuredCount = (agentState?.catalog ?? []).filter(provider => provider.configured && provider.models.length > 0).length;
  const pendingPairings = browserTree.data?.pendingPairings ?? [];
  const browserConnected = (browserTree.data?.browsers.length ?? 0) > 0;
  const hasConfiguredModel = configuredCount > 0;
  const modelMissing = !agentLoading && Boolean(agentState) && !hasConfiguredModel;
  const commandBusy = Object.values(sendOperations).some(Boolean);

  function rememberCreateUncertain(title: string) {
    setCreateUncertain(title);
    try { localStorage.setItem(CREATE_UNCERTAIN_KEY, title); } catch { /* Storage is optional. */ }
  }

  function clearCreateUncertain() {
    try {
      localStorage.removeItem(CREATE_UNCERTAIN_KEY);
      setCreateUncertain(null);
      setCommandError('');
    } catch {
      setCommandError('无法保存核对结果；请清理本地存储或重启应用后再试。');
    }
  }

  function handleCommandInputChange(event: ChangeEvent<HTMLTextAreaElement>) {
    const nextValue = event.target.value;
    const cursor = event.target.selectionStart ?? nextValue.length;
    const grew = nextValue.length > commandDraft.length;
    const charBeforeCursor = cursor > 0 ? nextValue[cursor - 1] : '';
    const charBeforeAt = cursor > 1 ? nextValue[cursor - 2] : '';

    setDraft(CREATE_DRAFT_KEY, nextValue);
    setCommandError('');

    if (grew && charBeforeCursor === '@' && (cursor === 1 || /\s/.test(charBeforeAt ?? ''))) {
      pendingAtTriggerRef.current = true;
      setTabPickerOpen(true);
    }
  }

  function handleTabSelectedFromCommand() {
    if (!pendingAtTriggerRef.current) return;
    pendingAtTriggerRef.current = false;
    const current = useShell.getState().drafts[CREATE_DRAFT_KEY] ?? '';
    const cleaned = current.replace(/(^|\s)@$/, '$1');
    if (cleaned !== current) setDraft(CREATE_DRAFT_KEY, cleaned);
  }

  function handleCommandKeyDown(event: ReactKeyboardEvent<HTMLTextAreaElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (shouldSend(event) || shouldSendOnKeydown(event, 'enter')) {
      event.preventDefault();
      void submitQuickCommand();
    }
  }

  async function submitQuickCommand() {
    if (commandSubmitLockRef.current || commandSending || createUncertain) return;
    if (!workspace) {
      setCommandError('工作区尚未就绪，请稍候。');
      return;
    }
    if (workspace.busy) {
      setCommandError('另一项任务正在执行，可展开当前任务查看或等待完成后创建。');
      return;
    }
    if (agentLoading || !agentState || (agentState.configurationLocked && !agentState.backgroundRefresh)) {
      setCommandError('模型配置正在更新中，请稍候。');
      return;
    }
    if (!modelReady || !defaultModel) {
      setCommandError(configuredCount > 0 ? '请先展开并在底部选择要使用的模型。' : '请先在设置中连接可用模型。');
      return;
    }
    const text = commandDraft.trim();
    if (!text) {
      setCommandError('请填写网页任务或问题内容。');
      return;
    }
    if (text.length > 160) {
      setCommandError('快速指令不能超过 160 字。');
      return;
    }

    const originalDraft = commandDraft;
    const createDraftRevision = useShell.getState().draftRevisions[CREATE_DRAFT_KEY] ?? 0;
    const currentTarget = useShell.getState().selectedTarget;
    const targetSnapshot: BrowserTarget | undefined = currentTarget
      ? { browserId: currentTarget.browserId, tabId: currentTarget.tabId }
      : undefined;
    const targetField = targetSnapshot ? { target: targetSnapshot } : {};
    const operationId = crypto.randomUUID();

    commandSubmitLockRef.current = true;
    setCommandSending(true);
    setCommandError('');
    setTabPickerOpen(false);
    let created: TaskSummary | null = null;
    try {
      if (useShell.getState().targetMode === 'auto') {
        const latestTree = await api.getBrowserTree().catch(() => null);
        if (!latestTree) {
          setCommandError('无法核对当前网页，请稍后重试。');
          return;
        }
        if (useShell.getState().targetMode !== 'auto') {
          setCommandError('网页目标已变化，请核对后重新发送。');
          return;
        }
        const latestTarget = findActiveBrowserTab(latestTree);
        queryClient.setQueryData(['browser-tree'], latestTree);
        if (latestTarget?.browserId !== currentTarget?.browserId || latestTarget?.tabId !== currentTarget?.tabId) {
          useShell.getState().setSelectedTarget(latestTarget, 'auto');
          setCommandError('网页目标已变化，请核对后重新发送。');
          return;
        }
      }
      if (!await confirmExecution()) {
        commandInputRef.current?.focus();
        return;
      }
      while (queryClient.isFetching({ queryKey: ['workspace'] })) {
        await new Promise(resolve => setTimeout(resolve, 16));
      }
      if (createUncertain || latestWorkspaceRef.current?.busy) {
        if (latestWorkspaceRef.current?.busy) {
          setCommandError('另一项任务正在执行，请等待它结束或暂停后再创建。');
        }
        return;
      }

      created = await api.createTask({ title: text, model: defaultModel, operationId });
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
        text,
        originalDraft,
        messageBaseline: 0,
        ...targetField,
        phase: 'sending',
        error: '',
      };
      setDraft(draftKey, originalDraft);
      const draftRevision = useShell.getState().draftRevisions[draftKey] ?? 0;
      clearDraftIfUnchanged(CREATE_DRAFT_KEY, originalDraft, createDraftRevision);

      if (!beginSend(transactionRecord)) {
        enterTaskSpace(created.id);
        notify('任务已创建，但本地首次发送状态无法保存；原稿已保留，本次消息未发送。');
        await changeMode('expanded');
        return;
      }

      let cause: unknown;
      try {
        await api.sendTaskMessage({
          taskId: created.id,
          sessionId: created.primarySessionId,
          text,
          requestId: transactionRecord.requestId,
          ...targetField,
        });
      } catch (errorCause) {
        cause = errorCause;
      }

      const outcome = await taskMessageSubmission(transactionRecord);
      if (outcome === 'applied') {
        if (!clearSend(transactionRecord.draftKey, transactionRecord.requestId)) {
          enterTaskSpace(created.id);
          notify('首次消息已确认提交，但本地发送事务无法清除；请保持窗口打开并稍后核对。');
          await changeMode('expanded');
          return;
        }
        clearDraftIfUnchanged(transactionRecord.draftKey, transactionRecord.originalDraft, draftRevision);
        enterTaskSpace(created.id);
        void queryClient.invalidateQueries({ queryKey: ['workspace'] });
        void queryClient.invalidateQueries({ queryKey: ['task', created.id] });
        await changeMode('pill');
        return;
      }

      if (outcome === 'not-applied' && cause) {
        clearSend(transactionRecord.draftKey, transactionRecord.requestId);
        enterTaskSpace(created.id);
        const failure = cause instanceof Error ? `：${cause.message}` : '';
        notify(`任务已创建，但首次发送未生效${failure}；原稿已保留。`);
        await changeMode('expanded');
        return;
      }

      const failure = cause instanceof Error ? `：${cause.message}` : '';
      const message = outcome === 'not-applied'
        ? `任务已创建，但宿主返回成功后未能确认首次发送${failure}`
        : outcome === 'ambiguous'
          ? `任务已创建，但首次发送证据与当前请求不一致${failure}`
          : `任务已创建，但首次发送结果未确认${failure}`;
      updateSend(transactionRecord.draftKey, transactionRecord.requestId, { phase: 'uncertain', error: message });
      enterTaskSpace(created.id);
      notify(`${message}；原稿已保留。`);
      await changeMode('expanded');
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : '创建任务失败。';
      if (created) {
        enterTaskSpace(created.id);
        notify(`任务已创建，但本地发送状态异常：${message}。`);
        await changeMode('expanded');
      } else if (definitelyNotCreated(cause)) {
        setCommandError(message);
      } else {
        rememberCreateUncertain(text);
        setCommandError(`无法确认任务是否创建：${message}。请展开任务历史核对后再继续。`);
      }
    } finally {
      commandSubmitLockRef.current = false;
      setCommandSending(false);
    }
  }

  if (companionMode === 'pill') {
    return (
      <CompanionPill
        task={effectiveTask}
        stepCount={timeline.stepCount}
        pendingPairingsCount={pendingPairings.length}
        hotkey={companionHotkey}
        hotkeyConflict={companionHotkeyConflict}
        onOpenCommand={() => void changeMode('command')}
        onExpand={() => void changeMode('expanded')}
      />
    );
  }

  if (companionMode === 'command') {
    return (
      <section id="companion-command" className="companion-command" aria-label="快速命令栏">
        <header className="companion-command__bar">
          <TabPicker
            browserTree={browserTree.data}
            compact
            disabled={commandSending}
            open={tabPickerOpen}
            onOpenChange={next => {
              setTabPickerOpen(next);
              if (!next) pendingAtTriggerRef.current = false;
            }}
            pairingOpen={pairingOpen}
            onPairingOpenChange={setPairingOpen}
            returnFocusTo={commandInputRef}
            onSelectComplete={handleTabSelectedFromCommand}
          />
          <div className="companion-command__actions">
            <button
              id="companion-command-expand"
              type="button"
              className="companion-command__btn"
              onClick={() => void changeMode('expanded')}
            >
              展开卡片
            </button>
            <button
              id="companion-command-collapse"
              type="button"
              className="companion-command__btn"
              aria-label="收起为悬浮胶囊"
              onClick={() => void changeMode('pill')}
            >
              收起
            </button>
          </div>
        </header>

        <div className="companion-command__input-row">
          <textarea
            ref={commandInputRef}
            id="companion-command-input"
            rows={1}
            maxLength={160}
            className="companion-command__textarea"
            aria-label="输入任务或问题"
            placeholder="输入网页任务或问题（输入 @ 选择网页，Enter 发送，Esc 收起）…"
            readOnly={commandSending}
            value={commandDraft}
            onChange={handleCommandInputChange}
            onKeyDown={handleCommandKeyDown}
          />
          <Button
            id="companion-command-send"
            type="button"
            size="sm"
            className="companion-command__send"
            aria-label={commandSending ? '发送中…' : '发送命令'}
            disabled={commandSending || !commandDraft.trim() || Boolean(createUncertain)}
            onClick={() => void submitQuickCommand()}
          >
            <AppIcon icon={ArrowUp} />
          </Button>
        </div>

        {(commandError || createUncertain || workspace?.busy || (!modelReady && !agentLoading)) ? (
          <div className="companion-command__status-row">
            {createUncertain ? (
              <div className="companion-command__notice" role="alert">
                <span>上次创建“{createUncertain}”结果未确认。</span>
                <button type="button" className="text-button" onClick={clearCreateUncertain}>
                  已核对无该任务
                </button>
              </div>
            ) : commandError ? (
              <div className="companion-command__notice companion-command__notice--error" role="alert">
                <span>{commandError}</span>
                {!modelReady ? (
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      openSettings('providers');
                      void changeMode('expanded');
                    }}
                  >
                    连接模型
                  </button>
                ) : null}
                {workspace?.busy ? (
                  <button type="button" className="text-button" onClick={() => void changeMode('expanded')}>
                    查看当前任务
                  </button>
                ) : null}
              </div>
            ) : workspace?.busy ? (
              <div className="companion-command__notice" role="status">
                <span>当前有任务正在运行</span>
                <button type="button" className="text-button" onClick={() => void changeMode('expanded')}>
                  查看进度
                </button>
              </div>
            ) : !modelReady && !agentLoading ? (
              <div className="companion-command__notice" role="status">
                <span>尚未配置可用模型</span>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    openSettings('providers');
                    void changeMode('expanded');
                  }}
                >
                  连接模型
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>
    );
  }

  const isWide = companionMode === 'wide';
  const activeTask = Boolean(effectiveTask && isTaskActive(effectiveTask));
  const blockingReason = effectiveTask
    ? commandDockTaskAction(effectiveTask, effectiveTask.primarySessionId, workspace?.busy ?? false).reason
    : '';
  const showResultVisible = Boolean(resultAvailable && !resultDismissed && !recordsOpen);
  const showActionDetail = Boolean(effectiveTask?.action && (activeTask || !resultAvailable || resultDismissed || recordsOpen));
  const rawStatusDetail = blockingReason || (showActionDetail ? effectiveTask?.action ?? '' : '');
  const statusDetail = rawStatusDetail ? stripMarkdownInline(rawStatusDetail) : '';
  const showPendingClose = Boolean(!recordsOpen && !pendingHidden && effectiveTask && effectiveTask.pending.length > 0);
  const showResultClose = Boolean(!recordsOpen && !showPendingClose && resultAvailable && !resultDismissed);
  const stripVariant = effectiveTask?.failure || effectiveTask?.browserOutcomeUncertain
    ? 'failure'
    : !pendingHidden && (effectiveTask?.pending.length ?? 0) > 0
      ? 'pending'
      : showResultVisible || recordsOpen
        ? 'result'
        : 'running';

  return (
    <section
      id="companion-card"
      className={`companion-card companion-card--${companionMode}`}
      data-mode={companionMode}
      data-task-id={effectiveTask?.id ?? ''}
      aria-label="CodeLead 任务卡片"
    >
      <header className="companion-header">
        <div className="companion-header__left">
          <TaskHistory workspace={workspace} loading={loading} error={error} />
          {page === 'taskspace' && effectiveTask ? (
            <>
              <h1 ref={titleRef} id="companion-title" tabIndex={-1} title={effectiveTask.title}>
                {effectiveTask.title}
              </h1>
              {titleTruncated ? (
                <Popover open={fullTitleOpen} onOpenChange={setFullTitleOpen}>
                  <PopoverTrigger asChild>
                    <button
                      id="task-title-expand"
                      type="button"
                      className="companion-title-expand"
                      aria-label="查看完整标题"
                      title="查看完整标题"
                      aria-expanded={fullTitleOpen}
                      aria-controls="task-title-popover"
                    >
                      <AppIcon icon={ChevronDown} />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    id="task-title-popover"
                    className="companion-title-popover"
                    role="dialog"
                    aria-label="完整任务标题"
                    align="start"
                    sideOffset={6}
                  >
                    <p>{effectiveTask.title}</p>
                  </PopoverContent>
                </Popover>
              ) : null}
              {effectiveTask.archivedAt ? (
                <Badge variant="outline" className="companion-header__badge">
                  已归档
                </Badge>
              ) : null}
            </>
          ) : (
            <span className="companion-header__brand">CodeLead</span>
          )}
        </div>

        <div className="companion-header__actions">
          <button
            id="companion-new-task"
            type="button"
            className="icon-button"
            aria-label="新建任务"
            title="新建任务"
            disabled={!workspace}
            onClick={() => startNewTask()}
          >
            <AppIcon icon={Plus} />
          </button>
          <button
            id="companion-toggle-wide"
            type="button"
            className="companion-header__mode-btn"
            aria-label={isWide ? '切换为紧凑卡片' : '宽读查看'}
            onClick={() => void changeMode(isWide ? 'expanded' : 'wide')}
          >
            {isWide ? '紧凑视图' : '宽读模式'}
          </button>
          <button
            id="nav-usage"
            type="button"
            className={`icon-button${page === 'usage' ? ' is-active' : ''}`}
            aria-label={page === 'usage' ? '返回工作台' : '用量'}
            title={page === 'usage' ? '返回工作台' : '用量'}
            aria-current={page === 'usage' ? 'page' : undefined}
            onClick={() => setPage(page === 'usage' ? 'taskspace' : 'usage')}
          >
            <AppIcon icon={ChartBar} />
          </button>
          <button
            id="open-settings"
            type="button"
            className="icon-button"
            aria-label="设置"
            title="设置"
            onClick={() => openSettings('general')}
          >
            <AppIcon icon={Settings} />
          </button>
          <button
            id="companion-collapse-pill"
            type="button"
            className="icon-button"
            aria-label="收起为悬浮胶囊"
            title="收起为胶囊"
            onClick={() => void changeMode('pill')}
          >
            <AppIcon icon={ChevronDown} />
          </button>
        </div>
      </header>

      <div className="companion-body">
        {pendingPairings.length > 0 ? (
          <section className="companion-pairings" aria-label="待授权浏览器">
            {pairingError ? <p className="inline-error" role="alert">{pairingError}</p> : null}
            {pendingPairings.map(request => (
              <div className="companion-pairing-card" key={request.requestId}>
                <div>
                  <strong>{request.browserName} 请求连接 CodeLead</strong>
                  <p>核对码：{request.verificationCode}</p>
                </div>
                <div className="companion-pairing-actions">
                  <Button
                    type="button"
                    size="sm"
                    disabled={pairingBusyId === request.requestId}
                    aria-label={`允许 ${request.browserName} 连接`}
                    onClick={() => void respondPairing(request, true)}
                  >
                    允许
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={pairingBusyId === request.requestId}
                    aria-label={`拒绝 ${request.browserName} 连接`}
                    onClick={() => void respondPairing(request, false)}
                  >
                    拒绝
                  </Button>
                </div>
              </div>
            ))}
          </section>
        ) : null}

        {page === 'usage' ? (
          <UsagePage workspace={workspace} loading={loading} embedded />
        ) : !effectiveTask ? (
          loading && !workspace ? (
            <p className="page-loading muted">正在读取工作区…</p>
          ) : !workspace && error ? (
            <div className="companion-empty" role="status">
              <strong>暂时无法读取工作区</strong>
              <p>请使用上方“重新读取”恢复任务记录。</p>
            </div>
          ) : (
            <div className="companion-empty">
              <h1 id="companion-title" tabIndex={-1}>从一个任务开始</h1>
              {(!browserConnected || !hasConfiguredModel) ? (
                <ol className="companion-empty__steps" aria-label="首次使用准备步骤">
                  <li className={browserConnected ? 'is-ready' : undefined}>
                    <span>1. 连接浏览器</span>
                    <small>{browserConnected ? '已连接' : '待连接'}</small>
                  </li>
                  <li className={hasConfiguredModel ? 'is-ready' : undefined}>
                    <span>2. 连接模型</span>
                    <small>{modelMissing ? '未连接' : hasConfiguredModel ? '已就绪' : '检查中'}</small>
                  </li>
                </ol>
              ) : (
                <p>已连接日常浏览器；直接输入任务，或点击 × 切为纯文本对话。</p>
              )}
              <div className="companion-empty__actions">
                {modelMissing ? (
                  <Button id="empty-connect-model" type="button" size="sm" onClick={() => openSettings('providers')}>
                    连接模型
                  </Button>
                ) : (
                  <Button type="button" size="sm" onClick={() => startNewTask()}>
                    新建第一个任务
                  </Button>
                )}
                {!browserConnected ? (
                  <Button type="button" variant="outline" size="sm" onClick={() => setPairingOpen(true)}>
                    连接浏览器
                  </Button>
                ) : null}
              </div>
            </div>
          )
        ) : (
          <div className="companion-task-flow">
            {detail.isError ? (
              <div id="task-read-error" className="companion-read-error">
                <span id="task-read-status" role="status">
                  {`暂时无法读取任务。${lastReadForTask ? `显示上次成功读取（${formatTime(lastReadForTask.toISOString())}）的状态。` : ''}`}
                </span>
                <button id="task-read-retry" className="text-button" type="button" onClick={() => void refreshAll()}>
                  重试
                </button>
              </div>
            ) : null}

            <div
              className={`companion-status-strip companion-status-strip--${stripVariant}`}
              aria-label="任务状态与控制"
              aria-live="polite"
            >
              <div className="companion-status-strip__info">
                <span className={`companion-status-strip__dot companion-status-strip__dot--${statusTone(effectiveTask)}`} aria-hidden="true" />
                <span className="companion-status-strip__state">{taskStatusLabels[effectiveTask.status]}</span>
                {taskActionError ? (
                  <span className="companion-status-strip__error" title={taskActionError}>{taskActionError}</span>
                ) : statusDetail ? (
                  <span className="companion-status-strip__action" title={statusDetail}>{statusDetail}</span>
                ) : effectiveTask.error && !recordsOpen && !effectiveTask.failure && !effectiveTask.browserOutcomeUncertain ? (
                  <span className="companion-status-strip__error" title={effectiveTask.error}>{effectiveTask.error}</span>
                ) : null}
              </div>
              <div className="companion-status-strip__actions">
                {activeTask ? (
                  <>
                    <button
                      id="companion-pause"
                      type="button"
                      className="companion-run-btn"
                      disabled={taskAction !== null || commandBusy}
                      onClick={() => void runTaskControl('pause')}
                    >
                      <AppIcon icon={Pause} />
                      <span>{taskAction === 'pause' ? '暂停中' : '暂停'}</span>
                    </button>
                    <button
                      id="companion-stop"
                      type="button"
                      className="companion-run-btn companion-run-btn--danger"
                      disabled={taskAction !== null || commandBusy}
                      onClick={() => void runTaskControl('stop')}
                    >
                      <AppIcon icon={Stop} />
                      <span>{taskAction === 'stop' ? '停止中' : '停止'}</span>
                    </button>
                  </>
                ) : null}
                {pendingHidden && effectiveTask.pending.length > 0 ? (
                  <button
                    id="companion-pending-reopen"
                    type="button"
                    className="companion-run-btn companion-run-btn--warn"
                    onClick={focusPending}
                  >
                    待处理 ({effectiveTask.pending.length})
                  </button>
                ) : null}
                {resultAvailable && resultDismissed && !recordsOpen ? (
                  <button
                    id="companion-result-reopen"
                    type="button"
                    className="companion-run-btn"
                    onClick={reopenResult}
                  >
                    查看结果
                  </button>
                ) : null}
                <button
                  id="companion-records-toggle"
                  type="button"
                  className="companion-run-btn"
                  aria-expanded={recordsOpen}
                  aria-controls={recordsOpen ? 'task-records-panel' : undefined}
                  onClick={() => setRecordsOpen(current => !current)}
                >
                  <AppIcon icon={History} />
                  <span>{recordsOpen ? '收起记录' : '工作记录'}</span>
                </button>
                {showResultClose ? (
                  <button
                    type="button"
                    className="companion-status-strip__close"
                    aria-label="收起结果卡"
                    title="收起结果卡"
                    onClick={dismissResult}
                  >
                    <AppIcon icon={X} />
                  </button>
                ) : null}
              </div>
            </div>

            {recordsOpen ? (
              <ResultCard
                task={effectiveTask}
                detail={resolvedDetail}
                detailReady={detailReady}
                detailError={Boolean(detail.isError)}
                recordsOpen
                recordsTab={recordsTab}
                onRecordsTabChange={setRecordsTab}
                onOpenRecords={openRecords}
                onCloseRecords={() => setRecordsOpen(false)}
                resultDismissed={resultDismissed}
                pendingHidden={pendingHidden}
                onHidePending={hidePending}
                onRefreshAll={refreshAll}
                returnFocusId="companion-records-toggle"
              />
            ) : (
              <>
                {taskTabs.length > 0 ? (
                  <section id="companion-task-tabs" className="companion-task-tabs" aria-label="任务关联的浏览器标签">
                    {taskTabs.map(tab => {
                      const favicon = safeFaviconDataUrl(tab.favIconUrl);
                      const monogram = tabMonogram(tab.title, tab.url);
                      return (
                        <button
                          key={`${tab.browserId}:${tab.tabId}`}
                          type="button"
                          className={`companion-tab-pill${tab.isLatest ? ' is-latest' : ''}`}
                          disabled={!tab.connected}
                          title={tab.connected ? `点击在 ${tab.browserName} 中查看：${tab.url || tab.title}` : '该标签页当前未在线'}
                          onClick={() => void handleFocusTab(tab)}
                        >
                          {favicon ? (
                            <img className="tab-picker__favicon" src={favicon} alt="" aria-hidden="true" />
                          ) : (
                            <span className={`tab-picker__monogram tab-picker__monogram--${monogram.tone}`} aria-hidden="true">
                              {monogram.label}
                            </span>
                          )}
                          <span className="companion-tab-pill__name">{tab.title}</span>
                          {tab.derived ? <span className="companion-tab-pill__tag">衍生页</span> : null}
                        </button>
                      );
                    })}
                  </section>
                ) : null}

                <ResultCard
                  task={effectiveTask}
                  detail={resolvedDetail}
                  detailReady={detailReady}
                  detailError={Boolean(detail.isError)}
                  recordsOpen={false}
                  recordsTab={recordsTab}
                  onRecordsTabChange={setRecordsTab}
                  onOpenRecords={openRecords}
                  onCloseRecords={() => setRecordsOpen(false)}
                  resultDismissed={resultDismissed}
                  pendingHidden={pendingHidden}
                  onHidePending={hidePending}
                  onRefreshAll={refreshAll}
                  returnFocusId="companion-records-toggle"
                />

                {(timeline.visibleSteps.length > 0 || activeTask) ? (
                  <section id="companion-timeline" className="companion-section" aria-label="执行步骤">
                    <div className="companion-section-head">
                      <strong>执行步骤 · {timeline.stepCount} 步</strong>
                    </div>

                    {timeline.visibleSteps.length > 0 ? (
                      <ol className="companion-steps">
                        {timeline.visibleSteps.map(event => {
                          const failed = event.browserAction?.outcome === 'failed' || event.kind === 'error';
                          return (
                            <li key={event.id} className={`companion-step${failed ? ' is-failed' : ''}`}>
                              <span className="companion-step__dot" aria-hidden="true" />
                              <div className="companion-step__body">
                                <span className="companion-step__text">
                                  {event.browserAction?.summary || event.text}
                                </span>
                                <time className="companion-step__time">{formatTime(event.at)}</time>
                              </div>
                            </li>
                          );
                        })}
                      </ol>
                    ) : (
                      <p className="companion-muted">正在等待首步执行结果…</p>
                    )}

                  </section>
                ) : null}

                {recentShots.length > 0 ? (
                  <section id="companion-screenshots" className="companion-section" aria-label="关键节点截图">
                    <div className="companion-section-head">
                      <strong>关键节点截图 ({recentShots.length})</strong>
                    </div>
                    <div className="companion-shots-grid">
                      {recentShots.map(shot => {
                        const src = screenshots[shot.key];
                        const shotError = shotErrors[shot.key];
                        return (
                          <div className="companion-shot-card" key={shot.key}>
                            {src ? (
                              <button
                                type="button"
                                className="companion-shot-card__btn"
                                aria-label={`放大查看截图：${shot.label}`}
                                onClick={() => setLightboxShot({ src, label: shot.label, at: shot.at })}
                              >
                                <img src={src} alt={shot.label} />
                              </button>
                            ) : shotError ? (
                              <div className="companion-shot-card__error" role="alert">
                                <span>{shotError}</span>
                              </div>
                            ) : (
                              <button
                                type="button"
                                className="companion-shot-card__loading"
                                onClick={() => {
                                  requestedShotsRef.current.delete(shot.key);
                                  void loadScreenshot(shot);
                                }}
                              >
                                <AppIcon icon={ImageIcon} />
                                <span>读取静态截图…</span>
                              </button>
                            )}
                            <div className="companion-shot-card__meta">
                              <span>{shot.label}</span>
                              <time>{formatTime(shot.at)}</time>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </section>
                ) : null}
              </>
            )}
          </div>
        )}
      </div>

      {page === 'taskspace' ? (
        <footer className="companion-footer">
          <TabPicker
            browserTree={browserTree.data}
            open={tabPickerOpen}
            onOpenChange={setTabPickerOpen}
            pairingOpen={pairingOpen}
            onPairingOpenChange={setPairingOpen}
          />
          <CommandDock
            workspace={workspace}
            task={effectiveTask}
            detail={resolvedDetail}
            detailReady={detailReady}
            detailError={Boolean(task && detail.isError)}
            agentState={agentState}
            agentLoading={agentLoading}
            browserTree={browserTree.data}
            hideTargetChip
          />
        </footer>
      ) : null}

      <Dialog open={Boolean(lightboxShot)} onOpenChange={next => { if (!next) setLightboxShot(null); }}>
        <DialogContent id="companion-shot-lightbox" className="companion-lightbox">
          <DialogHeader>
            <DialogTitle>{lightboxShot?.label ?? '静态截图预览'}</DialogTitle>
            <DialogDescription>
              {lightboxShot?.at ? `采集时间：${formatTime(lightboxShot.at)}` : '高清静态 PNG 截图'}
            </DialogDescription>
          </DialogHeader>
          {lightboxShot ? (
            <img className="companion-lightbox__img" src={lightboxShot.src} alt={lightboxShot.label} />
          ) : null}
        </DialogContent>
      </Dialog>
    </section>
  );
}
