import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import { ChevronRight } from 'reicon-react';
import type { BrowserTarget, SettingsSection } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, sameStagedImageIds, useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { TASK_STATUS_META } from '../components/ai-elements/task-status.ts';
import { Message } from '../components/ai-elements/message.tsx';
import { PromptInput, PromptInputTextarea } from '../components/ai-elements/prompt-input.tsx';
import { ComposerRow } from './ComposerRow.tsx';
import { useDraftImageContext } from '../components/ImageContextBar.tsx';
import { appendVoiceTranscript } from '../components/VoiceInputButton.tsx';
import { BrowserTargetPicker } from '../components/BrowserTargetPicker.tsx';
import { useImagePasteDrop } from '../hooks/use-image-paste-drop.ts';
import { HOME_TITLE } from '../store/app-store.ts';
import { ExecutionTimeline } from './ExecutionTimeline.tsx';
import type { ExternalSession } from '../../storage/external-session-contract.ts';
import { HomeTaskRefCard, ExternalReceiptCard, ExternalBrief } from './HomeTaskRefCard.tsx';
import { ExternalIntervention, InterventionPanel } from './InterventionPanel.tsx';
import { WickMark } from '../companion/WickMark.tsx';
import { Button } from '../components/ui/button.tsx';

export type PermanentDraftState = {
  text: string;
  target: BrowserTarget | null;
  todo: boolean;
};

export type PermanentOperationState = {
  operationId: string;
  requestId: string;
  text: string;
  stagedImageIds: string[];
  stagedFileContextIds?: string[];
  taskId?: string;
  target?: BrowserTarget;
} | null;

export function PermanentChatView({
  draft,
  setDraft,
  operation,
  unconfigured,
  onOpenSettings,
  onSelectTask,
}: {
  draft: PermanentDraftState;
  setDraft: Dispatch<SetStateAction<PermanentDraftState>>;
  operation: RefObject<PermanentOperationState>;
  unconfigured: boolean;
  onOpenSettings: (section?: SettingsSection) => void;
  onSelectTask: (id: string | null) => void;
}) {
  const companionState = useAppStore(state => state.companionState);
  const homeDetail = useAppStore(state => state.homeDetail);
  const refreshHome = useAppStore(state => state.refreshHome);
  const sendHomeMessage = useAppStore(state => state.sendHomeMessage);
  const reassignContinuedTask = useAppStore(state => state.reassignContinuedTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const scope: ScreenInputScope = 'permanent';
  const screenContext = useDraftImageContext(scope);
  const stagedImages = screenContext?.stagedImages ?? [];
  const fileContext = useAppStore(state => state.fileContexts[scope]);
  const stagedFileContextIds = (fileContext?.items ?? []).map(item => item.id);
  const clearFileContextsForScope = useAppStore(state => state.clearFileContextsForScope);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);
  const { text } = draft;
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [voiceHint, setVoiceHint] = useState('');
  const voiceDrafts = useAppStore(state => state.voiceDrafts);
  const consumeVoiceDraft = useAppStore(state => state.consumeVoiceDraft);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const streamRef = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
  const home = homeDetail?.home;
  const browserTree = useAppStore(state => state.browserTree);
  const pairingPattern = /目标浏览器尚未连接|浏览器扩展连接已断开|重新发起配对|login_required|anti_bot|dynamic_spa_empty|需要登录|人机验证/;
  const needsBrowserPairing = !browserTree?.browsers.length && (
    pairingPattern.test(error)
    || (homeDetail?.events.some(event => pairingPattern.test(event.text)) ?? false));
  const homeRunId = homeDetail?.runs[0]?.id ?? null;
  const imageDrop = useImagePasteDrop({ scope, disabled: sending });
  const thinking = sending || home?.status === 'running';

  const queue = companionState?.projection.groupedQueue;
  const workspace = useAppStore(state => state.workspace);
  const activeIds = new Set(workspace?.tasks.filter(task => !task.archivedAt && task.id !== home?.id).map(task => task.id));
  // A blocked task can also be unread. Keep each decision, suppress only its duplicate delivery.
  const blockedIds = new Set(queue?.approvals.map(item => item.taskId));
  const brief = queue ? [
    ...queue.approvals.filter(item => item.external || activeIds.has(item.taskId)),
    ...queue.deliveries.filter(item => item.external || (activeIds.has(item.taskId) && !blockedIds.has(item.taskId))),
  ] : [];
  const [external, setExternal] = useState<ExternalSession[]>([]);
  useEffect(() => {
    if (!workspace) return;
    let current = true;
    void (async () => {
      try {
        const state = await getDesktopApi().externalAgentsGetState();
        if (!current) return;
        if (!state.codex.enabled) {
          setExternal(currentExternal => currentExternal.length ? [] : currentExternal);
          return;
        }
        const sessions = await getDesktopApi().externalSessionsList();
        if (current) setExternal(sessions);
      } catch {
        if (current) setExternal(currentExternal => currentExternal.length ? [] : currentExternal);
      }
    })();
    return () => { current = false; };
  }, [workspace]);
  const stream = [
    ...(homeDetail?.messages ?? []).map(message => ({
      at: message.at,
      node: (
        <Message
          key={message.id}
          conversation
          role={message.role === 'user' ? 'user' : message.role === 'assistant' ? 'assistant' : 'system'}
          content={message.text}
        />
      ),
    })),
    ...external.flatMap(session => {
      const history = session.dispatches.filter(d => d.kind !== 'evidence_followup');
      const receipt = history.pop();
      return receipt ? [{
        at: receipt.createdAt,
        node: <ExternalReceiptCard key={receipt.dispatchId} session={session} receipt={receipt}
          history={history} superseded={receipt.superseded} />,
      }] : [];
    }),
    ...(homeDetail?.taskRefs ?? []).map(item => ({
      at: item.at,
      node: (
        <HomeTaskRefCard
          key={item.dispatchId}
          item={item}
          onOpenTask={taskId => onSelectTask(taskId)}
          onPauseTask={taskId => { void getDesktopApi().pauseTask({ taskId }).then(() => refreshHome()).catch(caught => setError(formatUiError(caught).message)); }}
          onCancelTask={taskId => { void getDesktopApi().cancelTask({ taskId }).then(() => refreshHome()).catch(caught => setError(formatUiError(caught).message)); }}
          onReassignTask={dispatchId => { void reassignContinuedTask(dispatchId).then(() => refreshHome()).catch(caught => setError(formatUiError(caught).message)); }}
        />
      ),
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));

  const latestId = homeDetail?.messages.at(-1)?.id;
  const needsDecision = home && (home.pending.length > 0 || needsBrowserOutcomeReview(home));
  const hasDraftAttachments = stagedImages.length > 0 || stagedFileContextIds.length > 0;
  useLayoutEffect(() => {
    const panel = streamRef.current;
    if (!panel || !followLatest.current) return;
    if (brief.length && !sending && !hasDraftAttachments && panel.scrollTop === 0) {
      followLatest.current = panel.scrollHeight <= panel.clientHeight;
      return;
    }
    panel.scrollTo?.({ top: panel.scrollHeight });
  }, [latestId, stream.length, thinking, sending, needsDecision, brief.length, hasDraftAttachments]);

  useEffect(() => {
    if (!homeDetail) void refreshHome().catch(() => {});
  }, [homeDetail, refreshHome]);

  useEffect(() => {
    if (!voiceDrafts.some(draftItem => draftItem.target.kind === 'home')) return;
    const consumed = consumeVoiceDraft(draftItem => draftItem.target.kind === 'home');
    if (!consumed) return;
    setDraft(current => ({
      ...current,
      text: appendVoiceTranscript(current.text, consumed.text),
      target: consumed.browserTarget ?? null,
      todo: false,
    }));
    operation.current = consumed.reason === 'send_failed' && consumed.requestId
      ? {
        operationId: crypto.randomUUID(),
        requestId: consumed.requestId,
        text: consumed.text,
        stagedImageIds: consumed.stagedImageIds ?? [],
        ...(consumed.browserTarget ? { target: consumed.browserTarget } : {}),
      }
      : null;
    setError('');
    setVoiceHint(consumed.reason === 'send_failed'
      ? consumed.error || '语音转写填入失败，请手动输入。'
      : '已填入语音转写，请核对后发送。');
    textareaRef.current?.focus();
  }, [consumeVoiceDraft, operation, setDraft, voiceDrafts]);

  const send = async () => {
    const content = text.trim();
    const stagedImageIds = stagedImages.map(image => image.id);
    if (sending || screenContext?.busy || fileContext?.busy
      || (!content && !stagedImageIds.length && !stagedFileContextIds.length)) return;
    if (!home) {
      setError('专属对话尚未就绪，请稍后再试。');
      return;
    }
    if (content.length > 20000) {
      setError('内容不能超过 20000 字。');
      return;
    }
    const previous = operation.current;
    const pending = previous && previous.text === content
      && sameStagedImageIds(previous.stagedImageIds, stagedImageIds)
      && sameStagedImageIds(previous.stagedFileContextIds ?? [], stagedFileContextIds) ? previous : {
      operationId: crypto.randomUUID(), requestId: crypto.randomUUID(), text: content,
      stagedImageIds, stagedFileContextIds,
      ...(draft.target ? { target: draft.target } : {}),
    };
    operation.current = pending;
    followLatest.current = true;
    setSending(true);
    setError('');
    try {
      const detail = await sendHomeMessage({
        text: pending.text,
        requestId: pending.requestId,
        ...(pending.stagedImageIds.length ? { stagedImageIds: pending.stagedImageIds } : {}),
        ...(pending.stagedFileContextIds?.length ? { stagedFileContextIds: pending.stagedFileContextIds } : {}),
        ...(pending.target ? { target: pending.target } : {}),
      });
      if (pending.stagedImageIds.length) {
        const runId = detail.runs[0]?.id;
        if (runId) trackImageSubmission(scope, { taskId: detail.home.id, runId, imageIds: pending.stagedImageIds });
      }
      if (pending.stagedFileContextIds?.length) clearFileContextsForScope(scope, pending.stagedFileContextIds);
      if (operation.current === pending) {
        operation.current = null;
        setDraft({ text: '', target: null, todo: false });
      }
      await Promise.all([refreshHome(), refreshWorkspace()]);
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setSending(false);
    }
  };

  const intervene = (action: 'pause' | 'cancel') => {
    if (!home) return;
    const call = action === 'pause' ? getDesktopApi().pauseTask({ taskId: home.id }) : getDesktopApi().cancelTask({ taskId: home.id });
    void call
      .then(() => refreshHome())
      .catch(caught => setError(formatUiError(caught).message));
  };

  return (
    <div className="permanent-chat flex min-h-0 flex-1 flex-col overflow-hidden">
      <div
        ref={streamRef}
        className="permanent-stream min-h-0 flex-1 overflow-y-auto px-8 py-7"
        onScroll={({ currentTarget: panel }) => {
          followLatest.current = panel.scrollHeight - panel.scrollTop - panel.clientHeight <= 1;
        }}
      >
        <div className="mx-auto flex min-h-full w-full max-w-[768px] flex-col gap-4">
          {brief.length > 0 && (
            <section aria-label="工作简报" className="mb-2 border-b border-[var(--border-subtle)] pb-3">
              <h2 className="mb-3 flex items-baseline gap-3 text-[24px] font-semibold tracking-tight">
                工作简报
                <span className="text-[14px] font-normal text-[var(--text-muted)]">{brief.length} 项待看</span>
              </h2>
              {brief.map(item => item.kind === 'delivery' && item.external ? (
                <ExternalBrief key={item.taskId} title={item.title} external={item.external} />
              ) : item.kind === 'approval' && item.external ? (
                <ExternalIntervention key={item.interventionKey} card={item} />
              ) : (
                <button
                  key={item.kind === 'approval' ? item.interventionKey : item.taskId}
                  type="button"
                  onClick={() => onSelectTask(item.taskId)}
                  className="flex w-full items-center gap-4 rounded-lg px-3 py-3 text-left transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <span className="w-16 shrink-0 text-[12px] font-medium text-[var(--accent-text)]">
                    {item.kind === 'approval' ? '等你处理' : item.reviewRequired ? '待核对' : TASK_STATUS_META[item.status].label}
                  </span>
                  <span className="min-w-0 flex-1">
                    <strong className="block truncate text-[14px] font-semibold">{item.title}</strong>
                    <span className="mt-1 line-clamp-2 break-words text-[14px] text-[var(--text-secondary)]">{item.summary}</span>
                  </span>
                  <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-[var(--text-muted)]" />
                </button>
              ))}
            </section>
          )}

          {stream.length === 0 && (!brief.length || unconfigured) && !needsDecision ? (
            unconfigured ? (
              <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col items-center justify-center gap-4 py-6 text-center">
                <div className="h-14 w-14">
                  <WickMark mood="idle" reduceMotion={companionState?.reduceMotion ?? false} />
                </div>
                <h2 className="m-0 text-[20px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  尚未配置模型
                </h2>
                <Button type="button" variant="primary" size="md" onClick={() => onOpenSettings('model-usage')}>
                  前往配置模型
                </Button>
              </div>
            ) : (
              <div className="flex flex-1 flex-col items-center justify-center py-6 text-center">
                <div className="mb-3 h-14 w-14">
                  <WickMark mood="idle" reduceMotion={companionState?.reduceMotion ?? false} />
                </div>
                <h2 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  {HOME_TITLE}
                </h2>
              </div>
            )
          ) : null}

          {stream.length > 0 && (
            <h2 className={brief.length ? 'text-[16px] font-semibold' : 'mb-auto text-[16px] font-semibold'}>
              {homeDetail?.messages.length ? '专属对话' : '交办记录'}
            </h2>
          )}
          {stream.map(item => item.node)}

          {home && (home.status === 'running' || home.paused) && (
            <div className="flex flex-wrap items-center gap-2 px-1 text-[12px] text-[var(--text-secondary)]">
              <span>{home.paused ? '专属对话已暂停' : 'Wick 正在执行专属对话'}</span>
              <Button type="button" variant="secondary" size="xs" onClick={() => intervene('pause')}>暂停</Button>
              <Button type="button" variant="secondary" size="xs" onClick={() => intervene('cancel')}>停止</Button>
            </div>
          )}

          {homeDetail && <ExecutionTimeline detail={{ ...homeDetail, task: homeDetail.home }} runId={homeRunId} />}

          {thinking && (
            <div role="status" className="flex items-center gap-2 px-1 text-[12px] text-[var(--text-secondary)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent-text)]" />
              <span>Wick 正在思考…</span>
            </div>
          )}
        </div>
      </div>

      {home && <InterventionPanel task={home} />}
      <div className="bg-[var(--bg-app)] px-8 pt-2 pb-6">
        <div className="mx-auto w-full max-w-[768px]">
          <PromptInput
            className="permanent-composer rounded-[24px] px-2 py-1 shadow-none"
            onPaste={imageDrop.onPaste}
            onDragOver={imageDrop.onDragOver}
            onDrop={imageDrop.onDrop}
            onSubmit={event => {
              event.preventDefault();
              void send();
            }}
          >
            {draft.target && (
              <BrowserTargetPicker value={draft.target} disabled={sending} onChange={target => {
                operation.current = null;
                setDraft(current => ({ ...current, target }));
              }} />
            )}
            <ComposerRow scope={scope} text={text} target={{ kind: 'home' }} browserTarget={draft.target ?? undefined}
              disabled={sending || home?.status === 'running'} secondary={unconfigured}>
              <PromptInputTextarea
                className="min-w-0 flex-1 px-1 py-2"
                ref={textareaRef}
                aria-label="Wick 消息"
                placeholder="告诉 Wick 你想做什么…"
                value={text}
                onChange={event => {
                  const text = event.target.value;
                  setDraft(current => ({ ...current, text }));
                  operation.current = null;
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    if (!event.repeat) void send();
                  }
                }}
              />
            </ComposerRow>

            {error && (
              <p role="alert" className="workbench-error mt-2 mb-0 text-[12px] text-[var(--status-red)]">
                {error}
              </p>
            )}
            {needsBrowserPairing && (
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--accent-soft)]/40 px-3 py-2 text-[12px] text-[var(--accent-text)]">
                <span>需要连接日常浏览器才能继续操作网页。</span>
                <Button type="button" variant="secondary" size="xs" onClick={() => void getDesktopApi().openMainWindow({ view: 'settings', settingsSection: 'browser' })}>
                  前往设置配对浏览器扩展
                </Button>
              </div>
            )}
            {voiceHint && (
              <p role="status" className="mt-2 mb-0 text-[12px] text-[var(--text-muted)]">{voiceHint}</p>
            )}
          </PromptInput>
        </div>
      </div>
    </div>
  );
}
