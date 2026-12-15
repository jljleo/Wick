import { useEffect, useRef, useState, type JSX } from 'react';
import { Sparkles, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import type { BrowserTarget, CompanionHandoff, SettingsSection } from '../../electron/contract.ts';
import { ComposerCharacterCount, ComposerSendButton, PromptInput, PromptInputTextarea, PromptInputToolbar } from '../components/ai-elements/prompt-input.tsx';
import { ComposerModelPicker } from '../components/ComposerModelPicker.tsx';
import { ImageContextBar, isImageFile } from '../components/ImageContextBar.tsx';
import { FileContextBar } from '../components/FileContextBar.tsx';
import { VoiceInputButton } from '../components/VoiceInputButton.tsx';
import { WallaBuddySvg } from '../companion/WallaBuddySvg.tsx';
import { Button } from '../components/ui/button.tsx';
import { sameStagedImageIds, useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { useImagePasteDrop } from '../hooks/use-image-paste-drop.ts';
import { TaskSidebar } from './TaskSidebar.tsx';
import { TaskDetail } from './TaskDetail.tsx';
import { CognitionPanel } from './CognitionPanel.tsx';
import { PermanentChatView, type PermanentDraftState, type PermanentOperationState } from './PermanentChatView.tsx';
import type { ComposerDraft, PendingSubmission } from './TaskComposer.tsx';

type LocalDraftTask = {
  operationId: string;
  requestId: string;
  text: string;
  taskId?: string;
  stagedImageIds?: string[];
  stagedFileContextIds?: string[];
};

type HandoffTarget =
  | { kind: 'permanent' }
  | { kind: 'task'; taskId: string }
  | { kind: 'new_task' };

type PendingHandoff = { handoff: CompanionHandoff; target: HandoffTarget; originScope: ScreenInputScope };

// 待确认条要让用户核对交接的文字与附件，两类都要显示。
function describeHandoff(handoff: CompanionHandoff): string {
  const count = (handoff.stagedImageIds?.length ?? 0) + (handoff.stagedFileContextIds?.length ?? 0);
  return [handoff.text.trim(), handoff.target ? '浏览器标签' : '', count > 0 ? `含 ${count} 个附件` : '']
    .filter(Boolean).join(' · ');
}

function sameBrowserTarget(left: BrowserTarget | null, right: BrowserTarget | null): boolean {
  return left === right
    || (left !== null && right !== null && left.browserId === right.browserId && left.tabId === right.tabId);
}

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
  const companionHandoff = useAppStore(state => state.companionHandoff);
  const consumeCompanionHandoff = useAppStore(state => state.consumeCompanionHandoff);
  const adoptStagedImages = useAppStore(state => state.adoptStagedImages);
  const adoptFileContext = useAppStore(state => state.adoptFileContext);
  const clearFileContextsForScope = useAppStore(state => state.clearFileContextsForScope);
  const stageImageFiles = useAppStore(state => state.stageImageFiles);
  const stageFileContextFiles = useAppStore(state => state.stageFileContextFiles);
  const trackImageSubmission = useAppStore(state => state.trackImageSubmission);
  const reduceMotion = useAppStore(state => state.companionState?.reduceMotion ?? false);
  const localScope: ScreenInputScope = 'draft';
  const localScreenContext = useAppStore(state => state.screenContexts[localScope]);
  const localImages = localScreenContext?.stagedImages ?? [];
  const localFileContext = useAppStore(state => state.fileContexts[localScope]);
  const localFileIds = (localFileContext?.items ?? []).map(item => item.id);
  const selected = workspace?.tasks.find(task => task.id === selectedTaskId);
  const cognitionOpen = useAppStore(state => state.cognitionOpen);
  const openCognition = useAppStore(state => state.openCognition);
  const closeCognition = useAppStore(state => state.closeCognition);
  const refresh = useAppStore(state => state.refreshWorkspace);
  const refreshTask = useAppStore(state => state.refreshTask);
  const setFocusedTask = useAppStore(state => state.setFocusedTask);

  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({});
  const submissions = useRef<Record<string, PendingSubmission | undefined>>({});
  const permanentOperationRef = useRef<PermanentOperationState>(null);
  const [permanentDraft, setPermanentDraft] = useState<PermanentDraftState>({
    text: '',
    target: null,
    todo: false,
  });
  const [localDraft, setLocalDraft] = useState<LocalDraftTask | null>(null);
  const [pendingHandoff, setPendingHandoff] = useState<PendingHandoff | null>(null);
  const pendingHandoffRef = useRef<PendingHandoff | null>(null);
  const handoffGeneration = useRef(0);
  const localDraftRef = useRef<LocalDraftTask | null>(null);
  const [creating, setCreating] = useState(false);
  const [mainError, setMainError] = useState('');
  const localInputRef = useRef<HTMLTextAreaElement>(null);

  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  const clearStagedImagesForScope = useAppStore(state => state.clearStagedImagesForScope);

  useEffect(() => {
    localDraftRef.current = localDraft;
  }, [localDraft]);

  // Per-item read: the workbench only consumes the task it is actually viewing. Merely focusing the
  // window never clears another task's unread delivery, and unmounting releases the claim.
  useEffect(() => {
    const focusedTaskId = active && !cognitionOpen ? selectedTaskId : null;
    void setFocusedTask(focusedTaskId).catch(() => {});
  }, [active, cognitionOpen, selectedTaskId, setFocusedTask]);
  useEffect(() => () => { void setFocusedTask(null).catch(() => {}); }, [setFocusedTask]);

  const discardScopeImages = (scope: ScreenInputScope) => {
    const staged = useAppStore.getState().screenContexts[scope]?.stagedImages ?? [];
    // 暂存图属于当前草稿：离开或另起任务时交还宿主，避免它们被带进下一次发送。
    // 即使当前没有图也要推进代际，拦住还在宿主路上的粘贴图。
    clearStagedImagesForScope(scope, staged.map(image => image.id));
    for (const image of staged) void getDesktopApi().discardStagedImage({ id: image.id }).catch(() => {});
  };

  const discardScopeFiles = (scope: ScreenInputScope) => {
    const staged = useAppStore.getState().fileContexts[scope]?.items ?? [];
    clearFileContextsForScope(scope);
    for (const item of staged) void getDesktopApi().discardFileContext({ id: item.id }).catch(() => {});
  };

  const resolveHandoffTarget = (handoff: CompanionHandoff): HandoffTarget => {
    // A browser tab is foreground Context and always belongs to Home, even if a legacy handoff also names a Task.
    if (handoff.target) return { kind: 'permanent' };
    if (handoff.newTask) return { kind: 'new_task' };
    const taskId = handoff.taskId !== undefined ? handoff.taskId : selectedTaskId;
    return taskId ? { kind: 'task', taskId } : { kind: 'permanent' };
  };

  const handoffScope = (target: HandoffTarget): ScreenInputScope =>
    target.kind === 'permanent' ? 'permanent' : target.kind === 'task' ? `task:${target.taskId}` : localScope;

  const visibleScope: ScreenInputScope = selectedTaskId
    ? `task:${selectedTaskId}`
    : localDraft ? localScope : 'permanent';

  const targetDraftText = (target: HandoffTarget) => {
    if (target.kind === 'permanent') return permanentDraft.text;
    if (target.kind === 'task') return drafts[target.taskId]?.text ?? '';
    return localDraft?.text ?? '';
  };

  const acknowledgeHandoff = async (handoffId: string | undefined, ok: boolean) => {
    if (!handoffId) return;
    await getDesktopApi().acknowledgeCompanionHandoff({ handoffId, ok }).catch(() => {});
  };

  const applyHandoff = async (handoff: CompanionHandoff, target: HandoffTarget, replace: boolean): Promise<boolean | 'stale'> => {
    const generation = ++handoffGeneration.current;
    const incomingIds = handoff.stagedImageIds ?? [];
    const incomingFileIds = handoff.stagedFileContextIds ?? [];
    const scope = handoffScope(target);
    // 用纯文字替换已有草稿时附件也跟着换；有新增附件时由 adopt* 把旧附件一并交还。
    if (replace && !incomingIds.length) discardScopeImages(scope);
    if (replace && !incomingFileIds.length) {
      const existing = useAppStore.getState().fileContexts[scope]?.items ?? [];
      clearFileContextsForScope(scope);
      for (const item of existing) void getDesktopApi().discardFileContext({ id: item.id }).catch(() => {});
    }
    const adopted = incomingIds.length ? await adoptStagedImages(scope, incomingIds) : true;
    const adoptedFiles = incomingFileIds.length
      ? await adoptFileContext(scope, incomingFileIds, undefined, replace)
      : true;
    // 附件装载期间可能又来了更新的交接：旧交接不得再写草稿，也不得回报成功。
    if (generation !== handoffGeneration.current) {
      await acknowledgeHandoff(handoff.handoffId, false);
      return 'stale';
    }
    if (!adopted || !adoptedFiles) {
      await acknowledgeHandoff(handoff.handoffId, false);
      return false;
    }
    // 交接必须落到用户看得见的输入框：认知面板打开时先退回对话/任务视图。
    closeCognition();
    if (target.kind === 'permanent') {
      if (selectedTaskId !== null) onSelectTask(null);
      localDraftRef.current = null;
      setLocalDraft(null);
      permanentOperationRef.current = null;
      setPermanentDraft({
        text: handoff.text,
        target: handoff.target ?? null,
        todo: incomingIds.length > 0 || incomingFileIds.length > 0,
      });
    } else if (target.kind === 'task') {
      localDraftRef.current = null;
      setLocalDraft(null);
      if (target.taskId !== selectedTaskId) onSelectTask(target.taskId);
      delete submissions.current[target.taskId];
      setDrafts(current => ({ ...current, [target.taskId]: { text: handoff.text } }));
    } else {
      if (selectedTaskId !== null) onSelectTask(null);
      // 替换草稿等于换了一份新草稿：不复用上一份已创建的 taskId，避免再次发送落进旧任务。
      const replacing = Boolean(handoff.text || incomingIds.length || incomingFileIds.length);
      const nextDraft = localDraft && !replacing
        ? localDraft
        : { operationId: crypto.randomUUID(), requestId: crypto.randomUUID(), text: handoff.text };
      localDraftRef.current = nextDraft;
      setLocalDraft(nextDraft);
    }
    await acknowledgeHandoff(handoff.handoffId, true);
    return true;
  };

  const resolvePendingHandoff = async (replace: boolean) => {
    const pending = pendingHandoffRef.current;
    if (!pending) return;
    pendingHandoffRef.current = null;
    setPendingHandoff(null);
    setMainError('');
    if (!replace) {
      // 保留现有草稿：明确告知岛内交接未应用，岛内文字仍然保留。
      await acknowledgeHandoff(pending.handoff.handoffId, false);
      return;
    }
    try {
      const applied = await applyHandoff(pending.handoff, pending.target, true);
      if (applied === false) setMainError('交接附件未能载入，当前草稿已保留。');
    } catch (caught) {
      await acknowledgeHandoff(pending.handoff.handoffId, false);
      setMainError(formatUiError(caught).message);
    }
  };

  useEffect(() => {
    if (!companionHandoff) return;
    const handoff = consumeCompanionHandoff();
    if (!handoff) return;
    // 新交接到来时旧的待确认项已经过期，明确拒绝它并让岛内保留自己的草稿。
    const previous = pendingHandoffRef.current;
    if (previous) {
      pendingHandoffRef.current = null;
      setPendingHandoff(null);
      void acknowledgeHandoff(previous.handoff.handoffId, false);
    }
    handoffGeneration.current += 1;
    const target = resolveHandoffTarget(handoff);
    const targetText = targetDraftText(target);
    const incomingImages = handoff.stagedImageIds?.length ?? 0;
    const incomingFiles = handoff.stagedFileContextIds?.length ?? 0;
    const incomingTarget = handoff.target ?? null;
    const targetImages = useAppStore.getState().screenContexts[handoffScope(target)]?.stagedImages.length ?? 0;
    const targetFiles = useAppStore.getState().fileContexts[handoffScope(target)]?.items.length ?? 0;
    const currentTarget = target.kind === 'permanent' ? permanentDraft.target : null;
    // 交接带来的附件或标签会顶掉现有选择；文字相同或目标为空时也要先确认，不能静默覆盖。
    const textConflict = Boolean(
      targetText.trim()
      && handoff.text !== targetText
      && (handoff.text !== '' || incomingImages > 0 || incomingFiles > 0 || incomingTarget),
    );
    const imageConflict = Boolean(incomingImages && targetImages);
    const fileConflict = Boolean(incomingFiles && targetFiles);
    const targetConflict = currentTarget !== null && !sameBrowserTarget(currentTarget, incomingTarget);
    if (textConflict || imageConflict || fileConflict || targetConflict) {
      const pending = { handoff, target, originScope: visibleScope };
      pendingHandoffRef.current = pending;
      setPendingHandoff(pending);
      setMainError('');
      return;
    }
    void applyHandoff(handoff, target, false).catch(caught => {
      setMainError(formatUiError(caught).message);
    });
  }, [companionHandoff, consumeCompanionHandoff, onSelectTask, selectedTaskId, adoptStagedImages, adoptFileContext,
    drafts, permanentDraft, localDraft, clearFileContextsForScope, clearStagedImagesForScope]);

  // 待确认项只对到达时可见的输入框有效：一旦切走，替换会落到用户看不到的草稿上，直接作废。
  useEffect(() => {
    const pending = pendingHandoffRef.current;
    if (!pending || pending.originScope === visibleScope) return;
    pendingHandoffRef.current = null;
    setPendingHandoff(null);
    void acknowledgeHandoff(pending.handoff.handoffId, false);
  }, [visibleScope]);

  const discardDraftImages = () => discardScopeImages(localScope);

  const openDraftComposer = () => {
    setMainError('');
    discardDraftImages();
    discardScopeFiles(localScope);
    closeCognition();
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
    discardDraftImages();
    discardScopeFiles(localScope);
    setLocalDraft(null);
  };

  const handleSelectTask = (taskId: string | null) => {
    setMainError('');
    // 从认知面板返回 Home 时保留尚未发送的新任务草稿。
    if (cognitionOpen && taskId === null && localDraft) {
      closeCognition();
      return;
    }
    releaseLocalDraft();
    closeCognition();
    onSelectTask(taskId);
  };

  const submitLocalDraft = async () => {
    if (!localDraft || creating) return;
    const text = localDraft.text.trim();
    const stagedImageIds = localImages.map(image => image.id);
    const stagedFileContextIds = localFileIds;
    if (!text && !stagedImageIds.length && !stagedFileContextIds.length) return;
    if (text.length > 20000) {
      setMainError('内容不能超过 20000 字。');
      return;
    }
    const sameIdentity = localDraft.stagedImageIds
      && sameStagedImageIds(localDraft.stagedImageIds, stagedImageIds)
      && sameStagedImageIds(localDraft.stagedFileContextIds ?? [], stagedFileContextIds);
    const requestId = sameIdentity ? localDraft.requestId : crypto.randomUUID();
    localDraftRef.current = { ...localDraft, requestId, stagedImageIds, stagedFileContextIds };
    setLocalDraft(current => (current ? { ...current, requestId, stagedImageIds, stagedFileContextIds } : current));
    setCreating(true);
    setMainError('');
    // 对账必须用这次真正发出的身份：createTask 之后 taskId 才存在，换图会轮换 requestId。
    const draftOperationId = localDraft.operationId;
    let taskId = localDraft.taskId;
    try {
      if (!taskId) {
        const task = await getDesktopApi().createTask({ title: text.slice(0, 60) || 'Wick 新任务', operationId: draftOperationId });
        taskId = task.id;
        // 建任务期间草稿可能已被新交接替换：taskId 只能并回同一次草稿操作。
        setLocalDraft(current => (current?.operationId === draftOperationId ? { ...current, taskId } : current));
      }
      const sent = await getDesktopApi().sendTaskMessage({
        taskId,
        text,
        requestId,
        ...(stagedImageIds.length ? { stagedImageIds } : {}),
        ...(stagedFileContextIds.length ? { stagedFileContextIds } : {}),
      });
      trackImageSubmission(localScope, { taskId, runId: sent.runId, imageIds: stagedImageIds });
      clearFileContextsForScope(localScope);
      // 先刷新再清草稿：刷新失败时用户还能看到正文重试。
      await refresh();
      await refreshTask(taskId).catch(() => {});
      // 发送期间草稿可能已被新交接替换：别清掉新草稿，也别把用户从当前页面带走。
      if (localDraftRef.current?.requestId === requestId) {
        localDraftRef.current = null;
        setLocalDraft(null);
        onSelectTask(taskId);
      }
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
            if (localDraftRef.current?.requestId === requestId) {
              localDraftRef.current = null;
              setLocalDraft(null);
              onSelectTask(taskId);
            }
            return;
          }
        } catch { /* 对账不可用时保留原文，让用户自行重试。 */ }
      }
      setMainError(failure.message);
    } finally {
      setCreating(false);
    }
  };

  const localDrop = useImagePasteDrop({
    disabled: creating,
    stage: (files, source) => {
      const images = files.filter(isImageFile);
      const others = files.filter(file => !isImageFile(file));
      if (images.length) void stageImageFiles(localScope, images, source);
      if (others.length) void stageFileContextFiles(localScope, others);
    },
  });

  return (
    <div className="workbench flex h-full min-h-0 w-full overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {todoPanelOpen && (
        <TaskSidebar
          selectedTaskId={selectedTaskId}
          permanentActive={!selected && !localDraft && !cognitionOpen}
          cognitionActive={cognitionOpen}
          draftActive={Boolean(localDraft)}
          onSelectTask={handleSelectTask}
          onSelectCognition={() => { void openCognition(); }}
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
              <span>配置模型后，Wick 就可以开始工作。</span>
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
        {pendingHandoff && (
          <div
            role="region"
            aria-label="伴侣草稿待确认"
            className="workbench-handoff flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-5 py-2.5 text-[12px]"
          >
            <div className="min-w-0 flex-1">
              <p className="m-0 font-medium text-[var(--text-primary)]">岛内送来一份草稿</p>
              <p className="m-0 truncate text-[var(--text-secondary)]">
                {describeHandoff(pendingHandoff.handoff)}
              </p>
              <p className="m-0 text-[var(--text-muted)]">目标草稿已有未发送内容。保留会继续使用现有草稿，替换会覆盖文字并更换附件。</p>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button type="button" variant="secondary" size="xs" onClick={() => void resolvePendingHandoff(true)}>
                替换当前草稿
              </Button>
              <Button type="button" variant="ghost" size="xs" onClick={() => void resolvePendingHandoff(false)}>
                保留当前草稿
              </Button>
            </div>
          </div>
        )}
        {cognitionOpen ? (
          <CognitionPanel onSelectTask={handleSelectTask} />
        ) : selected ? (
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
                  <div className="composer-context mb-2 flex flex-col gap-2">
                    <ImageContextBar
                      scope={localScope}
                      disabled={creating}
                    />
                    <FileContextBar
                      scope={localScope}
                      disabled={creating}
                    />
                  </div>

                  <PromptInputTextarea
                    ref={localInputRef}
                    aria-label="任务消息"
                    placeholder="告诉 Wick 要做什么…"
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
                    <div className="flex flex-wrap items-center gap-1" />
                    <div className="flex min-w-0 items-center gap-2">
                      <ComposerCharacterCount length={localDraft.text.length} limit={20000} />
                      <VoiceInputButton
                        target={{ kind: 'task', taskId: localDraft.taskId ?? '' }}
                        disabled={creating || !localDraft.taskId}
                      />
                      <ComposerModelPicker align="end" />
                      <ComposerSendButton
                        label={creating ? '创建中' : '发送'}
                        variant={unconfigured ? 'secondary' : 'primary'}
                        disabled={creating || (!localDraft.text.trim() && !localImages.length && !localFileIds.length)}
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
          />
        )}
      </main>
    </div>
  );
}
