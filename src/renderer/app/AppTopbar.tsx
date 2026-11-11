import { useQueryClient } from '@tanstack/react-query';
import { ChevronRight, FolderPlus, PanelLeft, Trash2 } from 'lucide-react';
import type { WorkspaceProject, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { api } from '../lib/api.ts';
import { useShell } from '../stores/shell.ts';
import { ProjectPicker } from '../features/projects/ProjectPicker.tsx';
import { useConfirmAction } from '../hooks/use-confirm-action.tsx';

export function AppTopbar({ workspace, loading, onProjectAdded, onProjectDeleted }: {
  workspace?: WorkspaceSnapshot;
  loading: boolean;
  onProjectAdded: (project: WorkspaceProject) => void;
  onProjectDeleted: (id: string) => void;
}) {
  const page = useShell(state => state.page);
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const selectedProjectId = useShell(state => state.selectedProjectId);
  const setSelectedProjectId = useShell(state => state.setSelectedProjectId);
  const taskRailOpen = useShell(state => state.taskRailOpen);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const notify = useShell(state => state.notify);
  const queryClient = useQueryClient();
  const confirmAction = useConfirmAction();
  const selected = workspace?.projects.find(project => project.id === selectedProjectId);
  const currentTask = page === 'taskspace' ? workspace?.tasks.find(task => task.id === taskSpaceId) : undefined;
  const section = page === 'agents' ? 'Agent 管理' : page === 'usage' ? '用量' : currentTask?.title ?? '新任务';

  async function deleteProject() {
    if (!selected) return;
    const targetId = selected.id;
    if (!await confirmAction({ title: '删除所选项目？', description: '将删除项目及其本地工作记录。此操作不可撤销，不会删除项目源代码。', confirmLabel: '删除项目' })) return;
    try {
      await api.deleteProject({ id: targetId });
      onProjectDeleted(targetId);
      if (useShell.getState().selectedProjectId === targetId) setSelectedProjectId('');
      await queryClient.invalidateQueries({ queryKey: ['workspace'] });
    } catch (error) {
      notify(error instanceof Error ? error.message : '删除项目失败。');
    }
  }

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
      <div className="top-actions">
        <span className="project-label">项目</span>
        <ProjectPicker projects={workspace?.projects ?? []} selectedId={selectedProjectId} onSelect={setSelectedProjectId} disabled={loading} />
        <button id="project-add" className="text-button topbar__project-action" type="button" aria-label="添加本机项目" onClick={async () => {
          try {
            const picked = await api.chooseProjectDirectory();
            if (!picked) return;
            const project = await api.addProject({ selectionId: picked.selectionId });
            onProjectAdded(project);
            setSelectedProjectId(project.id);
          } catch (error) {
            notify(error instanceof Error ? error.message : '添加项目失败。');
          }
        }}><FolderPlus aria-hidden="true"/><span className="topbar__project-action-label">添加项目</span></button>
        {selected ? <button id="project-delete" className="text-button danger-text topbar__project-action" type="button" onClick={deleteProject}><Trash2 aria-hidden="true"/><span className="topbar__project-action-label">删除项目</span></button> : null}

      </div>
    </header>
  );
}
