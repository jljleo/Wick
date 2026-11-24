import { useQuery } from '@tanstack/react-query';
import { Bot } from 'lucide-react';
import type { BrowserTreeSnapshot } from '../../browser-bridge-contract.ts';
import type { WorkspaceSnapshot } from '../../workspace-contract.ts';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { LiveViewport } from '../features/live/LiveViewport.tsx';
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
 * Primary visual-first workspace centered on the live browser viewport and spatial trajectory.
 */
export function VisualWorkspacePage({ workspace }: { workspace: WorkspaceSnapshot }) {
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const openTask = useShell(state => state.openTask);
  const setNewTaskOpen = useShell(state => state.setNewTaskOpen);

  const task = workspace.tasks.find(item => item.id === taskSpaceId) ?? null;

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
    enabled: Boolean(task?.id),
    refetchInterval: 2000,
    refetchIntervalInBackground: false,
  });

  if (!task) {
    return (
      <section id="page-task-space" className="visual-workspace visual-workspace--empty">
        <div className="visual-workspace__empty-card">
          <span className="visual-workspace__empty-icon" aria-hidden="true">
            <Bot size={26} />
          </span>
          <h1 id="task-space-title" tabIndex={-1}>从一个任务开始</h1>
          <p>连接浏览器后，在这里直接观察页面实时画面、空间轨迹并随时介入。</p>
          <Button type="button" onClick={() => setNewTaskOpen(true)}>新建第一个任务</Button>
        </div>
      </section>
    );
  }

  return (
    <section id="page-task-space" className="visual-workspace" data-task-id={task.id}>
      <header className="visual-workspace__header">
        <div className="visual-workspace__identity">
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
          detail={detail.data?.task.id === task.id ? detail.data : undefined}
          browserTree={browserTree.data}
        />
      </div>

      <footer className="visual-workspace__footer" aria-live="polite">
        <span className="visual-workspace__action-text">{task.action}</span>
        {task.error ? <span className="visual-workspace__error-text">{task.error}</span> : null}
      </footer>
    </section>
  );
}
