import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, PanelLeft } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { UsageFilter, UsageSummary, WorkspaceSnapshot } from '../../workspace-contract.ts';
import { Button } from '../components/ui/button.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../components/ui/select.tsx';
import { EmptyNote } from '../components/ui.tsx';
import { TaskHistory } from '../features/live/TaskHistory.tsx';
import { useMediaQuery } from '../hooks/use-media-query.ts';
import { api } from '../lib/api.ts';
import { formatTokens } from '../lib/format.ts';
import { useShell } from '../stores/shell.ts';

const ALL_TASKS = '__all_tasks__';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseLocalDate(value: string): Date | null {
  if (!ISO_DATE_RE.test(value)) return null;
  const [yearText, monthText, dayText] = value.split('-');
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const date = new Date(year, month - 1, day, 0, 0, 0, 0);
  if (
    !Number.isFinite(date.getTime())
    || date.getFullYear() !== year
    || date.getMonth() !== month - 1
    || date.getDate() !== day
  ) {
    return null;
  }
  return date;
}

function localDayStart(date: Date) {
  return date.toISOString();
}

function localNextDay(date: Date) {
  const next = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1, 0, 0, 0, 0);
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
  const enterTaskSpace = useShell(state => state.enterTaskSpace);
  const setPage = useShell(state => state.setPage);
  const railCollapsed = useShell(state => state.railCollapsed);
  const setRailCollapsed = useShell(state => state.setRailCollapsed);
  const taskRailOpen = useShell(state => state.taskRailOpen);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const narrow = useMediaQuery('(max-width: 830px)');
  const [filter, setFilter] = useState<UsageFilter>({});
  const [submittedInputs, setSubmittedInputs] = useState({ taskId: '', provider: '', model: '', fromDate: '', toDate: '' });
  const [querySeq, setQuerySeq] = useState(0);
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');
  const [taskId, setTaskId] = useState('');
  const [provider, setProvider] = useState('');
  const [model, setModel] = useState('');
  const [validationError, setValidationError] = useState('');
  const [lastSuccess, setLastSuccess] = useState<UsageSummary | null>(null);
  const fromInputRef = useRef<HTMLInputElement>(null);
  const toInputRef = useRef<HTMLInputElement>(null);

  const effective = useMemo(() => ({
    ...filter,
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  }), [filter]);
  const usage = useQuery({
    queryKey: ['usage', effective, querySeq],
    queryFn: () => api.getUsage(effective),
    refetchInterval: 1500,
    refetchIntervalInBackground: false,
    retry: false,
  });

  useEffect(() => {
    if (usage.data) setLastSuccess(usage.data);
  }, [usage.data]);

  const tasks = workspace?.tasks ?? [];
  const data = usage.data;
  const isQueryBusy = usage.isPending;
  const filtersDirty = taskId !== submittedInputs.taskId
    || provider.trim() !== submittedInputs.provider
    || model.trim() !== submittedInputs.model
    || fromDate !== submittedInputs.fromDate
    || toDate !== submittedInputs.toDate;
  const submitDisabled = isQueryBusy && !filtersDirty;
  const hasDateError = Boolean(validationError);
  const displayError = validationError || (usage.error instanceof Error ? usage.error.message : '');
  const displayData = data ?? lastSuccess;
  const showingStale = Boolean(displayError && displayData);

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
        if (submitDisabled) return;
        const parsedFrom = fromDate ? parseLocalDate(fromDate) : null;
        if (fromDate && !parsedFrom) {
          setValidationError('起始日期格式无效，请重新选择。');
          fromInputRef.current?.focus();
          return;
        }
        const parsedTo = toDate ? parseLocalDate(toDate) : null;
        if (toDate && !parsedTo) {
          setValidationError('截止日期格式无效，请重新选择。');
          toInputRef.current?.focus();
          return;
        }
        if (parsedFrom && parsedTo && parsedFrom.getTime() > parsedTo.getTime()) {
          setValidationError('起始日期不能晚于截止日期。');
          fromInputRef.current?.focus();
          return;
        }
        setValidationError('');
        const normalizedProvider = provider.trim();
        const normalizedModel = model.trim();
        setSubmittedInputs({ taskId, provider: normalizedProvider, model: normalizedModel, fromDate, toDate });
        setFilter({
          ...(taskId ? { taskId } : {}),
          ...(normalizedProvider ? { provider: normalizedProvider } : {}),
          ...(normalizedModel ? { model: normalizedModel } : {}),
          ...(parsedFrom ? { from: localDayStart(parsedFrom) } : {}),
          ...(parsedTo ? { to: localNextDay(parsedTo) } : {}),
        });
        setQuerySeq(seq => seq + 1);
      }}>
        <label>任务<Select value={taskId || ALL_TASKS} onValueChange={value => setTaskId(value === ALL_TASKS ? '' : value)}><SelectTrigger id="usage-task" aria-label="任务"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={ALL_TASKS}>全部任务</SelectItem>{tasks.map(task => <SelectItem key={task.id} value={task.id}>{task.title}</SelectItem>)}</SelectContent></Select></label>
        <label>供应商<input id="usage-provider" placeholder="输入供应商" value={provider} onChange={event => setProvider(event.target.value)} /></label>
        <label>模型<input id="usage-model" placeholder="输入模型" value={model} onChange={event => setModel(event.target.value)} /></label>
        <label>起始日期<input ref={fromInputRef} id="usage-from" type="date" value={fromDate} aria-invalid={hasDateError || undefined} aria-describedby={hasDateError ? 'usage-error' : undefined} onChange={event => { setFromDate(event.target.value); setValidationError(''); }} /></label>
        <label>截止日期<input ref={toInputRef} id="usage-to" type="date" value={toDate} aria-invalid={hasDateError || undefined} aria-describedby={hasDateError ? 'usage-error' : undefined} onChange={event => { setToDate(event.target.value); setValidationError(''); }} /></label>
        <Button className="usage-filter-submit" type="submit" disabled={submitDisabled} aria-busy={isQueryBusy}>{isQueryBusy ? (filtersDirty ? '重新查询' : '查询中…') : '查询'}</Button>
        {isQueryBusy && filtersDirty ? <span className="usage-query-hint muted small" role="status">筛选条件已变更，点击“重新查询”将取代当前请求。</span> : null}
      </form>
      <p id="usage-error" className="inline-error" role="alert" hidden={!displayError}>{displayError}</p>
      {showingStale ? <p id="usage-stale-note" className="usage-stale-note" role="status">当前显示上次查询结果。</p> : null}
      <div id="usage-content" aria-live="polite" aria-busy={isQueryBusy}>
        {!displayError && !displayData ? <p className="muted">正在读取用量…</p> : null}
        {displayData ? (
          <>
            <Totals totals={displayData.totals} />
            <div className="usage-breakdown">
              <UsageGroup title="按任务" fallback="所选范围无用量记录" rows={displayData.byTask.length ? displayData.byTask.map(item => (
                <div className="usage-row" key={item.taskId}><span>{item.available ? <button className="text-button" data-task-id={item.taskId} onClick={() => enterTaskSpace(item.taskId)}>{item.title}</button> : `${item.title}（已删除）`}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>
              )) : null} />
              <UsageGroup title="按日期" fallback="暂无记录" rows={displayData.byDay.length ? displayData.byDay.map(item => <div className="usage-row" key={item.date}><span>{item.date}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>) : null} />
              <UsageGroup title="按会话" fallback="暂无记录" rows={displayData.byAgent.length ? displayData.byAgent.map(item => <div className="usage-row" key={item.sessionId}><span>{item.name}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>) : null} />
              <UsageGroup title="按模型" fallback="暂无记录" rows={displayData.byModel.length ? displayData.byModel.map(item => <div className="usage-row" key={`${item.provider}/${item.model}`}><span>{item.provider}/{item.model}</span><strong>{formatTokens(item.totals.totalTokens)}</strong></div>) : null} />
            </div>
            <p className="usage-note">共 {displayData.entries} 条 SDK 记录；缺失数据不估算，费用不等同供应商账单。</p>
          </>
        ) : null}
      </div>
    </section>
  );
}
