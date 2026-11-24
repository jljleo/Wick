import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, PanelLeft } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { UsageFilter, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { Button } from '../components/ui/button.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select.tsx';
import { EmptyNote } from '../components/ui.tsx';
import { TaskHistory } from '../features/live/TaskHistory.tsx';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { api } from '../lib/api.ts';
import { formatTokens } from '../lib/format.ts';
import { useShell } from '../stores/shell.ts';

const ALL_TASKS = '__all_tasks__';

function localDayStart(value: string) {
  return value ? new Date(`${value}T00:00:00`).toISOString() : undefined;
}

function localNextDay(value: string) {
  if (!value) return undefined;
  const next = new Date(`${value}T00:00:00`);
  next.setDate(next.getDate() + 1);
  return next.toISOString();
}

function Totals({ totals }: { totals: { input: number; output: number; cacheRead: number; cacheWrite: number; totalTokens: number } }) {
  return (
    <div className="usage-metrics">
      <div className="metric"><small>总量（Tokens）</small><strong>{formatTokens(totals.totalTokens)}</strong></div>
      <div className="metric"><small>输入</small><strong>{formatTokens(totals.input)}</strong></div>
      <div className="metric"><small>输出</small><strong>{formatTokens(totals.output)}</strong></div>
      <div className="metric"><small>缓存读取</small><strong>{formatTokens(totals.cacheRead)}</strong></div>
      <div className="metric"><small>缓存写入</small><strong>{formatTokens(totals.cacheWrite)}</strong></div>
    </div>
  );
}

function UsageGroup({ title, rows, fallback }: { title: string; rows: React.ReactNode; fallback: string }) {
  return <section className="usage-detail"><div className="usage-detail-heading"><h2>{title}</h2><span>Tokens</span></div>{rows || <EmptyNote>{fallback}</EmptyNote>}</section>;
}

export function UsagePage({ workspace, loading = false }: { workspace?: WorkspaceSnapshot; loading?: boolean }) {
  const openTask = useShell(state => state.openTask);
  const setPage = useShell(state => state.setPage);
  const railCollapsed = useShell(state => state.railCollapsed);
  const setRailCollapsed = useShell(state => state.setRailCollapsed);
  const taskRailOpen = useShell(state => state.taskRailOpen);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const narrow = useMediaQuery('(max-width: 830px)');
  const [filter, setFilter] = useState<UsageFilter>({});
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [taskId, setTaskId] = useState('');
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');

  const effective = useMemo(() => ({
    ...filter,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }), [filter]);
  const usage = useQuery({
    queryKey: ['usage', effective],
    queryFn: () => api.getUsage(effective),
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
    retry: false,
  });

  const tasks = workspace?.tasks ?? [];
  const data = usage.data;

  if (loading && !workspace) {
    return <p className="page-loading muted">正在读取工作区…</p>;
  }

  return (
    <section id="page-usage">
      <header className="page-heading usage-heading">
        <div className="usage-heading__left">
          {narrow || railCollapsed ? (
            <Button
              id="toggle-task-nav"
              type="button"
              variant="outline"
              size="sm"
              aria-label={narrow ? (taskRailOpen ? '关闭侧边栏' : '打开侧边栏') : '展开侧边栏'}
              aria-expanded={narrow ? taskRailOpen : !railCollapsed}
              onClick={() => {
                if (narrow) setTaskRailOpen(!taskRailOpen);
                else setRailCollapsed(false);
              }}
            >
              <PanelLeft size={14} aria-hidden="true" />
              <span>浏览器</span>
            </Button>
          ) : null}
          <Button type="button" variant="outline" size="sm" onClick={() => setPage('taskspace')}>
            <ArrowLeft size={14} aria-hidden="true" />
            <span>返回工作台</span>
          </Button>
          <h1>用量</h1>
        </div>
        <TaskHistory workspace={workspace} loading={loading} />
      </header>
      <form id="usage-filter" className="filter-row" onSubmit={event => {
        event.preventDefault();
        setFilter({
          ...(taskId ? { taskId } : {}),
          ...(provider.trim() ? { provider: provider.trim() } : {}),
          ...(model.trim() ? { model: model.trim() } : {}),
          ...(fromDate ? { from: localDayStart(fromDate) } : {}),
          ...(toDate ? { to: localNextDay(toDate) } : {}),
        });
      }}>
        <label>任务<Select value={taskId || ALL_TASKS} onValueChange={value => setTaskId(value === ALL_TASKS ? '' : value)}><SelectTrigger id="usage-task" aria-label="任务"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={ALL_TASKS}>全部任务</SelectItem>{tasks.map(task => <SelectItem key={task.id} value={task.id}>{task.title}</SelectItem>)}</SelectContent></Select></label>
        <label>供应商<input id="usage-provider" placeholder="全部" value={provider} onChange={event => setProvider(event.target.value)} /></label>
        <label>模型<input id="usage-model" placeholder="全部" value={model} onChange={event => setModel(event.target.value)} /></label>
        <label>起始日期<input id="usage-from" type="date" value={fromDate} onChange={event => setFromDate(event.target.value)} /></label>
        <label>截止日期<input id="usage-to" type="date" value={toDate} onChange={event => setToDate(event.target.value)} /></label>
        <Button className="usage-filter-submit" type="submit">查询</Button>
      </form>
      <p id="usage-error" className="inline-error" role="alert" hidden={!usage.error}>{usage.error instanceof Error ? usage.error.message : ''}</p>
      <div id="usage-content" aria-live="polite">
        {!usage.error && !data ? <p className="muted">正在读取用量…</p> : null}
        {!usage.error && data ? (
          <>
            <Totals totals={data.totals} />
            <p className="usage-note">共 {data.entries} 条 SDK 记录；缺失数据不估算，费用不等同供应商账单。</p>
            <div className="usage-breakdown">
              <UsageGroup title="按任务" fallback="所选范围无用量记录" rows={data.byTask.length ? data.byTask.map(item => (
                <div className="usage-row" key={item.taskId}><span>{item.available ? <button className="text-button" data-task-id={item.taskId} onClick={event => openTask(item.taskId, event.currentTarget)}>{item.title}</button> : `${item.title}（已删除）`}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>
              )) : null} />
              <UsageGroup title="按日期" fallback="暂无记录" rows={data.byDay.length ? data.byDay.map(item => <div className="usage-row" key={item.date}><span>{item.date}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>) : null} />
              <UsageGroup title="按会话" fallback="暂无记录" rows={data.byAgent.length ? data.byAgent.map(item => <div className="usage-row" key={item.sessionId}><span>{item.name}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>) : null} />
              <UsageGroup title="按模型" fallback="暂无记录" rows={data.byModel.length ? data.byModel.map(item => <div className="usage-row" key={`${item.provider}/${item.model}`}><span>{item.provider}/{item.model}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>) : null} />
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
