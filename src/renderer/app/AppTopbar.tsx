import { ChevronRight, PanelLeft } from 'lucide-react';
import type { WorkspaceSnapshot } from '../../workspace-contract.ts';
import { useShell } from '../stores/shell.ts';

export function AppTopbar({ workspace }: { workspace?: WorkspaceSnapshot }) {
  const page = useShell(state => state.page);
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const taskRailOpen = useShell(state => state.taskRailOpen);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const currentTask = page === 'taskspace' ? workspace?.tasks.find(task => task.id === taskSpaceId) : undefined;
  const section = page === 'usage' ? '用量' : currentTask?.title ?? '新任务';

  return (
    <header className="topbar">
      <button id="toggle-task-nav" className="topbar__task-nav" type="button"
        aria-label={taskRailOpen ? '关闭任务导航' : '打开任务导航'}
        aria-expanded={taskRailOpen} onClick={() => setTaskRailOpen(!taskRailOpen)}>
        <PanelLeft size={14} aria-hidden="true"/><span>任务</span>
      </button>
      <nav className="topbar__breadcrumb" aria-label="当前位置">
        <span className="topbar__crumb-root">工作空间</span>
        <ChevronRight size={13} aria-hidden="true"/>
        <strong aria-current="page" title={section}>{section}</strong>
      </nav>
    </header>
  );
}
