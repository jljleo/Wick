import { useEffect, useRef, useState, type JSX } from 'react';
import { Sparkles, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import type { BrowserTarget, SettingsSection } from '../../electron/contract.ts';
import { BrowserContextChip, BrowserContextPicker, ComposerCharacterCount, ComposerModelLabel, ComposerSendButton, PromptInput, PromptInputTextarea, PromptInputToolbar } from '../components/ai-elements/prompt-input.tsx';
import { WallaBuddySvg } from '../companion/WallaBuddySvg.tsx';
import { Button } from '../components/ui/button.tsx';
import { useAppStore } from '../store/app-store.ts';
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
};

export interface WorkbenchViewProps {
  selectedTaskId: string | null;
  onSelectTask: (taskId: string | null) => void;
  onOpenSettings: (section?: SettingsSection) => void;
  todoPanelOpen?: boolean;
  onOpenQuickLook?: (taskId: string) => void;
}

export function WorkbenchView({
  selectedTaskId,
  onSelectTask,
  onOpenSettings,
  todoPanelOpen = true,
  onOpenQuickLook,
}: WorkbenchViewProps): JSX.Element {
  const agent = useAppStore(state => state.agentState);
  const workspace = useAppStore(state => state.workspace);
  const browserTree = useAppStore(state => state.browserTree);
  const companionHandoff = useAppStore(state => state.companionHandoff);
  const consumeCompanionHandoff = useAppStore(state => state.consumeCompanionHandoff);
  const reduceMotion = useAppStore(state => state.companionState?.reduceMotion ?? false);
  const selected = workspace?.tasks.find(task => task.id === selectedTaskId);
  const refresh = useAppStore(state => state.refreshWorkspace);
  const refreshTask = useAppStore(state => state.refreshTask);

  const [drafts, setDrafts] = useState<Record<string, ComposerDraft>>({});
  const submissions = useRef<Record<string, PendingSubmission | undefined>>({});
  const permanentOperationRef = useRef<{ operationId: string; requestId: string; text: string; taskId?: string } | null>(null);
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

  useEffect(() => {
    if (!companionHandoff) return;
    const handoff = consumeCompanionHandoff();
    if (!handoff) return;
    const explicitTaskId = handoff.taskId !== undefined ? handoff.taskId : selectedTaskId;
    if (explicitTaskId) {
      setLocalDraft(null);
      if (explicitTaskId !== selectedTaskId) onSelectTask(explicitTaskId);
      setDrafts(current => ({
        ...current,
        [explicitTaskId]: {
          text: handoff.text,
          ...(handoff.target ? { target: handoff.target } : {}),
        },
      }));
      return;
    }
    if (selectedTaskId !== null) onSelectTask(null);
    if (handoff.target) {
      setLocalDraft({
        operationId: crypto.randomUUID(),
        requestId: crypto.randomUUID(),
        text: handoff.text,
        target: handoff.target,
      });
    } else {
      setLocalDraft(null);
      permanentOperationRef.current = null;
      setPermanentDraft({ text: handoff.text, targetId: null, todo: false });
    }
  }, [companionHandoff, consumeCompanionHandoff, onSelectTask, selectedTaskId]);

  const openDraftComposer = (initialText = '') => {
    setMainError('');
    onSelectTask(null);
    setLocalDraft({
      operationId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      text: initialText,
    });
  };

  useEffect(() => {
    if (localDraft) localInputRef.current?.focus();
  }, [localDraft?.operationId]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && event.key.toLowerCase() === 'n') {
        event.preventDefault();
        openDraftComposer();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleSelectTask = (taskId: string | null) => {
    setLocalDraft(null);
    setMainError('');
    onSelectTask(taskId);
  };

  const submitLocalDraft = async () => {
    if (!localDraft || creating || workspace?.busy) return;
    const text = localDraft.text.trim();
    if (!text) return;
    if (text.length > 20000) {
      setMainError('内容不能超过 20000 字。');
      return;
    }
    if (
      localDraft.target
      && browserTree
      && !browserChoices.some(choice => choice.target.browserId === localDraft.target?.browserId && choice.target.tabId === localDraft.target?.tabId)
    ) {
      setMainError('原附加网页已关闭，请重新选择或移除网页。');
      return;
    }
    setCreating(true);
    setMainError('');
    try {
      let taskId = localDraft.taskId;
      if (!taskId) {
        const task = await getDesktopApi().createTask({ title: text.slice(0, 60), operationId: localDraft.operationId });
        taskId = task.id;
        setLocalDraft(current => (current ? { ...current, taskId } : current));
      }
      await getDesktopApi().sendTaskMessage({
        taskId,
        text,
        requestId: localDraft.requestId,
        ...(localDraft.target ? { target: localDraft.target } : {}),
      });
      setLocalDraft(null);
      await refresh();
      await refreshTask(taskId).catch(() => {});
      onSelectTask(taskId);
    } catch (caught) {
      setMainError(formatUiError(caught).message);
    } finally {
      setCreating(false);
    }
  };

  const browserChoices =
    browserTree?.browsers.flatMap(browser =>
      browser.tabs.map(tab => ({
        target: { browserId: browser.browserId, tabId: tab.tabId },
        label: `${browser.browserName} · ${tab.title || tab.url}`,
        active: tab.active,
      })),
    ) ?? [];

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
                  onSubmit={event => {
                    event.preventDefault();
                    void submitLocalDraft();
                  }}
                >
                  {localDraft.target && (
                    <div className="composer-context mb-2 flex flex-wrap gap-2">
                      <BrowserContextChip
                        label={browserChoices.find(choice => choice.target.browserId === localDraft.target?.browserId && choice.target.tabId === localDraft.target?.tabId)?.label ?? '已选网页'}
                        stale={Boolean(browserTree && !browserChoices.some(choice => choice.target.browserId === localDraft.target?.browserId && choice.target.tabId === localDraft.target?.tabId))}
                        onRemove={() => setLocalDraft(current => (current ? { ...current, target: undefined } : null))}
                      />
                    </div>
                  )}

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
                      onChange={target => setLocalDraft(current => (current ? { ...current, target } : null))}
                    />
                    <div className="flex min-w-0 items-center gap-2">
                      <ComposerCharacterCount length={localDraft.text.length} limit={20000} />
                      <ComposerModelLabel model={agent?.settings.agent.model} />
                      <ComposerSendButton
                        label={creating ? '创建中' : '发送'}
                        variant={unconfigured ? 'secondary' : 'primary'}
                        disabled={creating || workspace?.busy || !localDraft.text.trim()}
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
            onCreateStarter={openDraftComposer}
          />
        )}
      </main>
    </div>
  );
}
