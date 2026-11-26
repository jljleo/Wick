import { useQueryClient } from '@tanstack/react-query';
import { Archive, ArchiveRestore, Bot, ChevronDown, ChevronUp, Clock, Pencil, Search, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { TaskStatus, WorkspaceSnapshot } from '../../../workspace-contract.ts';
import { Button } from '../../components/ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.tsx';
import { useConfirmAction } from '../../hooks/use-confirm-action.tsx';
import { api } from '../../lib/api.ts';
import { taskIsActive, taskStatusLabels } from '../../lib/format.ts';
import { useShell } from '../../stores/shell.ts';

type TaskFilter = 'all' | 'running' | 'waiting' | 'completed' | 'archived';

const FILTERS: Array<{ value: TaskFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'running', label: '运行中' },
  { value: 'waiting', label: '待处理' },
  { value: 'completed', label: '已完成' },
  { value: 'archived', label: '已归档' },
];

const HISTORICAL_STATUSES = new Set<TaskStatus>(['succeeded', 'cancelled']);

function matchesFilter(task: WorkspaceSnapshot['tasks'][number], filter: TaskFilter): boolean {
  if (filter === 'archived') return Boolean(task.archivedAt);
  if (task.archivedAt) return false;
  if (filter === 'running') return task.status === 'running';
  if (filter === 'waiting') return task.pending.length > 0 || task.status === 'waiting';
  if (filter === 'completed') return HISTORICAL_STATUSES.has(task.status);
  return true;
}

/**
 * Clock-triggered task history popover containing search, status filters, switching, rename, archive, and delete.
 */
export function TaskHistory({
  workspace,
  loading = false,
  error,
}: {
  workspace?: WorkspaceSnapshot;
  loading?: boolean;
  error?: Error | null;
}) {
  const page = useShell(state => state.page);
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const historyOpen = useShell(state => state.historyOpen);
  const setHistoryOpen = useShell(state => state.setHistoryOpen);
  const enterTaskSpace = useShell(state => state.enterTaskSpace);
  const clearDrafts = useShell(state => state.clearDrafts);
  const notify = useShell(state => state.notify);

  const confirmAction = useConfirmAction();
  const queryClient = useQueryClient();

  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [expandedTitleId, setExpandedTitleId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');

  const searchInputRef = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (historyOpen && !wasOpenRef.current) {
      const active = document.activeElement;
      openerRef.current = active instanceof HTMLElement && active !== document.body && active !== document.documentElement
        ? active
        : null;
    }
    wasOpenRef.current = historyOpen;
    if (!historyOpen) {
      setRenamingId(null);
      setExpandedTitleId(null);
      setActionError('');
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (useShell.getState().historyOpen) searchInputRef.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [historyOpen]);

  const allTasks = useMemo(
    () => [...(workspace?.tasks ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)),
    [workspace?.tasks],
  );
  const query = search.trim().toLocaleLowerCase();
  const shown = allTasks.filter(task =>
    matchesFilter(task, filter)
    && (!query || [task.title, task.action, task.error ?? ''].join(' ').toLocaleLowerCase().includes(query)));

  function hasNestedOpenOverlay(): boolean {
    return Boolean(document.querySelector('[role="alertdialog"][data-state="open"], [data-radix-popper-content-wrapper] [role="listbox"]'));
  }

  function startRename(task: WorkspaceSnapshot['tasks'][number]) {
    setRenamingId(task.id);
    setRenameValue(task.title);
    setActionError('');
    requestAnimationFrame(() => renameInputRef.current?.focus());
  }

  async function submitRename(taskId: string) {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setActionError('任务名称不能为空');
      return;
    }
    setBusyId(taskId);
    setActionError('');
    try {
      await api.renameTask({ taskId, title: trimmed });
      setRenamingId(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace'] }),
        queryClient.invalidateQueries({ queryKey: ['task', taskId] }),
      ]);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : '重命名失败');
    } finally {
      setBusyId(null);
    }
  }

  async function toggleArchive(task: WorkspaceSnapshot['tasks'][number]) {
    const active = taskIsActive(task) || task.pending.length > 0;
    if (!task.archivedAt && active) {
      const confirmed = await confirmAction({
        title: '停止并归档此任务？',
        description: '当前执行和未处理的人工待办将停止；停止确认后任务才进入归档。你可以随后取消归档，但旧执行不会自动恢复。',
        confirmLabel: '停止并归档',
      });
      if (!confirmed) return;
    }
    setBusyId(task.id);
    setActionError('');
    const archived = !task.archivedAt;
    try {
      await api.archiveTask({ taskId: task.id, archived });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['workspace'] }),
        queryClient.invalidateQueries({ queryKey: ['task', task.id] }),
      ]);
    } catch (cause) {
      try {
        const latest = await api.getTask({ taskId: task.id });
        const applied = archived ? !!latest.task.archivedAt : !latest.task.archivedAt;
        queryClient.setQueryData(['task', task.id], latest);
        if (!applied) throw cause;
        await queryClient.invalidateQueries({ queryKey: ['workspace'] });
      } catch {
        setActionError(`${archived ? '归档' : '取消归档'}结果未确认，请重试读取任务后再决定：${cause instanceof Error ? cause.message : '未知错误'}`);
      }
    } finally {
      setBusyId(null);
    }
  }

  function isTaskNotFound(cause: unknown): boolean {
    if (!(cause instanceof Error)) return false;
    if ('code' in cause && (cause as { code?: unknown }).code === 'GOALLEAD_404') return true;
    return cause.name === 'GOALLEAD_404' || /找不到/.test(cause.message);
  }

  function clearDeletedTaskDrafts(taskId: string) {
    if (!clearDrafts(`${taskId}/`)) {
      notify('任务已删除，但本地草稿记录清理失败；任务记录不会恢复。');
    }
  }

  async function removeTask(task: WorkspaceSnapshot['tasks'][number]) {
    const hasWork = taskIsActive(task) || task.pending.length > 0;
    const confirmed = await confirmAction({
      title: hasWork ? '停止并删除此任务？' : '删除此任务？',
      description: '将删除此任务的本地记录；执行、会话和未处理待办会先停止。已发生的用量快照保留，此操作无法撤销。',
      confirmLabel: hasWork ? '停止并删除' : '删除任务',
    });
    if (!confirmed) return;

    setBusyId(task.id);
    setActionError('');
    try {
      await api.deleteTask({ taskId: task.id });
      clearDeletedTaskDrafts(task.id);
      await queryClient.invalidateQueries({ queryKey: ['workspace'] });
    } catch (cause) {
      try {
        await api.getTask({ taskId: task.id });
        setActionError(`删除结果未确认，任务记录仍可读取：${cause instanceof Error ? cause.message : '未知错误'}`);
      } catch (readCause) {
        if (!isTaskNotFound(readCause)) {
          setActionError(`删除结果未确认，暂时无法核对任务记录：${cause instanceof Error ? cause.message : '未知错误'}`);
        } else {
          clearDeletedTaskDrafts(task.id);
          await queryClient.invalidateQueries({ queryKey: ['workspace'] });
        }
      }
    } finally {
      setBusyId(null);
    }
  }

  return (
    <Popover
      open={historyOpen}
      onOpenChange={next => {
        if (!next && hasNestedOpenOverlay()) return;
        setHistoryOpen(next);
      }}
      modal={false}
    >
      <PopoverTrigger asChild>
        <Button
          id="toggle-task-history"
          type="button"
          variant="outline"
          size="sm"
          className="task-history__trigger"
          aria-label="任务历史"
          title="任务历史"
          aria-expanded={historyOpen}
          aria-haspopup="dialog"
          aria-controls="task-history-popover"
          onClick={() => {
            if (!historyOpen) requestAnimationFrame(() => { if (useShell.getState().historyOpen) searchInputRef.current?.focus(); });
          }}
        >
          <Clock size={14} aria-hidden="true" />
          <span>历史</span>
        </Button>
      </PopoverTrigger>

      <PopoverContent
        ref={popoverRef}
        id="task-history-popover"
        className="task-history__popover"
        role="dialog"
        aria-label="任务历史"
        align="end"
        sideOffset={8}
        onOpenAutoFocus={event => {
          event.preventDefault();
          searchInputRef.current?.focus();
        }}
        onCloseAutoFocus={event => {
          event.preventDefault();
          if (useShell.getState().historyOpen) return;
          const opener = openerRef.current;
          openerRef.current = null;
          const active = document.activeElement;
          const closingPopover = event.currentTarget instanceof HTMLElement ? event.currentTarget : popoverRef.current;
          const focusLostOrInsidePopover =
            !active
            || active === document.body
            || active === document.documentElement
            || Boolean(closingPopover?.contains(active));
          if (!focusLostOrInsidePopover) return;
          const target = opener?.isConnected ? opener : document.getElementById('toggle-task-history');
          target?.focus();
        }}
        onPointerDownOutside={event => {
          if (hasNestedOpenOverlay()) event.preventDefault();
        }}
        onInteractOutside={event => {
          if (hasNestedOpenOverlay()) event.preventDefault();
        }}
        onEscapeKeyDown={event => {
          if (hasNestedOpenOverlay()) {
            event.preventDefault();
            return;
          }
          if (renamingId) {
            event.preventDefault();
            setRenamingId(null);
            return;
          }
          if (search && document.activeElement === searchInputRef.current) {
            event.preventDefault();
            setSearch('');
          }
        }}
      >
        <div className="task-history__header">
          <div className="task-history__title-wrap">
            <strong>任务历史</strong>
            <span className="task-history__count">
              {loading ? '读取中' : !workspace && error ? '读取失败' : `${shown.length}/${allTasks.length}`}
            </span>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="task-history__close"
            aria-label="关闭任务历史"
            onClick={() => setHistoryOpen(false)}
          >
            <X size={14} aria-hidden="true" />
          </Button>
        </div>

        <div className="task-history__controls">
          <label className="task-history__search">
            <Search size={13} aria-hidden="true" />
            <input
              ref={searchInputRef}
              id="task-search"
              type="search"
              aria-label="搜索任务"
              placeholder="搜索任务…"
              value={search}
              onChange={event => setSearch(event.target.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === 'Escape' && search) {
                  event.preventDefault();
                  event.stopPropagation();
                  setSearch('');
                }
              }}
            />
            {search ? (
              <button
                type="button"
                className="task-history__clear-search"
                aria-label="清除任务搜索"
                onClick={() => setSearch('')}
              >
                <X size={12} aria-hidden="true" />
              </button>
            ) : null}
          </label>

          <Select value={filter} onValueChange={value => setFilter(value as TaskFilter)}>
            <SelectTrigger className="task-history__filter-trigger" aria-label="筛选任务状态">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {FILTERS.map(item => (
                <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        {actionError ? (
          <p className="task-history__error" role="alert">{actionError}</p>
        ) : null}

        <div className="task-history__list">
          {loading ? (
            <div className="task-history__empty" role="status">
              <strong>正在读取任务…</strong>
            </div>
          ) : !workspace && error ? (
            <div className="task-history__empty" role="alert">
              <Bot size={18} aria-hidden="true" />
              <strong>任务读取失败</strong>
              <span>{error.message}</span>
            </div>
          ) : !shown.length ? (
            <div className="task-history__empty">
              <Bot size={18} aria-hidden="true" />
              <strong>{allTasks.length ? '没有匹配的任务' : '暂无任务'}</strong>
              <span>{allTasks.length ? '调整搜索或筛选条件。' : '创建任务后，它会记录在这里。'}</span>
            </div>
          ) : (
            shown.map(task => {
              const isCurrent = page === 'taskspace' && task.id === taskSpaceId;
              const isBusy = busyId === task.id;
              const statusLabel = task.archivedAt ? '已归档' : taskStatusLabels[task.status];
              const titleExpanded = expandedTitleId === task.id;
              const longTitle = task.title.length > 28;

              return (
                <div
                  key={task.id}
                  className={`task-history__row${isCurrent ? ' task-history__row--current' : ''}${titleExpanded ? ' task-history__row--expanded' : ''}`}
                >
                  {renamingId === task.id ? (
                    <form
                      className="task-history__rename-form"
                      onSubmit={event => {
                        event.preventDefault();
                        void submitRename(task.id);
                      }}
                    >
                      <input
                        ref={renameInputRef}
                        type="text"
                        aria-label="重命名任务标题"
                        maxLength={160}
                        value={renameValue}
                        disabled={isBusy}
                        onChange={event => setRenameValue(event.target.value)}
                      />
                      <Button type="submit" size="sm" disabled={isBusy}>保存</Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isBusy}
                        onClick={() => setRenamingId(null)}
                      >
                        取消
                      </Button>
                    </form>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="task-history__item-btn"
                        data-space-id={task.id}
                        data-task-id={task.id}
                        aria-current={isCurrent ? 'page' : undefined}
                        onClick={() => {
                          enterTaskSpace(task.id);
                          if (window.matchMedia?.('(max-width: 830px)')?.matches) {
                            requestAnimationFrame(() => {
                              if (!useShell.getState().historyOpen) {
                                document.getElementById('task-space-title')?.focus({ preventScroll: true });
                              }
                            });
                          }
                        }}
                      >
                        <span className={`task-history__dot task-history__dot--${task.status}`} aria-hidden="true" />
                        <span className="task-history__item-copy">
                          <strong title={task.title}>{task.title}</strong>
                          <small>{statusLabel} · {task.participants.length} Agent</small>
                        </span>
                      </button>
                      <div className="task-history__row-actions">
                        {longTitle ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="task-history__row-btn task-history__expand-btn"
                            aria-label={titleExpanded ? `收起完整标题 ${task.title}` : `查看完整标题 ${task.title}`}
                            title={titleExpanded ? '收起完整标题' : '查看完整标题'}
                            aria-expanded={titleExpanded}
                            onClick={() => setExpandedTitleId(current => (current === task.id ? null : task.id))}
                          >
                            {titleExpanded ? <ChevronUp size={13} aria-hidden="true" /> : <ChevronDown size={13} aria-hidden="true" />}
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="task-history__row-btn"
                          aria-label={`重命名 ${task.title}`}
                          title="重命名"
                          disabled={isBusy}
                          onClick={() => startRename(task)}
                        >
                          <Pencil size={13} aria-hidden="true" />
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="task-history__row-btn"
                          aria-label={task.archivedAt ? `取消归档 ${task.title}` : `归档 ${task.title}`}
                          title={task.archivedAt ? '取消归档' : '归档'}
                          disabled={isBusy}
                          onClick={() => void toggleArchive(task)}
                        >
                          {task.archivedAt ? <ArchiveRestore size={13} aria-hidden="true" /> : <Archive size={13} aria-hidden="true" />}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          className="task-history__row-btn task-history__row-btn--danger"
                          aria-label={`删除 ${task.title}`}
                          title="删除"
                          disabled={isBusy}
                          onClick={() => void removeTask(task)}
                        >
                          <Trash2 size={13} aria-hidden="true" />
                        </Button>
                      </div>
                    </>
                  )}
                </div>
              );
            })
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
