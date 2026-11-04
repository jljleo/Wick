import { Plus } from 'lucide-react';
import { useQueryClient } from '@tanstack/react-query';
import type { WorkspaceProject, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { Button } from '../components/ui.tsx';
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
  const selectedProjectId = useShell(state => state.selectedProjectId);
  const setSelectedProjectId = useShell(state => state.setSelectedProjectId);
  const setNewTaskOpen = useShell(state => state.setNewTaskOpen);
  const notify = useShell(state => state.notify);
  const queryClient = useQueryClient();
  const confirmAction = useConfirmAction();
  const selected = workspace?.projects.find(project => project.id === selectedProjectId);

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
      <div className="top-actions">
        <span className="project-label">项目</span>
        <ProjectPicker projects={workspace?.projects ?? []} selectedId={selectedProjectId} onSelect={setSelectedProjectId} disabled={loading} />
        <button className="text-button" type="button" aria-label="添加本机项目" onClick={async () => {
          try {
            const picked = await api.chooseProjectDirectory();
            if (!picked) return;
            const project = await api.addProject({ selectionId: picked.selectionId });
            onProjectAdded(project);
            setSelectedProjectId(project.id);
          } catch (error) {
            notify(error instanceof Error ? error.message : '添加项目失败。');
          }
        }}>添加项目</button>
        {selected ? <button id="project-delete" className="text-button danger-text" type="button" onClick={deleteProject}>删除项目</button> : null}
        <Button id="toggle-messages" variant="primary" disabled={!workspace?.projects.length} onClick={() => setNewTaskOpen(true)}>
          <Plus aria-hidden="true" />新建任务
        </Button>
      </div>
    </header>
  );
}
