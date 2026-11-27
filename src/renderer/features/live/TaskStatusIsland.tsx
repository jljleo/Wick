import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronUp, Pause, Square, X } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { TaskSummary } from '../../../workspace-contract.ts';
import { api } from '../../lib/api.ts';
import { taskStatusLabels } from '../../lib/format.ts';
import { stripMarkdownInline } from '../../lib/markdown.tsx';
import { useShell } from '../../stores/shell.ts';
import { commandDockTaskAction, isTaskActive } from '../tasks/task-message-gate.ts';

function statusTone(task: TaskSummary) {
  if (task.status === 'waiting' || task.status === 'paused') return 'warn';
  if (task.status === 'failed' || task.status === 'cancelled' || task.status === 'interrupted') return 'danger';
  if (task.status === 'succeeded') return 'ok';
  if (task.status === 'running') return 'live';
  return 'idle';
}

export function TaskStatusIsland({
  task,
  recordsOpen,
  onToggleRecords,
  resultAvailable,
  resultDismissed,
  onReopenResult,
  onDismissResult,
  pendingHidden,
  onReopenPending,
  onHidePending,
  open,
  workspaceBusy = false,
  children,
}: {
  task: TaskSummary;
  recordsOpen: boolean;
  onToggleRecords: () => void;
  resultAvailable: boolean;
  resultDismissed: boolean;
  onReopenResult: () => void;
  onDismissResult?: () => void;
  pendingHidden: boolean;
  onReopenPending: () => void;
  onHidePending?: () => void;
  open: boolean;
  workspaceBusy?: boolean;
  children?: ReactNode;
}) {
  const queryClient = useQueryClient();
  const notify = useShell(state => state.notify);
  const commandBusy = useShell(state => Object.values(state.sendOperations).some(Boolean));
  const [action, setAction] = useState<'pause' | 'stop' | null>(null);
  const [actionError, setActionError] = useState('');
  const generationRef = useRef(0);
  const actionLockRef = useRef(false);

  useEffect(() => {
    generationRef.current += 1;
    actionLockRef.current = false;
    setAction(null);
    setActionError('');
  }, [task.id]);

  const activeTask = isTaskActive(task);
  const showAction = Boolean(task.action && (activeTask || !resultAvailable || resultDismissed || recordsOpen));
  const blockingReason = commandDockTaskAction(task, task.primarySessionId, workspaceBusy).reason;
  const rawStatusDetail = blockingReason || (showAction ? task.action : '');
  const statusDetail = rawStatusDetail ? stripMarkdownInline(rawStatusDetail) : '';

  async function runAction(kind: 'pause' | 'stop') {
    if (!activeTask || actionLockRef.current || action || commandBusy) return;
    const generation = generationRef.current;
    actionLockRef.current = true;
    setAction(kind);
    setActionError('');
    try {
      if (kind === 'pause') await api.pauseTask({ taskId: task.id });
      else await api.cancelTask({ taskId: task.id });
      if (generationRef.current === generation) {
        void Promise.all([
          queryClient.invalidateQueries({ queryKey: ['task', task.id] }),
          queryClient.invalidateQueries({ queryKey: ['workspace'] }),
        ]).catch(() => {});
      }
    } catch (cause) {
      if (generationRef.current !== generation) return;
      const message = cause instanceof Error ? cause.message : kind === 'pause' ? '暂停任务失败。' : '停止任务失败。';
      setActionError(message);
      notify(message);
    } finally {
      if (generationRef.current === generation) {
        actionLockRef.current = false;
        setAction(null);
      }
    }
  }

  const variant = task.failure || task.browserOutcomeUncertain
    ? 'failure'
    : !pendingHidden && task.pending.length > 0
      ? 'pending'
      : open
        ? 'result'
        : 'running';
  const showPendingClose = !recordsOpen && !pendingHidden && task.pending.length > 0 && Boolean(onHidePending);
  const showResultClose = !recordsOpen && !showPendingClose && resultAvailable && !resultDismissed && Boolean(onDismissResult);

  return (
    <div
      className={`dynamic-island dynamic-island--${variant} ${open ? 'is-open' : 'is-pill'}`}
      aria-label="任务状态与结果"
      aria-live="polite"
    >
      <div className="dynamic-island__header">
      <div className="dynamic-island__info">
        <span className={`dynamic-island__dot dynamic-island__dot--${statusTone(task)}`} aria-hidden="true" />
        <span className="dynamic-island__state">{taskStatusLabels[task.status]}</span>
        {actionError ? (
          <span className="dynamic-island__error" title={actionError}>{actionError}</span>
        ) : statusDetail ? (
          <span className="dynamic-island__action" title={statusDetail}>{statusDetail}</span>
        ) : task.error && !open ? (
          <span className="dynamic-island__error" title={task.error}>{task.error}</span>
        ) : null}
      </div>
      <div className="dynamic-island__actions">
        {activeTask ? (
          <>
            <button
              id="dock-pause"
              type="button"
              className="dynamic-island__button"
              disabled={action !== null || commandBusy}
              onClick={() => void runAction('pause')}
            >
              <Pause size={12} aria-hidden="true" />
              <span>{action === 'pause' ? '暂停中' : '暂停'}</span>
            </button>
            <button
              id="dock-stop"
              type="button"
              className="dynamic-island__button dynamic-island__button--danger"
              disabled={action !== null || commandBusy}
              onClick={() => void runAction('stop')}
            >
              <Square size={11} aria-hidden="true" />
              <span>{action === 'stop' ? '停止中' : '停止'}</span>
            </button>
          </>
        ) : null}
        {pendingHidden && task.pending.length > 0 ? (
          <button
            id="dock-pending"
            type="button"
            className="dynamic-island__button dynamic-island__button--warn"
            onClick={onReopenPending}
          >
            待处理 ({task.pending.length})
          </button>
        ) : null}
        {resultAvailable && resultDismissed && !recordsOpen ? (
          <button id="dock-result" type="button" className="dynamic-island__button" onClick={onReopenResult}>
            结果
          </button>
        ) : null}
        <button
          id="dock-trajectory"
          type="button"
          className="dynamic-island__button"
          aria-expanded={recordsOpen}
          aria-controls="task-records-panel"
          aria-label={recordsOpen ? '收起轨迹' : '轨迹'}
          onClick={onToggleRecords}
        >
          <span>轨迹</span>
          {recordsOpen ? <ChevronUp size={12} aria-hidden="true" /> : <ChevronDown size={12} aria-hidden="true" />}
        </button>
        {showPendingClose ? (
          <button
            type="button"
            className="dynamic-island__button dynamic-island__button--close"
            aria-label="暂时收起待办"
            title="暂时收起待办"
            onClick={onHidePending}
          >
            <X size={13} aria-hidden="true" />
          </button>
        ) : showResultClose ? (
          <button
            type="button"
            className="dynamic-island__button dynamic-island__button--close"
            aria-label="收起结果卡"
            title="收起结果卡"
            onClick={onDismissResult}
          >
            <X size={13} aria-hidden="true" />
          </button>
        ) : null}
      </div>
      </div>
      {open ? <div className="dynamic-island__content">{children}</div> : null}
    </div>
  );
}
