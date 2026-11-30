import { useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import { needsBrowserOutcomeReview, selectPendingInterventions, selectWorkTasks, useAppStore } from '../store/app-store.ts';

const statusLabels = { idle: '待命', running: '执行中', waiting: '等你点头', paused: '已暂停', succeeded: '已完成', failed: '出错', cancelled: '已停止', interrupted: '已中断' } as const;

function relativeTime(value: string): string {
  const age = Math.max(0, Date.now() - Date.parse(value));
  if (!Number.isFinite(age)) return '';
  if (age < 60_000) return '刚刚';
  if (age < 3_600_000) return `${Math.floor(age / 60_000)} 分钟前`;
  if (age < 86_400_000) return `${Math.floor(age / 3_600_000)} 小时前`;
  return `${Math.floor(age / 86_400_000)} 天前`;
}

export function TaskSidebar({ selectedTaskId, onSelectTask, onCreate, creating, error }: { selectedTaskId: string | null; onSelectTask: (id: string | null) => void; onCreate: () => void; creating: boolean; error: string }) {
  const workspace = useAppStore(state => state.workspace);
  const [search, setSearch] = useState('');
  const [archived, setArchived] = useState(false);
  const tasks = selectWorkTasks(workspace?.tasks ?? [], useAppStore(state => state.companionState?.homeTaskId ?? null));
  const visible = tasks.filter(task => Boolean(task.archivedAt) === archived && task.title.toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()));
  const pending = selectPendingInterventions(tasks);
  return <aside className="task-sidebar" aria-label="任务列表">
    <button type="button" className="workbench-primary create-task" data-testid="create-task" disabled={creating} onClick={onCreate}>+ 新建任务</button>
    <input type="search" aria-label="搜索任务" placeholder="搜索任务…" value={search} onChange={event => setSearch(event.target.value)} />
    <Tabs.Root value={archived ? 'archived' : 'active'} onValueChange={value => setArchived(value === 'archived')}><Tabs.List className="task-filters" aria-label="任务状态筛选"><Tabs.Trigger value="active">活跃</Tabs.Trigger><Tabs.Trigger value="archived">已归档</Tabs.Trigger></Tabs.List></Tabs.Root>
    {error && <p role="alert">{error}</p>}
    {pending.length > 0 && <section className="task-queue" aria-label="待处理队列"><h2>等你处理 <span>{pending.length}</span></h2>
      {pending.map((item, index) => <button type="button" key={`${item.taskId}-${item.kind}-${item.planId ?? item.requestId ?? index}`} onClick={() => onSelectTask(item.taskId)}>{item.taskTitle} · {item.summary}</button>)}
    </section>}
    <div className="task-list">{(['等你点头', '进行中', '已完成 / 待命'] as const).map(group => {
      const groupTasks = visible.filter(task => (needsBrowserOutcomeReview(task) || task.pending.length > 0 || task.status === 'waiting' ? '等你点头' : task.status === 'running' ? '进行中' : '已完成 / 待命') === group);
      return groupTasks.length ? <section key={group}><h2>{group}</h2>{groupTasks.map(task => <button type="button" key={task.id} className="task-list-item" aria-current={selectedTaskId === task.id ? 'true' : undefined} onClick={() => onSelectTask(task.id)}>
      <strong>{task.title}</strong><span>{needsBrowserOutcomeReview(task) ? '待核对浏览器结果' : statusLabels[task.status]}{task.pending.length + Number(needsBrowserOutcomeReview(task)) > 0 && ` · ${task.pending.length + Number(needsBrowserOutcomeReview(task))} 待处理`}</span>
      {task.participants[0]?.model.model && <small>{task.participants[0].model.model}</small>}
      <time dateTime={task.updatedAt}>{relativeTime(task.updatedAt)}</time>
    </button>)}</section> : null;
    })}{visible.length === 0 && <p className="workbench-muted">{archived ? '没有已归档任务' : '没有匹配的任务'}</p>}</div>
  </aside>;
}
