import { useEffect, useRef, useState, type JSX } from 'react';
import { Sparkles, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import type { BrowserTarget, SettingsSection } from '../../electron/contract.ts';
import { BrowserContextChip, BrowserContextPicker, ComposerCharacterCount, ComposerSendButton, PromptInput, PromptInputTextarea, PromptInputToolbar } from '../components/ai-elements/prompt-input.tsx';
import { ComposerModelPicker } from '../components/ComposerModelPicker.tsx';
import { ImageContextBar } from '../components/ImageContextBar.tsx';
import { VoiceInputButton } from '../components/VoiceInputButton.tsx';
import { WallaBuddySvg } from '../companion/WallaBuddySvg.tsx';
import { Button } from '../components/ui/button.tsx';
import { modelSupportsImage, sameStagedImageIds, useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { useBrowserChoices } from '../hooks/use-browser-choices.ts';
import { useImagePasteDrop } from '../hooks/use-image-paste-drop.ts';
import { TaskSidebar } from './TaskSidebar.tsx';
import { TaskDetail } from './TaskDetail.tsx';
import { PermanentChatView, type PermanentDraftState } from './PermanentChatView.tsx';
import type { ComposerDraft, PendingSubmission } from './TaskComposer.tsx';

type LocalDraftTask = {
  operationId: string;
  requestId: string;
  text: string;
  target?: BrowserTarget;
  taskId?: string;
  stagedImageIds?: string[];
};

export interface WorkbenchViewProps {
  selectedTaskId: string | null;
  onSelectTask: (taskId: string | null) => void;
  onOpenSettings: (section?: SettingsSection) => void;
  todoPanelOpen?: boolean;
  onOpenQuickLook?: (taskId: string) => void;
  active?: boolean;
}

export function WorkbenchView({
  selectedTaskId,
  onSelectTask,
  onOpenSettings,
  todoPanelOpen = true,
  onOpenQuickLook,
  active = true,
}: WorkbenchViewProps): JSX.Element {
  const agent = useAppStore(state => state.agentState);
  const workspace = useAppStore(state => state.workspace);
  const browserTree = useAppStore(state => state.browserTree);
  const companionHandoff = useAppStore(state => state.companionHandoff);
  const consumeCompanionHandoff = useAppStore(state => state.consumeCompanionHandoff);
  const adoptStagedImages = useAppStore(state => state.adoptStagedImages);
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);
  const reduceMotion = useAppStore(state => state.companionState?.reduceMotion ?? false);
  const localScope: ScreenInputScope = 'draft';
  const localScreenContext = useAppStore(state => state.screenContexts[localScope]);
  const localImages = localScreenContext?.stagedImages ?? [];
  const localSupportsImage = modelSupportsImage(agent, agent?.settings.agent);
  const selected = workspace?.tasks.find(task => task.id === selectedTaskId);
  const refresh = useAppStore(state => state.refreshWorkspace);
  const refreshTask = useAppStore(state => state.refreshTask);

  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({});
  const submissions = useRef<Record<string, PendingSubmission | undefined>>({});
  const permanentOperationRef = useRef<{ operationId: string; requestId: string; text: string; stagedImageIds: string[]; taskId?: string } | null>(null);
  const [permanentDraft, setPermanentDraft] = useState<PermanentDraftState>({
    text: '',
    targetId: null,
    todo: false,
  });
  const [taskReferenceIds, setTaskReferenceIds] = useState<string[]>([]);
  const [localDraft, setLocalDraft] = useState<LocalDraftTask | null>(null);
  const [creating, setCreating] = useState(false);
  const [mainError, setMainError] = useState('');
  const localInputRef = useRef<HTMLTextAreaElement>(null);

  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  const clearStagedImagesForScope = useAppStore(state => state.clearStagedImagesForScope);

  useEffect(() => {
    if (!companionHandoff) return;
    const handoff = consumeCompanionHandoff();
    if (!handoff) return;
    const explicitTaskId = handoff.taskId !== undefined ? handoff.taskId : selectedTaskId;
    const apply = async (scope: ScreenInputScope, applyDraft: () => void) => {
      // A text-only handoff must never wipe staged images already in this composer.
      const adopted = handoff.stagedImageIds?.length
        ? await adoptStagedImages(scope, handoff.stagedImageIds)
        : true;
      if (adopted) applyDraft();
      if (handoff.handoffId) {
        await getDesktopApi().acknowledgeCompanionHandoff({ handoffId: handoff.handoffId, ok: adopted });
      }
    };
    if (explicitTaskId) {
      setLocalDraft(null);
      if (explicitTaskId !== selectedTaskId) onSelectTask(explicitTaskId);
      void apply(`task:${explicitTaskId}`, () => {
        delete submissions.current[explicitTaskId];
        setDrafts(current => ({
          ...current,
          [explicitTaskId]: {
            text: handoff.text,
            ...(handoff.target ? { target: handoff.target } : {}),
          },
        }));
      }).catch(() => {});
      return;
    }
    if (selectedTaskId !== null) onSelectTask(null);
    setLocalDraft(null);
    void apply('permanent', () => {
      permanentOperationRef.current = null;
      if (handoff.target || handoff.stagedImageIds?.length) {
        setPermanentDraft({
          text: handoff.text,
          targetId: null,
          todo: true,
          ...(handoff.target ? { browserTarget: handoff.target } : {}),
        });
      } else {
        setPermanentDraft({ text: handoff.text, targetId: null, todo: false });
      }
    }).catch(() => {});
  }, [companionHandoff, consumeCompanionHandoff, onSelectTask, selectedTaskId, adoptStagedImages]);

  const openDraftComposer = () => {
    setMainError('');
    onSelectTask(null);
    setLocalDraft({
      operationId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      text: '',
    });
  };

  useEffect(() => {
    if (localDraft) localInputRef.current?.focus();
  }, [localDraft?.operationId]);

  useEffect(() => {
    if (!active) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'n') {
        if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
        event.preventDefault();
        openDraftComposer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, onSelectTask]);

  const releaseLocalDraft = () => {
    const staged = useAppStore.getState().screenContexts[localScope]?.stagedImages ?? [];
    // 离开草稿时把暂存图交还宿主，否则它们会一直占着磁盘与“有草稿”判定。
    clearStagedImagesForScope(localScope, staged.map(image => image.id));
    for (const image of staged) void getDesktopApi().discardStagedImage({ id: image.id }).catch(() => {});
    setLocalDraft(null);
  };

  const handleSelectTask = (taskId: string | null) => {
    releaseLocalDraft();
    setMainError('');
    onSelectTask(taskId);
  };

  const submitLocalDraft = async () => {
    if (!localDraft || creating || workspace?.busy) return;
    const text = localDraft.text.trim();
    const stagedImageIds = localImages.map(image => image.id);
    if (!text && !stagedImageIds.length) return;
    if (stagedImageIds.length && !localSupportsImage) {
      setMainError('当前模型不支持图片输入，请先切换支持视觉的模型。');
      return;
    }
    if (text.length > 20000) {
      setMainError('内容不能超过 20000 字。');
      return;
    }
    if (localDraft.target && browserTree && !browserChoiceState.exists(localDraft.target)) {
      setMainError('原附加网页已关闭，请重新选择或移除网页。');
      return;
    }
    const requestId = !localDraft.stagedImageIds || !sameStagedImageIds(localDraft.stagedImageIds, stagedImageIds)
      ? crypto.randomUUID()
      : localDraft.requestId;
    setLocalDraft(current => (current ? { ...current, requestId, stagedImageIds } : current));
    setCreating(true);
    setMainError('');
    // 对账必须用这次真正发出的身份：createTask 之后 taskId 才存在，换图会轮换 requestId。
    let taskId = localDraft.taskId;
    try {
      if (!taskId) {
        const task = await getDesktopApi().createTask({ title: text.slice(0, 60) || 'WALLA 新任务', operationId: localDraft.operationId });
        taskId = task.id;
        setLocalDraft(current => (current ? { ...current, taskId } : current));
      }
      const sent = await getDesktopApi().sendTaskMessage({
        taskId,
        text,
        requestId,
        ...(localDraft.target ? { target: localDraft.target } : {}),
        ...(stagedImageIds.length ? { stagedImageIds } : {}),
      });
      trackImageSubmission(localScope, { taskId, runId: sent.runId, imageIds: stagedImageIds });
      // 先刷新再清草稿：刷新失败时用户还能看到正文重试。
      await refresh();
      await refreshTask(taskId).catch(() => {});
      setLocalDraft(null);
      onSelectTask(taskId);
    } catch (caught) {
      const failure = formatUiError(caught);
      if ((failure.code === 'INTERNAL_ERROR' || failure.code === null) && taskId) {
        try {
          // 新建任务的详情本地还没有，只能回宿主确认会话 ID；消息基线天然是 0。
          const created = await getDesktopApi().getTask({ taskId });
          const submission = await getDesktopApi().getTaskSubmission({
            taskId,
            sessionId: created.task.primarySessionId,
            requestId,
            kind: 'message',
            text,
            stagedImageIds,
            messageBaseline: 0,
          });
          if (submission === 'applied') {
            await refresh();
            await refreshTask(taskId).catch(() => {});
            setLocalDraft(null);
            onSelectTask(taskId);
            return;
          }
        } catch { /* 对账不可用时保留原文，让用户自行重试。 */ }
      }
      setMainError(failure.message);
    } finally {
      setCreating(false);
    }
  };

  const browserChoiceState = useBrowserChoices(browserTree);
  const browserChoices = browserChoiceState.choices;
  const localDrop = useImagePasteDrop({
    disabled: creating,
    stage: (files, source) => { void stageImageFiles(localScope, files, source); },
  });

  return (
    <div className="workbench flex h-full min-h-0 w-full overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {todoPanelOpen && (
        <TaskSidebar
          selectedTaskId={selectedTaskId}
          permanentActive={!selected && !localDraft}
          draftActive={Boolean(localDraft)}
          onSelectTask={handleSelectTask}
          onCreate={() => openDraftComposer()}
          creating={creating}
        />
      )}
      <main className="workbench-main flex min-h-0 min-w-0 flex-1 flex-col">
        {unconfigured && (
          <div
            role="status"
            className="workbench-onboarding flex items-center justify-between gap-3 border-b border-[var(--accent-solid)]/25 bg-[var(--accent-soft)] px-5 py-2.5 text-[12px] text-[var(--accent-text)]"
          >
            <div className="flex items-center gap-2 font-medium">
              <Sparkles size={15} aria-hidden="true" />
              <span>配置模型后，WALLA 就可以开始工作。</span>
            </div>
            <Button type="button" variant={localDraft || selected ? 'primary' : 'secondary'} size="sm" onClick={() => onOpenSettings('model-usage')}>
              配置模型
            </Button>
          </div>
        )}
        {mainError && (
          <div
            role="alert"
            className="workbench-error flex items-center justify-between gap-3 border-b border-[var(--danger-border)] bg-[var(--danger-soft)] px-5 py-2 text-[12px] text-[var(--status-red)]"
          >
            <span>{mainError}</span>
            <div className="flex shrink-0 items-center gap-1.5">
              {unconfigured && (
                <Button type="button" variant="secondary" size="xs" onClick={() => onOpenSettings('model-usage')}>
                  去配置
                </Button>
              )}
              <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭提示" onClick={() => setMainError('')}>
                <X size={12} aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}
        {selected ? (
          <TaskDetail
            key={selected.id}
            task={selected}
            onSelectTask={handleSelectTask}
            onOpenQuickLook={onOpenQuickLook}
            draft={drafts[selected.id] ?? { text: '' }}
            onDraftChange={draft => setDrafts(current => ({ ...current, [selected.id]: draft }))}
            submissions={submissions}
          />
        ) : localDraft ? (
          <div className="task-detail flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-app)]">
            <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 py-6">
              <div className="w-full max-w-[768px]">
                <div className="mb-4 flex flex-col items-center gap-2 text-center">
                  <div className="h-14 w-14">
                    <WallaBuddySvg mood="idle" reduceMotion={reduceMotion} />
                  </div>
                  <h2 className="m-0 text-[20px] font-semibold tracking-tight">新任务</h2>
                </div>
                <PromptInput
                  onPaste={localDrop.onPaste}
                  onDragOver={localDrop.onDragOver}
                  onDrop={localDrop.onDrop}
                  onSubmit={event => {
                    event.preventDefault();
                    void submitLocalDraft();
                  }}
                >
                  <div className="composer-context mb-2 flex flex-wrap items-center gap-2">
                    <ImageContextBar
                      scope={localScope}
                      disabled={creating}
                      supportsImage={localSupportsImage}
                      onOpenModelSettings={() => onOpenSettings('model-usage')}
                    />
                    {localDraft.target && (
                      <BrowserContextChip
                        label={browserChoiceState.labelFor(localDraft.target)}
                        stale={browserChoiceState.stale(localDraft.target)}
                        onRemove={() => setLocalDraft(current => (current ? { ...current, target: undefined } : null))}
                      />
                    )}
                  </div>

                  <PromptInputTextarea
                    ref={localInputRef}
                    aria-label="任务消息"
                    placeholder="告诉 WALLA 要做什么…"
                    value={localDraft.text}
                    disabled={creating}
                    onChange={event => setLocalDraft(current => (current ? {
                      ...current,
                      text: event.target.value,
                      // 任务已创建后编辑正文需要新的请求身份，避免与首次发送的请求冲突
                      ...(current.taskId ? { requestId: crypto.randomUUID() } : {}),
                    } : null))}
                    onKeyDown={event => {
                      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        void submitLocalDraft();
                      }
                    }}
                  />

                  <PromptInputToolbar className="composer-actions">
                    <BrowserContextPicker
                      choices={browserChoices}
                      value={localDraft.target}
                      disabled={creating}
                      onChange={target => setLocalDraft(current => (current ? {
                      ...current,
                      target,
                      // 换网页等于换请求内容；已建任务时要换 requestId，未建任务时 operationId 也要换。
                      ...(current.taskId
                        ? { requestId: crypto.randomUUID() }
                        : { operationId: crypto.randomUUID(), requestId: crypto.randomUUID() }),
                    } : null))}
                    />
                    <div className="flex min-w-0 items-center gap-2">
                      <ComposerCharacterCount length={localDraft.text.length} limit={20000} />
                      <VoiceInputButton
                        target={{ kind: 'task', taskId: localDraft.taskId ?? '' }}
                        disabled={creating || !localDraft.taskId}
                      />
                      <ComposerModelPicker align="end" />
                      <ComposerSendButton
                        label={creating ? '创建中' : '发送'}
                        variant={unconfigured || (localImages.length > 0 && !localSupportsImage) ? 'secondary' : 'primary'}
                        disabled={creating || workspace?.busy || (!localDraft.text.trim() && !localImages.length)}
                      />
                    </div>
                  </PromptInputToolbar>
                </PromptInput>
              </div>
            </div>
          </div>
        ) : (
          <PermanentChatView
            draft={permanentDraft}
            setDraft={setPermanentDraft}
            operation={permanentOperationRef}
            unconfigured={unconfigured}
            onOpenSettings={onOpenSettings}
            onSelectTask={handleSelectTask}
            taskReferenceIds={taskReferenceIds}
            onTaskCreated={taskId =>
              setTaskReferenceIds(current => (current.includes(taskId) ? current : [...current, taskId]))
            }
          />
        )}
      </main>
    </div>
  );
}
