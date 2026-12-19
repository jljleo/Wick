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
  ArrowUp,
  Check,
  ChevronDown,
  Expand,
  Message,
  Mic,
  Pause,
  VolumeHigh,
  X,
} from 'reicon-react';
import type { BrowserTarget, VoiceTarget } from '../../electron/contract.ts';
import type { IslandProjection } from '../../electron/island-projector.ts';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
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
import { ImageContextBar, isImageFile } from '../components/ImageContextBar.tsx';
import { FileContextBar } from '../components/FileContextBar.tsx';
import { BrowserTargetPicker } from '../components/BrowserTargetPicker.tsx';
import { HomeTaskRefCard, receiptLabel, RetryDispatch } from '../workbench/HomeTaskRefCard.tsx';
import { useImagePasteDrop } from '../hooks/use-image-paste-drop.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { IslandTaskList } from './IslandTaskList.tsx';
import {
  sameStagedImageIds,
  selectWorkTasks,
  useAppStore,
} from '../store/app-store.ts';
import { ComposerCharacterCount } from '../components/ai-elements/prompt-input.tsx';
import { ISLAND_OVERLAY_SELECTOR } from './island-selectors.ts';
import './island-drawer.css';

const HOME_VALUE = '__home__';
const NEW_TASK_VALUE = '__new_task__';
const ESCAPE_HINT_MS = 1800;
const HANDOFF_TIMEOUT_MS = 10_000;
const LATE_HANDOFF_LIMIT = 5;
const BLUR_COLLAPSE_DELAY_MS = 120;
const PAUSED_INTERVENTION_LIMIT = 4000;
const MESSAGE_LIMIT = 20000;

type DrawerTab = 'chat' | 'tasks';
type ChatDestination = typeof HOME_VALUE | typeof NEW_TASK_VALUE | string;

type PendingHandoff = {
  id: string;
  text: string;
  target: BrowserTarget | null;
  imageIds: string[];
  fileContextIds: string[];
  destination: ChatDestination;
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
  target?: BrowserTarget;
  stagedImageIds: string[];
} | null;

function sameBrowserTarget(left: BrowserTarget | null, right: BrowserTarget | null): boolean {
  return left === right
    || (left !== null && right !== null && left.browserId === right.browserId && left.tabId === right.tabId);
}

export interface IslandDrawerProps {
  draft: string;
  setDraft: Dispatch<SetStateAction<string>>;
  request: RefObject<DrawerRequestRef>;
  dropNotice: string | null;
  onClearDropNotice: () => void;
}

/**
 * Tier-2 pinned queue: approvals, deliveries and offers are three independent groups, so the user
 * can pick any item in any order instead of walking a FIFO single card. It only renders the host
 * projection; no grouping logic is duplicated in the renderer.
 */
function IslandGroupedQueue({
  projection,
  onOpenTask,
  onOpenDelivery,
}: {
  projection: IslandProjection | null;
  onOpenTask: (taskId: string | null) => void;
  onOpenDelivery: (taskId: string | null) => void;
}): JSX.Element | null {
  const [collapsed, setCollapsed] = useState(false);
  if (!projection) return null;
  const { approvals, deliveries, offers } = projection.groupedQueue;
  const total = approvals.length + deliveries.length + offers.length;
  if (total === 0) return null;

  return (
    <section className="island-grouped-queue" data-testid="island-grouped-queue" aria-label="待看队列">
      <button
        type="button"
        className="island-grouped-queue-toggle"
        aria-expanded={!collapsed}
        aria-label={`待看队列，${total} 项`}
        onClick={() => setCollapsed(current => !current)}
      >
        <span>待看队列</span>
        <span className="island-grouped-queue-count">{total}</span>
        <ChevronDown size={12} strokeWidth={1.8} className={`island-grouped-queue-chevron${collapsed ? ' is-collapsed' : ''}`} aria-hidden="true" />
      </button>
      {!collapsed && (
        <div className="island-grouped-queue-body">
          {approvals.length > 0 && (
            <div className="island-grouped-group" role="group" aria-label="审批">
              <div className="island-grouped-group-head">
                <span>审批</span>
                <span className="island-grouped-group-count">{approvals.length}</span>
              </div>
              {approvals.map(item => (
                <button
                  key={item.interventionKey}
                  type="button"
                  className="island-grouped-item"
                  aria-label={`${item.title}：在工作台打开`}
                  onClick={() => item.external ? onOpenDelivery(null) : onOpenTask(item.taskId)}
                >
                  <span className="island-grouped-item-title">{item.title}</span>
                  <span className="island-grouped-item-summary">{item.summary}</span>
                  <Expand size={12} strokeWidth={1.7} className="island-grouped-item-open" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
          {deliveries.length > 0 && (
            <div className="island-grouped-group" role="group" aria-label="交付">
              <div className="island-grouped-group-head">
                <span>交付</span>
                <span className="island-grouped-group-count">{deliveries.length}</span>
              </div>
              {deliveries.map(item => (
                <button
                  key={item.taskId}
                  type="button"
                  className="island-grouped-item"
                  aria-label={`${item.title}：在工作台打开`}
                  onClick={() => onOpenDelivery(item.external ? null : item.taskId)}
                >
                  <span className="island-grouped-item-title">{item.title}</span>
                  <span className="island-grouped-item-summary">{item.summary}</span>
                  {item.mergedOffer && <span className="island-grouped-item-flag">含请缨</span>}
                  <Expand size={12} strokeWidth={1.7} className="island-grouped-item-open" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
          {offers.length > 0 && (
            <div className="island-grouped-group" role="group" aria-label="请缨">
              <div className="island-grouped-group-head">
                <span>请缨</span>
                <span className="island-grouped-group-count">{offers.length}</span>
              </div>
              {offers.map(offer => (
                <button
                  key={offer.offerId}
                  type="button"
                  className="island-grouped-item"
                  aria-label={`${offer.title}：在工作台打开`}
                  onClick={() => onOpenTask(offer.taskId)}
                >
                  <span className="island-grouped-item-title">{offer.title}</span>
                  <span className="island-grouped-item-summary">{offer.reason}</span>
                  <Expand size={12} strokeWidth={1.7} className="island-grouped-item-open" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export function IslandDrawer({
  draft,
  setDraft,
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
  // 超时后才到达的 ACK 仍然有效：留着内容，成功时只在草稿原样未变的情况下精确清理。
  const lateHandoffs = useRef(new Map<string, PendingHandoff>());
  const blurTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyRef = useRef(false);
  const pointerInside = useRef(false);

  const companionState = useAppStore(state => state.companionState);
  const voiceState = useAppStore(state => state.voiceState);
  const voiceDrafts = useAppStore(state => state.voiceDrafts);
  const consumeVoiceDraft = useAppStore(state => state.consumeVoiceDraft);
  const workspace = useAppStore(state => state.workspace);
  const agent = useAppStore(state => state.agentState);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const refreshTask = useAppStore(state => state.refreshTask);
  const scope = 'companion' as const;
  const screenContext = useAppStore(state => state.screenContexts[scope]);
  const submittedImageIds = screenContext?.submitted?.imageIds ?? [];
  // 已随某次提交发出的图片不再算“可编辑草稿”，否则芯片会一直挂着占位。
  const stagedImages = (screenContext?.stagedImages ?? []).filter(image => !submittedImageIds.includes(image.id));
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const fileContext = useAppStore(state => state.fileContexts[scope]);
  const stagedFileContextIds = (fileContext?.items ?? []).map(item => item.id);
  const stageFileContextFiles = useAppStore(state => state.stageFileContextFiles);
  const clearFileContextsForScope = useAppStore(state => state.clearFileContextsForScope);
  const clearStagedImagesForScope = useAppStore(state => state.clearStagedImagesForScope);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);
  const offerRefine = useAppStore(state => state.offerRefine);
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
  const commandTask = companionState?.commandTaskId
    ? tasks.find(task => task.id === companionState.commandTaskId)
    : undefined;

  const [tab, setTab] = useState<DrawerTab>(companionState?.drawerTab ?? 'chat');
  const [destination, setDestination] = useState<ChatDestination>(() => commandTask?.id ?? HOME_VALUE);
  const [browserTarget, setBrowserTarget] = useState<BrowserTarget | null>(null);
  const homeRunning = destination === HOME_VALUE && homeTask?.status === 'running';
  const [error, setError] = useState<DrawerError | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const imageDrop = useImagePasteDrop({
    disabled: submitting,
    stage: (files, source) => {
      void (async () => {
        const images = files.filter(isImageFile);
        const others = files.filter(file => !isImageFile(file));
        if (images.length) await stageImageFiles(scope, images, source);
        if (others.length) await stageFileContextFiles(scope, others);
      })();
    },
  });
  const [escapeHint, setEscapeHint] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  // 自动发送失败必须按错误播报（role=alert），普通“已填入”只是状态提示。
  const [voiceNoticeFailed, setVoiceNoticeFailed] = useState(false);
  const [windowPickerOpen, setWindowPickerOpen] = useState(false);
  const [browserPickerOpen, setBrowserPickerOpen] = useState(false);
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
  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  const dirty = Boolean(draft.length || stagedImages.length || stagedFileContextIds.length || browserTarget);
  dirtyRef.current = dirty;
  const draftLimit = selectedTask?.status === 'paused' ? PAUSED_INTERVENTION_LIMIT : MESSAGE_LIMIT;

  const voicePhase = voiceState?.phase ?? 'idle';
  const voiceListening = voicePhase === 'starting' || voicePhase === 'listening';
  const voiceTranscribing = voicePhase === 'transcribing';
  const voiceSpeaking = voicePhase === 'speaking';
  const voiceTarget: VoiceTarget = selectedTask
    ? { kind: 'task', taskId: selectedTask.id }
    : destination === NEW_TASK_VALUE ? { kind: 'new_task' } : { kind: 'home' };
  const homeMessages = (homeDetail?.messages ?? []).filter(message => message.text.trim()).slice(-3);

  const stateRef = useRef({
    draft, destination, browserTarget,
    imageIds: stagedImages.map(image => image.id), fileContextIds: stagedFileContextIds,
  });
  stateRef.current = {
    draft, destination, browserTarget,
    imageIds: stagedImages.map(image => image.id), fileContextIds: stagedFileContextIds,
  };

  useEffect(() => {
    if (companionState?.drawerTab) setTab(companionState.drawerTab);
  }, [companionState?.drawerTab]);

  // `refine` only prefills context + editable text: nothing is sent until the user presses 发送.
  useEffect(() => {
    if (!offerRefine) return;
    setTab('chat');
    setDraft(offerRefine.text);
    // A task-bound refine targets that task locally; the host is not told "task viewed", so the
    // still-active Offer is not withdrawn before the user sends.
    if (offerRefine.taskId) setDestination(offerRefine.taskId);
    request.current = null;
    setError(null);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [offerRefine?.offerId, offerRefine?.taskId, offerRefine?.text, request, setDraft]);

  const refineDrawerOpened = useRef(false);
  useEffect(() => {
    if (offerRefine && companionState?.drawerOpen) refineDrawerOpened.current = true;
  }, [offerRefine?.offerId, companionState?.drawerOpen]);
  useEffect(() => {
    if (companionState?.drawerOpen || !refineDrawerOpened.current) return;
    refineDrawerOpened.current = false;
    clearOfferRefine();
  }, [companionState?.drawerOpen, clearOfferRefine]);

  useEffect(() => {
    const next = companionState?.commandTaskId ?? null;
    if (next === lastCommandTaskId.current) return;
    lastCommandTaskId.current = next;
    if (!next || !tasks.some(task => task.id === next)) return;
    // 宿主命令真正切换目标时，失败重试的身份只属于原任务，不能带进新目标。
    if (stateRef.current.destination !== next) request.current = null;
    setDestination(next);
  }, [companionState?.commandTaskId, tasks]);

  useEffect(() => {
    if (destination === HOME_VALUE || destination === NEW_TASK_VALUE) return;
    if (!tasks.some(task => task.id === destination)) setDestination(HOME_VALUE);
  }, [destination, tasks]);

  useEffect(() => {
    if (!voiceDrafts.length) return;
    // 队头草稿若指向已删除任务就永远消费不掉，必须跳过它，否则后面的转写全被堵在队列里。
    const index = voiceDrafts.findIndex(({ target: draftTarget }) => draftTarget.kind === 'home'
      || draftTarget.kind === 'new_task'
      || (draftTarget.kind === 'task' && tasks.some(task => task.id === draftTarget.taskId)));
    if (index < 0) return;
    const nextDraft = voiceDrafts[index]!;
    const draftTarget = nextDraft.target;
    if (draftTarget.kind === 'codex_answer') return;
    if (draftTarget.kind === 'home') {
      setDestination(HOME_VALUE);
    } else if (draftTarget.kind === 'new_task') {
      setDestination(NEW_TASK_VALUE);
    } else {
      if (!tasks.some(task => task.id === draftTarget.taskId)) return;
      setDestination(draftTarget.taskId);
    }
    setTab('chat');
    const consumed = consumeVoiceDraft(draft =>
      draftTarget.kind === 'home' ? draft.target.kind === 'home'
        : draftTarget.kind === 'new_task' ? draft.target.kind === 'new_task'
          : draft.target.kind === 'task' && draft.target.taskId === draftTarget.taskId);
    if (!consumed) return;
    const merged = appendVoiceTranscript(stateRef.current.draft, consumed.text);
    setDraft(merged);
    setBrowserTarget(draftTarget.kind === 'home' ? consumed.browserTarget ?? null : null);
    // 自动发送失败后原样重试：沿用失败投递的 requestId，避免同一句话被当成新消息。
    const failedRequestId = consumed.reason === 'send_failed' ? consumed.requestId : undefined;
    const reusableRequestId = failedRequestId
      && merged === consumed.text
      && sameStagedImageIds(stateRef.current.imageIds, consumed.stagedImageIds ?? [])
      ? failedRequestId
      : null;
    request.current = reusableRequestId
      ? {
        operationId: crypto.randomUUID(),
        requestId: reusableRequestId,
        ...(consumed.target.kind === 'task' ? { taskId: consumed.target.taskId } : {}),
        text: consumed.text,
        ...(consumed.browserTarget ? { target: consumed.browserTarget } : {}),
        stagedImageIds: stateRef.current.imageIds,
      }
      : null;
    setError(null);
    void getDesktopApi().setCompanionDraftDirty({ dirty: true }).catch(() => {});
    setVoiceNoticeFailed(consumed.reason === 'send_failed');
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
      // 定时器里必须读最新的草稿状态，否则 blur 之后才输入的草稿会被直接收起。
      if (dirtyRef.current || pointerInside.current || (active instanceof Node && section.contains(active))) return;
      if (document.querySelector(ISLAND_OVERLAY_SELECTOR)) return;
      collapse();
    }, BLUR_COLLAPSE_DELAY_MS);
  }, [collapse]);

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

  const clearHandedOffContent = useCallback((pending: PendingHandoff) => {
    const current = stateRef.current;
    const exactContent = current.draft === pending.text
      && sameStagedImageIds(current.imageIds, pending.imageIds)
      && sameStagedImageIds(current.fileContextIds, pending.fileContextIds)
      && current.destination === pending.destination
      && sameBrowserTarget(current.browserTarget, pending.target);
    setDraft(value => value === pending.text ? '' : value);
    setDestination(value => value === pending.destination ? HOME_VALUE : value);
    setBrowserTarget(value => sameBrowserTarget(value, pending.target) ? null : value);
    clearStagedImagesForScope(scope, pending.imageIds);
    clearFileContextsForScope(scope, pending.fileContextIds);
    clearOfferRefine();
    if (exactContent) request.current = null;
    const remainingImages = stateRef.current.imageIds.filter(id => !pending.imageIds.includes(id));
    const remainingFiles = stateRef.current.fileContextIds.filter(id => !pending.fileContextIds.includes(id));
    const remainingTarget = sameBrowserTarget(current.browserTarget, pending.target) ? null : current.browserTarget;
    void getDesktopApi().setCompanionDraftDirty({
      dirty: Boolean(
        (current.draft === pending.text ? '' : current.draft)
        || remainingImages.length || remainingFiles.length || remainingTarget,
      ),
    }).catch(() => {});
  }, [clearFileContextsForScope, clearOfferRefine, clearStagedImagesForScope, request, scope, setDraft]);

  useEffect(() => {
    inputRef.current?.focus();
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
        clearStagedImagesForScope(scope, adoptedIds);
        clearFileContextsForScope(scope, adoptedFileIds);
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
      clearEscapeTimer();
      if (blurTimer.current) clearTimeout(blurTimer.current);
    };
  }, [
    armEscapeHint,
    clearEscapeTimer,
    clearFileContextsForScope,
    clearHandedOffContent,
    clearStagedImagesForScope,
    request,
    resetPendingHandoff,
    scope,
    setDraft,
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

  const chooseDestination = (next: ChatDestination) => {
    setDestination(next);
    if (next !== HOME_VALUE) setBrowserTarget(null);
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

  const finishSubmission = async (taskId: string, imageIds: string[], runId?: string) => {
    const api = getDesktopApi();
    const refine = offerRefine;
    if (imageIds.length > 0 && runId) trackImageSubmission(scope, { taskId, runId, imageIds });
    clearFileContextsForScope(scope);
    await api.setCompanionDraftDirty({ dirty: false }).catch(() => {});
    setDraft('');
    setDestination(HOME_VALUE);
    setBrowserTarget(null);
    request.current = null;
    // A refined Offer was consumed by the send: converge it server-side so its card cannot re-pop.
    if (refine) {
      await consumeProactivityOffer(refine.offerId).catch(() => {});
      if (taskId) await ackDelivery(taskId).catch(() => {});
    }
    clearOfferRefine();
    setError(null);
    await Promise.allSettled([refreshWorkspace(), refreshTask(taskId), refreshHome()]);
    void api.setCompanionSurface({ action: 'collapse' }).catch(() => {});
  };

  const submit = async () => {
    const text = draft.trim();
    const imageIds = stagedImages.map(image => image.id);
    const fileContextIds = stagedFileContextIds;
    if ((!text && !imageIds.length && !fileContextIds.length) || submitting) return;
    if (text.length > draftLimit) {
      setError({ message: `内容不能超过 ${draftLimit} 字。`, settings: false });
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
      ...(browserTarget ? { target: browserTarget } : {}),
      stagedImageIds: imageIds,
    };
    const current = request.current;
    let taskId = selectedTask?.id;
    let kind: 'message' | 'intervention' = selectedTask?.status === 'paused' ? 'intervention' : 'message';

    try {
      if (destination === HOME_VALUE) {
        const detail = await sendHomeMessage({
          text,
          requestId: current.requestId,
          ...(imageIds.length ? { stagedImageIds: imageIds } : {}),
          ...(fileContextIds.length ? { stagedFileContextIds: fileContextIds } : {}),
          ...(browserTarget ? { target: browserTarget } : {}),
        });
        await finishSubmission(detail.home.id, imageIds, detail.runs[0]?.id);
        return;
      } else if (destination === NEW_TASK_VALUE) {
        if (!current.taskId) {
          current.taskId = (await api.createTask({
            title: text.slice(0, 60) || 'Wick 新任务',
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
        ...(imageIds.length ? { stagedImageIds: imageIds } : {}),
        ...(fileContextIds.length ? { stagedFileContextIds: fileContextIds } : {}),
      };
      const sent = kind === 'intervention'
        ? await api.interveneTask(payload)
        : await api.sendTaskMessage(payload);
      await finishSubmission(taskId, imageIds, sent.runId);
    } catch (caught) {
      void api.setCompanionDraftDirty({ dirty: Boolean(draft.length || imageIds.length) }).catch(() => {});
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
      // 阶段 D 后台任务不限并发，灵动岛发送到 Home 时只有 Home 自身执行/等待才会阻塞本槽；
      // 绝不把无关后台任务错当成 Home 冲突，也不掩盖模型/配置锁定错误。
      const homeRunning = homeTask?.status === 'running';
      const homeWaiting = homeTask?.status === 'waiting';
      const authOrConfigLock = unconfigured
        || (failure.code === 'WICK_409' && !homeRunning && !homeWaiting && /模型|提供商|配置|登录|认证/.test(failure.message));
      const busyHome = !authOrConfigLock && failure.code === 'WICK_409' && homeRunning ? homeTask : undefined;
      setError({
        message: busyHome ? '专属对话正在执行，请稍后再试。' : failure.message,
        settings: authOrConfigLock,
        runningTaskId: busyHome?.id,
      });
    } finally {
      setSubmitting(false);
    }
  };

  const onSectionKeyDown = (event: ReactKeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || event.nativeEvent.isComposing || event.defaultPrevented) return;
    if (escapeFromLayer.current || modelPickerOpen || windowPickerOpen || browserPickerOpen || previewOpen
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
    const isNewTask = destination === NEW_TASK_VALUE;
    const hasHandoff = Boolean(draft.trim() || stagedImages.length || stagedFileContextIds.length || browserTarget);
    // 新任务意图即使没有文字也必须交给工作台，否则会退回当前任务或 Home。
    if (!isNewTask && !hasHandoff) {
      void getDesktopApi().openMainWindow({
        view: 'workbench',
        ...(selectedTask ? { taskId: selectedTask.id } : {}),
      }).catch(caught => setError({ message: formatUiError(caught).message, settings: false }));
      return;
    }
    const handoffId = hasHandoff ? crypto.randomUUID() : null;
    if (handoffId) {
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
    }
    void getDesktopApi().openMainWindow({
      view: 'workbench',
      ...(!isNewTask && selectedTask ? { taskId: selectedTask.id } : {}),
      handoff: {
        text: draft,
        taskId: selectedTask?.id ?? null,
        ...(isNewTask ? { newTask: true } : {}),
        ...(browserTarget ? { target: browserTarget } : {}),
        ...(handoffId ? { handoffId } : {}),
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

  const askTask = (taskId: string) => {
    chooseDestination(taskId);
    setTab('chat');
    requestAnimationFrame(() => inputRef.current?.focus());
  };

  const receipts = companionState?.projection.externalReceipts ?? [];
  const taskCountLabel = `任务 ${tasks.length + new Set(receipts.map(item => item.externalSessionId)).size}`;

  return (
    <section
      ref={sectionRef}
      className="island-drawer"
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
      onPaste={tab === 'chat' ? imageDrop.onPaste : undefined}
      onDragOver={tab === 'chat' ? imageDrop.onDragOver : undefined}
      onDrop={tab === 'chat' ? imageDrop.onDrop : undefined}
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
                      <span className="island-home-speaker">{message.role === 'user' ? '你' : 'Wick'}</span>
                      <span className="island-home-text">{message.text}</span>
                    </div>
                  ))
                ) : (
                  <p className="island-empty-copy">
                    {homeTask ? '专属对话还没有消息，直接输入即可继续。' : '直接与 Wick 对话，发送首条消息时自动开启专属对话。'}
                  </p>
                )
              ) : null}
              {destination === HOME_VALUE && (homeDetail?.taskRefs ?? []).slice(-3).map(item => (
                <HomeTaskRefCard
                  key={item.dispatchId}
                  item={item}
                  onOpenTask={taskId => openInWorkbench(taskId)}
                  onPauseTask={taskId => void getDesktopApi().pauseTask({ taskId }).then(() => refreshHome()).catch(() => {})}
                  onCancelTask={taskId => void getDesktopApi().cancelTask({ taskId }).then(() => refreshHome()).catch(() => {})}
                  onReassignTask={dispatchId => void reassignContinuedTask(dispatchId).then(() => refreshHome()).catch(() => {})}
                />
              ))}
              {destination === NEW_TASK_VALUE ? (
                <p className="island-empty-copy">这条消息会作为新的独立任务发送，不进入 Home。</p>
              ) : destination === HOME_VALUE ? null : (
                <p className="island-empty-copy">正在追问「{selectedTask?.title ?? '任务'}」。暂停中的任务会通过介入继续执行。</p>
              )}
            </div>
          </>
        ) : (
          <>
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
            {receipts.map(item => (
              <article className="island-task-card" key={item.dispatchId}>
                <strong className="break-all">{item.executor} · {item.projectPath}</strong>
                <p className="whitespace-pre-wrap break-all">{item.userRawText}</p>
                <span>{item.receiptState === 'failed' ? '投递失败' : receiptLabel(item)}</span>
                {(item.receiptState === 'unknown' || item.receiptState === 'failed') &&
                  <RetryDispatch key={item.dispatchId+String(item.withContext)} {...item} />}
              </article>
            ))}
            {(!receipts.length || tasks.length > 0) && <IslandTaskList
              tasks={tasks}
              onIntervene={pauseOrCancel}
              onAsk={askTask}
              onPreview={openPreview}
              onOpenWorkbench={openInWorkbench}
            />}
          </>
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
            <span role={voiceNoticeFailed ? 'alert' : 'status'}>{voiceNotice}</span>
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
              {destination === HOME_VALUE && (
                <BrowserTargetPicker
                  value={browserTarget}
                  disabled={submitting}
                  onOpenChange={setBrowserPickerOpen}
                  onChange={target => {
                    setBrowserTarget(target);
                    request.current = null;
                  }}
                />
              )}
              <ImageContextBar
                scope={scope}
                compact
                disabled={submitting}
                onWindowPickerOpenChange={setWindowPickerOpen}
                onPreviewOpenChange={setPreviewOpen}
              />
              <FileContextBar
                scope={scope}
                compact
                disabled={submitting}
              />
            </div>

            <textarea
              ref={inputRef}
              data-testid="companion-command-input"
              aria-label={selectedTask ? `继续追问：${selectedTask.title}` : '告诉 Wick 你想做什么'}
              disabled={submitting}
              placeholder={selectedTask ? `继续追问「${selectedTask.title}」…` : '告诉 Wick 你想做什么…'}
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
              <div className="island-composer-actions">
                <ComposerCharacterCount length={draft.length} limit={draftLimit} />
                <ComposerModelPicker
                  taskId={modelTask?.id}
                  model={activeModel}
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
                  className={unconfigured
                    ? 'island-send-button is-secondary'
                    : 'island-send-button'}
                  aria-label="发送"
                  title={submitting ? '发送中' : homeRunning ? '专属对话正在回复' : '发送（Enter）'}
                  disabled={submitting || homeRunning
                    || (!draft.trim() && !stagedImages.length && !stagedFileContextIds.length)}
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
