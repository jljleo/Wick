import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceProject } from '../../workspace-contract.ts';
import { api } from '../lib/api.ts';
import { useShell } from '../stores/shell.ts';
import { AppRail } from './AppRail.tsx';
import { AppTopbar } from './AppTopbar.tsx';
import { Toast } from './Toast.tsx';
import { HomePage } from '../pages/HomePage.tsx';
import { TasksPage } from '../pages/TasksPage.tsx';
import { AgentsPage } from '../pages/AgentsPage.tsx';
import { UsagePage } from '../pages/UsagePage.tsx';
import { NewTaskDialog } from '../features/tasks/NewTaskDialog.tsx';
import { TaskDetailDialog } from '../features/tasks/TaskDetailDialog.tsx';
import { SettingsDialog } from '../features/settings/SettingsDialog.tsx';

export function App() {
  const page = useShell(state => state.page);
  const selectedProjectId = useShell(state => state.selectedProjectId);
  const setSelectedProjectId = useShell(state => state.setSelectedProjectId);
  const openSettings = useShell(state => state.openSettings);
  const [pendingProjects, setPendingProjects] = useState<WorkspaceProject[]>([]);
  const workspace = useQuery({
    queryKey: ['workspace'],
    queryFn: () => api.getWorkspace(),
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
  });
  const agent = useQuery({
    queryKey: ['agent-state'],
    queryFn: () => api.getAgentState(),
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
  });
  const missingProject = useRef<{ id: string; misses: number } | null>(null);
  const effectiveWorkspace = useMemo(() => {
    if (!workspace.data || !pendingProjects.length) return workspace.data;
    const current = new Set(workspace.data.projects.map(project => project.id));
    const missing = pendingProjects.filter(project => !current.has(project.id));
    return missing.length ? { ...workspace.data, projects: [...workspace.data.projects, ...missing] } : workspace.data;
  }, [pendingProjects, workspace.data]);

  useEffect(() => {
    if (!workspace.data || !pendingProjects.length) return;
    const current = new Set(workspace.data.projects.map(project => project.id));
    const next = pendingProjects.filter(project => !current.has(project.id));
    if (next.length !== pendingProjects.length) setPendingProjects(next);
  }, [pendingProjects, workspace.data]);

  useEffect(() => {
    if (!selectedProjectId || !effectiveWorkspace || workspace.isFetching || workspace.error) return;
    if (effectiveWorkspace.projects.some(project => project.id === selectedProjectId)) {
      missingProject.current = null;
      return;
    }
    const misses = missingProject.current?.id === selectedProjectId ? missingProject.current.misses + 1 : 1;
    missingProject.current = { id: selectedProjectId, misses };
    if (misses > 1) setSelectedProjectId('');
  }, [effectiveWorkspace, selectedProjectId, setSelectedProjectId, workspace.error, workspace.isFetching]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key === ',' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        openSettings('general');
      }
    };
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, [openSettings]);

  return (
    <>
      <AppRail />
      <div className="shell">
        <AppTopbar
          workspace={effectiveWorkspace}
          loading={workspace.isPending}
          onProjectAdded={project => setPendingProjects(current => current.some(item => item.id === project.id) ? current : [...current, project])}
          onProjectDeleted={id => setPendingProjects(current => current.filter(project => project.id !== id))}
        />
        <p id="app-error" className="app-error" role="alert" hidden={!workspace.error}>{workspace.error?.message}</p>
        <main id="main" tabIndex={-1}>
          {workspace.isPending ? <p className="page-loading muted">正在读取工作区…</p> : null}
          {effectiveWorkspace && page === 'home' ? <HomePage workspace={effectiveWorkspace} /> : null}
          {effectiveWorkspace && page === 'tasks' ? <TasksPage workspace={effectiveWorkspace} /> : null}
          {effectiveWorkspace && page === 'agents' ? <AgentsPage workspace={effectiveWorkspace} agentState={agent.data} agentLoading={agent.isPending} agentError={agent.error} /> : null}
          {page === 'usage' && effectiveWorkspace ? <UsagePage workspace={effectiveWorkspace} /> : null}
        </main>
      </div>
      <NewTaskDialog workspace={effectiveWorkspace} agentState={agent.data} agentLoading={agent.isPending} />
      <TaskDetailDialog workspace={effectiveWorkspace} workspaceError={workspace.error} />
      <SettingsDialog workspace={effectiveWorkspace} agentState={agent.data} agentLoading={agent.isPending} agentError={agent.error} />
      <Toast />
    </>
  );
}
