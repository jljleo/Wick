import { Fragment, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { Archive, ArrowLeft, ChevronDown, Expand, More, Stop, Trash } from 'reicon-react';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore } from '../store/app-store.ts';
import { Message } from '../components/ai-elements/message.tsx';
import { useDraftImageContext } from '../components/ImageContextBar.tsx';
import { latestAnswer, splitSuggestions } from '../components/TaskReply.tsx';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Popover, PopoverContent, PopoverMenuItem, PopoverTrigger } from '../components/ui/popover.tsx';
import { InterventionPanel } from './InterventionPanel.tsx';
import { ExecutionTimeline } from './ExecutionTimeline.tsx';
import { TaskComposer, type ComposerDraft, type PendingSubmission } from './TaskComposer.tsx';

export function TaskDetail({
  task,
  onSelectTask,
  onOpenQuickLook,
  draft,
  onDraftChange,
  submissions,
}: {
  task: TaskSummary;
  onSelectTask: (id: string | null) => void;
  onOpenQuickLook?: (id: string) => void;
  draft: ComposerDraft;
  onDraftChange: (draft: ComposerDraft) => void;
  submissions: RefObject<Record<string, PendingSubmission | undefined>>;
}) {
  const detail = useAppStore(state => state.taskDetails[task.id]);
  const refreshTask = useAppStore(state => state.refreshTask);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const forgetTask = useAppStore(state => state.forgetTask);
  const [title, setTitle] = useState(task.title);
  const skipBlur = useRef(false);
  const renaming = useRef(false);
  const composing = useRef(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useAppStore(state => state.companionState?.reduceMotion);
  const pinnedBottomRef = useRef(true);
  const scope = `task:${task.id}` as const;
  const fileCount = useAppStore(state => state.fileContexts[scope]?.items.length);
  const hasDraftAttachments = Boolean(useDraftImageContext(scope)?.stagedImages.length || fileCount);
  const [showScrollBottom, setShowScrollBottom] = useState(false);
  const browserTree = useAppStore(state => state.browserTree);
  const pairingPattern = /目标浏览器尚未连接|浏览器扩展连接已断开|重新发起配对|login_required|anti_bot|dynamic_spa_empty|需要登录|人机验证/;
  const needsBrowserPairing = !browserTree?.browsers.length && (pairingPattern.test(error)
    || pairingPattern.test(task.error ?? '')
    || pairingPattern.test(task.latestRun?.error ?? '')
    || (detail?.events.some(event => pairingPattern.test(event.text)) ?? false)
    || (detail?.events.some(event => pairingPattern.test(
      [event.plan?.summary, event.plan?.details, event.plan?.reason].filter(Boolean).join(' '))) ?? false)
    || task.pending.some(item => pairingPattern.test(item.request?.prompt ?? item.plan?.summary ?? '')));

  useEffect(() => {
    setTitle(task.title);
  }, [task.id, task.title]);

  useEffect(() => {
    pinnedBottomRef.current = true;
    setShowScrollBottom(false);
  }, [task.id]);

  useEffect(() => {
    void refreshTask(task.id).catch(caught => setError(formatUiError(caught).message));
  }, [task.id, refreshTask]);

  const messageCount = detail?.messages.length ?? 0;
  const answer = task.status === 'succeeded' && !task.archivedAt && !task.pending.length
    ? latestAnswer(task, detail) : undefined;
  const report = answer && splitSuggestions(answer.text);
  const eventCount = detail?.events.length ?? 0;
  const lastMessage = detail?.messages.at(-1);
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (hasDraftAttachments && el && pinnedBottomRef.current) el.scrollTo?.({ top: el.scrollHeight });
  }, [hasDraftAttachments]);
  useLayoutEffect(() => {
    if (lastMessage?.role === 'user') pinnedBottomRef.current = true;
  }, [lastMessage?.id, lastMessage?.role]);
  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el || !pinnedBottomRef.current) return;
    const latest = answer && el.querySelector<HTMLElement>('.message-stream > .message-assistant:last-child');
    el.scrollTo?.({ top: latest && latest.offsetHeight > el.clientHeight
      ? Math.max(0, latest.offsetTop - 16) : el.scrollHeight });
  }, [task.id, messageCount, eventCount, answer?.id, lastMessage?.id]);

  const rename = async () => {
    if (renaming.current || composing.current) return;
    const next = title.trim();
    if (!next || next.length > 160) {
      setTitle(task.title);
      setError('标题需为 1 到 160 个字符。');
      return;
    }
    if (next === task.title) {
      setTitle(task.title);
      return;
    }
    renaming.current = true;
    try {
      await getDesktopApi().renameTask({ taskId: task.id, title: next });
      await refreshWorkspace();
      setError('');
    } catch (caught) {
      setTitle(task.title);
      setError(formatUiError(caught).message);
    } finally {
      renaming.current = false;
    }
  };

  const run = async (action: () => Promise<unknown>, deleted = false) => {
    if (working) return;
    setWorking(true);
    setError('');
    try {
      await action();
      await refreshWorkspace();
      if (deleted) {
        setDeleteOpen(false);
        forgetTask(task.id);
        onSelectTask(null);
      } else await refreshTask(task.id);
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setWorking(false);
    }
  };

  const participant = task.participants.find(item => item.sessionId === task.primarySessionId);
  const canExit = participant && !['exited', 'failed', 'interrupted'].includes(participant.status);
  const statusMeta = getTaskStatusMeta(task);
  const activeRunId = detail?.runs?.findLast(run => run.status === 'running')?.id
    ?? (detail?.task.latestRun?.status === 'running' ? detail.task.latestRun.id : undefined);
  const eventRunIds = [...new Set(detail?.events.flatMap(event => event.runId ? [event.runId] : []) ?? [])];
  const eventRunIdSet = new Set(eventRunIds);
  const placedRunIds = new Set(detail?.messages.flatMap(message => message.role !== 'user' && message.runId ? [message.runId] : []) ?? []);
  const fallbackRunIds = eventRunIds.filter(id => !placedRunIds.has(id) && id !== activeRunId);
  const activeRunHasInstruction = detail?.messages.some(message => message.role === 'user' && message.runId === activeRunId) ?? false;
  const updateScrollPin = () => {
    const el = contentRef.current;
    if (!el) return;
    const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
    pinnedBottomRef.current = gap <= 1;
    setShowScrollBottom(gap >= 64);
  };

  return (
    <div className="task-detail flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-app)]">
      <div className="group/header relative z-10 shrink-0 border-b border-[var(--border-subtle)]/75 bg-[var(--bg-app)] px-6 py-2">
        <div className="mx-auto w-full max-w-[768px]">
        <div className="flex items-center gap-3">
          <Button type="button" variant="ghost" size="xs" className="task-return -ml-2" onClick={() => onSelectTask(null)}>
            <ArrowLeft size={13} aria-hidden="true" />
            <span>返回专属对话</span>
          </Button>
          <div className="task-meta mr-auto flex min-w-0 items-center gap-2 text-[12px] text-[var(--text-secondary)]">
            <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
            {participant?.model.model && (
              <span className="truncate rounded-full bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[12px] text-[var(--text-secondary)]">
                {participant.model.model}
              </span>
            )}
          </div>
          {showScrollBottom && (
            <Button type="button" variant="ghost" size="xs" onClick={() => {
              const el = contentRef.current;
              el?.scrollTo?.({ top: el.scrollHeight, behavior: reduceMotion ? 'instant' : 'smooth' });
            }}>
              <ChevronDown size={12} aria-hidden="true" />
              <span>回到底部</span>
            </Button>
          )}
        </div>

        <header className="task-header flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <form
              onSubmit={event => {
                event.preventDefault();
                void rename();
              }}
            >
              <input
                aria-label="任务标题"
                title="点击编辑任务标题"
                value={title}
                onChange={event => setTitle(event.target.value)}
                onCompositionStart={() => { composing.current = true; }}
                onCompositionEnd={() => { composing.current = false; }}
                onBlur={() => {
                  if (skipBlur.current) {
                    skipBlur.current = false;
                    return;
                  }
                  void rename();
                }}
                onKeyDown={event => {
                  if (event.key === 'Enter' && event.nativeEvent.isComposing) {
                    event.preventDefault();
                    return;
                  }
                  if (event.key === 'Escape') {
                    skipBlur.current = true;
                    setTitle(task.title);
                    setError('');
                    event.currentTarget.blur();
                  }
                }}
                className="-ml-2 w-[min(100%,520px)] rounded-lg border border-transparent bg-transparent px-2 py-1 text-[20px] font-semibold tracking-tight text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]/45 focus:border-[var(--focus-ring)] focus:bg-[var(--bg-app)] focus:outline-none"
              />
            </form>
          </div>

          <div className="task-actions flex shrink-0 items-center gap-1">
            {onOpenQuickLook && (
              <Button type="button" variant="ghost" size="sm" onClick={() => onOpenQuickLook(task.id)}>
                <Expand size={12} aria-hidden="true" />
                <span>直接预览</span>
              </Button>
            )}
            <Popover open={menuOpen} onOpenChange={setMenuOpen}>
              <PopoverTrigger asChild>
                <Button ref={moreButtonRef} type="button" variant="ghost" size="icon-sm" aria-label="更多任务操作" title="更多任务操作">
                  <More size={15} aria-hidden="true" />
                </Button>
              </PopoverTrigger>
              <PopoverContent
                side="bottom"
                align="end"
                sideOffset={4}
                className="grid min-w-[160px] gap-0.5 p-1"
              >
                {task.status === 'running' && (
                  <PopoverMenuItem
                    disabled={working}
                    onClick={() => {
                      setMenuOpen(false);
                      void run(() => getDesktopApi().cancelTask({ taskId: task.id }));
                    }}
                  >
                    <Stop size={12} aria-hidden="true" />
                    <span>停止任务</span>
                  </PopoverMenuItem>
                )}
                <PopoverMenuItem
                  disabled={working}
                  onClick={() => {
                    setMenuOpen(false);
                    void run(() => getDesktopApi().archiveTask({ taskId: task.id, archived: !task.archivedAt }));
                  }}
                >
                  <Archive size={12} aria-hidden="true" />
                  <span>{task.archivedAt ? '恢复' : '归档'}</span>
                </PopoverMenuItem>
                {canExit && (
                  <PopoverMenuItem
                    disabled={working}
                    onClick={() => {
                      setMenuOpen(false);
                      void run(() => getDesktopApi().exitTask({ taskId: task.id }));
                    }}
                  >
                    <Stop size={12} aria-hidden="true" />
                    <span>释放后台会话</span>
                  </PopoverMenuItem>
                )}
                <PopoverMenuItem
                  tone="danger"
                  disabled={working}
                  onClick={() => {
                    setMenuOpen(false);
                    setDeleteOpen(true);
                  }}
                >
                  <Trash size={12} aria-hidden="true" />
                  <span>删除</span>
                </PopoverMenuItem>
              </PopoverContent>
            </Popover>
            <AlertDialog open={deleteOpen} onOpenChange={next => {
              // 删除确认框必须等异步删除落定再关：失败时要留在原地看错误。
              if (!next && deleting) return;
              setDeleteOpen(next);
            }}>
              <AlertDialogContent onCloseAutoFocus={event => {
                event.preventDefault();
                moreButtonRef.current?.focus();
              }}>
                <AlertDialogHeader>
                  <AlertDialogTitle className="wrap-anywhere">确认删除任务「{task.title}」？</AlertDialogTitle>
                  <AlertDialogDescription>
                    对话、执行记录、受管产物和覆写备份将被永久删除。历史用量记录会保留。
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel asChild>
                    <Button type="button" variant="secondary">取消</Button>
                  </AlertDialogCancel>
                  <AlertDialogAction asChild>
                    <Button
                      type="button"
                      variant="danger"
                      disabled={working}
                      onClick={() => {
                        setDeleting(true);
                        void run(() => getDesktopApi().deleteTask({ taskId: task.id }), true).finally(() => setDeleting(false));
                      }}
                    >
                      确认删除
                    </Button>
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </header>
        </div>
      </div>

      {error && (
        <p role="alert" className="workbench-error mx-auto mt-3 mb-0 w-[calc(100%-48px)] max-w-[768px] rounded-lg bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--status-red)]">
          {error}
        </p>
      )}
      {needsBrowserPairing && (
        <div className="mx-auto mt-2 flex w-[calc(100%-48px)] max-w-[768px] flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--accent-soft)]/40 px-3 py-2 text-[12px] text-[var(--accent-text)]">
          <span>需要连接日常浏览器才能继续操作网页。</span>
          <Button type="button" variant="secondary" size="xs" onClick={() => void getDesktopApi().openMainWindow({ view: 'settings', settingsSection: 'browser' })}>
            前往设置配对浏览器扩展
          </Button>
        </div>
      )}

      <div
        ref={contentRef}
        onScroll={updateScrollPin}
        className="task-content relative min-h-0 flex-1 overflow-y-auto px-6 pt-3 pb-2"
      >
        <div className="mx-auto flex w-full max-w-[768px] flex-col gap-4">
          {!detail ? (
            <div role="status" aria-busy="true" data-testid="task-loading" className="space-y-3 py-4">
              <span className="sr-only">正在加载任务…</span>
              <div aria-hidden="true" className="space-y-3 animate-pulse">
                <div className="h-4 w-24 rounded-lg bg-[var(--bg-elevated)]" />
                <div className="h-4 w-full rounded-lg bg-[var(--bg-elevated)]" />
                <div className="h-4 w-3/4 rounded-lg bg-[var(--bg-elevated)]" />
              </div>
            </div>
          ) : (
            <>
              <div className="message-stream flex flex-col gap-4" aria-label="对话">
                {detail.messages.map(message => (
                  <Fragment key={message.id}>
                    {message.role !== 'user' && message.runId && eventRunIdSet.has(message.runId) && (
                      <ExecutionTimeline detail={detail} runId={message.runId} onToggle={updateScrollPin} />
                    )}
                    <Message
                      conversation={message.role === 'user'}
                      role={message.role === 'user' ? 'user' : message.role === 'assistant' ? 'assistant' : 'system'}
                      label={message.role === 'assistant' ? '任务回复' : undefined}
                      content={message === answer && report ? report.body : message.text}
                    />
                    {message.role === 'user' && message.runId === activeRunId && !placedRunIds.has(activeRunId) && (
                      <ExecutionTimeline detail={detail} runId={activeRunId} onToggle={updateScrollPin} />
                    )}
                  </Fragment>
                ))}
                {!detail.messages.length && !detail.events.length && !activeRunId && !task.pending.length && task.status === 'idle' && (
                  <p className="workbench-muted py-10 text-center text-[var(--text-muted)]">
                    告诉 Wick 你想完成什么。
                  </p>
                )}
                {task.status === 'running' && !activeRunId && (
                  <div role="status" className="flex items-center gap-2 px-1 text-[12px] text-[var(--text-secondary)]">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent-text)]" />
                    <span>Wick 正在执行…</span>
                  </div>
                )}
              </div>

              {fallbackRunIds.map(runId => (
                <ExecutionTimeline key={runId} detail={detail} runId={runId} onToggle={updateScrollPin} />
              ))}
              {activeRunId && !placedRunIds.has(activeRunId) && !activeRunHasInstruction && (
                <ExecutionTimeline detail={detail} runId={activeRunId} onToggle={updateScrollPin} />
              )}
              <ExecutionTimeline detail={detail} runId={null} onToggle={updateScrollPin} />
            </>
          )}
        </div>
      </div>

      <InterventionPanel task={task} />

      {detail && (
        <TaskComposer
          suggestions={report?.suggestions}
          task={task}
          detail={detail}
          draft={draft}
          onDraftChange={onDraftChange}
          submissions={submissions}
        />
      )}
    </div>
  );
}
