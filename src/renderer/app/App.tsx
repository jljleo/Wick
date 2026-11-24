import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '../lib/api.ts';
import { readLastTaskId, useShell } from '../stores/shell.ts';
import { AppRail } from './AppRail.tsx';
import { AppTopbar } from './AppTopbar.tsx';
import { Toast } from './Toast.tsx';
import { VisualWorkspacePage } from '../pages/VisualWorkspacePage.tsx';
import { UsagePage } from '../pages/UsagePage.tsx';
import { NewTaskDialog } from '../features/tasks/NewTaskDialog.tsx';
import { TaskDetailDialog } from '../features/tasks/TaskDetailDialog.tsx';
import { SettingsDialog } from '../features/settings/SettingsDialog.tsx';
import { formatTime } from '../lib/format.ts';

export function App() {
  const page = useShell(state => state.page);
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const reconcileTaskSpace = useShell(state => state.reconcileTaskSpace);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const openSettings = useShell(state => state.openSettings);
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
  const effectiveWorkspace = workspace.data;
  const lastWorkspaceRead = workspace.dataUpdatedAt
    ? new Date(workspace.dataUpdatedAt).toISOString()
    : null;

  useEffect(() => {
    if (!effectiveWorkspace || workspace.isFetching || workspace.error) return;
    const available = new Set(effectiveWorkspace.tasks.map(task => task.id));
    if (taskSpaceId && available.has(taskSpaceId)) return;
    const remembered = readLastTaskId();
    const fallback = remembered && available.has(remembered)
      ? remembered
      : [...effectiveWorkspace.tasks.filter(task => !task.archivedAt)].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))[0]?.id ?? null;
    reconcileTaskSpace(fallback);
  }, [effectiveWorkspace, reconcileTaskSpace, taskSpaceId, workspace.error, workspace.isFetching]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], [role="dialog"][aria-modal="true"]')) return;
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
      <AppTopbar workspace={effectiveWorkspace} />
      <AppRail workspace={effectiveWorkspace} loading={workspace.isPending} error={workspace.error} />
      <div className="shell">
        <div id="app-error" className="app-error" role="alert" hidden={!workspace.error}>
          <span>{workspace.error?.message}{effectiveWorkspace && lastWorkspaceRead ? `。显示上次成功读取（${formatTime(lastWorkspaceRead)}）的状态。` : '。'}</span>
          <button type="button" onClick={() => void workspace.refetch()}>重新读取</button>
        </div>
        <main id="main" tabIndex={-1}>
          {workspace.isPending ? <p className="page-loading muted">正在读取工作区…</p> : null}
          {effectiveWorkspace && page === 'taskspace' ? <VisualWorkspacePage workspace={effectiveWorkspace} /> : null}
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
