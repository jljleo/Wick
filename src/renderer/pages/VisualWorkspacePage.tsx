import { useQuery } from '@tanstack/react-query';
import { Bot, PanelLeft, Plus } from 'lucide-react';
import type { BrowserTreeSnapshot } from '../../browser-bridge-contract.ts';
import type { AgentState } from '../../pi-contract.ts';
import type { WorkspaceSnapshot } from '../../workspace-contract.ts';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { CommandDock } from '../features/live/CommandDock.tsx';
import { LiveViewport } from '../features/live/LiveViewport.tsx';
import { TaskHistory } from '../features/live/TaskHistory.tsx';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { api } from '../lib/api.ts';
import { taskStatusLabels } from '../lib/format.ts';
import { useShell } from '../stores/shell.ts';

const EMPTY_BROWSER_TREE: BrowserTreeSnapshot = {
  running: false,
  port: null,
  error: null,
  browsers: [],
};

function statusToneClass(status: string) {
  if (status === 'waiting' || status === 'paused') return 'visual-workspace__badge--warn';
  if (status === 'failed' || status === 'cancelled' || status === 'interrupted') return 'visual-workspace__badge--danger';
  if (status === 'succeeded') return 'visual-workspace__badge--ok';
  if (status === 'running') return 'visual-workspace__badge--live';
  return 'visual-workspace__badge--idle';
}

/**
 * Primary visual-first workspace centered on the live browser viewport, spatial trajectory,
 * and floating bottom CommandDock.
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
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const openTask = useShell(state => state.openTask);
  const startNewTask = useShell(state => state.startNewTask);
  const railCollapsed = useShell(state => state.railCollapsed);
  const setRailCollapsed = useShell(state => state.setRailCollapsed);
  const taskRailOpen = useShell(state => state.taskRailOpen);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const narrow = useMediaQuery('(max-width: 830px)');

  const task = workspace?.tasks.find(item => item.id === taskSpaceId) ?? null;

  const detail = useQuery({
    queryKey: ['task', task?.id],
    queryFn: () => api.getTask({ taskId: task!.id }),
    enabled: Boolean(task?.id),
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
  });

  const browserTree = useQuery({
    queryKey: ['browser-tree'],
    queryFn: async () => (await api.getBrowserTree?.()) ?? EMPTY_BROWSER_TREE,
    refetchInterval: 2000,
    refetchIntervalInBackground: false,
  });

  const resolvedDetail = detail.data?.task.id === task?.id ? detail.data : undefined;
  const detailReady = Boolean(task && resolvedDetail && !detail.isError);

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
      disabled={!workspace}
      onClick={() => startNewTask()}
    >
      <Plus size={14} aria-hidden="true" />
      <span>新建任务</span>
    </Button>
  );

  const commandDock = (
    <CommandDock
      workspace={workspace}
      task={task}
      detail={resolvedDetail}
      detailReady={detailReady}
      detailError={Boolean(task && detail.isError)}
      agentState={agentState}
      agentLoading={agentLoading}
      browserTree={browserTree.data}
    />
  );

  if (!task) {
    return (
      <section id="page-task-space" className="visual-workspace visual-workspace--empty-shell">
        <header className="visual-workspace__header">
          <div className="visual-workspace__identity">
            {navToggle}
          </div>
          <div className="visual-workspace__actions">
            <TaskHistory workspace={workspace} loading={loading} error={error} />
            {createButton}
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
              <p>连接浏览器后，在这里直接观察页面实时画面、空间轨迹并随时介入。</p>
              <Button type="button" onClick={() => startNewTask()}>新建第一个任务</Button>
            </div>
          )}
        </div>
        {commandDock}
      </section>
    );
  }

  return (
    <section id="page-task-space" className="visual-workspace" data-task-id={task.id}>
      <header className="visual-workspace__header">
        <div className="visual-workspace__identity">
          {navToggle}
          <h1 id="task-space-title" tabIndex={-1} title={task.title}>{task.title}</h1>
          <Badge variant="outline" className={`visual-workspace__badge ${statusToneClass(task.status)}`}>
            <span className="visual-workspace__badge-dot" aria-hidden="true" />
            <span>{taskStatusLabels[task.status]}</span>
          </Badge>
          {task.archivedAt ? (
            <Badge variant="outline" className="visual-workspace__badge visual-workspace__badge--idle">
              已归档
            </Badge>
          ) : null}
        </div>
        <div className="visual-workspace__actions">
          <TaskHistory workspace={workspace} loading={loading} error={error} />
          {createButton}
          {task.pending.length > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="visual-workspace__pending-trigger"
              onClick={event => openTask(task.id, event.currentTarget, 'overview')}
            >
              待处理 ({task.pending.length})
            </Button>
          ) : null}
          {task.browserOutcomeUncertain || task.status === 'failed' ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="visual-workspace__records-trigger"
              onClick={event => openTask(task.id, event.currentTarget, 'evidence')}
            >
              查看工作记录
            </Button>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="visual-workspace__details"
            onClick={event => openTask(task.id, event.currentTarget, 'overview')}
          >
            管理任务
          </Button>
        </div>
      </header>

      <div className="visual-workspace__stage">
        <LiveViewport
          task={task}
          detail={resolvedDetail}
          browserTree={browserTree.data}
        />
      </div>

      {commandDock}
    </section>
  );
}
