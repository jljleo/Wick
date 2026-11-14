import { useEffect, useMemo, useRef, useState } from 'react';
import { Bot, ChartNoAxesColumnIncreasing, Layers3, Plus, Search, Settings2, X } from 'lucide-react';
import type { TaskStatus, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { Button } from '../components/ui/button.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select.tsx';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { taskStatusLabels } from '../lib/format.ts';
import { useShell } from '../stores/shell.ts';

type TaskFilter = 'all' | 'running' | 'waiting' | 'completed' | 'archived';

const filters: Array<{ value: TaskFilter; label: string }> = [
  { value: 'all', label: '全部状态' },
  { value: 'running', label: '运行中' },
  { value: 'waiting', label: '待处理' },
  { value: 'completed', label: '已完成' },
  { value: 'archived', label: '已归档' },
];

const historical = new Set<TaskStatus>(['succeeded', 'cancelled']);

function matchesFilter(task: WorkspaceSnapshot['tasks'][number], filter: TaskFilter) {
  if (filter === 'archived') return !!task.archivedAt;
  if (task.archivedAt) return false;
  if (filter === 'running') return task.status === 'running';
  if (filter === 'waiting') return task.pending.length > 0 || task.status === 'waiting';
  if (filter === 'completed') return historical.has(task.status);
  return true;
}

export function AppRail({ workspace, loading = false, error }: { workspace?: WorkspaceSnapshot; loading?: boolean; error?: Error | null }) {
  const page = useShell(state => state.page);
  const setPage = useShell(state => state.setPage);
  const taskSpaceId = useShell(state => state.taskSpaceId);
  const enterTaskSpace = useShell(state => state.enterTaskSpace);
  const setNewTaskOpen = useShell(state => state.setNewTaskOpen);
  const settingsOpen = useShell(state => state.settingsOpen);
  const newTaskOpen = useShell(state => state.newTaskOpen);
  const taskRailOpen = useShell(state => state.taskRailOpen);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const openSettings = useShell(state => state.openSettings);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<TaskFilter>('all');
  const railRef = useRef<HTMLElement>(null);
  const railDialogFocus = useRef({ openedFromRail: false, wasOpen: false });
  const railOpenerRef = useRef<HTMLElement | null>(null);
  const railWasOpenRef = useRef(false);
  const narrow = useMediaQuery('(max-width: 830px)');
  const drawerOpen = narrow && taskRailOpen;

  useEffect(() => {
    if (taskRailOpen && !railWasOpenRef.current) {
      const active = document.activeElement;
      railOpenerRef.current = active instanceof HTMLElement && active !== document.body && active !== document.documentElement
        ? active
        : null;
    }
    if (!taskRailOpen) railOpenerRef.current = null;
    railWasOpenRef.current = taskRailOpen;
  }, [taskRailOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    const elements = [
      document.querySelector<HTMLElement>('.topbar'),
      document.querySelector<HTMLElement>('.shell'),
    ].filter((element): element is HTMLElement => !!element);
    const original = elements.map(element => ({
      element,
      inert: element.inert === true,
      ariaHidden: element.getAttribute('aria-hidden'),
    }));
    for (const { element } of original) {
      element.inert = true;
      element.setAttribute('aria-hidden', 'true');
    }
    return () => {
      for (const { element, inert, ariaHidden } of original) {
        if (!element.isConnected) continue;
        element.inert = inert;
        if (ariaHidden === null) element.removeAttribute('aria-hidden');
        else element.setAttribute('aria-hidden', ariaHidden);
      }
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    requestAnimationFrame(() => {
      document.getElementById('task-search')?.focus();
    });
    function handleDrawerKeys(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229) return;
      const inPortal = event.target instanceof Element && event.target.closest('[data-radix-popper-content-wrapper]');
      const nestedLayer = [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')]
        .find(element => !railRef.current?.contains(element));
      if (event.defaultPrevented || inPortal || nestedLayer || event.key === 'Escape' && document.querySelector('[data-radix-popper-content-wrapper]')) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        closeTaskRail();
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
  }, [drawerOpen]);

  useEffect(() => {
    if (newTaskOpen || settingsOpen) {
      if (railDialogFocus.current.openedFromRail) railDialogFocus.current.wasOpen = true;
      return;
    }
    if (!railDialogFocus.current.openedFromRail || !railDialogFocus.current.wasOpen) return;
    railDialogFocus.current = { openedFromRail: false, wasOpen: false };
    if (!window.matchMedia?.('(max-width: 830px)')?.matches) return;
    let inner = 0;
    const outer = window.setTimeout(() => {
      inner = window.setTimeout(() => {
        const toggle = document.getElementById('toggle-task-nav');
        if (window.matchMedia?.('(max-width: 550px)')?.matches) {
          toggle?.focus();
          return;
        }
        const active = document.activeElement;
        const hiddenTaskRailControl = active instanceof HTMLElement && !!active.closest('.rail-tasks') && !active.closest('.rail[data-open="true"]');
        if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement && !hiddenTaskRailControl) return;
        toggle?.focus();
      }, 0);
    }, 0);
    return () => {
      window.clearTimeout(outer);
      window.clearTimeout(inner);
    };
  }, [newTaskOpen, settingsOpen]);

  function closeTaskRail() {
    const opener = railOpenerRef.current;
    railOpenerRef.current = null;
    setTaskRailOpen(false);
    requestAnimationFrame(() => {
      const restore = () => {
        opener?.focus();
        if (document.activeElement !== opener) document.getElementById('toggle-task-nav')?.focus();
      };
      restore();
      requestAnimationFrame(restore);
    });
  }

  function navigatePage(page: 'taskspace' | 'usage') {
    if (drawerOpen) closeTaskRail();
    setPage(page);
  }

  const allTasks = useMemo(() => [...(workspace?.tasks ?? [])].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), [workspace?.tasks]);
  const query = search.trim().toLocaleLowerCase();
  const shown = allTasks.filter(task =>
    matchesFilter(task, filter) && (!query || [task.title, task.action, task.error ?? '']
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
        <small>{task.archivedAt ? '已归档' : taskStatusLabels[task.status]} · {task.participants.length} Agent</small>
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
      <aside ref={railRef} className="rail" aria-label="任务空间导航" data-open={taskRailOpen ? 'true' : 'false'}
        role={drawerOpen ? 'dialog' : undefined} aria-modal={drawerOpen ? 'true' : undefined}>
        <div className="rail-brand-row">
          <button className="brand" type="button" aria-label="CodeLead 当前任务空间" onClick={() => navigatePage('taskspace')}>
            <span className="rail-logo" aria-hidden="true"><Layers3 size={17}/></span>
            <span className="rail-brand-text">CodeLead</span>
          </button>
          <Button type="button" variant="ghost" size="icon" className="rail-mobile-close"
            aria-label="关闭任务导航" onClick={closeTaskRail}>
            <X size={16} aria-hidden="true"/>
          </Button>
        </div>
        <Button id="toggle-messages" className="rail-create" type="button" aria-label="新建任务"
          disabled={!workspace}
          onClick={() => {
            railDialogFocus.current.openedFromRail = true;
            setTaskRailOpen(false);
            setNewTaskOpen(true);
          }}>
          <Plus size={16} aria-hidden="true"/><span>新建任务</span>
        </Button>
        <section className="rail-tasks" aria-label="任务索引">
          <div className="rail-tasks-heading rail-tasks-summary">
            <span>任务空间</span><span>{loading ? '读取中' : !workspace && error ? '读取失败' : `${shown.length}/${allTasks.length}`}</span>
          </div>
          <label className="rail-search">
            <Search size={13} aria-hidden="true"/>
            <input id="task-search" type="search" aria-label="搜索任务" placeholder="搜索任务…"
              value={search} onChange={event => setSearch(event.target.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === 'Escape' && search) {
                  event.preventDefault();
                  setSearch('');
                }
              }} />
            {search ? <button type="button" aria-label="清除任务搜索" onClick={() => setSearch('')}><X size={12} aria-hidden="true"/></button> : null}
          </label>
          <div className="rail-filters">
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
            {loading ? <div className="rail-empty" role="status">
              <strong>正在读取任务…</strong>
            </div> : !workspace && error ? <div className="rail-empty" role="alert">
              <Bot size={18} aria-hidden="true"/>
              <strong>任务读取失败</strong>
              <span>{error.message}</span>
            </div> : !shown.length ? <div className="rail-empty">
              <Bot size={18} aria-hidden="true"/>
              <strong>{allTasks.length ? '没有匹配的任务' : '暂无任务'}</strong>
              <span>{allTasks.length ? '调整搜索或筛选条件。' : '创建任务后，它会固定出现在这里。'}</span>
                {!allTasks.length && workspace ? <button type="button" onClick={() => {
                  railDialogFocus.current.openedFromRail = true;
                  setTaskRailOpen(false);
                  setNewTaskOpen(true);
                }}>新建任务</button> : null}
            </div> : null}
          </div>
        </section>
        <div className="rail-bottom">
          <Button variant="ghost" type="button" data-page="usage" className="settings-button" aria-label="用量"
            aria-current={page === 'usage' ? 'page' : undefined} onClick={() => navigatePage('usage')}>
            <ChartNoAxesColumnIncreasing aria-hidden="true"/><span>用量</span>
          </Button>
          <Button variant="ghost" id="open-settings" className="settings-button" type="button"
            aria-label="设置" aria-haspopup="dialog" aria-controls="settings-dialog" onClick={() => {
                railDialogFocus.current.openedFromRail = true;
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
      {drawerOpen ? <button type="button" className="rail-backdrop" aria-label="关闭任务导航" onClick={closeTaskRail} /> : null}
    </>
  );
}
