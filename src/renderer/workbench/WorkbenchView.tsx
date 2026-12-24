import { useEffect, useRef, useState, type JSX } from 'react';
import { Sparkles, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import type { BrowserTarget, CompanionHandoff, SettingsSection } from '../../electron/contract.ts';
import { Button } from '../components/ui/button.tsx';
import { useAppStore, type ScreenInputScope } from '../store/app-store.ts';
import { TaskSidebar } from './TaskSidebar.tsx';
import { TaskDetail } from './TaskDetail.tsx';
import { CognitionPanel } from './CognitionPanel.tsx';
import { PermanentChatView, type PermanentDraftState, type PermanentOperationState } from './PermanentChatView.tsx';
import type { ComposerDraft, PendingSubmission } from './TaskComposer.tsx';

type HandoffTarget =
  | { kind: 'permanent' }
  | { kind: 'task'; taskId: string };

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
  const selected = workspace?.tasks.find(task => task.id === selectedTaskId);
  const cognitionOpen = useAppStore(state => state.cognitionOpen);
  const openCognition = useAppStore(state => state.openCognition);
  const closeCognition = useAppStore(state => state.closeCognition);
  const setFocusedTask = useAppStore(state => state.setFocusedTask);

  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({});
  const submissions = useRef<Record<string, PendingSubmission | undefined>>({});
  const permanentOperationRef = useRef<PermanentOperationState>(null);
  const [permanentDraft, setPermanentDraft] = useState<PermanentDraftState>({
    text: '',
    target: null,
    todo: false,
  });
  const [pendingHandoff, setPendingHandoff] = useState<PendingHandoff | null>(null);
  const pendingHandoffRef = useRef<PendingHandoff | null>(null);
  const handoffGeneration = useRef(0);
  const [mainError, setMainError] = useState('');

  const unconfigured = !agent?.available || !agent.settings.agent.provider || !agent.settings.agent.model;
  const clearStagedImagesForScope = useAppStore(state => state.clearStagedImagesForScope);

  // Per-item read: the workbench only consumes the task it is actually viewing. Merely focusing the
  // window never clears another task's unread delivery, and unmounting releases the claim.
  useEffect(() => {
    const focusedTaskId = active && !cognitionOpen ? selectedTaskId : null;
    void setFocusedTask(focusedTaskId).catch(() => {});
  }, [active, cognitionOpen, selectedTaskId, setFocusedTask]);
  useEffect(() => () => { void setFocusedTask(null).catch(() => {}); }, [setFocusedTask]);

  const discardScopeImages = (scope: ScreenInputScope) => {
    const staged = useAppStore.getState().screenContexts[scope]?.stagedImages ?? [];
    // 即使没有图片也要让仍在路上的粘贴失效。
    clearStagedImagesForScope(scope, staged.map(image => image.id));
    for (const image of staged) void getDesktopApi().discardStagedImage({ id: image.id }).catch(() => {});
  };

  const resolveHandoffTarget = (handoff: CompanionHandoff): HandoffTarget => {
    // A browser tab is foreground Context and always belongs to Home, even if a legacy handoff also names a Task.
    if (handoff.target) return { kind: 'permanent' };
    const taskId = handoff.taskId !== undefined ? handoff.taskId : selectedTaskId;
    return taskId ? { kind: 'task', taskId } : { kind: 'permanent' };
  };

  const handoffScope = (target: HandoffTarget): ScreenInputScope =>
    target.kind === 'permanent' ? 'permanent' : `task:${target.taskId}`;

  const visibleScope: ScreenInputScope = selectedTaskId ? `task:${selectedTaskId}` : 'permanent';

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
      permanentOperationRef.current = null;
      setPermanentDraft({
        text: handoff.text,
        target: handoff.target ?? null,
        todo: incomingIds.length > 0 || incomingFileIds.length > 0,
      });
    } else {
      if (target.taskId !== selectedTaskId) onSelectTask(target.taskId);
      delete submissions.current[target.taskId];
      setDrafts(current => ({ ...current, [target.taskId]: { text: handoff.text } }));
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
    if (handoff.newTask === true) {
      void acknowledgeHandoff(handoff.handoffId, false);
      return;
    }
    // 新交接到来时旧的待确认项已经过期，明确拒绝它并让岛内保留自己的草稿。
    const previous = pendingHandoffRef.current;
    if (previous) {
      pendingHandoffRef.current = null;
      setPendingHandoff(null);
      void acknowledgeHandoff(previous.handoff.handoffId, false);
    }
    handoffGeneration.current += 1;
    const target = resolveHandoffTarget(handoff);
    const targetText = target.kind === 'permanent' ? permanentDraft.text : drafts[target.taskId]?.text ?? '';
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
    drafts, permanentDraft, clearFileContextsForScope, clearStagedImagesForScope]);

  // 待确认项只对到达时可见的输入框有效：一旦切走，替换会落到用户看不到的草稿上，直接作废。
  useEffect(() => {
    const pending = pendingHandoffRef.current;
    if (!pending || pending.originScope === visibleScope) return;
    pendingHandoffRef.current = null;
    setPendingHandoff(null);
    void acknowledgeHandoff(pending.handoff.handoffId, false);
  }, [visibleScope]);

  const handleSelectTask = (taskId: string | null) => {
    setMainError('');
    closeCognition();
    onSelectTask(taskId);
  };

  return (
    <div className="workbench flex h-full min-h-0 w-full overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      {todoPanelOpen && (
        <TaskSidebar
          selectedTaskId={selectedTaskId}
          permanentActive={!selected && !cognitionOpen}
          cognitionActive={cognitionOpen}
          onSelectTask={handleSelectTask}
          onSelectCognition={() => { void openCognition(); }}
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
              <span>先完成模型配置，再连接开发工具，最后授权看屏和语音。</span>
            </div>
            <Button type="button" variant={selected ? 'primary' : 'secondary'} size="sm" onClick={() => onOpenSettings('model-usage')}>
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
