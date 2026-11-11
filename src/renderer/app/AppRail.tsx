import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ChartNoAxesColumnIncreasing, Layers3, Plus, Search, Settings2, X } from 'lucide-react';
import type { TaskStatus, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { Button } from '../components/ui/button.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select.tsx';
import { taskStatusLabels } from '../lib/format.ts';
import { useShell } from '../stores/shell.ts';

type TaskFilter = 'all' | 'running' | 'waiting' | 'completed';

const filters: Array<{ value: TaskFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'running', label: '运行中' },
  { value: 'waiting', label: '待处理' },
  { value: 'completed', label: '已完成' },
];

const historical = new Set<TaskStatus>(['succeeded', 'cancelled']);

function matchesFilter(task: WorkspaceSnapshot['tasks'][number], filter: TaskFilter) {
  if (filter === 'running') return task.status === 'running';
  if (filter === 'waiting') return task.pending.length > 0 || task.status === 'waiting';
  if (filter === 'completed') return historical.has(task.status);
  return true;
}

export function AppRail({ workspace }: { workspace?: WorkspaceSnapshot }) {
  const page = useShell(state => state.page);
  const setPage = useShell(state => state.setPage);
  const selectedProjectId = useShell(state => state.selectedProjectId);
  const setSelectedProjectId = useShell(state => state.setSelectedProjectId);
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const enterTaskSpace = useShell(state => state.enterTaskSpace);
  const setNewTaskOpen = useShell(state => state.setNewTaskOpen);
  const taskRailOpen = useShell(state => state.taskRailOpen);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const openSettings = useShell(state => state.openSettings);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<TaskFilter>('all');
  const railRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!taskRailOpen) return;
    requestAnimationFrame(() => document.getElementById('task-search')?.focus());
    function handleDrawerKeys(event: KeyboardEvent) {
      if (!window.matchMedia('(max-width: 830px)').matches) return;
      if (event.defaultPrevented || event.key === 'Escape' && document.querySelector('[data-radix-popper-content-wrapper]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        setTaskRailOpen(false);
        requestAnimationFrame(() => document.getElementById('toggle-task-nav')?.focus());
        return;
      }
      if (event.key !== 'Tab' || !railRef.current) return;
      const controls = [...railRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]')]
        .filter(element => element.getClientRects().length);
      const first = controls[0];
      const last = controls.at(-1);
      if (!railRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first?.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }
    document.addEventListener('keydown', handleDrawerKeys);
    return () => document.removeEventListener('keydown', handleDrawerKeys);
  }, [taskRailOpen, setTaskRailOpen]);

  function closeTaskRail() {
    setTaskRailOpen(false);
    requestAnimationFrame(() => document.getElementById('toggle-task-nav')?.focus());
  }

  const allTasks = useMemo(() => [...(workspace?.tasks ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [workspace?.tasks]);
  const projectName = (projectId: string) => workspace?.projects.find(project => project.id === projectId)?.name ?? '已删除项目';
  const query = search.trim().toLocaleLowerCase();
  const shown = allTasks.filter(task =>
    (!selectedProjectId || task.projectId === selectedProjectId)
    && matchesFilter(task, filter)
    && (!query || [task.title, task.action, task.error ?? '', projectName(task.projectId)]
      .join(' ').toLocaleLowerCase().includes(query)));
  const current = shown.find(task => task.id === taskSpaceId);
  const active = shown.filter(task => task.id !== current?.id && !historical.has(task.status));
  const history = shown.filter(task => task.id !== current?.id && historical.has(task.status));
  const taskButton = (task: WorkspaceSnapshot['tasks'][number]) => (
    <button key={task.id} type="button" data-space-id={task.id} data-task-id={task.id}
      aria-current={page === 'taskspace' && task.id === taskSpaceId ? 'page' : undefined}
      onClick={() => {
        enterTaskSpace(task.id);
        if (window.matchMedia?.('(max-width: 830px)').matches) requestAnimationFrame(() => document.getElementById('task-space-title')?.focus({ preventScroll: true }));
      }}>
      <span className={`rail-task-dot ${task.status}`} aria-hidden="true"/>
      <span className="rail-task-copy">
        <strong title={task.title}>{task.title}</strong>
        <small>{projectName(task.projectId)} · {taskStatusLabels[task.status]} · {task.participants.length} Agent</small>
      </span>
    </button>
  );
  const taskGroup = (label: string, tasks: WorkspaceSnapshot['tasks'], total: number) => tasks.length ? (
    <section className="rail-tasks-group" aria-label={label}>
      <div className="rail-tasks-heading"><span>{label}</span><span>{total}</span></div>
      <div className="rail-task-list">{tasks.map(taskButton)}</div>
    </section>
  ) : null;

  return (
    <>
      <aside ref={railRef} className="rail" aria-label="任务空间导航" data-open={taskRailOpen ? 'true' : 'false'}>
        <div className="rail-brand-row">
          <button className="brand" type="button" aria-label="CodeLead 当前任务空间" onClick={() => setPage('taskspace')}>
            <span className="rail-logo" aria-hidden="true"><Layers3 size={17}/></span>
            <span className="rail-brand-text">CodeLead</span>
          </button>
          <Button type="button" variant="ghost" size="icon" className="rail-mobile-close"
            aria-label="关闭任务导航" onClick={closeTaskRail}>
            <X size={16} aria-hidden="true"/>
          </Button>
        </div>
        <Button id="toggle-messages" className="rail-create" type="button" aria-label="新建任务"
          disabled={!workspace?.projects.length}
          title={workspace?.projects.length ? undefined : '请先在顶部添加项目'}
          onClick={() => {
            setTaskRailOpen(false);
            setNewTaskOpen(true);
          }}>
          <Plus size={16} aria-hidden="true"/><span>新建任务</span>
        </Button>
        <section className="rail-tasks" aria-label="任务索引">
          <div className="rail-tasks-heading rail-tasks-summary">
            <span>任务空间</span><span>{shown.length}/{allTasks.length}</span>
          </div>
          <label className="rail-search">
            <Search size={13} aria-hidden="true"/>
            <input id="task-search" type="search" aria-label="搜索任务" placeholder="搜索任务或项目…"
              value={search} onChange={event => setSearch(event.target.value)}
              onKeyDown={event => {
                if (event.key === 'Escape' && search) {
                  event.preventDefault();
                  setSearch('');
                }
              }} />
            {search ? <button type="button" aria-label="清除任务搜索" onClick={() => setSearch('')}><X size={12} aria-hidden="true"/></button> : null}
          </label>
          <div className="rail-filters">
            <Select value={selectedProjectId || 'all'} onValueChange={value => setSelectedProjectId(value === 'all' ? '' : value)}>
              <SelectTrigger aria-label="筛选项目"><SelectValue/></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部项目</SelectItem>
                {workspace?.projects.map(project => <SelectItem key={project.id} value={project.id}>{project.name}</SelectItem>)}
              </SelectContent>
            </Select>
            <Select value={filter} onValueChange={value => setFilter(value as TaskFilter)}>
              <SelectTrigger aria-label="筛选任务状态"><SelectValue/></SelectTrigger>
              <SelectContent>
                {filters.map(item => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
          <div className="rail-task-groups">
            {current ? taskGroup('当前任务', [current], 1) : null}
            {taskGroup('活跃任务', active, active.length)}
            {taskGroup('历史任务', history, history.length)}
            {!shown.length ? <div className="rail-empty">
              <Bot size={18} aria-hidden="true"/>
              <strong>{allTasks.length ? '没有匹配的任务' : '暂无任务'}</strong>
              <span>{allTasks.length ? '调整搜索或筛选条件。' : '创建任务后，它会固定出现在这里。'}</span>
              {!allTasks.length ? <button type="button" disabled={!workspace?.projects.length}
                onClick={() => setNewTaskOpen(true)}>新建任务</button> : null}
            </div> : null}
          </div>
        </section>
        <nav className="rail-secondary" aria-label="次级导航">
          <Button variant="ghost" type="button" data-page="agents" aria-label="Agent 管理"
            aria-current={page === 'agents' ? 'page' : undefined} onClick={() => setPage('agents')}>
            <Bot aria-hidden="true"/><span>Agent 管理</span>
          </Button>
        </nav>
        <div className="rail-bottom">
          <Button variant="ghost" type="button" data-page="usage" className="settings-button" aria-label="用量"
            aria-current={page === 'usage' ? 'page' : undefined} onClick={() => setPage('usage')}>
            <ChartNoAxesColumnIncreasing aria-hidden="true"/><span>用量</span>
          </Button>
          <Button variant="ghost" id="open-settings" className="settings-button" type="button"
            aria-label="设置" aria-haspopup="dialog" aria-controls="settings-dialog" onClick={() => {
              setTaskRailOpen(false);
              openSettings('general');
            }}>
            <Settings2 aria-hidden="true"/><span>设置</span>
          </Button>
          <div className="rail-profile">
            <span aria-hidden="true">L</span>
            <div><strong>本地工作空间</strong><small>CodeLead · 独立运行</small></div>
          </div>
        </div>
      </aside>
      {taskRailOpen ? <button type="button" className="rail-backdrop" aria-label="关闭任务导航" onClick={closeTaskRail} /> : null}
    </>
  );
}
