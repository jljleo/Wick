import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { WorkspaceProject } from '../../workspace-contract.ts';
import { api } from '../lib/api.ts';
import { readLastTaskId, useShell } from '../stores/shell.ts';
import { AppRail } from './AppRail.tsx';
import { AppTopbar } from './AppTopbar.tsx';
import { Toast } from './Toast.tsx';
import { TaskSpacePage } from '../pages/TaskSpacePage.tsx';
import { AgentsPage } from '../pages/AgentsPage.tsx';
import { UsagePage } from '../pages/UsagePage.tsx';
import { NewTaskDialog } from '../features/tasks/NewTaskDialog.tsx';
import { TaskDetailDialog } from '../features/tasks/TaskDetailDialog.tsx';
import { SettingsDialog } from '../features/settings/SettingsDialog.tsx';

export function App() {
  const page = useShell(state => state.page);
  const selectedProjectId = useShell(state => state.selectedProjectId);
  const setSelectedProjectId = useShell(state => state.setSelectedProjectId);
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const reconcileTaskSpace = useShell(state => state.reconcileTaskSpace);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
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
    if (!effectiveWorkspace || workspace.isFetching || workspace.error) return;
    const available = new Set(effectiveWorkspace.tasks.map(task => task.id));
    if (taskSpaceId && available.has(taskSpaceId)) return;
    const remembered = readLastTaskId();
    const fallback = remembered && available.has(remembered)
      ? remembered
      : [...effectiveWorkspace.tasks].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id ?? null;
    reconcileTaskSpace(fallback);
  }, [effectiveWorkspace, reconcileTaskSpace, taskSpaceId, workspace.error, workspace.isFetching]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')) return;
      if (event.key === ',') {
        event.preventDefault();
        openSettings('general');
      } else if (event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setTaskRailOpen(true);
        requestAnimationFrame(() => document.querySelector<HTMLInputElement>('#task-search')?.focus());
      }
    };
    document.addEventListener('keydown', handleShortcut);
    return () => document.removeEventListener('keydown', handleShortcut);
  }, [openSettings, setTaskRailOpen]);

  return (
    <>
      <AppTopbar
        workspace={effectiveWorkspace}
        loading={workspace.isPending}
        onProjectAdded={project => setPendingProjects(current => current.some(item => item.id === project.id) ? current : [...current, project])}
        onProjectDeleted={id => setPendingProjects(current => current.filter(project => project.id !== id))}
      />
      <AppRail workspace={effectiveWorkspace} />
      <div className="shell">
        <p id="app-error" className="app-error" role="alert" hidden={!workspace.error}>{workspace.error?.message}</p>
        <main id="main" tabIndex={-1}>
          {workspace.isPending ? <p className="page-loading muted">正在读取工作区…</p> : null}
          {effectiveWorkspace && page === 'taskspace' ? <TaskSpacePage workspace={effectiveWorkspace} /> : null}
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
