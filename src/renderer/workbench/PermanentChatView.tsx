import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import type { BrowserTarget, SettingsSection } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { Message } from '../components/ai-elements/message.tsx';
import {
  ComposerCharacterCount, ComposerSendButton, PromptInput, PromptInputTextarea, PromptInputToolbar,
} from '../components/ai-elements/prompt-input.tsx';
import { ComposerModelPicker } from '../components/ComposerModelPicker.tsx';
import { appendVoiceTranscript, VoiceInputButton } from '../components/VoiceInputButton.tsx';
import { ImageContextBar, isImageFile } from '../components/ImageContextBar.tsx';
import { FileContextBar } from '../components/FileContextBar.tsx';
import { BrowserTargetPicker } from '../components/BrowserTargetPicker.tsx';
import { useImagePasteDrop } from '../hooks/use-image-paste-drop.ts';
import { HOME_TITLE } from '../store/app-store.ts';
import { ExecutionTimeline } from './ExecutionTimeline.tsx';
import { HomeTaskRefCard } from './HomeTaskRefCard.tsx';
import { InterventionPanel } from './InterventionPanel.tsx';
import { WallaBuddySvg } from '../companion/WallaBuddySvg.tsx';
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
  const agent = useAppStore(state => state.agentState);
  const companionState = useAppStore(state => state.companionState);
  const homeDetail = useAppStore(state => state.homeDetail);
  const refreshHome = useAppStore(state => state.refreshHome);
  const sendHomeMessage = useAppStore(state => state.sendHomeMessage);
  const reassignContinuedTask = useAppStore(state => state.reassignContinuedTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const scope: ScreenInputScope = 'permanent';
  const screenContext = useAppStore(state => state.screenContexts[scope]);
  const stagedImages = screenContext?.stagedImages ?? [];
  const fileContext = useAppStore(state => state.fileContexts[scope]);
  const stagedFileContextIds = (fileContext?.items ?? []).map(item => item.id);
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const stageFileContextFiles = useAppStore(state => state.stageFileContextFiles);
  const clearFileContextsForScope = useAppStore(state => state.clearFileContextsForScope);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);
  const { text } = draft;
  const setText = (next: string | ((current: string) => string)) => {
    draftGeneration.current += 1;
    setDraft(current => ({ ...current, text: typeof next === 'function' ? next(current.text) : next }));
  };
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [voiceHint, setVoiceHint] = useState('');
  const voiceDrafts = useAppStore(state => state.voiceDrafts);
  const consumeVoiceDraft = useAppStore(state => state.consumeVoiceDraft);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const draftGeneration = useRef(0);
  const home = homeDetail?.home;
  const browserTree = useAppStore(state => state.browserTree);
  const pairingPattern = /目标浏览器尚未连接|浏览器扩展连接已断开|重新发起配对|login_required|anti_bot|dynamic_spa_empty|需要登录|人机验证/;
  const needsBrowserPairing = !browserTree?.browsers.length && (
    pairingPattern.test(error)
    || (homeDetail?.events.some(event => pairingPattern.test(event.text)) ?? false));
  const homeRunId = homeDetail?.runs[0]?.id ?? null;
  const imageDrop = useImagePasteDrop({
    disabled: sending,
    stage: (files, source) => {
      void (async () => {
        const images = files.filter(isImageFile);
        const others = files.filter(file => !isImageFile(file));
        if (images.length) await stageImageFiles(scope, images, source);
        if (others.length) await stageFileContextFiles(scope, others);
      })();
    },
  });
  const destinationModel = home?.participants.find(
    participant => participant.sessionId === home.primarySessionId,
  )?.model ?? agent?.settings.agent;
  const thinking = sending || home?.status === 'running';

  const stream = [
    ...(homeDetail?.messages ?? []).map(message => ({
      at: message.at,
      key: message.id,
      node: (
        <Message
          key={message.id}
          role={message.role === 'user' ? 'user' : message.role === 'assistant' ? 'assistant' : 'system'}
          content={message.text}
        />
      ),
    })),
    ...(homeDetail?.taskRefs ?? []).map(item => ({
      at: item.at,
      key: item.dispatchId,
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
  ].sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));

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
    if ((!content && !stagedImageIds.length && !stagedFileContextIds.length) || sending) return;
    if (!home) {
      setError('专属对话尚未就绪，请稍后再试。');
      return;
    }
    if (content.length > 20000) {
      setError('内容不能超过 20000 字。');
      return;
    }
    const generation = draftGeneration.current;
    const pending = operation.current ?? {
      operationId: crypto.randomUUID(), requestId: crypto.randomUUID(), text: content,
      stagedImageIds, stagedFileContextIds,
      ...(draft.target ? { target: draft.target } : {}),
    };
    operation.current = pending;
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
      clearFileContextsForScope(scope);
      if (draftGeneration.current === generation) {
        setDraft(current => ({ ...current, text: '', target: null, todo: false }));
      }
      if (operation.current === pending) operation.current = null;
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
    <div className="permanent-chat walla-dot-canvas flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="permanent-stream min-h-0 flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto flex min-h-full w-full max-w-[768px] flex-col gap-3.5">
          {stream.length === 0 ? (
            unconfigured ? (
              <div className="mx-auto flex w-full max-w-[420px] flex-1 flex-col items-center justify-center gap-4 py-6 text-center">
                <div className="h-14 w-14">
                  <WallaBuddySvg mood="idle" reduceMotion={companionState?.reduceMotion ?? false} />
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
                  <WallaBuddySvg mood="idle" reduceMotion={companionState?.reduceMotion ?? false} />
                </div>
                <h2 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  {HOME_TITLE}
                </h2>
              </div>
            )
          ) : null}

          {stream.map(item => item.node)}

          {home && <InterventionPanel task={home} />}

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
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent-solid)]" />
              <span>Wick 正在思考…</span>
            </div>
          )}
        </div>
      </div>

      <div className="bg-[var(--bg-app)] px-6 pt-1 pb-3.5">
        <div className="mx-auto w-full max-w-[768px]">
          <PromptInput
            className="permanent-composer"
            onPaste={imageDrop.onPaste}
            onDragOver={imageDrop.onDragOver}
            onDrop={imageDrop.onDrop}
            onSubmit={event => {
              event.preventDefault();
              void send();
            }}
          >
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <ImageContextBar
                scope={scope}
                disabled={sending}
              />
              <FileContextBar
                scope={scope}
                disabled={sending}
              />
            </div>

            <PromptInputTextarea
              ref={textareaRef}
              aria-label="Wick 消息"
              placeholder="告诉 Wick 你想做什么…"
              value={text}
              onChange={event => {
                setText(event.target.value);
                operation.current = null;
              }}
              onKeyDown={event => {
                if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  void send();
                }
              }}
            />

            <PromptInputToolbar className="permanent-actions">
              <div className="flex flex-wrap items-center gap-1">
                <BrowserTargetPicker
                  value={draft.target}
                  disabled={sending || home?.status === 'running'}
                  onChange={target => {
                    operation.current = null;
                    setDraft(current => ({ ...current, target }));
                  }}
                />
              </div>
              <div className="flex min-w-0 items-center gap-2">
                <ComposerCharacterCount length={text.length} limit={20000} />
                <VoiceInputButton
                  target={{ kind: 'home' }}
                  browserTarget={draft.target ?? undefined}
                  stagedImageIds={stagedImages.map(image => image.id)}
                  disabled={sending}
                />
                <ComposerModelPicker taskId={home?.id} model={destinationModel} align="end" />
                <ComposerSendButton
                  variant={unconfigured ? 'secondary' : 'primary'}
                  disabled={sending || home?.status === 'running'
                    || (!text.trim() && !stagedImages.length && !stagedFileContextIds.length)}
                />
              </div>
            </PromptInputToolbar>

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
