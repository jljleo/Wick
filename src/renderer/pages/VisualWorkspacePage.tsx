import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, ChevronDown, PanelLeft, Plus } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { AgentState } from '../../pi-contract.ts';
import type { TaskDetail, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../components/ui/popover.tsx';
import { CommandDock } from '../features/live/CommandDock.tsx';
import { handleHeaderDoubleClick, LiveViewport } from '../features/live/LiveViewport.tsx';
import { hasTaskDeliverable, ResultCard, type RecordsTab } from '../features/live/ResultCard.tsx';
import { TaskHistory } from '../features/live/TaskHistory.tsx';
import { TaskStatusIsland } from '../features/live/TaskStatusIsland.tsx';
import { useBrowserTree } from '../hooks/use-browser-tree.ts';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { api } from '../lib/api.ts';
import { formatTime } from '../lib/format.ts';
import { useShell } from '../stores/shell.ts';

/**
 * Primary visual-first workspace centered on the live browser viewport, spatial trajectory,
 * inline ResultCard/PendingForms/ModelFailureRecovery/records panel, and floating bottom CommandDock.
 */
export function VisualWorkspacePage({
  workspace,
  loading = false,
  error,
  agentState,
  agentLoading = false,
}: {
  workspace?: WorkspaceSnapshot;
  loading?: boolean;
  error?: Error | null;
  agentState?: AgentState;
  agentLoading?: boolean;
}) {
  const queryClient = useQueryClient();
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const openSettings = useShell(state => state.openSettings);
  const startNewTask = useShell(state => state.startNewTask);
  const railCollapsed = useShell(state => state.railCollapsed);
  const setRailCollapsed = useShell(state => state.setRailCollapsed);
  const taskRailOpen = useShell(state => state.taskRailOpen);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const narrow = useMediaQuery('(max-width: 830px)');

  const task = workspace?.tasks.find(item => item.id === taskSpaceId) ?? null;

  const [recordsOpen, setRecordsOpen] = useState(false);
  const [recordsTab, setRecordsTab] = useState<RecordsTab>('records');
  const [dismissedResultSig, setDismissedResultSig] = useState<string | null>(null);
  const [pendingHiddenSig, setPendingHiddenSig] = useState<string | null>(null);
  const [freshDetailFor, setFreshDetailFor] = useState<string | null>(null);
  const [lastRead, setLastRead] = useState<{ taskId: string; at: Date } | null>(null);
  const [titleTruncated, setTitleTruncated] = useState(false);
  const [fullTitleOpen, setFullTitleOpen] = useState(false);

  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const prevRenderTaskIdRef = useRef<string | null>(null);
  const cachedOnEntryRef = useRef<{ taskId: string; updatedAt: number } | null>(null);

  if (prevRenderTaskIdRef.current !== (task?.id ?? null)) {
    prevRenderTaskIdRef.current = task?.id ?? null;
    if (task?.id) {
      const cachedState = queryClient.getQueryState<TaskDetail>(['task', task.id]);
      cachedOnEntryRef.current = cachedState?.status === 'success' && cachedState.data?.task.id === task.id
        ? { taskId: task.id, updatedAt: cachedState.dataUpdatedAt }
        : null;
    } else {
      cachedOnEntryRef.current = null;
    }
  }

  const detail = useQuery({
    queryKey: ['task', task?.id],
    queryFn: () => api.getTask({ taskId: task!.id }),
    enabled: Boolean(task?.id),
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const browserTree = useBrowserTree();

  useEffect(() => {
    if (!task?.id) {
      setFreshDetailFor(null);
      setRecordsOpen(false);
      return;
    }
    const targetId = task.id;
    setFreshDetailFor(null);
    setRecordsOpen(false);
    setRecordsTab('records');

    const entryCache = cachedOnEntryRef.current;
    const currentState = queryClient.getQueryState<TaskDetail>(['task', targetId]);
    if (currentState?.status === 'success' && currentState.fetchStatus === 'idle' && currentState.data?.task.id === targetId) {
      if (entryCache?.taskId === targetId && currentState.dataUpdatedAt <= entryCache.updatedAt) {
        void detail.refetch({ cancelRefetch: true }).then(result => {
          if (!result.isError && result.data?.task.id === targetId && useShell.getState().taskSpaceId === targetId) {
            setFreshDetailFor(targetId);
          }
        }).catch(() => {});
      } else {
        setFreshDetailFor(targetId);
      }
    }

    return queryClient.getQueryCache().subscribe(event => {
      if (
        event.type === 'updated'
        && event.action.type === 'success'
        && !event.action.manual
        && event.query.queryKey[0] === 'task'
        && event.query.queryKey[1] === targetId
      ) {
        const next = queryClient.getQueryData<TaskDetail>(['task', targetId]);
        if (next?.task.id === targetId && useShell.getState().taskSpaceId === targetId) {
          setFreshDetailFor(targetId);
        }
      }
    });
  }, [queryClient, task?.id]);

  useEffect(() => {
    if (task?.id && detail.data?.task.id === task.id && !detail.isError && detail.dataUpdatedAt) {
      setLastRead({ taskId: task.id, at: new Date(detail.dataUpdatedAt) });
    }
  }, [task?.id, detail.data?.task.id, detail.isError, detail.dataUpdatedAt]);

  const resolvedDetail = task && detail.data?.task.id === task.id ? detail.data : undefined;
  const effectiveTask = resolvedDetail?.task ?? task;
  const detailReady = Boolean(task && resolvedDetail && freshDetailFor === task.id && !detail.isError);
  const lastReadForTask = task && lastRead?.taskId === task.id ? lastRead.at : null;

  useEffect(() => {
    setFullTitleOpen(false);
  }, [effectiveTask?.id]);

  useLayoutEffect(() => {
    const element = titleRef.current;
    if (!element || !effectiveTask) {
      setTitleTruncated(false);
      return;
    }
    const check = () => {
      const truncated = element.scrollWidth > element.clientWidth + 1;
      setTitleTruncated(truncated);
      if (!truncated) setFullTitleOpen(false);
    };
    check();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(check);
    observer.observe(element);
    return () => observer.disconnect();
  }, [effectiveTask?.id, effectiveTask?.title]);

  const confirmedResult = resolvedDetail?.runs.find(run => run.status === 'succeeded' && run.result) ?? null;
  const latestReply = resolvedDetail?.messages.findLast(message => message.role === 'assistant') ?? null;
  const resultSig = task
    ? `${task.id}:${confirmedResult?.id ?? ''}:${confirmedResult?.result ?? ''}:${latestReply?.id ?? ''}`
    : '';
  const pendingSig = task
    ? `${task.id}:${task.pending.map(item => item.request?.requestId ?? `${item.plan?.planId}:${item.plan?.revision}`).join(',')}`
    : '';
  const resultAvailable = Boolean(effectiveTask && hasTaskDeliverable(effectiveTask, resolvedDetail));
  const resultDismissed = Boolean(resultSig && dismissedResultSig === resultSig);
  const pendingHidden = Boolean(pendingSig && pendingHiddenSig === pendingSig);

  async function refreshAll() {
    if (!task) return;
    await Promise.all([
      detail.refetch({ cancelRefetch: true }),
      queryClient.invalidateQueries({ queryKey: ['workspace'] }),
    ]);
  }

  function openRecords(tab: RecordsTab = 'records') {
    setRecordsTab(tab);
    setRecordsOpen(true);
  }

  function hidePending() {
    setPendingHiddenSig(pendingSig);
    requestAnimationFrame(() => (
      document.querySelector<HTMLElement>('#dock-pending')
      ?? document.querySelector<HTMLElement>('#dock-trajectory')
    )?.focus());
  }

  function dismissResult() {
    setDismissedResultSig(resultSig);
    requestAnimationFrame(() => (
      document.querySelector<HTMLElement>('#dock-result')
      ?? document.querySelector<HTMLElement>('#dock-trajectory')
    )?.focus());
  }

  function reopenResult() {
    setDismissedResultSig(null);
    setRecordsOpen(false);
    requestAnimationFrame(() => (
      document.querySelector<HTMLElement>('#result-card button')
      ?? document.querySelector<HTMLElement>('.dynamic-island button[aria-label="收起结果卡"]')
    )?.focus());
  }

  function focusPending() {
    setPendingHiddenSig(null);
    setRecordsOpen(false);
    requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(
        '#task-pending input:not(:disabled), #task-pending textarea:not(:disabled)',
      )
        ?? document.querySelector<HTMLElement>(
          '#task-pending button:not(:disabled)',
        )
        ?? document.querySelector<HTMLElement>('#task-pending .pending-form');
      target?.scrollIntoView?.({ block: 'nearest' });
      target?.focus();
    });
  }

  const showNavToggle = narrow || railCollapsed;
  const navToggle = showNavToggle ? (
    <Button
      id="toggle-task-nav"
      type="button"
      variant="outline"
      size="sm"
      className="visual-workspace__nav-toggle"
      aria-label={narrow ? (taskRailOpen ? '关闭侧边栏' : '打开侧边栏') : '展开侧边栏'}
      aria-expanded={narrow ? taskRailOpen : !railCollapsed}
      onClick={() => {
        if (narrow) setTaskRailOpen(!taskRailOpen);
        else setRailCollapsed(false);
      }}
    >
      <PanelLeft size={14} aria-hidden="true" />
      <span>浏览器</span>
    </Button>
  ) : null;

  const createButton = (
    <Button
      id="toggle-messages"
      type="button"
      variant="outline"
      size="sm"
      aria-label="新建任务"
      title="新建任务"
      disabled={!workspace}
      onClick={() => startNewTask()}
    >
      <Plus size={14} aria-hidden="true" />
      <span>新建任务</span>
    </Button>
  );

  const browserConnected = (browserTree.data?.browsers.length ?? 0) > 0;
  const hasConfiguredModel = (agentState?.catalog ?? []).some(provider => provider.configured && provider.models.length > 0);
  const modelMissing = !agentLoading && Boolean(agentState) && !hasConfiguredModel;

  const commandDock = (
    <CommandDock
      workspace={workspace}
      task={effectiveTask}
      detail={resolvedDetail}
      detailReady={detailReady}
      detailError={Boolean(task && detail.isError)}
      agentState={agentState}
      agentLoading={agentLoading}
      browserTree={browserTree.data}
      onFocusPending={focusPending}
    />
  );

  if (!task || !effectiveTask) {
    return (
      <section id="page-task-space" className="visual-workspace visual-workspace--empty-shell">
        <header className="visual-workspace__header" onDoubleClick={handleHeaderDoubleClick}>
          <div className="visual-workspace__identity">
            {navToggle}
          </div>
          <div className="visual-workspace__actions">
            <TaskHistory workspace={workspace} loading={loading} error={error} />
            {!workspace ? createButton : null}
          </div>
        </header>
        <div className="visual-workspace__empty-wrap">
          {loading && !workspace ? (
            <p className="page-loading muted">正在读取工作区…</p>
          ) : !workspace && error ? (
            <div className="visual-workspace__empty-card" role="status">
              <span className="visual-workspace__empty-icon" aria-hidden="true">
                <Bot size={26} />
              </span>
              <strong>暂时无法读取工作区</strong>
              <p>请使用上方“重新读取”恢复任务记录。</p>
            </div>
          ) : (
            <div className="visual-workspace__empty-card">
              <span className="visual-workspace__empty-icon" aria-hidden="true">
                <Bot size={26} />
              </span>
              <h1 id="task-space-title" tabIndex={-1}>从一个任务开始</h1>
              <p>连接浏览器与模型后，即可直接观察页面实时画面、空间轨迹并随时介入。</p>
              <ol className="visual-workspace__prep-steps" aria-label="首次使用准备步骤">
                <li className={browserConnected ? 'is-ready' : undefined}>
                  <span>1. 连接浏览器</span>
                  <small>{browserConnected ? '已连接' : '待连接'}</small>
                </li>
                <li className={hasConfiguredModel ? 'is-ready' : undefined}>
                  <span>2. 连接模型</span>
                  <small>{modelMissing ? '未连接' : hasConfiguredModel ? '已就绪' : '检查中'}</small>
                </li>
              </ol>
              {modelMissing ? (
                <Button id="empty-connect-model" type="button" onClick={() => openSettings('providers')}>连接模型</Button>
              ) : (
                <Button type="button" variant="secondary" onClick={() => startNewTask()}>新建第一个任务</Button>
              )}
            </div>
          )}
        </div>
        {commandDock}
      </section>
    );
  }

  return (
    <section id="page-task-space" className="visual-workspace" data-task-id={effectiveTask.id}>
      {detail.isError ? (
        <div id="task-read-error" className="visual-workspace__read-error">
          <span id="task-read-status" role="status">
            {`暂时无法读取任务。${lastReadForTask ? `显示上次成功读取（${formatTime(lastReadForTask.toISOString())}）的状态。` : ''}`}
          </span>
          <button id="task-read-retry" className="text-button" type="button" onClick={() => void refreshAll()}>
            重试
          </button>
        </div>
      ) : null}

      <div className="visual-workspace__stage">
        <LiveViewport
          task={effectiveTask}
          detail={resolvedDetail}
          browserTree={browserTree.data}
          chromeLeading={(
            <>
              {navToggle}
              <h1 ref={titleRef} id="task-space-title" tabIndex={-1} title={effectiveTask.title}>{effectiveTask.title}</h1>
              {titleTruncated ? (
                <Popover open={fullTitleOpen} onOpenChange={setFullTitleOpen}>
                  <PopoverTrigger asChild>
                    <button
                      id="task-title-expand"
                      type="button"
                      className="visual-workspace__title-expand"
                      aria-label="查看完整标题"
                      title="查看完整标题"
                      aria-expanded={fullTitleOpen}
                      aria-controls="task-title-popover"
                    >
                      <ChevronDown size={13} aria-hidden="true" />
                    </button>
                  </PopoverTrigger>
                  <PopoverContent
                    id="task-title-popover"
                    className="visual-workspace__title-popover"
                    role="dialog"
                    aria-label="完整任务标题"
                    align="start"
                    sideOffset={6}
                  >
                    <p>{effectiveTask.title}</p>
                  </PopoverContent>
                </Popover>
              ) : null}
              {effectiveTask.archivedAt ? (
                <Badge variant="outline" className="visual-workspace__badge visual-workspace__badge--idle">
                  已归档
                </Badge>
              ) : null}
            </>
          )}
          chromeActions={(
            <>
              <TaskHistory workspace={workspace} loading={loading} error={error} />
              {createButton}
            </>
          )}
        >
          <TaskStatusIsland
            task={effectiveTask}
            recordsOpen={recordsOpen}
            onToggleRecords={() => setRecordsOpen(current => !current)}
            resultAvailable={resultAvailable}
            resultDismissed={resultDismissed}
            onReopenResult={reopenResult}
            onDismissResult={dismissResult}
            pendingHidden={pendingHidden}
            onReopenPending={focusPending}
            onHidePending={hidePending}
            open={recordsOpen
              || (resultAvailable && !resultDismissed)
              || (!pendingHidden && effectiveTask.pending.length > 0)
              || Boolean(effectiveTask.failure || effectiveTask.browserOutcomeUncertain)}
            workspaceBusy={workspace?.busy ?? false}
          >
            <ResultCard
              task={effectiveTask}
              detail={resolvedDetail}
              detailReady={detailReady}
              detailError={Boolean(detail.isError)}
              recordsOpen={recordsOpen}
              recordsTab={recordsTab}
              onRecordsTabChange={setRecordsTab}
              onOpenRecords={openRecords}
              onCloseRecords={() => setRecordsOpen(false)}
              resultDismissed={resultDismissed}
              pendingHidden={pendingHidden}
              onHidePending={hidePending}
              onRefreshAll={refreshAll}
            />
          </TaskStatusIsland>
          {commandDock}
        </LiveViewport>
      </div>
    </section>
  );
}
