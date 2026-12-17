import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Archive, ChatRound, EyeScan, More, Plus, Search, Trash } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '../components/ui/alert-dialog.tsx';
import { Button } from '../components/ui/button.tsx';
import { Input } from '../components/ui/input.tsx';
import { Popover, PopoverContent, PopoverMenuItem, PopoverTrigger } from '../components/ui/popover.tsx';
import { SegmentedTabsList, SegmentedTabsTrigger, Tabs } from '../components/ui/tabs.tsx';
import { getTaskStatusMeta } from '../components/ai-elements/task-status.ts';
import { needsBrowserOutcomeReview, selectWorkTasks, useAppStore } from '../store/app-store.ts';
import { formatRelativeTime } from '../lib/format-time.ts';
import { HOME_TITLE } from '../store/app-store.ts';

export function TaskSidebar({
  selectedTaskId,
  permanentActive,
  cognitionActive = false,
  draftActive = false,
  onSelectTask,
  onSelectCognition,
  onCreate,
  creating,
}: {
  selectedTaskId: string | null;
  permanentActive: boolean;
  cognitionActive?: boolean;
  draftActive?: boolean;
  onSelectTask: (id: string | null) => void;
  onSelectCognition: () => void;
  onCreate: () => void;
  creating: boolean;
}) {
  const workspace = useAppStore(state => state.workspace);
  const taskDetails = useAppStore(state => state.taskDetails);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const forgetTask = useAppStore(state => state.forgetTask);
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [width, setWidth] = useState(272);
  const [menuTaskId, setMenuTaskId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');
  const renameSettledRef = useRef(false);
  const renameComposingRef = useRef(false);
  const resizeCleanupRef = useRef<(() => void) | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<{ id: string; title: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const tasks = selectWorkTasks(workspace?.tasks ?? [], useAppStore(state => state.companionState?.homeTaskId ?? null));
  const query = search.trim().toLocaleLowerCase();
  const refreshTask = useAppStore(state => state.refreshTask);

  // Body search loads details only once the user actually searches, never on cold mount.
  useEffect(() => {
    if (!query) return;
    let cancelled = false;
    const missing = tasks.filter(task => !taskDetails[task.id]);
    const load = async () => {
      for (let index = 0; index < missing.length && !cancelled; index += 4) {
        await Promise.all(missing.slice(index, index + 4).map(task => refreshTask(task.id).catch(() => {})));
      }
    };
    void load();
    return () => { cancelled = true; };
  }, [query, tasks, taskDetails, refreshTask]);

  useEffect(() => () => { resizeCleanupRef.current?.(); }, []);

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);

  const visible = tasks.filter(task => {
    if (Boolean(task.archivedAt) !== archived) return false;
    if (!query) return true;
    const haystacks = [
      task.title,
      task.action,
      task.error ?? '',
      task.participants[0]?.model.model ?? '',
      ...(taskDetails[task.id]?.messages.map(m => m.text) ?? []),
    ];
    return haystacks.some(item => item.toLocaleLowerCase().includes(query));
  });

  const groupOf = (task: (typeof tasks)[number]): string => needsBrowserOutcomeReview(task) || task.pending.length > 0 || task.status === 'waiting'
    ? '等你点头'
    : task.status === 'running'
      ? '进行中'
      : '近期任务';
  const groupOrder = ['等你点头', '进行中', '近期任务'];
  const ordered = [...visible].sort((a, b) => groupOrder.indexOf(groupOf(a)) - groupOrder.indexOf(groupOf(b)) || b.updatedAt.localeCompare(a.updatedAt));
  const orderedIds = ordered.map(task => task.id);
  const handleListKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (renamingId || event.target instanceof HTMLInputElement || (event.target as HTMLElement).isContentEditable) return;
    if (!orderedIds.length) return;
    event.preventDefault();
    const currentIdx = selectedTaskId ? orderedIds.indexOf(selectedTaskId) : -1;
    const nextIdx = event.key === 'ArrowDown'
      ? Math.min(orderedIds.length - 1, currentIdx + 1)
      : Math.max(0, currentIdx < 0 ? 0 : currentIdx - 1);
    const nextId = orderedIds[nextIdx];
    if (nextId) onSelectTask(nextId);
  };

  const startResize = (startX: number, startWidth: number) => {
    const onMove = (event: MouseEvent) => {
      const delta = event.clientX - startX;
      setWidth(Math.max(240, Math.min(360, startWidth + delta)));
    };
    const cleanup = () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', cleanup);
      resizeCleanupRef.current = null;
    };
    resizeCleanupRef.current = cleanup;
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', cleanup);
  };

  const startRename = (taskId: string, currentTitle: string) => {
    renameSettledRef.current = false;
    setMenuTaskId(null);
    setRenamingId(taskId);
    setRenameText(currentTitle);
  };

  const commitRename = async (taskId: string, currentTitle: string) => {
    if (renameSettledRef.current || renameComposingRef.current) return;
    renameSettledRef.current = true;
    const trimmed = renameText.trim();
    setRenamingId(null);
    if (!trimmed || trimmed === currentTitle) return;
    setActionError(null);
    await getDesktopApi().renameTask({ taskId, title: trimmed })
      .then(() => refreshWorkspace())
      .catch(error => setActionError(formatUiError(error).message));
  };

  return (
    <aside
      style={{ width }}
      className="task-sidebar relative flex h-full min-h-0 shrink-0 flex-col overflow-hidden bg-[var(--bg-sidebar)]"
      aria-label="任务列表"
    >
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="调整任务侧栏宽度"
        onMouseDown={event => startResize(event.clientX, width)}
        className="absolute top-0 bottom-0 right-0 z-10 w-1 cursor-col-resize hover:bg-[var(--accent-solid)]/35"
      />
      <div className="shrink-0 space-y-1 px-3 pt-2 pb-1">
        <Button
          type="button"
          variant="ghost"
          size="md"
          className="h-9 w-full justify-start gap-3 aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:text-[var(--accent-text)]"
          aria-current={permanentActive ? 'page' : undefined}
          onClick={() => onSelectTask(null)}
        >
          <ChatRound size={18} strokeWidth={1.5} aria-hidden="true" />
          <span>{HOME_TITLE}</span>
        </Button>

        <Button
          type="button"
          variant="ghost"
          size="md"
          aria-current={draftActive ? 'page' : undefined}
          className="create-task h-9 w-full justify-start gap-3 aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:text-[var(--accent-text)]"
          data-testid="create-task"
          disabled={creating}
          onClick={onCreate}
        >
          <Plus size={18} strokeWidth={1.5} aria-hidden="true" />
          <span>新建任务</span>
          <kbd aria-hidden="true" className="ml-auto font-sans text-[12px] text-[var(--text-muted)]">⌘N</kbd>
        </Button>

        <div className="relative">
          <Search
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <Input
            type="search"
            aria-label="搜索任务"
            placeholder="搜索任务…"
            value={search}
            onChange={event => setSearch(event.target.value)}
            className="border-transparent bg-transparent pl-10 shadow-none hover:bg-[var(--bg-hover)] focus:bg-[var(--bg-app)]"
          />
        </div>

        <Tabs value={archived ? 'archived' : 'active'} onValueChange={value => setArchived(value === 'archived')}>
          <SegmentedTabsList className="task-filters mt-3" aria-label="任务状态筛选">
            <SegmentedTabsTrigger value="active">活跃</SegmentedTabsTrigger>
            <SegmentedTabsTrigger value="archived">已归档</SegmentedTabsTrigger>
          </SegmentedTabsList>
        </Tabs>
        {actionError && (
          <p role="alert" className="workbench-error m-0 rounded-lg bg-[var(--danger-soft)] px-2.5 py-1.5 text-[12px] text-[var(--status-red)]">
            {actionError}
          </p>
        )}
      </div>

      <div
        className="task-list flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-3 py-2"
        onKeyDown={handleListKeyDown}
      >
        {(archived ? (['近期任务'] as const) : (['等你点头', '进行中', '近期任务'] as const)).map(group => {
          const groupTasks = archived ? ordered : ordered.filter(task => groupOf(task) === group);
          if (!groupTasks.length) return null;
          const isQueue = !archived && group === '等你点头';
          return (
            <section
              key={group}
              aria-label={isQueue ? '待处理队列' : undefined}
              className={cn('flex flex-col gap-1', isQueue && 'task-queue')}
            >
              <h2 className="m-0 flex items-center justify-between px-2 py-1 text-[12px] font-semibold tracking-wider text-[var(--text-muted)] uppercase">
                <span>{archived ? '已归档' : group}</span>
                {isQueue && (
                  <span className="rounded-full bg-[var(--accent-solid)] px-1.5 py-0.5 text-[12px] font-bold text-[var(--accent-foreground)] tabular-nums">
                    {groupTasks.length}
                  </span>
                )}
              </h2>
              {groupTasks.map(task => {
                const active = selectedTaskId === task.id;
                const pendingCount = task.pending.length + Number(needsBrowserOutcomeReview(task));
                const statusMeta = getTaskStatusMeta(task);
                if (renamingId === task.id) {
                  return (
                    <form
                      key={task.id}
                      className="rounded-xl border border-[var(--accent-solid)] bg-[var(--bg-card)] p-1.5"
                      onSubmit={event => {
                        event.preventDefault();
                        void commitRename(task.id, task.title);
                      }}
                    >
                      <Input
                        aria-label="重命名任务"
                        autoFocus
                        maxLength={160}
                        value={renameText}
                        onChange={event => setRenameText(event.target.value)}
                        onCompositionStart={() => { renameComposingRef.current = true; }}
                        onCompositionEnd={() => { renameComposingRef.current = false; }}
                        onKeyDown={event => {
                          if (event.nativeEvent.isComposing) return;
                          if (event.key === 'Escape') {
                            event.preventDefault();
                            renameSettledRef.current = true;
                            setRenamingId(null);
                          } else if (event.key === 'Enter') {
                            event.preventDefault();
                            void commitRename(task.id, task.title);
                          }
                        }}
                        onBlur={() => void commitRename(task.id, task.title)}
                      />
                    </form>
                  );
                }
                return (
                  <div
                    key={task.id}
                    className="group relative flex items-center"
                    onContextMenu={event => {
                      event.preventDefault();
                      setMenuTaskId(task.id);
                    }}
                  >
                    <button
                      type="button"
                      aria-current={active ? 'true' : undefined}
                      onClick={() => onSelectTask(task.id)}
                      className={cn(
                        'task-list-item grid w-full min-w-0 grid-cols-[minmax(0,1fr)_auto] gap-x-2 gap-y-0.5 rounded-lg px-3 py-2 pr-8 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60',
                        active
                          ? 'bg-[var(--accent-soft)]'
                          : 'bg-transparent hover:bg-[var(--bg-hover)]/65',
                      )}
                    >
                      <strong className="flex min-w-0 items-center text-[14px] font-medium text-[var(--text-primary)]">
                        <span className="truncate">{task.title}</span>
                      </strong>
                      <time
                        dateTime={task.updatedAt}
                        className="text-right text-[12px] text-[var(--text-muted)] tabular-nums"
                      >
                        {formatRelativeTime(task.updatedAt, now)}
                      </time>
                      <span className={cn('col-span-2 truncate text-[12px]', isQueue ? 'text-[var(--status-amber)]' : task.status === 'running' ? 'text-[var(--accent-text)]' : 'text-[var(--text-muted)]')}>
                        {statusMeta.label}
                        {pendingCount > 1 && ` · ${pendingCount} 项`}
                      </span>
                    </button>
                    <Popover open={menuTaskId === task.id} onOpenChange={open => setMenuTaskId(open ? task.id : null)}>
                      <PopoverTrigger asChild>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label="更多操作"
                          title="更多操作"
                          className={cn(
                            'pointer-events-none absolute right-1 h-6 w-6 opacity-0 transition-opacity group-hover:pointer-events-auto group-hover:opacity-100 focus-visible:pointer-events-auto focus-visible:opacity-100',
                            menuTaskId === task.id && 'pointer-events-auto opacity-100 bg-[var(--bg-hover)]',
                          )}
                          onClick={event => event.stopPropagation()}
                        >
                          <More size={12} aria-hidden="true" />
                        </Button>
                      </PopoverTrigger>
                      <PopoverContent
                        side="right"
                        align="start"
                        sideOffset={4}
                        className="grid min-w-[136px] gap-0.5 p-1"
                      >
                        <PopoverMenuItem onClick={() => startRename(task.id, task.title)}>
                          <span>重命名</span>
                        </PopoverMenuItem>
                        <PopoverMenuItem
          onClick={() => {
                            setMenuTaskId(null);
                            setActionError(null);
                            void getDesktopApi()
                              .archiveTask({ taskId: task.id, archived: !task.archivedAt })
                              .then(() => refreshWorkspace())
                              .catch(error => setActionError(formatUiError(error).message));
                          }}
                        >
                          <Archive size={12} aria-hidden="true" />
                          <span>{task.archivedAt ? '恢复任务' : '归档任务'}</span>
                        </PopoverMenuItem>
                        <PopoverMenuItem
                          tone="danger"
                          onClick={() => {
                            setMenuTaskId(null);
                            setActionError(null);
                            setConfirmDelete({ id: task.id, title: task.title });
                          }}
                        >
                          <Trash size={12} aria-hidden="true" />
                          <span>删除任务</span>
                        </PopoverMenuItem>
                      </PopoverContent>
                    </Popover>
                  </div>
                );
              })}
            </section>
          );
        })}
        {visible.length === 0 && (
          <p className="workbench-muted py-6 text-center text-[12px] text-[var(--text-muted)]">
            {archived ? '没有已归档任务' : query ? '没有匹配的任务' : '还没有任务'}
          </p>
        )}
      </div>

      <div className="shrink-0 p-3">
        <Button
          type="button"
          variant="ghost"
          size="md"
          className="cognition-entry h-9 w-full justify-start gap-3 aria-[current=page]:bg-[var(--accent-soft)] aria-[current=page]:text-[var(--accent-text)]"
          aria-current={cognitionActive ? 'page' : undefined}
          onClick={onSelectCognition}
        >
          <EyeScan size={18} strokeWidth={1.5} aria-hidden="true" />
          <span>Wick 眼中的我</span>
        </Button>
      </div>

      <AlertDialog
        open={confirmDelete !== null}
        onOpenChange={open => {
          if (!open && !deleting) setConfirmDelete(null);
        }}
      >
        <AlertDialogContent overlayClassName="workbench-overlay" className="workbench-dialog max-w-[400px]">
          <AlertDialogHeader>
            <AlertDialogTitle>
              {`确认删除任务「${confirmDelete?.title ?? ''}」？`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              删除后该任务的对话与执行记录将不可恢复，历史 Token 用量统计仍会保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          {actionError && (
            <p role="alert" className="workbench-error m-0 rounded-lg bg-[var(--danger-soft)] px-2.5 py-1.5 text-[12px] text-[var(--status-red)]">
              {actionError}
            </p>
          )}
          <AlertDialogFooter className="dialog-actions">
            <AlertDialogCancel asChild>
              <Button type="button" variant="secondary" disabled={deleting}>
                取消
              </Button>
            </AlertDialogCancel>
            <Button
              type="button"
              variant="danger"
              disabled={deleting}
              onClick={() => {
                if (!confirmDelete || deleting) return;
                const targetId = confirmDelete.id;
                setDeleting(true);
                setActionError(null);
                void getDesktopApi()
                  .deleteTask({ taskId: targetId })
                  .then(async () => {
                    setConfirmDelete(null);
                    forgetTask(targetId);
                    if (selectedTaskId === targetId) onSelectTask(null);
                    await refreshWorkspace();
                  })
                  .catch(error => setActionError(formatUiError(error).message))
                  .finally(() => setDeleting(false));
              }}
            >
              {deleting ? '正在删除…' : '确认删除'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </aside>
  );
}
