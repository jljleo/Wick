import { useEffect, useRef, useState, type RefObject } from 'react';
import * as AlertDialog from '@radix-ui/react-alert-dialog';
import { Archive, ArrowLeft, ChevronDown, Expand, Stop, Trash } from 'reicon-react';
import type { TaskSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { needsBrowserOutcomeReview, useAppStore } from '../store/app-store.ts';
import { Message } from '../components/ai-elements/message.tsx';
import { TASK_STATUS_META } from '../components/ai-elements/task-card.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { AlertDialogContent, AlertDialogOverlay } from '../components/ui/dialog.tsx';
import { InterventionPanel } from './InterventionPanel.tsx';
import { ArtifactGallery } from './ArtifactGallery.tsx';
import { TaskComposer, type ComposerDraft, type PendingSubmission } from './TaskComposer.tsx';

const TRACE_KIND_LABELS: Record<string, string> = {
  status: '状态',
  message: '消息',
  command: '命令',
  change: '进展',
  error: '异常',
  step: '步骤',
  tool: '工具',
  browser: '浏览器',
  info: '信息',
};

const BROWSER_PHASE_LABELS: Record<string, string> = {
  started: '开始',
  finished: '完成',
  failed: '失败',
  running: '进行中',
};

const BROWSER_OUTCOME_LABELS: Record<string, string> = {
  completed: '已完成',
  blocked: '已拦截',
  failed: '失败',
  cancelled: '已取消',
  timed_out: '已超时',
  unavailable: '不可用',
};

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
  const [title, setTitle] = useState(task.title);
  const skipBlur = useRef(false);
  const renaming = useRef(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const pinnedBottomRef = useRef(true);
  const [showScrollBottom, setShowScrollBottom] = useState(false);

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
  useEffect(() => {
    const el = contentRef.current;
    if (!el || !pinnedBottomRef.current) return;
    el.scrollTo?.({ top: el.scrollHeight });
  }, [task.id, messageCount]);

  const rename = async () => {
    if (renaming.current) return;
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
      if (deleted) onSelectTask(null);
      else await refreshTask(task.id);
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setWorking(false);
    }
  };

  const participant = task.participants.find(item => item.sessionId === task.primarySessionId);
  const canExit = participant && !['exited', 'failed', 'interrupted'].includes(participant.status);
  const statusMeta = needsBrowserOutcomeReview(task)
    ? { label: '待核对浏览器结果', variant: 'wait' as const }
    : TASK_STATUS_META[task.status];

  return (
    <div className="task-detail flex min-h-0 flex-1 flex-col overflow-hidden bg-[var(--bg-app)]">
      <div className="group/header shrink-0 px-6 pt-3 pb-3">
        <div className="mb-2">
          <Button type="button" variant="ghost" size="xs" className="task-return -ml-2" onClick={() => onSelectTask(null)}>
            <ArrowLeft size={13} aria-hidden="true" />
            <span>返回 WALLA</span>
          </Button>
        </div>

        <header className="task-header flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 space-y-1.5">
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
                onBlur={() => {
                  if (skipBlur.current) {
                    skipBlur.current = false;
                    return;
                  }
                  void rename();
                }}
                onKeyDown={event => {
                  if (event.key === 'Escape') {
                    skipBlur.current = true;
                    setTitle(task.title);
                    setError('');
                    event.currentTarget.blur();
                  }
                }}
                className="-ml-2 w-[min(100%,520px)] rounded-lg border border-transparent bg-transparent px-2 py-1 text-[18px] font-semibold tracking-tight text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-elevated)]/45 focus:border-[var(--accent-solid)] focus:bg-[var(--bg-app)] focus:outline-none"
              />
            </form>
            <div className="task-meta flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <Badge variant={statusMeta.variant}>{statusMeta.label}</Badge>
              {participant?.model.model && (
                <span className="rounded-md bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                  {participant.model.model}
                </span>
              )}
            </div>
          </div>

          <div className="task-actions flex flex-wrap items-center gap-1.5 opacity-0 transition-opacity group-hover/header:opacity-100 group-focus-within/header:opacity-100 focus-within:opacity-100">
            {onOpenQuickLook && (
              <Button type="button" variant="secondary" size="sm" onClick={() => onOpenQuickLook(task.id)}>
                <Expand size={12} aria-hidden="true" />
                <span>直接预览</span>
              </Button>
            )}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={working}
              onClick={() => void run(() => getDesktopApi().archiveTask({ taskId: task.id, archived: !task.archivedAt }))}
            >
              <Archive size={12} aria-hidden="true" />
              <span>{task.archivedAt ? '恢复' : '归档'}</span>
            </Button>
            {canExit && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={working}
                onClick={() => void run(() => getDesktopApi().exitTask({ taskId: task.id }))}
              >
                <Stop size={12} aria-hidden="true" />
                <span>释放后台会话</span>
              </Button>
            )}
            <AlertDialog.Root>
              <AlertDialog.Trigger asChild>
                <Button type="button" variant="secondary" size="sm" disabled={working} className="text-[var(--status-red)]">
                  <Trash size={12} aria-hidden="true" />
                  <span>删除</span>
                </Button>
              </AlertDialog.Trigger>
              <AlertDialog.Portal>
                <AlertDialogOverlay />
                <AlertDialogContent>
                  <AlertDialog.Title className="m-0 text-[16px] font-semibold text-[var(--text-primary)]">
                    删除任务？
                  </AlertDialog.Title>
                  <AlertDialog.Description className="mt-2 mb-5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                    任务及其对话将被删除，历史用量记录会保留。
                  </AlertDialog.Description>
                  <div className="flex justify-end gap-2">
                    <AlertDialog.Cancel asChild>
                      <Button type="button" variant="secondary">
                        取消
                      </Button>
                    </AlertDialog.Cancel>
                    <AlertDialog.Action asChild>
                      <Button type="button" variant="danger" onClick={() => void run(() => getDesktopApi().deleteTask({ taskId: task.id }), true)}>
                        确认删除
                      </Button>
                    </AlertDialog.Action>
                  </div>
                </AlertDialogContent>
              </AlertDialog.Portal>
            </AlertDialog.Root>
          </div>
        </header>
      </div>

      {error && (
        <p role="alert" className="workbench-error mx-6 mt-3 mb-0 rounded-lg bg-[rgba(240,110,123,0.12)] px-3 py-2 text-[12.5px] text-[var(--status-red)]">
          {error}
        </p>
      )}

      <div
        ref={contentRef}
        onScroll={() => {
          const el = contentRef.current;
          if (!el) return;
          const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
          pinnedBottomRef.current = nearBottom;
          setShowScrollBottom(!nearBottom);
        }}
        className="task-content relative min-h-0 flex-1 overflow-y-auto px-6 py-4"
      >
        <div className="mx-auto flex w-full max-w-[760px] flex-col gap-4 pb-2">
          {!detail ? (
            <p className="workbench-muted py-6 text-center text-[var(--text-secondary)]">正在加载任务…</p>
          ) : (
            <>
              <div className="message-stream flex flex-col gap-5" aria-label="对话">
                {detail.messages.map(message => (
                  <Message
                    key={message.id}
                    role={message.role === 'user' ? 'user' : message.role === 'assistant' ? 'assistant' : 'system'}
                    content={message.text}
                  />
                ))}
                {detail.messages.length === 0 && (
                  <p className="workbench-muted py-10 text-center text-[var(--text-muted)]">
                    告诉 WALLA 你想完成什么。
                  </p>
                )}
                {task.status === 'running' && (
                  <div role="status" className="flex items-center gap-2 px-1 text-[12.5px] text-[var(--text-secondary)]">
                    <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent-solid)]" />
                    <span>WALLA 正在执行…</span>
                  </div>
                )}
              </div>

              {detail.events.length > 0 && (
                <details
                  className="execution-trace text-[12.5px] text-[var(--text-secondary)]"
                  onToggle={() => {
                    const el = contentRef.current;
                    if (!el) return;
                    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 64;
                    pinnedBottomRef.current = nearBottom;
                    setShowScrollBottom(!nearBottom);
                  }}
                >
                  <summary className="cursor-pointer font-medium text-[var(--text-primary)] select-none">
                    执行记录 ({detail.events.length})
                  </summary>
                  <div className="mt-2 space-y-1.5 border-l border-[var(--border-subtle)] pl-3.5">
                    {detail.events.map(event => (
                      <div key={event.id} className="py-0.5 break-words">
                        <span className="mr-2 rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-muted)]">
                          {TRACE_KIND_LABELS[event.kind] ?? event.kind}
                        </span>
                        <span>{event.text}</span>
                        {event.browser && (
                          <small className="ml-2 text-[11px] text-[var(--accent-text)]">
                            {BROWSER_PHASE_LABELS[event.browser.phase] ?? event.browser.phase} ·{' '}
                            {event.browser.outcome
                              ? (BROWSER_OUTCOME_LABELS[event.browser.outcome] ?? event.browser.outcome)
                              : '进行中'}
                          </small>
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}

              <ArtifactGallery detail={detail} />
            </>
          )}
        </div>
        {showScrollBottom && (
          <div className="sticky bottom-2 mt-3 flex justify-center">
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className="shadow-sm"
              onClick={() => {
                const el = contentRef.current;
                if (!el) return;
                pinnedBottomRef.current = true;
                setShowScrollBottom(false);
                el.scrollTo?.({ top: el.scrollHeight, behavior: 'smooth' });
              }}
            >
              <ChevronDown size={12} aria-hidden="true" />
              <span>回到底部</span>
            </Button>
          </div>
        )}
      </div>

      <InterventionPanel task={task} />

      {detail && (
        <TaskComposer
          task={task}
          detail={detail}
          onSelectTask={onSelectTask}
          draft={draft}
          onDraftChange={onDraftChange}
          submissions={submissions}
        />
      )}
    </div>
  );
}
