import { useEffect, useRef, useState, type JSX } from 'react';
import { ArrowLeft, Globe, Send, Sparkles, X } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import type { BrowserTarget, SettingsSection } from '../../electron/contract.ts';
import { PromptInput, PromptInputToolbar } from '../components/ai-elements/prompt-input.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { AppSelect } from '../components/ui/select.tsx';
import { useAppStore } from '../store/app-store.ts';
import { TaskSidebar } from './TaskSidebar.tsx';
import { TaskDetail } from './TaskDetail.tsx';
import { PermanentChatView, type PermanentDraftState } from './PermanentChatView.tsx';
import type { ComposerDraft, PendingSubmission } from './TaskComposer.tsx';

type LocalDraftTask = {
  operationId: string;
  requestId: string;
  title: string;
  text: string;
  target?: BrowserTarget;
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
        title: handoff.text.trim().slice(0, 60) || '新任务',
        text: handoff.text,
        target: handoff.target,
      });
    } else {
      setLocalDraft(null);
      permanentOperationRef.current = null;
      setPermanentDraft(current => ({ ...current, text: handoff.text }));
    }
  }, [companionHandoff, consumeCompanionHandoff, onSelectTask, selectedTaskId]);

  const openDraftComposer = (title = '新任务', initialText = '') => {
    setMainError('');
    onSelectTask(null);
    setLocalDraft({
      operationId: crypto.randomUUID(),
      requestId: crypto.randomUUID(),
      title,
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
    setCreating(true);
    setMainError('');
    try {
      const title = localDraft.title.trim().slice(0, 160) || text.slice(0, 60) || '新任务';
      const task = await getDesktopApi().createTask({ title, operationId: localDraft.operationId });
      await getDesktopApi().sendTaskMessage({
        taskId: task.id,
        text,
        requestId: localDraft.requestId,
        ...(localDraft.target ? { target: localDraft.target } : {}),
      });
      setLocalDraft(null);
      await refresh();
      await refreshTask(task.id).catch(() => {});
      onSelectTask(task.id);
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
      })),
    ) ?? [];

  return (
    <div className="workbench flex h-full min-h-0 w-full overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
      <main className="workbench-main flex min-h-0 min-w-0 flex-1 flex-col">
        {unconfigured && (
          <div
            role="status"
            className="workbench-onboarding flex items-center justify-between gap-3 border-b border-[var(--accent-solid)]/25 bg-[var(--accent-soft)] px-5 py-2.5 text-[12.5px] text-[var(--accent-text)]"
          >
            <div className="flex items-center gap-2 font-medium">
              <Sparkles size={15} aria-hidden="true" />
              <span>配置模型后，WALLA 就可以开始工作。</span>
            </div>
            <Button type="button" variant="primary" size="sm" onClick={() => onOpenSettings('model-usage')}>
              配置模型
            </Button>
          </div>
        )}
        {mainError && (
          <div
            role="alert"
            className="workbench-error flex items-center justify-between gap-3 border-b border-[rgba(240,110,123,0.25)] bg-[rgba(240,110,123,0.1)] px-5 py-2 text-[12.5px] text-[var(--status-red)]"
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
            <div className="border-b border-[var(--border-subtle)] bg-[var(--bg-card)]/45 px-6 pt-3 pb-3.5">
              <div className="mb-2">
                <Button type="button" variant="ghost" size="xs" className="task-return -ml-2" onClick={() => setLocalDraft(null)}>
                  <ArrowLeft size={13} aria-hidden="true" />
                  <span>返回 WALLA</span>
                </Button>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <input
                  aria-label="任务标题"
                  value={localDraft.title}
                  onChange={event => setLocalDraft(current => (current ? { ...current, title: event.target.value } : null))}
                  className="-ml-2 w-[min(100%,520px)] rounded-lg border border-transparent bg-transparent px-2 py-1 text-[18px] font-semibold tracking-tight text-[var(--text-primary)] transition-colors hover:border-[var(--border-strong)] focus:border-[var(--accent-solid)] focus:bg-[var(--bg-app)] focus:outline-none"
                />
                <Badge variant="idle">草稿（发送后创建）</Badge>
              </div>
            </div>

            <div className="task-content flex min-h-0 flex-1 items-center justify-center overflow-y-auto px-6 py-5">
              <p className="workbench-muted m-0 rounded-xl border border-dashed border-[var(--border-subtle)] px-8 py-10 text-center text-[13.5px] text-[var(--text-secondary)]">
                填写下方要求并发送后，WALLA 将正式创建并启动任务。
              </p>
            </div>

            <div className="task-composer border-t border-[var(--border-subtle)] bg-[var(--bg-app)] px-6 py-3.5">
              <div className="mx-auto w-full max-w-[760px]">
                <PromptInput
                  onSubmit={event => {
                    event.preventDefault();
                    void submitLocalDraft();
                  }}
                >
                  <div className="composer-context mb-2 flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                    <span className="inline-flex items-center gap-1.5 text-[var(--text-muted)]">
                      <Globe size={13} aria-hidden="true" />
                      <span>网页标签</span>
                    </span>
                    <AppSelect
                      label="任务网页标签"
                      disabled={creating}
                      value={localDraft.target ? JSON.stringify(localDraft.target) : ''}
                      onChange={value =>
                        setLocalDraft(current =>
                          current
                            ? {
                                ...current,
                                target: browserChoices.find(item => JSON.stringify(item.target) === value)?.target,
                              }
                            : null,
                        )
                      }
                      options={[
                        { value: '', label: '不附加网页' },
                        ...browserChoices.map(item => ({ value: JSON.stringify(item.target), label: item.label })),
                      ]}
                      className="h-7 max-w-[340px] text-[12px]"
                    />
                  </div>

                  <textarea
                    ref={localInputRef}
                    aria-label="任务消息"
                    placeholder="告诉 WALLA 要做什么…"
                    value={localDraft.text}
                    disabled={creating}
                    onChange={event => setLocalDraft(current => (current ? { ...current, text: event.target.value } : null))}
                    onKeyDown={event => {
                      if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        void submitLocalDraft();
                      }
                    }}
                    className="w-full min-h-[72px] resize-none border-0 bg-transparent p-1 text-[13.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none disabled:opacity-50"
                  />

                  <PromptInputToolbar className="composer-actions">
                    <span className="text-[11.5px] text-[var(--text-muted)] tabular-nums">
                      {localDraft.text.length} / 20000
                    </span>
                    <Button
                      type="submit"
                      variant="primary"
                      size="md"
                      className="workbench-primary"
                      disabled={creating || workspace?.busy || !localDraft.text.trim()}
                    >
                      <Send size={13} aria-hidden="true" />
                      <span>{creating ? '创建中' : '发送'}</span>
                    </Button>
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
            onOpenQuickLook={onOpenQuickLook}
            onCreateStarter={(title, text) => openDraftComposer(title, text)}
          />
        )}
      </main>
      {todoPanelOpen && (
        <TaskSidebar
          selectedTaskId={selectedTaskId}
          onSelectTask={handleSelectTask}
          onCreate={() => openDraftComposer()}
          creating={creating}
        />
      )}
    </div>
  );
}
