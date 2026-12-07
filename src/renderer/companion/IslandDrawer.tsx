import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type Dispatch,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  type SetStateAction,
} from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  ChevronDown,
  Expand,
  Eye,
  Globe,
  Message,
  Mic,
  Pause,
  Refresh,
  VolumeHigh,
  X,
} from 'reicon-react';
import type { BrowserTarget, VoiceTarget } from '../../electron/contract.ts';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import { Badge } from '../components/ui/badge.tsx';
import { SegmentedControl } from '../components/ui/segmented-control.tsx';
import {
  Select,
  SelectContent,
  SelectIcon,
  SelectItem,
  SelectItemIndicator,
  SelectItemText,
  SelectPortal,
  SelectTrigger,
  SelectValue,
  SelectViewport,
} from '../components/ui/select.tsx';
import { ComposerModelPicker } from '../components/ComposerModelPicker.tsx';
import { appendVoiceTranscript } from '../components/VoiceInputButton.tsx';
import { ImageContextBar, imageFilesFromDataTransfer } from '../components/ImageContextBar.tsx';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import {
  modelSupportsImage,
  needsBrowserOutcomeReview,
  sameStagedImageIds,
  selectWorkTasks,
  useAppStore,
} from '../store/app-store.ts';
import { ComposerCharacterCount } from '../components/ai-elements/prompt-input.tsx';
import { ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import './island-drawer.css';

const HOME_TITLE = 'WALLA · 专属对话';
const NO_TAB_VALUE = '__none__';
const HOME_VALUE = '__home__';
const NEW_TASK_VALUE = '__new_task__';
const ESCAPE_HINT_MS = 1800;
const HANDOFF_TIMEOUT_MS = 10_000;
const BLUR_COLLAPSE_DELAY_MS = 120;
const PAUSED_INTERVENTION_LIMIT = 4000;
const MESSAGE_LIMIT = 20000;

type DrawerTab = 'chat' | 'tasks';
type ChatDestination = typeof HOME_VALUE | typeof NEW_TASK_VALUE | string;

type PendingHandoff = {
  id: string;
  text: string;
  imageIds: string[];
  destination: ChatDestination;
  target?: BrowserTarget;
  timeout: ReturnType<typeof setTimeout>;
};

type DrawerError = {
  message: string;
  settings: boolean;
  runningTaskId?: string;
};

export type DrawerRequestRef = {
  operationId: string;
  requestId: string;
  taskId?: string;
  text: string;
  stagedImageIds: string[];
} | null;

export interface IslandDrawerProps {
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  target: BrowserTarget | undefined;
  setTarget: Dispatch<SetStateAction<BrowserTarget | undefined>>;
  request: RefObject<DrawerRequestRef>;
  dropNotice: string | null;
  onClearDropNotice: () => void;
}

function relativeTime(value: string, now = Date.now()): string {
  const age = Math.max(0, now - Date.parse(value));
  if (!Number.isFinite(age)) return '';
  if (age < 60_000) return '刚刚';
  if (age < 3_600_000) return `${Math.floor(age / 60_000)} 分钟前`;
  if (age < 86_400_000) return `${Math.floor(age / 3_600_000)} 小时前`;
  return `${Math.floor(age / 86_400_000)} 天前`;
}

function taskSummaryText(task: TaskSummary, fallback: string): string {
  if (needsBrowserOutcomeReview(task)) return '请核对浏览器执行结果';
  if (task.pending.length) return `${task.pending.length} 项待处理`;
  return task.failure?.detail || task.error || task.action || fallback;
}

function targetMatches(current: BrowserTarget | undefined, pending: BrowserTarget | undefined): boolean {
  return pending
    ? current?.browserId === pending.browserId && current.tabId === pending.tabId
    : current === undefined;
}

export function IslandDrawer({
  draft,
  setDraft,
  target,
  setTarget,
  request,
  dropNotice,
  onClearDropNotice,
}: IslandDrawerProps): JSX.Element {
  const sectionRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const escapeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const escapeArmedUntil = useRef(0);
  const escapeFromLayer = useRef(false);
  const pendingHandoff = useRef<PendingHandoff | null>(null);
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerInside = useRef(false);

  const companionState = useAppStore(state => state.companionState);
  const voiceState = useAppStore(state => state.voiceState);
  const voiceDrafts = useAppStore(state => state.voiceDrafts);
  const consumeVoiceDraft = useAppStore(state => state.consumeVoiceDraft);
  const workspace = useAppStore(state => state.workspace);
  const taskDetails = useAppStore(state => state.taskDetails);
  const browserTree = useAppStore(state => state.browserTree);
  const agent = useAppStore(state => state.agentState);
  const refreshBrowser = useAppStore(state => state.refreshBrowser);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const refreshTask = useAppStore(state => state.refreshTask);
  const scope = 'companion' as const;
  const screenContext = useAppStore(state => state.screenContexts[scope]);
  const stagedImages = screenContext?.stagedImages ?? [];
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const clearStagedImagesForScope = useAppStore(state => state.clearStagedImagesForScope);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);

  const homeTaskId = companionState?.homeTaskId ?? null;
  const tasks = selectWorkTasks(workspace?.tasks ?? [], homeTaskId)
    .filter(task => task.archivedAt === null)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const homeTask = homeTaskId
    ? workspace?.tasks.find(task => task.id === homeTaskId && task.archivedAt === null)
    : undefined;
  const commandTask = companionState?.commandTaskId
    ? tasks.find(task => task.id === companionState.commandTaskId)
    : undefined;

  const [tab, setTab] = useState<DrawerTab>(companionState?.drawerTab ?? 'chat');
  const [destination, setDestination] = useState<ChatDestination>(() => commandTask?.id ?? HOME_VALUE);
  const [error, setError] = useState<DrawerError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [escapeHint, setEscapeHint] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [contextOpen, setContextOpen] = useState(false);
  const [windowPickerOpen, setWindowPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  const lastCommandTaskId = useRef(companionState?.commandTaskId ?? null);
  const selectedTask = destination !== HOME_VALUE && destination !== NEW_TASK_VALUE
    ? tasks.find(task => task.id === destination) ?? null
    : null;
  const modelTask = selectedTask ?? homeTask;
  const attachedModel = modelTask?.participants.find(
    participant => participant.sessionId === modelTask.primarySessionId,
  )?.model;
  const activeModel = attachedModel?.provider && attachedModel.model ? attachedModel : agent?.settings.agent;
  const supportsImage = modelSupportsImage(agent, activeModel);
  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  const dirty = Boolean(draft.length || target || stagedImages.length);
  const draftLimit = selectedTask?.status === 'paused' ? PAUSED_INTERVENTION_LIMIT : MESSAGE_LIMIT;

  const tabs = browserTree?.browsers.flatMap(browser =>
    browser.tabs.map(tabItem => ({
      target: { browserId: browser.browserId, tabId: tabItem.tabId },
      label: `${browser.browserName} · ${tabItem.title || tabItem.url}`,
    })),
  ) ?? [];
  const targetExists = target
    ? tabs.some(item => item.target.browserId === target.browserId && item.target.tabId === target.tabId)
    : false;
  const staleTarget = Boolean(target && browserTree && !targetExists);
  const voicePhase = voiceState?.phase ?? 'idle';
  const voiceListening = voicePhase === 'starting' || voicePhase === 'listening';
  const voiceTranscribing = voicePhase === 'transcribing';
  const voiceSpeaking = voicePhase === 'speaking';
  const voiceTarget: VoiceTarget = selectedTask ? { kind: 'task', taskId: selectedTask.id } : { kind: 'home' };
  const selectValue = target && targetExists ? JSON.stringify(target) : NO_TAB_VALUE;
  const homeMessages = homeTask
    ? (taskDetails[homeTask.id]?.messages ?? []).filter(message => message.text.trim()).slice(-3)
    : [];

  const stateRef = useRef({ draft, target, destination, imageIds: stagedImages.map(image => image.id) });
  stateRef.current = { draft, target, destination, imageIds: stagedImages.map(image => image.id) };

  useEffect(() => {
    if (companionState?.drawerTab) setTab(companionState.drawerTab);
  }, [companionState?.drawerTab]);

  useEffect(() => {
    const next = companionState?.commandTaskId ?? null;
    if (next === lastCommandTaskId.current) return;
    lastCommandTaskId.current = next;
    if (next && tasks.some(task => task.id === next)) setDestination(next);
  }, [companionState?.commandTaskId, tasks]);

  useEffect(() => {
    if (destination === HOME_VALUE || destination === NEW_TASK_VALUE) return;
    if (!tasks.some(task => task.id === destination)) setDestination(HOME_VALUE);
  }, [destination, tasks]);

  useEffect(() => {
    const nextDraft = voiceDrafts[0];
    if (!nextDraft) return;
    const draftTarget = nextDraft.target;
    if (draftTarget.kind === 'home') {
      setDestination(HOME_VALUE);
    } else {
      if (!tasks.some(task => task.id === draftTarget.taskId)) return;
      setDestination(draftTarget.taskId);
    }
    setTab('chat');
    const consumed = consumeVoiceDraft(draft =>
      draftTarget.kind === 'home' ? draft.target.kind === 'home' : draft.target.kind === 'task' && draft.target.taskId === draftTarget.taskId);
    if (!consumed) return;
    setDraft(current => appendVoiceTranscript(current, consumed.text));
    request.current = null;
    setError(null);
    void getDesktopApi().setCompanionDraftDirty({ dirty: true }).catch(() => {});
    setVoiceNotice(consumed.reason === 'send_failed'
      ? consumed.error || '语音转写填入失败，请手动输入。'
      : '已填入语音转写，请核对后发送。');
    inputRef.current?.focus();
  }, [consumeVoiceDraft, setDraft, tasks, voiceDrafts]);

  const toggleVoice = () => {
    if (voiceListening) {
      void getDesktopApi().stopVoiceCapture().catch(caught =>
        setError({ message: formatUiError(caught).message, settings: false }));
      return;
    }
    if (voiceTranscribing) return;
    const imageIds = stagedImages.map(image => image.id);
    void getDesktopApi().startVoiceCapture({
      target: voiceTarget,
      triggerMode: 'hands_free',
      ...(imageIds.length ? { stagedImageIds: imageIds } : {}),
      ...(target && targetExists ? { browserTarget: target } : {}),
    }).catch(caught => setError({ message: formatUiError(caught).message, settings: false }));
  };

  const toggleSpeech = () => {
    if (voiceSpeaking) {
      void getDesktopApi().stopVoicePlayback().catch(() => {});
      return;
    }
    if (!voiceState) return;
    void getDesktopApi().setVoiceSettings({ ...voiceState.settings, ttsEnabled: !voiceState.settings.ttsEnabled })
      .catch(caught => setError({ message: formatUiError(caught).message, settings: true }));
  };

  const clearEscapeTimer = useCallback(() => {
    if (escapeTimer.current) clearTimeout(escapeTimer.current);
    escapeTimer.current = null;
  }, []);

  const clearEscapeHint = useCallback(() => {
    clearEscapeTimer();
    escapeArmedUntil.current = 0;
    setEscapeHint(false);
  }, [clearEscapeTimer]);

  const collapse = useCallback(() => {
    clearEscapeHint();
    void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {});
  }, [clearEscapeHint]);

  const scheduleBlurCollapse = useCallback(() => {
    const section = sectionRef.current;
    if (!section) return;
    if (blurTimer.current) clearTimeout(blurTimer.current);
    blurTimer.current = setTimeout(() => {
      blurTimer.current = null;
      const active = document.activeElement;
      if (dirty || pointerInside.current || (active instanceof Node && section.contains(active))) return;
      if (document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
      collapse();
    }, BLUR_COLLAPSE_DELAY_MS);
  }, [collapse, dirty]);

  const armEscapeHint = useCallback(() => {
    escapeArmedUntil.current = Date.now() + ESCAPE_HINT_MS;
    setEscapeHint(true);
    clearEscapeTimer();
    escapeTimer.current = setTimeout(() => {
      escapeTimer.current = null;
      escapeArmedUntil.current = 0;
      setEscapeHint(false);
    }, ESCAPE_HINT_MS);
  }, [clearEscapeTimer]);

  const resetPendingHandoff = useCallback(() => {
    if (pendingHandoff.current) clearTimeout(pendingHandoff.current.timeout);
    pendingHandoff.current = null;
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
    const api = getDesktopApi();
    const unsubscribe = api.onCompanionEvent(event => {
      if (event.kind === 'summon') inputRef.current?.focus();
      else if (event.kind === 'escape-hint') armEscapeHint();
      else if (event.kind === 'handoff-ack') {
        const pending = pendingHandoff.current;
        if (!pending || event.handoffId !== pending.id) return;
        resetPendingHandoff();
        if (event.ok === false) {
          setError({ message: '交接未完成，草稿已保留，请重试。', settings: false });
          return;
        }
        const current = stateRef.current;
        const exactContent = current.draft === pending.text
          && targetMatches(current.target, pending.target)
          && sameStagedImageIds(current.imageIds, pending.imageIds)
          && current.destination === pending.destination;
        setDraft(value => value === pending.text ? '' : value);
        setTarget(value => targetMatches(value, pending.target) ? undefined : value);
        setDestination(value => value === pending.destination ? HOME_VALUE : value);
        clearStagedImagesForScope(scope, pending.imageIds);
        if (exactContent) request.current = null;
        const remaining = stateRef.current.imageIds.filter(id => !pending.imageIds.includes(id));
        void api.setCompanionDraftDirty({
          dirty: Boolean(
            (current.draft === pending.text ? '' : current.draft)
            || (targetMatches(current.target, pending.target) ? undefined : current.target)
            || remaining.length,
          ),
        }).catch(() => {});
      }
    });
    return () => {
      unsubscribe();
      resetPendingHandoff();
      clearEscapeTimer();
      if (blurTimer.current) clearTimeout(blurTimer.current);
    };
  }, [
    armEscapeHint,
    clearEscapeTimer,
    clearStagedImagesForScope,
    request,
    resetPendingHandoff,
    scope,
    setDraft,
    setTarget,
  ]);

  useEffect(() => {
    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      escapeFromLayer.current = Boolean(document.querySelector(ISLAND_OVERLAY_SELECTOR));
    };
    window.addEventListener('keydown', onKeyDownCapture, true);
    return () => window.removeEventListener('keydown', onKeyDownCapture, true);
  }, []);

  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }, [draft]);

  useEffect(() => {
    void getDesktopApi().setCompanionDraftDirty({ dirty })
      .catch(() => setError({ message: '无法保护草稿，请重试。', settings: false }));
  }, [dirty]);

  useEffect(() => {
    if (!voiceNotice) return;
    const timer = setTimeout(() => setVoiceNotice(null), 3200);
    return () => clearTimeout(timer);
  }, [voiceNotice]);

  const openTab = (next: DrawerTab) => {
    setTab(next);
    void getDesktopApi().setCompanionSurface({ action: 'open_drawer', tab: next, focus: true }).catch(() => {});
  };

  const chooseDestination = (next: ChatDestination) => {
    setDestination(next);
    request.current = null;
    setError(null);
    void getDesktopApi().setCompanionSurface({
      action: 'open_drawer',
      tab: 'chat',
      taskId: next === HOME_VALUE || next === NEW_TASK_VALUE ? null : next,
      focus: true,
    }).catch(() => {});
  };

  const taskForDestination = (current: DrawerRequestRef): TaskSummary | null => {
    if (destination === HOME_VALUE) return homeTask ?? null;
    if (destination === NEW_TASK_VALUE) return null;
    if (current?.taskId && current.taskId !== homeTask?.id) {
      return tasks.find(task => task.id === current.taskId) ?? selectedTask;
    }
    return selectedTask;
  };

  const ensureHomeTask = async (current: NonNullable<DrawerRequestRef>): Promise<string> => {
    const api = getDesktopApi();
    if (homeTask) return homeTask.id;
    if (!current.taskId) {
      const created = await api.createTask({ title: HOME_TITLE, operationId: current.operationId });
      current.taskId = created.id;
    }
    await api.setAppPreferences({ homeTaskId: current.taskId });
    return current.taskId;
  };

  const finishSubmission = async (taskId: string, imageIds: string[], runId?: string) => {
    const api = getDesktopApi();
    if (imageIds.length > 0 && runId) trackImageSubmission(scope, { taskId, runId, imageIds });
    await api.setCompanionDraftDirty({ dirty: false }).catch(() => {});
    setDraft('');
    setTarget(undefined);
    setDestination(HOME_VALUE);
    request.current = null;
    setError(null);
    await Promise.allSettled([refreshWorkspace(), refreshTask(taskId)]);
    void api.setCompanionSurface({ action: 'collapse' }).catch(() => {});
  };

  const submit = async () => {
    const text = draft.trim();
    const imageIds = stagedImages.map(image => image.id);
    if ((!text && !imageIds.length) || submitting) return;
    if (text.length > draftLimit) {
      setError({ message: `内容不能超过 ${draftLimit} 字。`, settings: false });
      return;
    }
    if (imageIds.length && !supportsImage) {
      setError({ message: '当前模型不支持图片输入，请先切换支持视觉的模型。', settings: true });
      return;
    }
    if (staleTarget) {
      setError({ message: '原附加网页已关闭，请重新选择或移除网页。', settings: false });
      return;
    }

    setSubmitting(true);
    setError(null);
    setVoiceNotice(null);
    const api = getDesktopApi();
    const existingTaskId = request.current?.taskId;
    if (request.current && !sameStagedImageIds(request.current.stagedImageIds, imageIds)) request.current = null;
    request.current ??= {
      operationId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      ...(existingTaskId ? { taskId: existingTaskId } : {}),
      text,
      stagedImageIds: imageIds,
    };
    const current = request.current;
    let taskId = selectedTask?.id;
    let kind: 'message' | 'intervention' = selectedTask?.status === 'paused' ? 'intervention' : 'message';

    try {
      if (destination === HOME_VALUE) {
        taskId = await ensureHomeTask(current);
        kind = 'message';
      } else if (destination === NEW_TASK_VALUE) {
        if (!current.taskId) {
          current.taskId = (await api.createTask({
            title: text.slice(0, 60) || 'WALLA 新任务',
            operationId: current.operationId,
          })).id;
        }
        taskId = current.taskId;
        kind = 'message';
      }
      if (!taskId) throw new Error('未找到可发送的任务。');

      const targetTask = taskForDestination(current);
      if (destination !== HOME_VALUE && targetTask?.status === 'paused') kind = 'intervention';
      const payload = {
        taskId,
        text,
        requestId: current.requestId,
        ...(target ? { target } : {}),
        ...(imageIds.length ? { stagedImageIds: imageIds } : {}),
      };
      const sent = kind === 'intervention'
        ? await api.interveneTask(payload)
        : await api.sendTaskMessage(payload);
      await finishSubmission(taskId, imageIds, sent.runId);
    } catch (caught) {
      void api.setCompanionDraftDirty({ dirty: Boolean(draft.length || target || imageIds.length) }).catch(() => {});
      const failure = formatUiError(caught);
      if ((failure.code === 'INTERNAL_ERROR' || failure.code === null) && taskId) {
        try {
          const destinationTask = taskForDestination(current);
          const task = destinationTask ?? (await api.getTask({ taskId })).task;
          const submission = await api.getTaskSubmission({
            taskId,
            sessionId: task.primarySessionId,
            requestId: current.requestId,
            kind,
            text: current.text,
            stagedImageIds: current.stagedImageIds,
            messageBaseline: 0,
          });
          if (submission === 'applied') {
            const detail = await refreshTask(taskId);
            const appliedRun = detail.runs.find(run => run.requestId === current.requestId);
            await finishSubmission(taskId, imageIds, appliedRun?.id);
            return;
          }
        } catch { /* Keep the draft when reconciliation is unavailable. */ }
      }
      const runningTask = tasks.find(task => task.status === 'running');
      const waitingTask = tasks.find(task => task.status === 'waiting');
      const authOrConfigLock = unconfigured
        || (failure.code === 'GOALLEAD_409' && !runningTask && !waitingTask && /模型|提供商|配置|登录|认证/.test(failure.message));
      const busyTask = !authOrConfigLock && failure.code === 'GOALLEAD_409' ? (runningTask ?? waitingTask) : undefined;
      setError({
        message: busyTask ? '已有任务正在执行，请在工作台查看。' : failure.message,
        settings: authOrConfigLock,
        runningTaskId: busyTask?.id,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const onSectionKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (escapeFromLayer.current || modelPickerOpen || windowPickerOpen || previewOpen
      || document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
    event.preventDefault();
    if (!dirty) {
      collapse();
      return;
    }
    if (Date.now() <= escapeArmedUntil.current) {
      collapse();
      return;
    }
    armEscapeHint();
  };

  const openHandoff = () => {
    if (pendingHandoff.current) return;
    const hasHandoff = Boolean(draft.trim() || stagedImages.length || (target && !staleTarget));
    const pendingTarget = target && !staleTarget ? target : undefined;
    const handoffId = hasHandoff ? crypto.randomUUID() : null;
    if (!hasHandoff) {
      void getDesktopApi().openMainWindow({
        view: 'workbench',
        ...(selectedTask ? { taskId: selectedTask.id } : {}),
      }).catch(caught => setError({ message: formatUiError(caught).message, settings: false }));
      return;
    }
    if (handoffId) {
      const timeout = setTimeout(() => {
        if (pendingHandoff.current?.id !== handoffId) return;
        resetPendingHandoff();
        setError({ message: '交接未完成，草稿已保留，请重试。', settings: false });
      }, HANDOFF_TIMEOUT_MS);
      pendingHandoff.current = {
        id: handoffId,
        text: draft,
        imageIds: stagedImages.map(image => image.id),
        destination,
        ...(pendingTarget ? { target: pendingTarget } : {}),
        timeout,
      };
    }
    void getDesktopApi().openMainWindow({
      view: 'workbench',
      ...(selectedTask ? { taskId: selectedTask.id } : {}),
      handoff: {
        text: draft,
        taskId: selectedTask?.id ?? null,
        ...(handoffId ? { handoffId } : {}),
        ...(pendingTarget ? { target: pendingTarget } : {}),
        ...(stagedImages.length ? { stagedImageIds: stagedImages.map(image => image.id) } : {}),
      },
    }).catch(caught => {
      if (pendingHandoff.current?.id === handoffId) resetPendingHandoff();
      setError({ message: formatUiError(caught).message, settings: false });
    });
  };

  const removeTarget = () => {
    setTarget(undefined);
    request.current = null;
    setError(null);
  };

  const pauseOrCancel = async (taskId: string, action: 'pause' | 'cancel') => {
    try {
      await (action === 'pause'
        ? getDesktopApi().pauseTask({ taskId })
        : getDesktopApi().cancelTask({ taskId }));
      const section = sectionRef.current;
      if (section && document.hasFocus()) section.focus({ preventScroll: true });
      await refreshWorkspace();
    } catch (caught) {
      setError({ message: formatUiError(caught).message, settings: false });
    } finally {
      const section = sectionRef.current;
      const active = document.activeElement;
      if (section && document.hasFocus() && !(active instanceof Node && section.contains(active))) {
        section.focus({ preventScroll: true });
      }
    }
  };

  const openPreview = (taskId: string) => {
    void getDesktopApi().setCompanionSurface({ action: 'open_preview', taskId, focus: true }).catch(caught =>
      setError({ message: formatUiError(caught).message, settings: false }));
  };

  const openInWorkbench = (taskId?: string) => {
    void getDesktopApi().openMainWindow({
      view: 'workbench',
      ...(taskId ? { taskId } : {}),
    }).catch(caught => setError({ message: formatUiError(caught).message, settings: false }));
  };

  const askTask = (taskId: string) => {
    chooseDestination(taskId);
    setTab('chat');
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const taskCountLabel = `任务 ${tasks.length}`;

  return (
    <section
      ref={sectionRef}
      className="island-drawer"
      aria-label="WALLA 灵动岛抽屉"
      tabIndex={-1}
      onKeyDown={onSectionKeyDown}
      onBlur={scheduleBlurCollapse}
      onPointerEnter={() => {
        pointerInside.current = true;
        if (blurTimer.current) {
          clearTimeout(blurTimer.current);
          blurTimer.current = null;
        }
      }}
      onPointerLeave={() => {
        pointerInside.current = false;
      }}
      onPaste={event => {
        if (submitting) return;
        const hasFiles = event.clipboardData.files.length > 0
          || Array.from(event.clipboardData.items).some(item => item.kind === 'file');
        if (!hasFiles) return;
        event.preventDefault();
        void imageFilesFromDataTransfer(event.clipboardData).then(files => {
          if (files.length) void stageImageFiles(scope, files, 'paste');
        });
      }}
      onDragOver={event => {
        if (!submitting && Array.from(event.dataTransfer.types).includes('Files')) event.preventDefault();
      }}
      onDrop={event => {
        if (submitting) return;
        event.preventDefault();
        void imageFilesFromDataTransfer(event.dataTransfer).then(files => {
          if (files.length) void stageImageFiles(scope, files, 'drop');
        });
      }}
    >
      <header className="island-drawer-header">
        <SegmentedControl
          label="灵动岛视图"
          value={tab}
          options={[
            { value: 'chat', label: '对话' },
            { value: 'tasks', label: taskCountLabel },
          ]}
          onChange={next => openTab(next as DrawerTab)}
        />
      </header>

      {dropNotice && (
        <div role="status" className="island-drop-notice">
          <span>{dropNotice}</span>
          <button type="button" className="island-notice-close" aria-label="关闭投喂提示" onClick={onClearDropNotice}>
            <X size={12} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="island-drawer-content">
        {tab === 'chat' ? (
          <>
            <div className="island-chat-target">
              <span className="island-context-label">目标</span>
              <Select
                disabled={submitting}
                value={destination}
                onValueChange={value => chooseDestination(value)}
              >
                <SelectTrigger unstyled className="island-select-trigger island-target-trigger" aria-label="发送目标">
                  <SelectValue />
                  <SelectIcon className="island-select-chevron">
                    <ChevronDown size={13} strokeWidth={1.6} aria-hidden="true" />
                  </SelectIcon>
                </SelectTrigger>
                <SelectPortal>
                  <SelectContent unstyled className="island-select-content" position="popper" sideOffset={4}>
                    <SelectViewport className="island-select-viewport">
                      <SelectItem unstyled className="island-select-item" value={HOME_VALUE}>
                        <SelectItemIndicator className="island-select-check">
                          <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                        </SelectItemIndicator>
                        <SelectItemText>Home 专属对话</SelectItemText>
                      </SelectItem>
                      <SelectItem unstyled className="island-select-item" value={NEW_TASK_VALUE}>
                        <SelectItemIndicator className="island-select-check">
                          <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                        </SelectItemIndicator>
                        <SelectItemText>新建独立任务</SelectItemText>
                      </SelectItem>
                      {tasks.map(task => (
                        <SelectItem unstyled className="island-select-item" key={task.id} value={task.id}>
                          <SelectItemIndicator className="island-select-check">
                            <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                          </SelectItemIndicator>
                          <SelectItemText>{`追问：${task.title}`}</SelectItemText>
                        </SelectItem>
                      ))}
                    </SelectViewport>
                  </SelectContent>
                </SelectPortal>
              </Select>
            </div>

            <div
              className={`island-home-preview${destination !== HOME_VALUE || homeMessages.length === 0 ? ' is-empty' : ''}`}
              aria-label="Home 最近消息"
            >
              {destination === HOME_VALUE ? (
                homeMessages.length ? (
                  homeMessages.map(message => (
                    <div className="island-home-message" key={message.id}>
                      <span className="island-home-speaker">{message.role === 'user' ? '你' : 'WALLA'}</span>
                      <span className="island-home-text">{message.text}</span>
                    </div>
                  ))
                ) : (
                  <p className="island-empty-copy">
                    {homeTask ? '专属对话还没有消息，直接输入即可继续。' : '直接与 WALLA 对话，发送首条消息时自动开启专属对话。'}
                  </p>
                )
              ) : destination === NEW_TASK_VALUE ? (
                <p className="island-empty-copy">这条消息会作为新的独立任务发送，不进入 Home。</p>
              ) : (
                <p className="island-empty-copy">正在追问「{selectedTask?.title ?? '任务'}」。暂停中的任务会通过介入继续执行。</p>
              )}
            </div>
          </>
        ) : (
          <div className="island-task-list" aria-label="工作任务">
            {tasks.length ? tasks.map(task => {
              const status = getTaskStatusMeta(task);
              const summary = taskSummaryText(task, status.label);
              return (
                <article className="island-task-card" key={task.id}>
                  <div className="island-task-heading">
                    <strong className="island-task-title">{task.title}</strong>
                    <Badge variant={status.variant}>{status.label}</Badge>
                  </div>
                  <p className="island-task-summary">{summary}</p>
                  <div className="island-task-meta">
                    <span>{relativeTime(task.updatedAt)}</span>
                    <div className="island-task-actions">
                      {task.status === 'running' && (
                        <>
                          <button type="button" className="island-text-button island-task-secondary" onClick={() => void pauseOrCancel(task.id, 'pause')}>
                            <Pause size={12} aria-hidden="true" />
                            <span>暂停</span>
                          </button>
                          <button type="button" className="island-text-button island-task-secondary" onClick={() => void pauseOrCancel(task.id, 'cancel')}>
                            <X size={12} aria-hidden="true" />
                            <span>取消</span>
                          </button>
                        </>
                      )}
                      <button type="button" className="island-text-button island-task-secondary" onClick={() => askTask(task.id)}>
                        <Message size={12} aria-hidden="true" />
                        <span>追问</span>
                      </button>
                      <button type="button" className="island-text-button island-task-secondary" onClick={() => openPreview(task.id)}>
                        <Eye size={12} aria-hidden="true" />
                        <span>预览</span>
                      </button>
                      <button type="button" className="island-text-button" onClick={() => openInWorkbench(task.id)}>
                        <Expand size={12} aria-hidden="true" />
                        <span>在工作台展开</span>
                      </button>
                    </div>
                  </div>
                </article>
              );
            }) : (
              <div className="island-task-empty">
                <strong>还没有工作任务</strong>
                <span>在「对话」里向 WALLA 派单，进度会实时出现在这里。</span>
              </div>
            )}
          </div>
        )}
      </div>

      {(error || voiceNotice || escapeHint) && (
        <div className="island-drawer-status" aria-live="polite">
          {error ? (
            <div className="island-error" role="alert">
              <span className="island-error-text">{error.message}</span>
              <div className="island-error-actions">
                {(error.settings || error.runningTaskId) && (
                  <button
                    type="button"
                    className="island-text-button"
                    onClick={() => {
                      void getDesktopApi().openMainWindow(
                        error.settings
                          ? { view: 'settings', settingsSection: 'model-usage' }
                          : { view: 'workbench', ...(error.runningTaskId ? { taskId: error.runningTaskId } : {}) },
                      ).catch(() => {});
                    }}
                  >
                    {error.settings ? '配置模型' : '打开工作台'}
                  </button>
                )}
                <button
                  type="button"
                  className="island-notice-close"
                  aria-label="关闭提示"
                  onClick={() => setError(null)}
                >
                  <X size={11} strokeWidth={1.7} aria-hidden="true" />
                </button>
              </div>
            </div>
          ) : voiceNotice ? (
            <span role="status">{voiceNotice}</span>
          ) : (
            <span role="status">再按一次 Esc 收起（草稿已保留）</span>
          )}
        </div>
      )}

      {tab === 'tasks' ? (
        <footer className="island-tasks-footer">
          <button type="button" className="island-text-button" onClick={() => openTab('chat')}>
            <Message size={12} strokeWidth={1.7} aria-hidden="true" />
            <span>回到对话派单</span>
          </button>
          <button type="button" className="island-text-button" onClick={() => openInWorkbench()}>
            <Expand size={12} strokeWidth={1.7} aria-hidden="true" />
            <span>在工作台展开</span>
          </button>
        </footer>
      ) : (
        <footer className="island-composer-footer">
          <button
            type="button"
            className="island-slot-button"
            aria-label={voiceListening ? '停止并识别' : voiceTranscribing ? '正在转写' : '语音输入'}
            title={voiceListening ? '停止并识别' : voiceTranscribing ? '正在转写…' : '语音输入'}
            aria-pressed={voiceListening}
            disabled={voiceTranscribing}
            onClick={toggleVoice}
          >
            {voiceListening
              ? <Pause size={15} strokeWidth={1.8} aria-hidden="true" />
              : <Mic size={15} strokeWidth={1.7} aria-hidden="true" />}
          </button>

          <div className="island-composer">
            <div className="island-context-panel">
              <ImageContextBar
                scope={scope}
                compact
                disabled={submitting}
                supportsImage={supportsImage}
                onWindowPickerOpenChange={setWindowPickerOpen}
                onPreviewOpenChange={setPreviewOpen}
                onOpenModelSettings={() => void getDesktopApi().openMainWindow({
                  view: 'settings',
                  settingsSection: 'model-usage',
                  ...(modelTask ? { taskId: modelTask.id } : {}),
                })}
              />
              {(contextOpen || Boolean(target) || staleTarget) && (
                tabs.length > 0 ? (
                  <div className="island-web-context">
                    <span className="island-context-label">
                      <Globe size={13} strokeWidth={1.5} aria-hidden="true" />
                      <span>网页</span>
                    </span>
                    <Select
                      disabled={submitting}
                      value={selectValue}
                      onValueChange={value => {
                        const next = value === NO_TAB_VALUE
                          ? undefined
                          : tabs.find(item => JSON.stringify(item.target) === value)?.target;
                        setTarget(next);
                        request.current = null;
                        setError(null);
                      }}
                    >
                      <SelectTrigger unstyled className="island-select-trigger" aria-label="网页标签">
                        <SelectValue />
                        <SelectIcon className="island-select-chevron">
                          <ChevronDown size={13} strokeWidth={1.6} aria-hidden="true" />
                        </SelectIcon>
                      </SelectTrigger>
                      <SelectPortal>
                        <SelectContent unstyled className="island-select-content" position="popper" sideOffset={4}>
                          <SelectViewport className="island-select-viewport">
                            <SelectItem unstyled className="island-select-item" value={NO_TAB_VALUE}>
                              <SelectItemIndicator className="island-select-check">
                                <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                              </SelectItemIndicator>
                              <SelectItemText>不附加网页</SelectItemText>
                            </SelectItem>
                            {tabs.map(item => {
                              const serialized = JSON.stringify(item.target);
                              return (
                                <SelectItem unstyled className="island-select-item" key={serialized} value={serialized}>
                                  <SelectItemIndicator className="island-select-check">
                                    <Check size={12} strokeWidth={1.8} aria-hidden="true" />
                                  </SelectItemIndicator>
                                  <SelectItemText>{item.label}</SelectItemText>
                                </SelectItem>
                              );
                            })}
                          </SelectViewport>
                        </SelectContent>
                      </SelectPortal>
                    </Select>
                    <button
                      type="button"
                      className="island-icon-button"
                      aria-label="刷新网页标签"
                      onClick={() => void refreshBrowser().catch(caught =>
                        setError({ message: formatUiError(caught).message, settings: false }))}
                    >
                      <Refresh size={13} strokeWidth={1.6} aria-hidden="true" />
                    </button>
                    {target && (
                      <button type="button" className="island-text-button" onClick={removeTarget}>
                        移除网页
                      </button>
                    )}
                  </div>
                ) : staleTarget ? (
                  <div className="island-web-context island-stale-context">
                    <span className="island-context-label">
                      <AlertTriangle size={13} strokeWidth={1.6} aria-hidden="true" />
                      <span>原附加网页已关闭</span>
                    </span>
                    <button type="button" className="island-text-button" onClick={removeTarget}>移除网页</button>
                  </div>
                ) : (
                  <div className="island-web-context island-web-empty">
                    <span className="island-context-label">
                      <Globe size={13} strokeWidth={1.5} aria-hidden="true" />
                      <span>连接日常浏览器后可附加网页</span>
                    </span>
                    <button
                      type="button"
                      className="island-text-button"
                      onClick={() => void getDesktopApi().openMainWindow({ view: 'settings', settingsSection: 'browser' })}
                    >
                      去连接
                    </button>
                  </div>
                )
              )}
            </div>

            <textarea
              ref={inputRef}
              data-testid="companion-command-input"
              aria-label={selectedTask ? `继续追问：${selectedTask.title}` : '告诉 WALLA 你想做什么'}
              disabled={submitting}
              placeholder={selectedTask ? `继续追问「${selectedTask.title}」…` : '告诉 WALLA 你想做什么…'}
              maxLength={draftLimit}
              rows={1}
              value={draft}
              onChange={event => {
                const value = event.target.value;
                setDraft(value);
                if (request.current?.taskId) {
                  request.current = {
                    ...request.current,
                    requestId: crypto.randomUUID(),
                    text: value,
                  };
                } else {
                  request.current = null;
                }
                if (error) setError(null);
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void submit();
                }
              }}
            />

            <div className="island-composer-toolbar">
              <button
                type="button"
                className="island-context-toggle"
                aria-label="添加上下文"
                aria-expanded={contextOpen}
                onClick={() => setContextOpen(open => !open)}
              >
                <Globe size={12} strokeWidth={1.6} aria-hidden="true" />
                <span>{target ? '已附网页' : '网页'}</span>
              </button>

              <div className="island-composer-actions">
                <ComposerCharacterCount length={draft.length} limit={draftLimit} />
                <ComposerModelPicker
                  taskId={modelTask?.id}
                  model={activeModel}
                  triggerVariant="inline"
                  triggerClassName="max-w-[152px]"
                  align="end"
                  side="top"
                  onOpenChange={setModelPickerOpen}
                />
                <button
                  type="button"
                  className="island-slot-button island-slot-button-sm"
                  aria-label={voiceSpeaking ? '停止播报' : '语音播报'}
                  title={voiceSpeaking ? '停止播报' : '语音播报'}
                  aria-pressed={voiceSpeaking || Boolean(voiceState?.settings.ttsEnabled)}
                  onClick={toggleSpeech}
                >
                  <VolumeHigh size={13} strokeWidth={1.7} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={unconfigured || (stagedImages.length > 0 && !supportsImage)
                    ? 'island-send-button is-secondary'
                    : 'island-send-button'}
                  aria-label="发送"
                  title={submitting ? '发送中' : '发送（Enter）'}
                  disabled={submitting || (!draft.trim() && !stagedImages.length)}
                  onClick={() => void submit()}
                >
                  <ArrowUp size={14} strokeWidth={2} aria-hidden="true" />
                </button>
              </div>
            </div>
          </div>

          <button
            type="button"
            className="island-slot-button island-expand-button"
            aria-label="在工作台展开"
            title="在工作台展开"
            onClick={openHandoff}
          >
            <Expand size={15} strokeWidth={1.7} aria-hidden="true" />
          </button>
        </footer>
      )}
    </section>
  );
}
