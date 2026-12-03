import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { AtSign, ChevronRight, Globe, Plus, Sparkles, TaskSquare, X } from 'reicon-react';
import type { BrowserTarget, SettingsSection } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, selectWorkTasks, useAppStore } from '../store/app-store.ts';
import { Message } from '../components/ai-elements/message.tsx';
import { BrowserContextChip, BrowserContextPicker, ComposerCharacterCount, ComposerModelLabel, ComposerSendButton, PromptInput, PromptInputTextarea, PromptInputToolbar } from '../components/ai-elements/prompt-input.tsx';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import { WallaBuddySvg } from '../companion/WallaBuddySvg.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import type { TaskSummary } from '../../storage/workspace-contract.ts';

const STARTERS = [
  {
    title: '整理信息',
    description: '把笔记或会议纪要整理成摘要与行动项',
    text: '请帮我整理以下信息：',
    Icon: Sparkles,
    iconClass: 'bg-[var(--accent-soft)] text-[var(--accent-text)]',
  },
  {
    title: '调研网页',
    description: '比较多个网页中的方案、价格与结论',
    text: '请帮我调研：',
    Icon: Globe,
    iconClass: 'bg-[rgba(60,197,135,0.14)] text-[var(--status-green)]',
  },
  {
    title: '梳理计划',
    description: '把目标拆成步骤、优先级与检查清单',
    text: '请帮我梳理计划：',
    Icon: TaskSquare,
    iconClass: 'bg-[var(--bg-card)] text-[var(--text-secondary)]',
  },
];

export type PermanentDraftState = {
  text: string;
  targetId: string | null;
  todo: boolean;
  browserTarget?: BrowserTarget;
};

export type PermanentOperationState = {
  operationId: string;
  requestId: string;
  text: string;
  taskId?: string;
} | null;

function findMentionMatch(value: string, cursor: number): { position: number; query: string } | null {
  if (cursor <= 0) return null;
  const before = value.slice(0, cursor);
  const atIndex = before.lastIndexOf('@');
  if (atIndex < 0) return null;
  const prevChar = atIndex > 0 ? before[atIndex - 1] : '';
  if (prevChar && /[A-Za-z0-9._+-]/.test(prevChar)) return null;
  const query = before.slice(atIndex + 1);
  if (/\s/.test(query) || query.length > 40) return null;
  return { position: atIndex, query };
}

function stripMentionText(text: string, span: { position: number; end: number } | null): string {
  return span !== null && text[span.position] === '@'
    ? text.slice(0, span.position) + text.slice(span.end)
    : text;
}

function TaskReference({ task, onSelectTask }: { task: TaskSummary; onSelectTask: (id: string | null) => void }) {
  const status = getTaskStatusMeta(task);
  return (
    <button
      type="button"
      aria-label={`打开任务 ${task.title}`}
      onClick={() => onSelectTask(task.id)}
      className="task-reference flex w-full min-w-0 items-center justify-between gap-3 rounded-xl bg-[var(--bg-card)]/75 px-3 py-2 text-left transition-colors hover:bg-[var(--bg-card)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
    >
      <span className="flex min-w-0 items-center gap-2">
        <TaskSquare size={14} className="shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
        <span className="truncate text-[14px] font-medium text-[var(--text-primary)]">{task.title}</span>
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <Badge variant={status.variant}>{status.label}</Badge>
        <ChevronRight size={13} className="text-[var(--text-muted)]" aria-hidden="true" />
      </span>
    </button>
  );
}

export function PermanentChatView({
  draft,
  setDraft,
  operation,
  unconfigured,
  onOpenSettings,
  onSelectTask,
  taskReferenceIds,
  onTaskCreated,
  onCreateStarter,
}: {
  draft: PermanentDraftState;
  setDraft: Dispatch<SetStateAction<PermanentDraftState>>;
  operation: RefObject<PermanentOperationState>;
  unconfigured: boolean;
  onOpenSettings: (section?: SettingsSection) => void;
  onSelectTask: (id: string | null) => void;
  taskReferenceIds: string[];
  onTaskCreated: (taskId: string) => void;
  onCreateStarter: (text: string) => void;
}) {
  const workspace = useAppStore(state => state.workspace);
  const agent = useAppStore(state => state.agentState);
  const browserTree = useAppStore(state => state.browserTree);
  const companionState = useAppStore(state => state.companionState);
  const homeTaskId = companionState?.homeTaskId ?? null;
  const details = useAppStore(state => state.taskDetails);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const { text, targetId, todo, browserTarget } = draft;
  const setText = (next: string | ((current: string) => string)) =>
    setDraft(current => ({ ...current, text: typeof next === 'function' ? next(current.text) : next }));
  const setTargetId = (nextId: string | null) => setDraft(current => ({ ...current, targetId: nextId }));
  const setTodo = (next: boolean | ((current: boolean) => boolean)) =>
    setDraft(current => ({ ...current, todo: typeof next === 'function' ? next(current.todo) : next }));
  const setBrowserTarget = (next?: BrowserTarget) => {
    setDraft(current => ({ ...current, browserTarget: next }));
    operation.current = null;
  };

  const [pickerOpen, setPickerOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const mentionSpan = useRef<{ position: number; end: number } | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  const tasks = workspace?.tasks ?? [];
  const workTasks = selectWorkTasks(tasks, homeTaskId).filter(task => !task.archivedAt);
  const filteredTasks = mentionQuery
    ? workTasks.filter(task => task.title.toLocaleLowerCase().includes(mentionQuery.toLocaleLowerCase()))
    : workTasks;
  const safeIndex = filteredTasks.length ? Math.min(index, filteredTasks.length - 1) : 0;
  const target = workTasks.find(task => task.id === targetId);
  const home = tasks.find(task => task.id === homeTaskId && !task.archivedAt);
  const taskReferences = taskReferenceIds.flatMap(id => {
    const task = tasks.find(item => item.id === id);
    return task ? [task] : [];
  });
  const ids = [home?.id, ...workTasks.map(task => task.id)].filter((id): id is string => Boolean(id));
  const fingerprint = ids.join(',');
  const browserChoices = browserTree?.browsers.flatMap(browser =>
    browser.tabs.map(tab => ({
      target: { browserId: browser.browserId, tabId: tab.tabId },
      label: `${browser.browserName} · ${tab.title || tab.url}`,
      active: tab.active,
    })),
  ) ?? [];
  const browserTargetExists = browserChoices.some(choice =>
    choice.target.browserId === browserTarget?.browserId && choice.target.tabId === browserTarget.tabId,
  );
  const staleBrowserTarget = Boolean(browserTarget && browserTree && !browserTargetExists);
  const activeBrowserChoices = browserChoices.filter(choice => choice.active);

  const stream = [
    ...(home
      ? (details[home.id]?.messages ?? []).map(message => ({
          at: message.at,
          key: message.id,
          node: (
            <Message
              key={message.id}
              role={message.role === 'user' ? 'user' : message.role === 'assistant' ? 'assistant' : 'system'}
              content={message.text}
            />
          ),
        }))
      : []),
    ...taskReferences.map(task => ({
      at: task.createdAt,
      key: task.id,
      node: <TaskReference key={task.id} task={task} onSelectTask={onSelectTask} />,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at) || a.key.localeCompare(b.key));

  useEffect(() => {
    for (const id of ids) {
      if (!details[id]) void refreshTask(id).catch(() => {});
    }
  }, [fingerprint, refreshTask]);

  const choose = (id: string) => {
    const span = mentionSpan.current;
    setDraft(current => ({
      ...current,
      targetId: id,
      todo: false,
      text: stripMentionText(current.text, span),
    }));
    mentionSpan.current = null;
    setMentionQuery('');
    setPickerOpen(false);
    setIndex(0);
    operation.current = null;
  };

  const send = async () => {
    const isTodo = todo || text.startsWith('/task ');
    const content = (text.startsWith('/task ') ? text.slice(6) : text).trim();
    if (!content || sending || workspace?.busy) return;
    if (staleBrowserTarget) {
      setError('原附加网页已关闭，请重新选择或移除网页。');
      return;
    }
    if (targetId && !target) {
      setError('所选任务已不可用，请重新选择。');
      return;
    }
    if (targetId && text.startsWith('/task ')) {
      setError('已指定任务，请移除 /task 命令或取消指定任务。');
      return;
    }
    const existing = target ?? (!isTodo ? home : undefined);
    const limit = existing?.status === 'paused' ? 4000 : 20000;
    if (content.length > limit) {
      setError(`内容不能超过 ${limit} 字。`);
      return;
    }
    if (
      existing &&
      (existing.archivedAt || existing.status === 'running' || existing.pending.length || needsBrowserOutcomeReview(existing))
    ) {
      setError('请先处理任务当前状态。');
      return;
    }
    const pending = operation.current ?? { operationId: crypto.randomUUID(), requestId: crypto.randomUUID(), text: content };
    operation.current = pending;
    setSending(true);
    setError('');
    try {
      let destination = existing;
      if (!destination) {
        if (pending.taskId) {
          destination = (await getDesktopApi().getTask({ taskId: pending.taskId })).task;
        } else {
          destination = await getDesktopApi().createTask({
            title: isTodo ? content.slice(0, 160) : 'WALLA 常驻对话',
            operationId: pending.operationId,
          });
          pending.taskId = destination.id;
        }
        if (isTodo) onTaskCreated(destination.id);
        if (!isTodo) await getDesktopApi().setAppPreferences({ homeTaskId: destination.id });
      }
      const input = {
        taskId: destination.id,
        text: pending.text,
        requestId: pending.requestId,
        ...(browserTarget ? { target: browserTarget } : {}),
      };
      if (destination.status === 'paused') await getDesktopApi().interveneTask(input);
      else await getDesktopApi().sendTaskMessage(input);
      setText('');
      setTargetId(null);
      setTodo(false);
      setBrowserTarget(undefined);
      operation.current = null;
      await refreshWorkspace();
      await refreshTask(destination.id);
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setSending(false);
    }
  };

  const activeDestination = target ?? (!todo && !text.startsWith('/task ') ? home : undefined);
  const activeLimit = activeDestination?.status === 'paused' ? 4000 : 20000;
  const targetBlocked = Boolean(target && (target.archivedAt || target.status === 'running' || target.pending.length || needsBrowserOutcomeReview(target)));
  const showSuggestion = Boolean(
    !companionState?.suggestionDismissed
      && !todo
      && !targetId
      && home
      && (details[home.id]?.messages.length ?? 0) > 0,
  );
  const thinking = sending || home?.status === 'running';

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
                新对话
              </h2>
              <BrowserContextPicker
                choices={activeBrowserChoices}
                value={browserTarget}
                disabled={!activeBrowserChoices.length}
                triggerLabel="附加当前浏览器标签页"
                onChange={target => {
                  setBrowserTarget(target);
                  textareaRef.current?.focus();
                }}
              />
              <div className="workbench-starters mt-7 grid w-full max-w-[600px] grid-cols-1 gap-2.5 sm:grid-cols-3">
                {STARTERS.map(({ title, description, text: starterText, Icon, iconClass }) => (
                  <button
                    type="button"
                    key={title}
                    onClick={() => onCreateStarter(starterText)}
                    className="group flex flex-col items-start gap-2 rounded-xl bg-[var(--bg-elevated)]/65 p-3.5 text-left transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
                  >
                    <span className={`inline-flex h-7 w-7 items-center justify-center rounded-lg ${iconClass}`}>
                      <Icon size={14} aria-hidden="true" />
                    </span>
                    <span className="text-[14px] font-medium text-[var(--text-primary)]">{title}</span>
                    <span className="text-[12px] leading-relaxed text-[var(--text-secondary)]">{description}</span>
                  </button>
                ))}
              </div>
            </div>
            )
          ) : null}

          {stream.map(item => item.node)}

          {thinking && (
            <div role="status" className="flex items-center gap-2 px-1 text-[12px] text-[var(--text-secondary)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent-solid)]" />
              <span>WALLA 正在思考…</span>
            </div>
          )}

          {showSuggestion && (
            <div className="permanent-suggestion flex items-center justify-between gap-3 rounded-lg bg-[var(--accent-soft)]/45 px-3.5 py-2 text-[12px]">
              <div className="flex items-center gap-2 text-[var(--text-primary)]">
                <Sparkles size={14} className="shrink-0 text-[var(--accent-text)]" aria-hidden="true" />
                <span>有需要持续跟进的事情？</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => {
                    setTodo(true);
                    setTargetId(null);
                    void getDesktopApi().setAppPreferences({ suggestionDismissed: true }).catch(() => {});
                  }}
                >
                  转为任务执行
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="关闭建议"
                  className="h-6 w-6"
                  onClick={() => void getDesktopApi().setAppPreferences({ suggestionDismissed: true }).catch(() => {})}
                >
                  <X size={13} aria-hidden="true" />
                </Button>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="bg-[var(--bg-app)] px-6 pt-1 pb-3.5">
        <div className="mx-auto w-full max-w-[768px]">
          <PromptInput
            className="permanent-composer"
          onSubmit={event => {
            event.preventDefault();
            void send();
          }}
        >
          {(target || todo || browserTarget) && (
            <div className="mb-2 flex flex-wrap items-center gap-2">
              {target && (
                <span className="mention-chip inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--accent-soft)] py-0.5 pl-2.5 pr-1 text-[12px] font-medium text-[var(--accent-text)]">
                  <span className="min-w-0 truncate">@{target.title}</span>
                  <Button type="button" variant="ghost" size="icon-sm" className="h-6 w-6" aria-label="取消指定任务" onClick={() => { setTargetId(null); operation.current = null; }}>
                    <X size={11} aria-hidden="true" />
                  </Button>
                </span>
              )}
              {todo && (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-[var(--accent-soft)] py-0.5 pl-2.5 pr-1 text-[12px] font-medium text-[var(--accent-text)]">
                  独立任务
                  <Button type="button" variant="ghost" size="icon-sm" className="h-6 w-6" aria-label="取消独立任务" onClick={() => { setTodo(false); operation.current = null; }}>
                    <X size={11} aria-hidden="true" />
                  </Button>
                </span>
              )}
              {browserTarget && (
                <BrowserContextChip
                  label={browserChoices.find(choice => choice.target.browserId === browserTarget.browserId && choice.target.tabId === browserTarget.tabId)?.label ?? '已选网页'}
                  stale={staleBrowserTarget}
                  onRemove={() => setBrowserTarget(undefined)}
                />
              )}
            </div>
          )}

          <PromptInputTextarea
            ref={textareaRef}
            aria-label="WALLA 消息"
            placeholder="告诉 WALLA 你想做什么…"
            value={text}
            onChange={event => {
              const value = event.target.value;
              const cursor = event.target.selectionStart;
              setText(value);
              operation.current = null;
              const composing = (event.nativeEvent as InputEvent).isComposing;
              if (!composing) {
                const match = findMentionMatch(value, cursor);
                if (match) {
                  mentionSpan.current = { position: match.position, end: cursor };
                  setMentionQuery(match.query);
                  setIndex(0);
                  setPickerOpen(true);
                } else {
                  mentionSpan.current = null;
                  setMentionQuery('');
                  setPickerOpen(false);
                }
              }
            }}
            onBlur={() => {
              // Close mention popover after blur unless focus moved into popover content
              setTimeout(() => {
                if (document.activeElement !== textareaRef.current && !document.activeElement?.closest('.mention-picker')) {
                  setPickerOpen(false);
                }
              }, 120);
            }}
            onKeyDown={event => {
              if (pickerOpen && event.key === 'ArrowDown') {
                event.preventDefault();
                setIndex(value => Math.min(value + 1, Math.max(0, filteredTasks.length - 1)));
              } else if (pickerOpen && event.key === 'ArrowUp') {
                event.preventDefault();
                setIndex(value => Math.max(0, value - 1));
              } else if (pickerOpen && event.key === 'Escape') {
                event.preventDefault();
                setPickerOpen(false);
              } else if (pickerOpen && event.key === 'Enter' && !event.nativeEvent.isComposing && filteredTasks[safeIndex]) {
                event.preventDefault();
                choose(filteredTasks[safeIndex].id);
              } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
          />

          <PromptInputToolbar className="permanent-actions">
            <div className="flex flex-wrap items-center gap-1">
              <BrowserContextPicker
                choices={browserChoices}
                value={browserTarget}
                disabled={sending}
                onChange={setBrowserTarget}
              />
              <Popover.Root open={pickerOpen} onOpenChange={open => {
                setPickerOpen(open);
                if (!open) setMentionQuery('');
              }}>
                <Popover.Trigger asChild>
                  <Button
                    type="button"
                    variant={todo || target ? 'secondary' : 'ghost'}
                    size="icon-sm"
                    aria-label="选择任务目的地"
                    title="选择任务目的地"
                    onClick={() => {
                      setMentionQuery('');
                    }}
                  >
                    <AtSign size={14} aria-hidden="true" />
                  </Button>
                </Popover.Trigger>
                <Popover.Portal>
                  <Popover.Content
                    side="top"
                    align="start"
                    sideOffset={8}
                    className="mention-picker z-50 min-w-[220px] max-w-[320px] rounded-xl border border-[var(--border-strong)] bg-[var(--bg-card)] p-1.5 text-[var(--text-primary)] shadow-[var(--shadow-popover)]"
                    onOpenAutoFocus={event => event.preventDefault()}
                  >
                    <button
                      type="button"
                      className="mb-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[12px] font-medium text-[var(--accent-text)] hover:bg-[var(--bg-hover)]"
                      onClick={() => {
                        const span = mentionSpan.current;
                        setDraft(current => ({ ...current, text: stripMentionText(current.text, span) }));
                        mentionSpan.current = null;
                        setMentionQuery('');
                        setTodo(true);
                        setTargetId(null);
                        setPickerOpen(false);
                        operation.current = null;
                      }}
                    >
                      <Plus size={13} aria-hidden="true" />
                      <span>新建独立任务</span>
                    </button>
                    <div role="listbox" aria-label="选择任务" className="grid max-h-[220px] gap-0.5 overflow-y-auto">
                      {filteredTasks.map((task, i) => (
                        <button
                          role="option"
                          aria-selected={i === safeIndex}
                          type="button"
                          key={task.id}
                          onClick={() => choose(task.id)}
                          className={cn(
                            'flex w-full items-center justify-between truncate rounded-lg border-0 px-2.5 py-2 text-left text-[12px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]',
                            i === safeIndex && 'bg-[var(--bg-hover)] font-medium',
                          )}
                        >
                          <span className="truncate">{task.title}</span>
                        </button>
                      ))}
                      {!filteredTasks.length && (
                        <p className="m-0 px-2.5 py-2 text-[12px] text-[var(--text-muted)]">
                          {mentionQuery ? '没有匹配的任务' : '暂无任务'}
                        </p>
                      )}
                    </div>
                  </Popover.Content>
                </Popover.Portal>
              </Popover.Root>
            </div>

            <div className="flex min-w-0 items-center gap-2">
              <ComposerCharacterCount length={text.length} limit={activeLimit} />
              <ComposerModelLabel model={agent?.settings.agent.model} />
              <ComposerSendButton
                variant={unconfigured || targetBlocked ? 'secondary' : 'primary'}
                disabled={sending || workspace?.busy || !text.trim()}
              />
            </div>
          </PromptInputToolbar>

          {error && (
            <p role="alert" className="workbench-error mt-2 mb-0 text-[12px] text-[var(--status-red)]">
              {error}
            </p>
          )}
        </PromptInput>
        </div>
      </div>
    </div>
  );
}
