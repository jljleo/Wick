import { useEffect, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from 'react';
import * as Popover from '@radix-ui/react-popover';
import { AtSign, Box, Globe, Plus, Send, Sparkles, TaskSquare, X } from 'reicon-react';
import type { SettingsSection } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, selectWorkTasks, useAppStore } from '../store/app-store.ts';
import { Message } from '../components/ai-elements/message.tsx';
import { PromptInput, PromptInputToolbar } from '../components/ai-elements/prompt-input.tsx';
import { TaskCard } from '../components/ai-elements/task-card.tsx';
import { Button } from '../components/ui/button.tsx';
import type { TaskDetail, TaskSummary } from '../../storage/workspace-contract.ts';

export type PermanentDraftState = {
  text: string;
  targetId: string | null;
  todo: boolean;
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

function WorkTaskCard({
  task,
  detail,
  onSelectTask,
  onOpenQuickLook,
}: {
  task: TaskSummary;
  detail?: TaskDetail;
  onSelectTask: (id: string | null) => void;
  onOpenQuickLook?: (id: string) => void;
}) {
  const [thumbnail, setThumbnail] = useState<string | null>(null);
  const screenshot = detail?.events.findLast(event => event.browser?.screenshots.length);
  const path = screenshot?.browser?.screenshots.at(-1);

  useEffect(() => {
    let active = true;
    setThumbnail(null);
    if (screenshot && path) {
      void getDesktopApi()
        .getTaskScreenshot({ taskId: task.id, sessionId: screenshot.agentId, eventId: screenshot.id, path })
        .then(image => {
          if (active) setThumbnail(image);
        })
        .catch(() => {});
    }
    return () => {
      active = false;
    };
  }, [task.id, screenshot?.id, path]);

  return (
    <TaskCard
      task={task}
      detail={detail}
      thumbnail={thumbnail}
      onSelectTask={onSelectTask}
      onOpenQuickLook={onOpenQuickLook}
    />
  );
}

export function PermanentChatView({
  draft,
  setDraft,
  operation,
  unconfigured,
  onOpenSettings,
  onSelectTask,
  onOpenQuickLook,
  onCreateStarter,
}: {
  draft: PermanentDraftState;
  setDraft: Dispatch<SetStateAction<PermanentDraftState>>;
  operation: RefObject<PermanentOperationState>;
  unconfigured: boolean;
  onOpenSettings: (section?: SettingsSection) => void;
  onSelectTask: (id: string | null) => void;
  onOpenQuickLook?: (id: string) => void;
  onCreateStarter: (title: string, text: string) => void;
}) {
  const workspace = useAppStore(state => state.workspace);
  const companionState = useAppStore(state => state.companionState);
  const homeTaskId = companionState?.homeTaskId ?? null;
  const details = useAppStore(state => state.taskDetails);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const { text, targetId, todo } = draft;
  const setText = (next: string | ((current: string) => string)) =>
    setDraft(current => ({ ...current, text: typeof next === 'function' ? next(current.text) : next }));
  const setTargetId = (nextId: string | null) => setDraft(current => ({ ...current, targetId: nextId }));
  const setTodo = (next: boolean | ((current: boolean) => boolean)) =>
    setDraft(current => ({ ...current, todo: typeof next === 'function' ? next(current.todo) : next }));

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
  const ids = [home?.id, ...workTasks.map(task => task.id)].filter((id): id is string => Boolean(id));
  const fingerprint = ids.join(',');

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
    ...workTasks.map(task => ({
      at: details[task.id]?.messages[0]?.at ?? task.createdAt,
      key: task.id,
      node: (
        <WorkTaskCard
          key={task.id}
          task={task}
          detail={details[task.id]}
          onSelectTask={onSelectTask}
          onOpenQuickLook={onOpenQuickLook}
        />
      ),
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
      text:
        span !== null && current.text[span.position] === '@'
          ? current.text.slice(0, span.position) + current.text.slice(span.end)
          : current.text,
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
    if (targetId && !target) {
      setError('所选任务已不可用，请重新选择。');
      return;
    }
    if (targetId && text.startsWith('/task ')) {
      setError('已指定任务，请移除 /task 命令或取消指定任务。');
      return;
    }
    const existing = target ?? (!isTodo ? home : undefined);
    if (existing?.status === 'paused' && content.length > 4000) {
      setError('介入内容不能超过 4000 字。');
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
        if (!isTodo) await getDesktopApi().setAppPreferences({ homeTaskId: destination.id });
      }
      const input = { taskId: destination.id, text: pending.text, requestId: pending.requestId };
      if (destination.status === 'paused') await getDesktopApi().interveneTask(input);
      else await getDesktopApi().sendTaskMessage(input);
      setText('');
      setTargetId(null);
      setTodo(false);
      operation.current = null;
      await refreshWorkspace();
      await refreshTask(destination.id);
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setSending(false);
    }
  };

  const activeLimit = target?.status === 'paused' ? 4000 : 20000;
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
        <div className="mx-auto flex w-full max-w-[740px] flex-col gap-3.5">
          {stream.length === 0 ? (
            unconfigured ? (
              <div className="mx-auto mt-10 flex w-full max-w-[460px] flex-col items-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-6 py-8 text-center shadow-[var(--shadow-card)]">
                <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--accent-solid)]/30 bg-[var(--accent-soft)] text-[var(--accent-text)]">
                  <Sparkles size={22} aria-hidden="true" />
                </div>
                <h1 className="m-0 text-[22px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                  点亮 WALLA
                </h1>
                <p className="mt-2 mb-5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  先连接一个 AI 模型，即可直接对话、拆解工作台任务或协同处理浏览器网页。
                </p>
                <Button type="button" variant="primary" size="md" onClick={() => onOpenSettings('model-usage')}>
                  前往配置模型
                </Button>
              </div>
            ) : (
            <div className="flex flex-col items-center pt-10 pb-4 text-center">
              <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--accent-solid)]/30 bg-[var(--accent-soft)] text-[var(--accent-text)] shadow-xs">
                <Box size={22} aria-hidden="true" />
              </div>
              <h1 className="m-0 text-[24px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
                有什么可以帮你？
              </h1>
              <p className="mt-2 max-w-md text-[13.5px] text-[var(--text-secondary)]">
                直接和 WALLA 对话，或用 @ 指定已有任务继续跟进。
              </p>
              {!tasks.length && (
                <div className="workbench-starters mt-7 grid w-full max-w-[600px] grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <button
                    type="button"
                    onClick={() => onCreateStarter('整理信息', '请帮我整理以下信息：')}
                    className="group flex flex-col items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 text-left shadow-2xs transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
                  >
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
                      <Sparkles size={14} aria-hidden="true" />
                    </span>
                    <span className="text-[13px] font-medium text-[var(--text-primary)]">整理信息</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onCreateStarter('调研网页', '请帮我调研：')}
                    className="group flex flex-col items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 text-left shadow-2xs transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
                  >
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[rgba(60,197,135,0.14)] text-[var(--status-green)]">
                      <Globe size={14} aria-hidden="true" />
                    </span>
                    <span className="text-[13px] font-medium text-[var(--text-primary)]">调研网页</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onCreateStarter('梳理计划', '请帮我梳理计划：')}
                    className="group flex flex-col items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] p-3.5 text-left shadow-2xs transition-all hover:border-[var(--border-strong)] hover:bg-[var(--bg-elevated)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60"
                  >
                    <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[var(--bg-elevated)] text-[var(--text-secondary)]">
                      <TaskSquare size={14} aria-hidden="true" />
                    </span>
                    <span className="text-[13px] font-medium text-[var(--text-primary)]">梳理计划</span>
                  </button>
                </div>
              )}
            </div>
            )
          ) : (
            <h1 className="m-0 text-[18px] font-semibold tracking-[-0.02em] text-[var(--text-primary)]">
              有什么可以帮你？
            </h1>
          )}

          {stream.map(item => item.node)}

          {thinking && (
            <div role="status" className="flex items-center gap-2 px-1 text-[12.5px] text-[var(--text-secondary)]">
              <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent-solid)]" />
              <span>WALLA 正在思考…</span>
            </div>
          )}

          {showSuggestion && (
            <div className="permanent-suggestion flex items-center justify-between gap-3 rounded-xl border border-[var(--accent-solid)]/25 bg-[var(--accent-soft)]/50 px-4 py-2.5 text-[12.5px]">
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

      <div className="border-t border-[var(--border-subtle)] bg-[var(--bg-app)] px-6 py-3.5">
        <div className="mx-auto w-full max-w-[740px]">
          <PromptInput
            className="permanent-composer"
          onSubmit={event => {
            event.preventDefault();
            void send();
          }}
        >
          {target && (
            <div className="mb-2 flex items-center">
              <button
                type="button"
                className="mention-chip inline-flex items-center gap-1.5 rounded-full border border-[var(--accent-solid)]/30 bg-[var(--accent-soft)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--accent-text)] hover:opacity-85"
                onClick={() => setTargetId(null)}
              >
                <span>@{target.title}</span>
                <X size={11} aria-hidden="true" />
              </button>
            </div>
          )}

          <textarea
            ref={textareaRef}
            aria-label="WALLA 消息"
            placeholder="告诉 WALLA 你想做什么…（输入 @ 指定任务，/task 创建新任务）"
            value={text}
            rows={2}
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
              } else if (pickerOpen && event.key === 'Enter' && filteredTasks[safeIndex]) {
                event.preventDefault();
                choose(filteredTasks[safeIndex].id);
              } else if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                void send();
              }
            }}
            className="w-full min-h-[64px] resize-none border-0 bg-transparent p-1 text-[13.5px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />

          <PromptInputToolbar className="permanent-actions">
            <div className="flex flex-wrap items-center gap-1.5">
              <Popover.Root open={pickerOpen} onOpenChange={open => {
                setPickerOpen(open);
                if (!open) setMentionQuery('');
              }}>
                <Popover.Trigger asChild>
                  <Button
                    type="button"
                    variant="subtle"
                    size="sm"
                    aria-label="@ 指定任务"
                    onClick={() => {
                      mentionSpan.current = text.endsWith('@') ? { position: text.length - 1, end: text.length } : null;
                      setMentionQuery('');
                    }}
                  >
                    <AtSign size={13} aria-hidden="true" />
                    <span>指定任务</span>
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
                    <div role="listbox" aria-label="选择任务" className="grid max-h-[220px] gap-0.5 overflow-y-auto">
                      {filteredTasks.map((task, i) => (
                        <button
                          role="option"
                          aria-selected={i === safeIndex}
                          type="button"
                          key={task.id}
                          onClick={() => choose(task.id)}
                          className={cn(
                            'flex w-full items-center justify-between truncate rounded-lg border-0 px-2.5 py-2 text-left text-[12.5px] text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-hover)]',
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

              <Button
                type="button"
                variant={todo ? 'secondary' : 'subtle'}
                size="sm"
                aria-pressed={todo}
                className={cn(
                  todo && 'border-[var(--accent-solid)]/40 bg-[var(--accent-soft)] text-[var(--accent-text)]',
                )}
                onClick={() => {
                  setTodo(value => !value);
                  setTargetId(null);
                }}
              >
                <Plus size={13} aria-hidden="true" />
                <span>作为独立任务</span>
              </Button>
            </div>

            <div className="flex items-center gap-2.5">
              {text.length > 0 && (
                <span className="text-[11px] text-[var(--text-muted)] tabular-nums">
                  {text.length} / {activeLimit}
                </span>
              )}
              <Button
                type="submit"
                variant="primary"
                size="md"
                className="workbench-primary"
                disabled={sending || workspace?.busy || !text.trim()}
              >
                <Send size={13} aria-hidden="true" />
                <span>发送</span>
              </Button>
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
