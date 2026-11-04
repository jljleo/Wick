import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import type { UsageFilter, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { EmptyNote } from '../components/ui.tsx';
import { api } from '../lib/api.ts';
import { formatTokens } from '../lib/format.ts';
import { useShell } from '../stores/shell.ts';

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

export function UsagePage({ workspace }: { workspace: WorkspaceSnapshot }) {
  const selectedProjectId = useShell(state => state.selectedProjectId);
  const openTask = useShell(state => state.openTask);
  const [filter, setFilter] = useState<UsageFilter>({});
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [taskId, setTaskId] = useState('');
  const [definitionId, setDefinitionId] = useState('');
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');

  const effective = useMemo(() => ({
    ...filter,
    ...(selectedProjectId ? { projectId: selectedProjectId } : {}),
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }), [filter, selectedProjectId]);
  const usage = useQuery({
    queryKey: ['usage', effective],
    queryFn: () => api.getUsage(effective),
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
    retry: false,
  });

  useEffect(() => {
    if (!selectedProjectId) return;
    setFilter({});
    setFromDate('');
    setToDate('');
    setTaskId('');
    setDefinitionId('');
    setProvider('');
    setModel('');
  }, [selectedProjectId]);

  const tasks = workspace.tasks.filter(task => !selectedProjectId || task.projectId === selectedProjectId);
  const data = usage.data;

  return (
    <section id="page-usage">
      <header className="page-heading"><div><h1>用量</h1></div></header>
      <form id="usage-filter" className="filter-row" onSubmit={event => {
        event.preventDefault();
        setFilter({
          ...(taskId ? { taskId } : {}),
          ...(definitionId ? { definitionId } : {}),
          ...(provider.trim() ? { provider: provider.trim() } : {}),
          ...(model.trim() ? { model: model.trim() } : {}),
          ...(fromDate ? { from: localDayStart(fromDate) } : {}),
          ...(toDate ? { to: localNextDay(toDate) } : {}),
        });
      }}>
        <label>任务<select id="usage-task" value={taskId} onChange={event => setTaskId(event.target.value)}><option value="">全部任务</option>{tasks.map(task => <option key={task.id} value={task.id}>{task.title}</option>)}</select></label>
        <label>Agent<select id="usage-agent" value={definitionId} onChange={event => setDefinitionId(event.target.value)}><option value="">全部 Agent</option>{workspace.agents.map(agent => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</select></label>
        <label>供应商<input id="usage-provider" placeholder="全部" value={provider} onChange={event => setProvider(event.target.value)} /></label>
        <label>模型<input id="usage-model" placeholder="全部" value={model} onChange={event => setModel(event.target.value)} /></label>
        <label>起始日期<input id="usage-from" type="date" value={fromDate} onChange={event => setFromDate(event.target.value)} /></label>
        <label>截止日期<input id="usage-to" type="date" value={toDate} onChange={event => setToDate(event.target.value)} /></label>
        <button className="button" type="submit">查询</button>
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
              <UsageGroup title="按 Agent" fallback="暂无记录" rows={data.byAgent.length ? data.byAgent.map(item => <div className="usage-row" key={item.definitionId}><span>{item.name}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>) : null} />
              <UsageGroup title="按模型" fallback="暂无记录" rows={data.byModel.length ? data.byModel.map(item => <div className="usage-row" key={`${item.provider}/${item.model}`}><span>{item.provider}/{item.model}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>) : null} />
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
}
