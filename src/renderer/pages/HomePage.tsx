import { useEffect, useRef } from 'react';
import type { WorkspaceSnapshot } from '../../workspace-contract.ts';
import { useShell } from '../stores/shell.ts';
import { AlertCard, MonitorCard } from '../features/tasks/TaskCards.tsx';
import { EmptyNote } from '../components/ui.tsx';

export function HomePage({ workspace }: { workspace: WorkspaceSnapshot }) {
  const focusedTaskId = useRef<string | null>(null);
  const selectedProjectId = useShell(state => state.selectedProjectId);
  const tasks = workspace.tasks.filter(task => !selectedProjectId || task.projectId === selectedProjectId);
  const alerts = tasks
    .filter(task => task.pending.length || ['failed', 'interrupted'].includes(task.status))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const running = tasks.filter(task => task.status === 'running').sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const awaiting = alerts.filter(task => task.pending.length).length;

  useEffect(() => {
    const taskId = focusedTaskId.current;
    if (!taskId || document.activeElement !== document.body) return;
    const replacement = [...document.querySelectorAll<HTMLElement>(`[data-task-id="${CSS.escape(taskId)}"]`)]
      .find(node => node.getClientRects().length);
    (replacement ?? document.getElementById('main'))?.focus({ preventScroll: true });
  });

  return (
    <section id="page-home" onFocusCapture={event => {
      focusedTaskId.current = (event.target as HTMLElement).closest<HTMLElement>('[data-task-id]')?.dataset.taskId ?? null;
    }}>
      <header className="page-heading">
        <div>
          <h1>首页</h1>
          <p id="home-summary" className="muted">{awaiting} 项待处理 · {alerts.length - awaiting} 项异常 · {running.length} 项运行中</p>
        </div>
      </header>
      <div id="home-alerts" className="home-alerts">
        {alerts.map(task => <AlertCard key={task.id} task={task} projects={workspace.projects} />)}
      </div>
      <section className="home-monitor">
        <div className="section-heading"><h2>正在执行</h2></div>
        <div id="home-running" className="monitor-grid">
          {running.length
            ? running.map(task => <MonitorCard key={task.id} task={task} projects={workspace.projects} />)
            : <EmptyNote>{alerts.length ? '没有其他正在执行的任务' : '当前没有活跃任务。新建任务后，这里会显示真实执行状态。'}</EmptyNote>}
        </div>
      </section>
    </section>
  );
}
