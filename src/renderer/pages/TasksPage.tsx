import type { WorkspaceSnapshot } from '../../workspace-contract.ts';
import { EmptyNote } from '../components/ui.tsx';
import { TaskCard } from '../features/tasks/TaskCards.tsx';
import { useShell } from '../stores/shell.ts';

export function TasksPage({ workspace }: { workspace: WorkspaceSnapshot }) {
  const selectedProjectId = useShell(state => state.selectedProjectId);
  const tasks = workspace.tasks
    .filter(task => !selectedProjectId || task.projectId === selectedProjectId)
    .slice()
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  const active = tasks.filter(task => !['succeeded', 'cancelled'].includes(task.status));
  const history = tasks.filter(task => ['succeeded', 'cancelled'].includes(task.status));

  return (
    <section id="page-tasks">
      <header className="page-heading"><div><h1>任务</h1></div></header>
      <div id="task-grid" className="task-groups">
        <section className="task-group">
          <div className="section-heading"><h2>活跃任务</h2><span id="active-task-count" className="muted small">{active.length} 项</span></div>
          <div id="task-active" className="task-grid">
            {active.length ? active.map(task => <TaskCard key={task.id} task={task} projects={workspace.projects} />) : <EmptyNote>当前没有活跃任务</EmptyNote>}
          </div>
        </section>
        <section className="task-group">
          <div className="section-heading"><h2>历史成果与记录</h2><span id="history-task-count" className="muted small">{history.length} 项</span></div>
          <div id="task-history" className="task-grid">
            {history.length ? history.map(task => <TaskCard key={task.id} task={task} projects={workspace.projects} history />) : <EmptyNote>暂无历史成果或记录</EmptyNote>}
          </div>
        </section>
      </div>
    </section>
  );
}
