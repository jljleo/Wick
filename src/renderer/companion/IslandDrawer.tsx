import { WickMark } from './WickMark.tsx';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type JSX,
  type KeyboardEvent as ReactKeyboardEvent,
  type SetStateAction,
} from 'react';
import {
  ArrowUp,
  Check,
  ChevronDown,
  History,
  ChevronUp,
  Expand,
  Layers,
  Microphone,
  Pause,
  Plus,
  VolumeHigh,
  VolumeOff,
  X,
} from 'reicon-react';
import type { IslandDrawerTab as DrawerTab } from '../../electron/island-machine.ts';
import type { BrowserTarget, VoiceTarget } from '../../electron/contract.ts';
import { IslandMaterials } from './IslandMaterials.tsx';
import { HOME_VALUE, islandScope, type useIslandDrafts } from './use-island-drafts.ts';
import { MaterialButton } from '../components/MaterialButton.tsx';
import { IslandGroupedQueue } from './IslandQueue.tsx';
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
import { SafeMarkdown } from '../components/SafeMarkdown.tsx';
import { appendVoiceTranscript } from '../components/VoiceInputButton.tsx';
import { ImageContextBar, useDraftImageContext } from '../components/ImageContextBar.tsx';
import { FileContextErrors } from '../components/FileContextBar.tsx';
import { BrowserTargetPicker } from '../components/BrowserTargetPicker.tsx';
import { HomeTaskRefCard, receiptLabel } from '../workbench/HomeTaskRefCard.tsx';
import { useImagePasteDrop } from '../hooks/use-image-paste-drop.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { CodexDetails, IslandTaskCard } from './IslandTaskCard.tsx';
import {
  sameStagedImageIds,
  selectWorkTasks,
  useAppStore,
} from '../store/app-store.ts';
import { ComposerCharacterCount } from '../components/ai-elements/prompt-input.tsx';
import { ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import { taskCards, mobileCheckSource } from './island-tasks.ts';
import { TaskSides, TaskSearch } from './IslandTaskSwitch.tsx';
import './island-drawer.css';

const HANDOFF_TIMEOUT_MS = 10_000;
const LATE_HANDOFF_LIMIT = 5;
const BLUR_COLLAPSE_DELAY_MS = 120;
const PAUSED_INTERVENTION_LIMIT = 4000;
const MESSAGE_LIMIT = 20000;
type PendingHandoff = {
  id: string;
  text: string;
  target: BrowserTarget | null;
  imageIds: string[];
  fileContextIds: string[];
  destination: string;
  timeout: ReturnType<typeof setTimeout>;
};

type DrawerError = {
  message: string;
  settings: boolean;
  owner?: string;
  runningTaskId?: string;
};

function busyHomeError(runningTaskId: string): DrawerError {
  return { owner: HOME_VALUE, message: '专属对话正在执行，请稍后再试。', settings: false, runningTaskId };
}

function sameBrowserTarget(left: BrowserTarget | null, right: BrowserTarget | null): boolean {
  return left === right
    || (left !== null && right !== null && left.browserId === right.browserId && left.tabId === right.tabId);
}

export interface IslandDrawerProps {
  initialQueue: boolean;
  drafts: ReturnType<typeof useIslandDrafts>;
  submitting: boolean;
  setSubmitting: Dispatch<SetStateAction<boolean>>;
  dropNotice: string | null;
  onClearDropNotice: () => void;
}

export function IslandDrawer({
  initialQueue,
  drafts,
  submitting,
  setSubmitting,
  dropNotice,
  onClearDropNotice,
}: IslandDrawerProps): JSX.Element {
  const sectionRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const latestMessageRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const composerFocus = useRef<HTMLElement | null>(null);
  const resumeChat = useRef(false);
  const escapeFromLayer = useRef(false);
  const pendingHandoff = useRef<PendingHandoff | null>(null);
  // 超时后才到达的 ACK 仍然有效：留着内容，成功时只在草稿原样未变的情况下精确清理。
  const lateHandoffs = useRef(new Map<string, PendingHandoff>());
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pointerInside = useRef(false);

  const companionState = useAppStore(state => state.companionState);
  const voiceState = useAppStore(state => state.voiceState);
  const voiceDrafts = useAppStore(state => state.voiceDrafts);
  const consumeVoiceDraft = useAppStore(state => state.consumeVoiceDraft);
  const workspace = useAppStore(state => state.workspace);
  const agent = useAppStore(state => state.agentState);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const refreshTask = useAppStore(state => state.refreshTask);
  const { destination, setDestination } = drafts;
  const { texts, setText, homeTarget, setHomeTarget, requestFor, prefilled } = drafts;
  const scope = islandScope(destination);
  const draft = texts[destination] ?? '';
  const request = requestFor(destination);
  const browserTarget = destination === HOME_VALUE ? homeTarget : null;
  const setDraft = useCallback((value: SetStateAction<string>) => setText(destination, value), [destination, setText]);
  const screenContext = useDraftImageContext(scope);
  const stagedImages = screenContext?.stagedImages ?? [];
  const fileContext = useAppStore(state => state.fileContexts[scope]);
  const preparing = Boolean(screenContext?.busy || fileContext?.busy);
  const stagedFileContextIds = (fileContext?.items ?? []).map(item => item.id);
  const clearFileContextsForScope = useAppStore(state => state.clearFileContextsForScope);
  const clearStagedImagesForScope = useAppStore(state => state.clearStagedImagesForScope);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);
  const refineRequest = useAppStore(state => state.offerRefine);
  const offerRefine = (refineRequest?.taskId ?? HOME_VALUE) === destination ? refineRequest : null;
  const clearOfferRefine = useAppStore(state => state.clearOfferRefine);
  const consumeProactivityOffer = useAppStore(state => state.consumeProactivityOffer);
  const ackDelivery = useAppStore(state => state.ackDelivery);

  const homeTaskId = companionState?.homeTaskId ?? null;
  const homeDetail = useAppStore(state => state.homeDetail);
  const refreshHome = useAppStore(state => state.refreshHome);
  const sendHomeMessage = useAppStore(state => state.sendHomeMessage);
  const reassignContinuedTask = useAppStore(state => state.reassignContinuedTask);
  const tasks = selectWorkTasks(workspace?.tasks ?? [], homeTaskId)
    .filter(task => task.archivedAt === null)
    .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
  const homeTask = workspace?.home ?? homeDetail?.home;
  const [tab, setTab] = useState<DrawerTab>(companionState?.drawerTab ?? 'chat');
  const [panel, setPanel] = useState<'history' | 'tools' | 'search' | 'report' | 'queue' | null>(initialQueue && tab === 'tasks' ? 'queue' : null);
  const projection = companionState?.projection;
  const cards = taskCards(tasks, projection, companionState?.unreadTaskIds);
  const [order, setOrder] = useState<string[]>([]);
  const taskView = tab === 'tasks' || (tab === 'chat' && destination !== HOME_VALUE);
  // Keep the neighbors stable while browsing, then let current work lead the next visit.
  if (taskView) {
    const positions = new Map(order.map((key, index) => [key, index]));
    cards.sort((a, b) => (positions.get(a.id) ?? order.length) - (positions.get(b.id) ?? order.length));
    if (cards.length !== order.length || cards.some((item, i) => item.id !== order[i])) setOrder(cards.map(item => item.id));
  } else if (order.length) setOrder([]);
  const card = taskView ? cards.find(item => item.id === destination) : undefined;
  const external = card?.kind === 'codex' ? card : null;
  const source = external?.receipts.at(-1)?.dispatchId ?? external?.delivery?.taskId;
  const [sent, setSent] = useState<{ source: string; label: string }>();
  const sendingExternal = useRef(false);
  const sourceRef = useRef(source);
  sourceRef.current = source;
  const locked = submitting || ['starting', 'listening', 'transcribing'].includes(voiceState?.phase ?? '');
  const searchOpen = panel === 'search';
  const queueOpen = panel === 'queue';
  const reportOpen = panel === 'report' && Boolean(external);
  const chooseFocus = useRef(false);
  const pickLocalFiles = useAppStore(state => state.pickLocalFiles);
  const canCompose = tab !== 'materials' && !searchOpen && !queueOpen && (!taskView || Boolean(card));
  const showSides = card && !panel && !locked;
  const queuedItems = projection?.groupedQueue;
  const pending = queuedItems ? queuedItems.approvals.length + queuedItems.deliveries.length + queuedItems.offers.length : 0;
  const hasApproval = external && queuedItems?.approvals.some(item => item.external && item.taskId === external.sessionId);
  const externalBlocked = external && (hasApproval || external.receipts.some(item =>
    item.checkingEvidence || item.unreachable || ['unknown', 'failed', 'queued'].includes(item.receiptState)));
  useLayoutEffect(() => {
    if (tab === 'tasks' && destination === HOME_VALUE && cards[0]) {
      setDestination(cards[0].id);
    }
  }, [tab, destination, cards[0]?.id, setDestination]);
  const toolsOpen = panel === 'tools';
  const homeRunning = destination === HOME_VALUE && homeTask?.status === 'running';
  const [error, setError] = useState<DrawerError | null>(null);
  const sendingHome = useRef(false);
  const [turns, setTurns] = useState<{ question: string; text: string; taskId: string; messageId: string }[]>([]);
  const [readingEarlier, setReadingEarlier] = useState(false);
  const homeTurns = turns.filter(turn => turn.taskId === homeTask?.id);
  const reply = homeTurns.at(-1);
  const imageDrop = useImagePasteDrop({ scope, disabled: submitting });
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [voiceDraftReview, setVoiceDraftReview] = useState(false);
  // 自动发送失败必须按错误播报（role=alert），普通“已填入”只是状态提示。
  const [voiceNoticeFailed, setVoiceNoticeFailed] = useState(false);
  const [browserPickerOpen, setBrowserPickerOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);

  const selectedTask = destination !== HOME_VALUE
    ? tasks.find(task => task.id === destination) ?? null
    : null;
  const missingTask = destination !== HOME_VALUE && !selectedTask && !external;
  const modelTask = selectedTask ?? homeTask;
  const attachedModel = modelTask?.participants.find(
    participant => participant.sessionId === modelTask.primarySessionId,
  )?.model;
  const activeModel = attachedModel?.provider && attachedModel.model ? attachedModel : agent?.settings.agent;
  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  // A freshly transcribed draft is already visible for review. It may collapse on outside blur
  // while remaining in renderer state, then becomes protected again as soon as the user edits it.
  const dirty = !voiceDraftReview && Boolean(draft.length || stagedImages.length || stagedFileContextIds.length || browserTarget);
  const draftLimit = selectedTask?.status === 'paused' ? PAUSED_INTERVENTION_LIMIT : MESSAGE_LIMIT;

  const voicePhase = voiceState?.phase ?? 'idle';
  const voiceListening = voicePhase === 'starting' || voicePhase === 'listening';
  const voiceTranscribing = voicePhase === 'transcribing';
  const voiceAction = voiceListening ? '停止并识别' : voiceTranscribing ? '正在转写' : '语音输入';
  const voiceSpeaking = voicePhase === 'speaking';
  const voiceTarget: VoiceTarget = selectedTask
    ? { kind: 'task', taskId: selectedTask.id }
    : { kind: 'home' };
  const homeMessages = (homeDetail?.messages ?? []).filter(message => message.text.trim()).slice(-6);
  const receiptStart = homeMessages.slice(-2)[0]?.at ?? '';
  const visibleRefs = (homeDetail?.taskRefs ?? []).filter(item =>
    item.at >= receiptStart || item.canReassign ||
    item.tasks.some(task => ['running', 'waiting', 'paused'].includes(task.status)),
  ).slice(-3);
  const homeChat = tab === 'chat' && destination === HOME_VALUE;
  const hasHistory = homeChat && !submitting && (homeMessages.length > 0 || visibleRefs.length > 0);
  const showHistory = hasHistory && panel === 'history';
  const messages = showHistory ? homeMessages : homeTurns.flatMap(turn => [
    { id: 'question-' + turn.messageId, role: 'user', text: turn.question },
    { id: turn.messageId, role: 'assistant', text: turn.text },
  ]);
  const latestMessageId = messages.at(-1)?.id;
  const emptyChat = homeChat && !showHistory && !reply && !offerRefine;
  const progress = submitting ? '正在处理…' : homeRunning && !error ? '正在回复…' : null;
  const longReply = messages.some(message => message.text.length > 100);
  const handoffs = visibleRefs.flatMap(item => item.tasks);
  const handoffWarning = [
    handoffs.some(task => task.outcome === 'failed') && '交办失败',
    handoffs.some(task => task.outcome !== 'failed' && task.outcome !== 'accepted') && '交办未确认',
  ].filter(Boolean).join(' · ');
  const hasContent = Boolean(draft.trim() || stagedImages.length || stagedFileContextIds.length);
  const showAttachments = stagedImages.length > 0 || stagedFileContextIds.length > 0 || screenContext?.error;
  const pendingHomeApproval = companionState?.projection.groupedQueue.approvals.some(
    item => item.taskId === (homeTask?.id ?? homeTaskId),
  );

  const currentState = {
    draft, destination, browserTarget,
    keepOpenOnBlur: preparing || dirty && !voiceListening,
    imageIds: stagedImages.map(image => image.id), fileContextIds: stagedFileContextIds,
  };
  const stateRef = useRef(currentState);
  stateRef.current = currentState;

  useLayoutEffect(() => {
    setPanel(current => current === 'queue' && tab === 'tasks' ? current : null);
  }, [destination, tab]);
  useLayoutEffect(() => {
    if (!pending && queueOpen) setPanel(null);
  }, [queueOpen, pending]);

  useEffect(() => {
    if (companionState?.drawerTab) setTab(companionState.drawerTab);
  }, [companionState?.drawerTab]);

  // `refine` only prefills context + editable text: nothing is sent until the user presses 发送.
  useEffect(() => {
    if (!refineRequest || prefilled.current === refineRequest) return;
    prefilled.current = refineRequest;
    setTab('chat');
    const key = refineRequest.taskId ?? HOME_VALUE;
    setText(key, value => value && value !== refineRequest.text ? value + '\n' + refineRequest.text : refineRequest.text);
    // A task-bound refine targets that task locally; the host is not told "task viewed", so the
    // still-active Offer is not withdrawn before the user sends.
    setDestination(key);
    requestFor(key).current = null;
    setError(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [refineRequest, prefilled, requestFor, setText]);

  const refineDrawerOpened = useRef(false);
  useEffect(() => {
    if (offerRefine && companionState?.drawerOpen) refineDrawerOpened.current = true;
  }, [offerRefine?.offerId, companionState?.drawerOpen]);
  useEffect(() => {
    if (companionState?.drawerOpen || !refineDrawerOpened.current) return;
    refineDrawerOpened.current = false;
    clearOfferRefine();
  }, [companionState?.drawerOpen, clearOfferRefine]);

  // 主进程的切换指令可能先于工作区快照到达。目标缺失时不能借用上一任务或 Home。
  useEffect(() => {
    if (missingTask) void refreshWorkspace().catch(() => {});
  }, [destination, missingTask, refreshWorkspace]);

  useLayoutEffect(() => {
    setError(previous => previous?.owner === destination ? previous : null);
    setVoiceDraftReview(false);
    setVoiceNotice(null);
  }, [destination]);

  useEffect(() => {
    if (!homeRunning && error?.runningTaskId) setError(null);
  }, [homeRunning, error]);

  const restoredVoiceDraft = useRef<string | null>(null);
  useEffect(() => {
    if (!voiceDrafts.length) return;
    // 队头草稿若指向已删除任务就永远消费不掉，必须跳过它，否则后面的转写全被堵在队列里。
    const nextDraft = voiceDrafts.find(({ target }) => target.kind === 'home'
      || (target.kind === 'task' && tasks.some(task => task.id === target.taskId)));
    if (!nextDraft) return;
    const draftTarget = nextDraft.target;
    if (draftTarget.kind !== 'home' && draftTarget.kind !== 'task') return;
    const owner = draftTarget.kind === 'home' ? HOME_VALUE : draftTarget.taskId;
    if (owner !== destination) {
      setDestination(owner);
      return;
    }
    // 自动看屏失败时，原图只在宿主内存里。只为原任务的空草稿恢复一次。
    if (draftTarget.kind === 'task' && nextDraft.reason === 'send_failed' && nextDraft.stagedImageIds?.length) {
      if (preparing) return;
      const store = useAppStore.getState();
      if (restoredVoiceDraft.current !== nextDraft.draftId && !stateRef.current.draft
        && !stateRef.current.fileContextIds.length && !store.screenContexts[scope]?.stagedImages.length) {
        restoredVoiceDraft.current = nextDraft.draftId;
        void store.adoptStagedImages(scope, nextDraft.stagedImageIds);
        return;
      }
    }
    setTab('chat');
    const consumed = consumeVoiceDraft(draft => draft === nextDraft);
    if (!consumed) return;
    const merged = appendVoiceTranscript(stateRef.current.draft, consumed.text);
    setDraft(merged);
    // Never weaken protection for an existing manual draft or attachment bundle.
    setVoiceDraftReview(
      !stateRef.current.draft
      && stateRef.current.imageIds.length === 0
      && stateRef.current.fileContextIds.length === 0
      && !stateRef.current.browserTarget,
    );
    if (draftTarget.kind === 'home' && consumed.browserTarget) setHomeTarget(consumed.browserTarget);
    // 自动发送失败后原样重试：沿用失败投递的 requestId，避免同一句话被当成新消息。
    const failedRequestId = consumed.reason === 'send_failed' ? consumed.requestId : undefined;
    const reusableRequestId = failedRequestId
      && merged === consumed.text
      && stateRef.current.fileContextIds.length === 0
      && sameStagedImageIds(stateRef.current.imageIds, consumed.stagedImageIds ?? [])
      ? failedRequestId
      : null;
    request.current = reusableRequestId
      ? {
        requestId: reusableRequestId,
        text: consumed.text,
        ...(consumed.browserTarget ? { target: consumed.browserTarget } : {}),
        stagedImageIds: stateRef.current.imageIds,
        stagedFileContextIds: [],
      }
      : null;
    const needsModelSetup = consumed.reason === 'send_failed'
      && /尚未配置可用模型/.test(consumed.error ?? '');
    setError(needsModelSetup ? {
      message: consumed.error ?? '尚未配置可用模型，请先配置模型后再发送。',
      settings: true,
    } : null);
    void getDesktopApi().setCompanionDraftDirty({ dirty: !needsModelSetup }).catch(() => {});
    setVoiceNoticeFailed(consumed.reason === 'send_failed');
    setVoiceNotice(needsModelSetup ? null : consumed.reason === 'send_failed'
      ? consumed.error || '语音转写填入失败，请手动输入。'
      : '已填入语音转写，请核对后发送。');
    inputRef.current?.focus();
  }, [consumeVoiceDraft, setDraft, tasks, voiceDrafts, scope, preparing, screenContext]);

  const toggleVoice = () => {
    if (voiceListening) {
      void getDesktopApi().stopVoiceCapture().catch(caught =>
        setError({ message: formatUiError(caught).message, settings: false }));
      return;
    }
    if (voiceTranscribing || preparing) return;
    const imageIds = stagedImages.map(image => image.id);
    void getDesktopApi().startVoiceCapture({
      target: voiceTarget,
      triggerMode: 'hands_free',
      ...(voiceTarget.kind === 'home' && browserTarget ? { browserTarget } : {}),
      ...(imageIds.length ? { stagedImageIds: imageIds } : {}),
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

  const collapse = useCallback(() => {
    void getDesktopApi().setCompanionSurface({ action: 'collapse' }).catch(() => {});
  }, []);

  useEffect(() => {
    if (sendingHome.current && pendingHomeApproval && tab === 'chat') collapse();
  }, [pendingHomeApproval, submitting, tab, collapse]);

  useEffect(() => {
    if (!reply || reply.text.length > 180 || readingEarlier || dirty || panel || submitting || error || !homeChat) return;
    const timer = setTimeout(() => {
      if (!document.querySelector(ISLAND_OVERLAY_SELECTOR) && window.getSelection()?.isCollapsed !== false) collapse();
    }, 12000);
    return () => clearTimeout(timer);
  }, [reply, readingEarlier, dirty, panel, submitting, error, homeChat, collapse]);

  const scheduleBlurCollapse = useCallback(() => {
    const section = sectionRef.current;
    if (!section) return;
    if (blurTimer.current) clearTimeout(blurTimer.current);
    blurTimer.current = setTimeout(() => {
      blurTimer.current = null;
      if (stateRef.current.keepOpenOnBlur) return;
      const active = document.activeElement;
      if (pointerInside.current || (active instanceof Node && section.contains(active))) return;
      if (document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
      collapse();
    }, BLUR_COLLAPSE_DELAY_MS);
  }, [collapse]);

  const resetPendingHandoff = useCallback(() => {
    if (pendingHandoff.current) clearTimeout(pendingHandoff.current.timeout);
    pendingHandoff.current = null;
  }, []);

  const clearHandedOffContent = useCallback((pending: PendingHandoff) => {
    const current = stateRef.current;
    const owner = pending.destination;
    const submittedScope = islandScope(owner);
    setText(owner, value => value === pending.text ? '' : value);
    if (owner === HOME_VALUE) setHomeTarget(value => sameBrowserTarget(value, pending.target) ? null : value);
    clearStagedImagesForScope(submittedScope, pending.imageIds);
    clearFileContextsForScope(submittedScope, pending.fileContextIds);
    if (current.destination !== owner) {
      const previous = requestFor(owner);
      if (previous.current?.text === pending.text) previous.current = null;
      return;
    }
    const exactContent = current.draft === pending.text
      && sameStagedImageIds(current.imageIds, pending.imageIds)
      && sameStagedImageIds(current.fileContextIds, pending.fileContextIds)
      && current.destination === pending.destination
      && sameBrowserTarget(current.browserTarget, pending.target);
    const refine = useAppStore.getState().offerRefine;
    if (refine && (refine.taskId ?? HOME_VALUE) === owner) clearOfferRefine();
    if (exactContent) {
      setDestination(HOME_VALUE);
      requestFor(owner).current = null;
    }
    const remainingImages = stateRef.current.imageIds.filter(id => !pending.imageIds.includes(id));
    const remainingFiles = stateRef.current.fileContextIds.filter(id => !pending.fileContextIds.includes(id));
    const remainingTarget = sameBrowserTarget(current.browserTarget, pending.target) ? null : current.browserTarget;
    void getDesktopApi().setCompanionDraftDirty({
      dirty: Boolean(
        (current.draft === pending.text ? '' : current.draft)
        || remainingImages.length || remainingFiles.length || remainingTarget,
      ),
    }).catch(() => {});
  }, [clearFileContextsForScope, clearOfferRefine, clearStagedImagesForScope, requestFor, setHomeTarget, setText]);

  useLayoutEffect(() => {
    if (chooseFocus.current && !searchOpen) {
      chooseFocus.current = false;
      sectionRef.current?.querySelector<HTMLElement>('.island-task-trigger, .island-select-trigger')?.focus({ preventScroll: true });
    } else if (!taskView && !searchOpen) inputRef.current?.focus();
    else if (!searchOpen && !sectionRef.current?.contains(document.activeElement)) sectionRef.current?.focus({ preventScroll: true });
  }, [tab, destination, searchOpen, missingTask, taskView, reportOpen, queueOpen, toolsOpen]);

  useLayoutEffect(() => {
    // 发送期间禁用输入框会丢失焦点。只在当前对话仍处于前台且没有新焦点时恢复。
    const sent = resumeChat.current && homeChat && !submitting;
    resumeChat.current = homeChat && submitting;
    if (!sent && (!composerFocus.current || composerFocus.current.isConnected)) return;
    composerFocus.current = null;
    if (document.hasFocus() && document.activeElement === document.body && !document.querySelector(ISLAND_OVERLAY_SELECTOR)) {
      inputRef.current?.focus({ preventScroll: true });
    }
  }, [browserTarget, fileContext, screenContext, voiceSpeaking, voiceState?.settings.ttsEnabled, homeChat, submitting]);

  useEffect(() => {
    const api = getDesktopApi();
    const unsubscribe = api.onCompanionEvent(event => {
      if (event.kind === 'summon') inputRef.current?.focus();
      else if (event.kind === 'handoff-ack') {
        const pending = pendingHandoff.current;
        if (pending && event.handoffId === pending.id) {
          resetPendingHandoff();
          if (event.ok === false) {
            setError({ message: '交接未完成，草稿已保留，请重试。', settings: false });
            return;
          }
          clearHandedOffContent(pending);
          return;
        }
        const late = lateHandoffs.current.get(event.handoffId);
        if (!late) return;
        lateHandoffs.current.delete(event.handoffId);
        if (event.ok !== true) return;
        // A late ACK means the workbench adopted these exact images. Clear only what it actually
        // adopted, and only if it is still staged here: bumping the staging epoch for absent ids
        // would discard a paste that is still in flight.
        const current = stateRef.current;
        const inFlight = pendingHandoff.current;
        if (current.destination !== late.destination) {
          if (inFlight?.destination === late.destination) return;
          const source = islandScope(late.destination);
          const { screenContexts, fileContexts } = useAppStore.getState();
          const images = screenContexts[source];
          const files = fileContexts[source];
          const edited = images?.busy || files?.busy
            || images?.stagedImages.some(item => !late.imageIds.includes(item.id))
            || files?.items.some(item => !late.fileContextIds.includes(item.id));
          if (!edited) clearHandedOffContent(late);
          else {
            if (late.imageIds.length && !images?.busy) clearStagedImagesForScope(source, late.imageIds);
            if (late.fileContextIds.length && !files?.busy) clearFileContextsForScope(source, late.fileContextIds);
          }
          return;
        }
        const hasNewImages = current.imageIds.some(id => !late.imageIds.includes(id));
        const hasNewFiles = current.fileContextIds.some(id => !late.fileContextIds.includes(id));
        const sameContent = current.draft === late.text && current.destination === late.destination
          && sameBrowserTarget(current.browserTarget, late.target);
        if (!inFlight && !hasNewImages && !hasNewFiles && sameContent) {
          // Nothing was added after the timeout: the whole stale draft is now duplicated in the
          // workbench, so clear text, destination, images and file Context together.
          clearHandedOffContent(late);
          return;
        }
        const adoptedIds = late.imageIds.filter(id =>
          current.imageIds.includes(id) && !inFlight?.imageIds.includes(id));
        const adoptedFileIds = late.fileContextIds.filter(id =>
          current.fileContextIds.includes(id) && !inFlight?.fileContextIds.includes(id));
        if (!adoptedIds.length && !adoptedFileIds.length) return;
        clearStagedImagesForScope(islandScope(late.destination), adoptedIds);
        clearFileContextsForScope(islandScope(late.destination), adoptedFileIds);
        const remainingImages = current.imageIds.filter(id => !adoptedIds.includes(id));
        const remainingFiles = current.fileContextIds.filter(id => !adoptedFileIds.includes(id));
        const remainingTarget = sameBrowserTarget(current.browserTarget, late.target) ? null : current.browserTarget;
        void getDesktopApi().setCompanionDraftDirty({
          dirty: Boolean(current.draft || remainingImages.length || remainingFiles.length || remainingTarget),
        }).catch(() => {});
      }
    });
    return () => {
      unsubscribe();
      resetPendingHandoff();
      lateHandoffs.current.clear();
      if (blurTimer.current) clearTimeout(blurTimer.current);
    };
  }, [
    clearFileContextsForScope,
    clearHandedOffContent,
    clearStagedImagesForScope,
    resetPendingHandoff,
  ]);

  useEffect(() => {
    const onKeyDownCapture = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      escapeFromLayer.current = Boolean(document.querySelector(ISLAND_OVERLAY_SELECTOR));
    };
    window.addEventListener('keydown', onKeyDownCapture, true);
    return () => window.removeEventListener('keydown', onKeyDownCapture, true);
  }, []);

  useLayoutEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  }, [draft, tab, missingTask, canCompose, showHistory, longReply]);

  useLayoutEffect(() => {
    const content = contentRef.current;
    const latest = latestMessageRef.current;
    if (!homeChat || !content || !latest) return;
    // 长提问只保留末段，给回答开头留出至少一半的阅读区。
    const previous = latest.previousElementSibling;
    const question = latest.classList.contains('message-assistant') && previous instanceof HTMLElement
      && previous.classList.contains('message-user') ? previous : latest;
    content.scrollTop = Math.max(question.offsetTop - 8, latest.offsetTop - content.clientHeight / 2);

    // 附件或多行输入占用阅读区时，只跟随已经读到底的对话。
    let pinned = true;
    const remember = () => {
      pinned = content.scrollHeight - content.scrollTop - content.clientHeight <= 1;
      setReadingEarlier(!pinned);
    };
    remember();
    const resize = new ResizeObserver(() => {
      if (pinned) content.scrollTop = content.scrollHeight;
    });
    content.addEventListener('scroll', remember);
    resize.observe(content);
    return () => {
      content.removeEventListener('scroll', remember);
      resize.disconnect();
    };
  }, [homeChat, showHistory, progress, latestMessageId]);

  useEffect(() => {
    void getDesktopApi().setCompanionDraftDirty({ dirty })
      .catch(() => setError({ message: '无法保护草稿，请重试。', settings: false }));
  }, [dirty]);

  // 抽屉卸载时宿主仍记着 draftDirty 就会永久拒绝收起与穿透，离开前必须清零。
  useEffect(() => () => {
    void getDesktopApi().setCompanionDraftDirty({ dirty: false }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!voiceNotice) return;
    const timer = setTimeout(() => setVoiceNotice(null), 3200);
    return () => clearTimeout(timer);
  }, [voiceNotice]);

  const openTab = (next: DrawerTab) => {
    setTab(next);
    void getDesktopApi().setCompanionSurface({ action: 'open_drawer', tab: next, focus: true }).catch(() => {});
  };

  const chooseDestination = (next: string) => {
    if (locked) return;
    if (next === '__tools__') { setPanel(toolsOpen ? null : 'tools'); return; }
    if (next === '__materials__') { openTab('materials'); return; }
    setPanel(null);
    setDestination(next);
    setTab('chat');
    setError(null);
    void getDesktopApi().setCompanionSurface({
      action: 'open_drawer',
      tab: 'chat',
      taskId: next === HOME_VALUE ? null : next,
      focus: true,
    }).catch(() => {});
  };

  const finishSubmission = async (taskId: string, imageIds: string[], runId?: string, answer?: { id: string; text: string }) => {
    const api = getDesktopApi();
    const refine = offerRefine;
    if (imageIds.length > 0 && runId) trackImageSubmission(scope, { taskId, runId, imageIds });
    clearFileContextsForScope(scope, stagedFileContextIds);
    if (sectionRef.current && destination === stateRef.current.destination) {
      await api.setCompanionDraftDirty({ dirty: false }).catch(() => {});
    }
    setDraft(value => value === draft ? '' : value);
    if (destination === HOME_VALUE) setHomeTarget(value => sameBrowserTarget(value, browserTarget) ? null : value);
    request.current = null;
    // A refined Offer was consumed by the send: converge it server-side so its card cannot re-pop.
    if (refine) {
      await consumeProactivityOffer(refine.offerId).catch(() => {});
      if (taskId) await ackDelivery(taskId).catch(() => {});
    }
    if (refine && useAppStore.getState().offerRefine === refine) clearOfferRefine();
    setError(null);
    await Promise.allSettled([refreshWorkspace(), refreshTask(taskId), refreshHome()]);
    if (!sectionRef.current || stateRef.current.destination !== destination) return;
    setDestination(HOME_VALUE);
    if (answer?.text.trim()) {
      const folderCount = fileContext?.items.filter(item => item.kind === 'directory').length ?? 0;
      const fileCount = stagedFileContextIds.length - folderCount;
      const question = draft.trim() || [
        imageIds.length && `${imageIds.length} 张图片`,
        fileCount && `${fileCount} 个文件`,
        folderCount && `${folderCount} 个文件夹`,
      ].filter(Boolean).join(' · ');
      const turn = { question, text: answer.text.trim(), taskId, messageId: answer.id };
      setTurns(previous => [...previous.slice(-2), turn]);
    } else collapse();
  };

  const continueCodex = async (verify: boolean) => {
    if (!external || !source || locked || sendingExternal.current || externalBlocked
      || (verify && (!mobileCheckSource(external) || sent?.source === source))) return;
    sendingExternal.current = true;
    setSubmitting(true);
    setError(null);
    try {
      const result = await getDesktopApi().externalSessionsContinue({
        externalSessionId: external.sessionId, sourceDispatchId: source,
        ...(verify ? { action: 'verify_mobile' } : { action: 'message', text: draft.trim() }),
      });
      if (!verify && result.receiptState !== 'failed') setDraft(previous => previous === draft ? '' : previous);
      setSent({ source, label: receiptLabel(result) });
    } catch (caught) {
      if (sourceRef.current === source) setError({ owner: destination, message: formatUiError(caught).message, settings: false });
    } finally {
      sendingExternal.current = false;
      setSubmitting(false);
    }
  };

  const submit = async () => {
    if (locked || preparing || !hasContent || !canCompose || missingTask) return;
    if (external) return continueCodex(false);
    if (homeRunning) {
      setError(busyHomeError(homeTask.id));
      return;
    }
    const text = draft.trim();
    const imageIds = stagedImages.map(image => image.id);
    const fileContextIds = stagedFileContextIds;
    if (text.length > draftLimit) {
      setError({ message: `内容不能超过 ${draftLimit} 字。`, settings: false });
      return;
    }

    setSubmitting(true);
    setPanel(null);
    setError(null);
    setVoiceNotice(null);
    const api = getDesktopApi();
    if (request.current && (request.current.text.trim() !== text
      || !sameBrowserTarget(request.current.target ?? null, browserTarget)
      || !sameStagedImageIds(request.current.stagedImageIds, imageIds)
      || !sameStagedImageIds(request.current.stagedFileContextIds, fileContextIds))) request.current = null;
    request.current ??= {
      requestId: crypto.randomUUID(),
      text,
      ...(browserTarget ? { target: browserTarget } : {}),
      stagedImageIds: imageIds,
      stagedFileContextIds: fileContextIds,
    };
    const current = request.current;
    const kind = selectedTask?.status === 'paused' ? 'intervention' : 'message';

    try {
      if (destination === HOME_VALUE) {
        sendingHome.current = true;
        const detail = await sendHomeMessage({
          text,
          requestId: current.requestId,
          ...(imageIds.length ? { stagedImageIds: imageIds } : {}),
          ...(fileContextIds.length ? { stagedFileContextIds: fileContextIds } : {}),
          ...(browserTarget ? { target: browserTarget } : {}),
        });
        const run = detail.runs.find(item => item.requestId === current.requestId);
        const answer = run && detail.messages.findLast(item => item.runId === run.id && item.role === 'assistant');
        await finishSubmission(detail.home.id, imageIds, run?.id, answer);
        return;
      }
      if (!selectedTask) throw new Error('未找到可发送的任务。');

      const payload = {
        taskId: selectedTask.id,
        text,
        requestId: current.requestId,
        ...(imageIds.length ? { stagedImageIds: imageIds } : {}),
        ...(fileContextIds.length ? { stagedFileContextIds: fileContextIds } : {}),
      };
      const sent = kind === 'intervention'
        ? await api.interveneTask(payload)
        : await api.sendTaskMessage(payload);
      await finishSubmission(selectedTask.id, imageIds, sent.runId);
    } catch (caught) {
      void api.setCompanionDraftDirty({ dirty: Boolean(draft.length || imageIds.length) }).catch(() => {});
      const failure = formatUiError(caught);
      if ((failure.code === 'INTERNAL_ERROR' || failure.code === null) && selectedTask) {
        try {
          const { id: taskId, primarySessionId } = selectedTask;
          const submission = await api.getTaskSubmission({
            taskId,
            sessionId: primarySessionId,
            requestId: current.requestId,
            kind,
            text: current.text,
            stagedImageIds: current.stagedImageIds,
            ...(fileContextIds.length ? { stagedFileContextIds: fileContextIds } : {}),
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
      if (!sectionRef.current || stateRef.current.destination !== destination) return;
      // 阶段 D 后台任务不限并发，灵动岛发送到 Home 时只有 Home 自身执行/等待才会阻塞本槽；
      // 绝不把无关后台任务错当成 Home 冲突，也不掩盖模型/配置锁定错误。
      const currentHome = useAppStore.getState().workspace?.home ?? homeTask;
      const busyHome = destination === HOME_VALUE && currentHome?.status === 'running' ? currentHome : undefined;
      const authOrConfigLock = unconfigured
        || (failure.code === 'WICK_409' && !busyHome && currentHome?.status !== 'waiting' && /模型|提供商|配置|登录|认证/.test(failure.message));
      setError(busyHome && !authOrConfigLock && failure.code === 'WICK_409' ? busyHomeError(busyHome.id) : {
        owner: destination,
        message: failure.message,
        settings: authOrConfigLock,
      });
    } finally {
      sendingHome.current = false;
      setSubmitting(false);
    }
  };

  const switchTask = (id: string) => {
    if (locked) return;
    if (id === HOME_VALUE) return chooseDestination(id);
    chooseFocus.current = true;
    setPanel(null);
    setDestination(id);
  };

  const closePanel = () => {
    chooseFocus.current = !toolsOpen;
    if (toolsOpen) inputRef.current?.focus({ preventScroll: true });
    setPanel(null);
  };

  const onSectionKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (searchOpen && event.key === 'Escape') {
      event.preventDefault();
      closePanel();
      return;
    }
    if (modelPickerOpen || browserPickerOpen || previewOpen || document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
    if (event.key === 'Escape') {
      if (escapeFromLayer.current) return;
      event.preventDefault();
      if (reportOpen || queueOpen || toolsOpen) closePanel();
      else collapse();
    } else if (showSides && cards.length > 1 && !event.altKey && !event.metaKey && !event.ctrlKey
        && !(event.target instanceof HTMLElement && event.target.closest('input, textarea, [contenteditable]'))
        && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
      event.preventDefault();
      const step = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
      switchTask(cards[(cards.indexOf(card) + step + cards.length) % cards.length]!.id);
    }
  };

  const openHandoff = () => {
    if (pendingHandoff.current || preparing) return;
    if (!hasContent && !browserTarget) return openInWorkbench(selectedTask?.id);
    const handoffId = crypto.randomUUID();
    const timeout = setTimeout(() => {
      const expired = pendingHandoff.current;
      if (!expired || expired.id !== handoffId) return;
      resetPendingHandoff();
      // 超时只代表等待结束，工作台可能稍后才真正应用；记住内容以便迟到 ACK 精确清理。
      lateHandoffs.current.set(handoffId, expired);
      while (lateHandoffs.current.size > LATE_HANDOFF_LIMIT) {
        const oldest = lateHandoffs.current.keys().next().value;
        if (oldest === undefined) break;
        lateHandoffs.current.delete(oldest);
      }
      setError({ message: '交接未完成，草稿已保留，请重试。', settings: false });
    }, HANDOFF_TIMEOUT_MS);
    pendingHandoff.current = {
      id: handoffId,
      text: draft,
      target: browserTarget,
      imageIds: stagedImages.map(image => image.id),
      fileContextIds: stagedFileContextIds,
      destination,
      timeout,
    };
    void getDesktopApi().openMainWindow({
      view: 'workbench',
      ...(selectedTask ? { taskId: selectedTask.id } : {}),
      handoff: {
        text: draft,
        taskId: selectedTask?.id ?? null,
        ...(browserTarget ? { target: browserTarget } : {}),
        handoffId,
        ...(stagedImages.length ? { stagedImageIds: stagedImages.map(image => image.id) } : {}),
        ...(stagedFileContextIds.length ? { stagedFileContextIds } : {}),
      },
    }).catch(caught => {
      if (pendingHandoff.current?.id === handoffId) resetPendingHandoff();
      setError({ message: formatUiError(caught).message, settings: false });
    });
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

  const chatComposer = canCompose && !taskView;
  const expandButton = (
    <button type="button" className="island-slot-button island-expand-button"
      aria-label="在工作台展开" title="在工作台展开"
      disabled={preparing}
      onClick={!canCompose || external ? () => openInWorkbench() : openHandoff}>
      <Expand size={16} strokeWidth={1.7} aria-hidden="true" />
    </button>
  );
  const microphone = (
    <button type="button" className="island-slot-button island-drawer-mic"
      aria-label={voiceAction} title={voiceAction} aria-pressed={voiceListening}
      disabled={voiceTranscribing || submitting || (preparing && !voiceListening)} onClick={toggleVoice}>
      {voiceListening
        ? <Pause size={18} strokeWidth={1.8} aria-hidden="true" />
        : <Microphone size={20} strokeWidth={1.8} aria-hidden="true" />}
    </button>
  );
  const speechEnabled = voiceSpeaking || Boolean(voiceState?.settings.ttsEnabled);

  return (
    <section
      ref={sectionRef}
      className="island-drawer"
      data-view={taskView ? 'tasks' : tab}
      data-panel={panel ?? undefined}
      aria-label="Wick 灵动岛抽屉"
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
      onPaste={canCompose && !external && !missingTask ? imageDrop.onPaste : undefined}
      onDragOver={canCompose && !external && !missingTask ? imageDrop.onDragOver : undefined}
      onDrop={canCompose && !external && !missingTask ? imageDrop.onDrop : undefined}
    >
      {searchOpen ? <TaskSearch cards={cards} current={destination} onOptions={selectedTask ? () => setPanel('tools') : undefined} onChoose={switchTask} onClose={closePanel} /> : <>
      <header className="island-drawer-header">
        {(taskView && !missingTask) || tab === 'materials' ? (
          <button type="button" className="island-home-link" aria-label="对话" title="返回 Wick 对话" disabled={locked}
            onClick={() => chooseDestination(HOME_VALUE)}><WickMark /> Wick</button>
        ) : <>
          {!emptyChat && <WickMark mood={homeRunning ? 'thinking' : 'idle'} reduceMotion={companionState?.reduceMotion} />}
          <Select
            disabled={locked}
            value={missingTask ? '' : destination}
            onValueChange={value => chooseDestination(value)}
          >
            <SelectTrigger unstyled className="island-select-trigger" aria-label="发送目标"
              title={selectedTask ? `追问：${selectedTask.title}` : destination === HOME_VALUE ? 'Home 专属对话' : '选择发送目标'}>
              <SelectValue placeholder="请选择发送目标">{destination === HOME_VALUE ? 'Wick' : undefined}</SelectValue>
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
                  <SelectItem unstyled className="island-select-item" value="__tools__">
                    <SelectItemText>对话选项</SelectItemText>
                  </SelectItem>
                  <SelectItem unstyled className="island-select-item" value="__materials__">
                    <SelectItemText>资料</SelectItemText>
                  </SelectItem>
                  {cards.filter(card => card.kind === 'task').map(task => (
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
        </>}
        {!taskView && tab === 'chat' && hasHistory && (
          <button type="button" className="island-history-button island-slot-button"
            aria-label="最近对话" title={showHistory ? '收起最近对话' : '最近对话与交办'}
            aria-describedby={handoffWarning ? 'island-handoff-warning' : undefined}
            aria-expanded={showHistory} onClick={() => setPanel(showHistory ? null : 'history')}>
            <History size={15} aria-hidden="true" />
            {handoffWarning && <span id="island-handoff-warning">{handoffWarning}</span>}
          </button>
        )}
        <div className="island-header-actions">
          {taskView && pending > 0 && <button type="button" className="island-text-button island-pending"
            aria-expanded={queueOpen} onClick={() => setPanel(queueOpen ? null : 'queue')}>
            {!queuedItems?.approvals.length ? '待看' : queuedItems.approvals.length === pending ? '待确认' : '待处理'} {pending}
          </button>}
          {!taskView && <button type="button" className="island-slot-button island-tasks-button" aria-label={'任务 ' + cards.length}
            title="查看任务" disabled={locked} onClick={() => openTab('tasks')}>
            <Layers size={17} strokeWidth={1.6} aria-hidden="true" />{cards.length || null}
          </button>}
          {!chatComposer && !missingTask && expandButton}
          <button type="button" className="island-slot-button" aria-label="收起" title="收起" onClick={collapse}>
            <ChevronUp size={16} aria-hidden="true" />
          </button>
        </div>
      </header>

      {dropNotice && (
        <div role="status" className="island-drop-notice">
          <span>{dropNotice}</span>
          <button type="button" className="island-notice-close" aria-label="关闭投喂提示" onClick={onClearDropNotice}>
            <X size={12} strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className="island-drawer-content" ref={contentRef}>
        {tab === 'materials' ? <IslandMaterials /> : queueOpen ? (
            <IslandGroupedQueue
              projection={companionState?.projection ?? null}
              onOpenTask={taskId => openInWorkbench(taskId ?? undefined)}
              onOpenDelivery={taskId => {
                if (!taskId) {
                  void getDesktopApi().openMainWindow({ view: 'workbench', resetTask: true })
                    .catch(caught => setError({ message: formatUiError(caught).message, settings: false }));
                  return;
                }
                void ackDelivery(taskId).catch(() => {});
                openInWorkbench(taskId);
              }}
            />
        ) : (
          <>
            {reportOpen && external ? <>
              <button className="island-text-button island-back" type="button" onClick={closePanel}>返回摘要</button>
              <CodexDetails card={external} />
            </> : card ? (
              <IslandTaskCard card={card} disabled={locked} onSearch={() => setPanel('search')}
                onDetails={() => card.kind === 'task' ? openPreview(card.id) : setPanel('report')}
                onVerify={!externalBlocked && sent?.source !== source ? () => void continueCodex(true) : undefined}
                onIntervene={pauseOrCancel} />
            ) : taskView && !missingTask ? (
              <div className="island-task-empty"><strong>还没有工作任务</strong>
                <button type="button" className="island-text-button" onClick={() => chooseDestination(HOME_VALUE)}>问问 Wick</button>
              </div>
            ) : null}
            {external && sent && sent.source === source && <span role="status" className="island-empty-copy">{sent.label}</span>}

            {offerRefine && (
              <div className="island-offer-refine-bar" data-testid="island-offer-refine-bar" role="group" aria-label="主动提醒引用">
                <div className="island-offer-refine-copy">
                  <span className="island-offer-refine-label">引用提醒</span>
                  <span className="island-offer-refine-title">{offerRefine.title}</span>
                  {offerRefine.actionLabel && (
                    <span className="island-offer-refine-action">{offerRefine.actionLabel}</span>
                  )}
                  <span className="island-offer-refine-reason">{offerRefine.reason}</span>
                </div>
                <button
                  type="button"
                  className="island-notice-close"
                  aria-label="取消引用"
                  title="取消引用"
                  onClick={() => clearOfferRefine()}
                >
                  <X size={11} strokeWidth={1.7} aria-hidden="true" />
                </button>
              </div>
            )}
            {emptyChat && <div className="island-home-empty">
              <WickMark mood={progress ? 'thinking' : 'idle'} reduceMotion={companionState?.reduceMotion} />
              {progress && <span className="island-empty-copy" role="status">{progress}</span>}
            </div>}
            {homeChat && !emptyChat && (progress || reply || showHistory) && (
              <div className="island-home-preview" aria-label="Home 最近消息"
                data-reading={showHistory || longReply || homeTurns.length > 1 || undefined}>
                {messages.map(message => (
                  <div className={`island-home-message wick-chat-line message-${message.role}`} key={message.id}
                    ref={!progress && message.id === latestMessageId ? latestMessageRef : undefined}
                    role={!showHistory && message.id === reply?.messageId ? 'status' : undefined}
                    data-long={message.text.length > 100 || undefined}>
                    <span className="sr-only">{message.role === 'user' ? '你' : message.role === 'assistant' ? 'Wick' : '系统'}</span>
                    {message.role === 'assistant'
                      ? <SafeMarkdown className="wick-chat-text" content={message.text} />
                      : <span className="wick-chat-text">{message.text}</span>}
                    {homeTask && message.role === 'assistant' && <MaterialButton compact
                      source={{ kind: 'message', taskId: homeTask.id, messageId: message.id }} />}
                  </div>
                ))}
                {progress && <div ref={latestMessageRef} role="status" className="island-empty-copy">{progress}</div>}
                {showHistory && visibleRefs.map(item => (
                  <HomeTaskRefCard
                    key={item.dispatchId}
                    item={item}
                    onOpenTask={taskId => openInWorkbench(taskId)}
                    onPauseTask={taskId => void getDesktopApi().pauseTask({ taskId }).then(() => refreshHome()).catch(() => {})}
                    onCancelTask={taskId => void getDesktopApi().cancelTask({ taskId }).then(() => refreshHome()).catch(() => {})}
                    onReassignTask={dispatchId => void reassignContinuedTask(dispatchId).then(() => refreshHome()).catch(() => {})}
                  />
                ))}
              </div>
            )}
            {selectedTask?.status === 'paused' && (
              <p className="island-empty-copy">发送后将继续执行「{selectedTask.title}」</p>
            )}
          </>
        )}
      </div>

      {(error || voiceNotice) && (
        <div className={`island-drawer-status${error?.settings ? ' island-model-auth-card' : ''}`} aria-live="polite">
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
                    {error.settings ? '去认证模型' : '打开工作台'}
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
            <span role={voiceNoticeFailed ? 'alert' : 'status'}>{voiceNotice}</span>
          ) : null}
        </div>
      )}

      {showSides && <TaskSides cards={cards} current={destination} onChoose={switchTask} disabled={locked} />}
      {tab === 'materials' || queueOpen ? null : missingTask ? (
        <footer className="island-tasks-footer" role="status">
          <span>暂时找不到这项任务，请重新选择目标。</span>
          <button className="island-text-button" type="button" onClick={() => void refreshWorkspace().catch(() => {})}>
            刷新
          </button>
        </footer>
      ) : !canCompose ? null : (
        <footer className="island-composer-footer" onFocus={event => { composerFocus.current = event.target; }}>
          {chatComposer && microphone}
          <div className="island-composer-row">
            {showAttachments && (
              <ImageContextBar
                scope={scope}
                compact
                disabled={submitting}
                chipsOnly
                onPreviewOpenChange={setPreviewOpen}
              />
            )}
            {!external && <button type="button" className="island-slot-button" aria-label="添加文件"
              title="添加文件" disabled={locked || preparing} onClick={() => {
                if (!showHistory) setPanel(null);
                inputRef.current?.focus({ preventScroll: true });
                void pickLocalFiles(scope, 'file', selectedTask?.id);
              }}><Plus size={19} strokeWidth={1.7} aria-hidden="true" /></button>}
            <div className="island-composer">
              <textarea
                ref={inputRef}
                data-testid="companion-command-input"
                aria-label={card ? `继续追问：${card.title}` : '告诉 Wick 你想做什么'}
                disabled={submitting}
                placeholder={external ? '补充给 Codex…' : card ? '继续追问…' : '问问 Wick…'}
                maxLength={draftLimit}
                rows={1}
                value={draft}
                onChange={event => {
                  const value = event.target.value;
                  setVoiceDraftReview(false);
                  setDraft(value);
                  request.current = null;
                  if (error) setError(null);
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (!event.repeat) void submit();
                  }
                }}
              />
            </div>
            <ComposerCharacterCount length={draft.length} limit={draftLimit} />
            {!external && (chatComposer || toolsOpen || voiceSpeaking) && (
              <button
                type="button"
                className="island-slot-button"
                aria-label={voiceSpeaking ? '停止播报' : '语音播报'}
                title={voiceSpeaking ? '停止播报' : '语音播报'}
                aria-pressed={speechEnabled}
                onClick={toggleSpeech}
              >
                {speechEnabled ? <VolumeHigh size={18} aria-hidden="true" /> : <VolumeOff size={18} aria-hidden="true" />}
              </button>
            )}
            {taskView && !external && microphone}
            {(chatComposer || external || hasContent) && <button
              type="button"
              className={unconfigured
                ? 'island-send-button is-secondary'
                : 'island-send-button'}
              aria-label="发送"
              title={submitting ? '发送中' : homeRunning ? '专属对话正在回复' : '发送（Enter）'}
              disabled={locked || preparing || homeRunning || !hasContent || Boolean(externalBlocked)}
              onClick={() => void submit()}
            >
              <ArrowUp size={17} strokeWidth={2} aria-hidden="true" />
            </button>}
          </div>
          {chatComposer && expandButton}
          <div className="island-context-panel">
            {destination === HOME_VALUE && (toolsOpen || browserTarget) && (
              <BrowserTargetPicker
                value={browserTarget}
                disabled={submitting}
                onOpenChange={setBrowserPickerOpen}
                onChange={target => {
                  setHomeTarget(target);
                  request.current = null;
                }}
              />
            )}
            <FileContextErrors scope={scope} />
            {toolsOpen && (
              <ComposerModelPicker
                taskId={modelTask?.id}
                model={activeModel}
                triggerClassName="max-w-[152px]"
                align="end"
                side="bottom"
                onOpenChange={setModelPickerOpen}
              />
            )}
          </div>
        </footer>
      )}
      </>}
    </section>
  );
}
