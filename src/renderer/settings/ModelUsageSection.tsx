import { useEffect, useState } from 'react';
import * as Select from '@radix-ui/react-select';
import type { PiSettings, ThinkingLevel } from '../../pi/pi-contract.ts';
import type { UsageFilter, UsageSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore } from '../store/app-store.ts';

const NONE = '__none__';
const thinkingLabels: Record<ThinkingLevel, string> = { off: '关闭', minimal: '极简', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高' };
function SettingsSelect({ label, value, options, onChange, disabled = false }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; disabled?: boolean }) {
  return <Select.Root value={value || NONE} disabled={disabled} onValueChange={next => onChange(next === NONE ? '' : next)}><Select.Trigger aria-label={label} className="settings-select"><Select.Value /></Select.Trigger><Select.Portal><Select.Content className="settings-select-menu" position="popper"><Select.Viewport>{options.map(option => <Select.Item key={option.value || NONE} value={option.value || NONE}><Select.ItemText>{option.label}</Select.ItemText></Select.Item>)}</Select.Viewport></Select.Content></Select.Portal></Select.Root>;
}

export function ModelUsageSection() {
  const agent = useAppStore(state => state.agentState);
  const workspace = useAppStore(state => state.workspace);
  const refresh = useAppStore(state => state.refreshAgent);
  const [settings, setSettings] = useState<PiSettings | null>(null);
  const [reply, setReply] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [taskId, setTaskId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [providerSearch, setProviderSearch] = useState('');
  const [showAllProviders, setShowAllProviders] = useState(false);
  const settingsKey = JSON.stringify(agent?.settings);
  useEffect(() => { if (agent) setSettings(agent.settings); }, [settingsKey]);
  const loadUsage = async () => {
    const filter: UsageFilter = {};
    if (taskId) filter.taskId = taskId;
    if (from) filter.from = new Date(`${from}T00:00:00`).toISOString();
    if (to) filter.to = new Date(`${to}T23:59:59.999`).toISOString();
    setUsage(await getDesktopApi().getUsage(filter));
  };
  useEffect(() => { void loadUsage().catch(caught => setError(formatUiError(caught).message)); }, []);
  const run = async (action: () => Promise<unknown>, refreshAgent = true) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); if (refreshAgent) await refresh(); }
    catch (caught) { setError(formatUiError(caught).message); }
    finally { setBusy(false); }
  };
  if (!agent || !settings) return <section className="settings-section"><h1>模型与用量</h1><p role="status">正在加载…</p></section>;
  const locked = agent.locked || agent.configurationLocked === true;
  const provider = agent.catalog.find(item => item.id === settings.agent.provider);
  const model = provider?.models.find(item => item.id === settings.agent.model);
  const matches = agent.catalog.filter(item => `${item.name} ${item.id}`.toLocaleLowerCase().includes(providerSearch.trim().toLocaleLowerCase()));
  const configured = matches.filter(item => item.configured);
  const unconfigured = matches.filter(item => !item.configured);
  const visibleProviders = providerSearch.trim() || showAllProviders ? matches : [...configured, ...unconfigured.slice(0, Math.max(0, 6 - configured.length))];
  const hiddenCount = matches.length - visibleProviders.length;
  const validLimits = Number.isInteger(settings.timeoutMinutes) && settings.timeoutMinutes >= 1 && settings.timeoutMinutes <= 30
    && Number.isInteger(settings.maxTurns) && settings.maxTurns >= 2 && settings.maxTurns <= 40;
  const changeProvider = (id: string) => {
    const next = agent.catalog.find(item => item.id === id);
    const first = next?.models[0];
    setSettings({ ...settings, agent: { provider: id, model: first?.id ?? '', thinkingLevel: first?.thinkingLevels[0] ?? 'medium' } });
  };
  return <section className="settings-section"><h1>模型与用量</h1>{error && <p role="alert" className="settings-error">{error}</p>}
    <div className="settings-card"><h2>默认模型</h2>{locked && <p className="settings-warning">任务运行或认证期间无法修改模型设置。</p>}
      <fieldset disabled={busy || locked} className="settings-fields">
        <label>供应商<SettingsSelect label="供应商" disabled={busy || locked} value={settings.agent.provider} onChange={changeProvider} options={[{ value: '', label: '请选择' }, ...agent.catalog.map(item => ({ value: item.id, label: item.name }))]} /></label>
        <label>模型<SettingsSelect label="模型" disabled={busy || locked} value={settings.agent.model} onChange={value => { const next = provider?.models.find(item => item.id === value); setSettings({ ...settings, agent: { ...settings.agent, model: value, thinkingLevel: next?.thinkingLevels[0] ?? 'medium' } }); }} options={[{ value: '', label: '请选择' }, ...(provider?.models.map(item => ({ value: item.id, label: item.name })) ?? [])]} /></label>
        <label>思考强度<SettingsSelect label="思考强度" disabled={busy || locked} value={settings.agent.thinkingLevel} onChange={value => { const level = (model?.thinkingLevels ?? [settings.agent.thinkingLevel]).find(item => item === value); if (level) setSettings({ ...settings, agent: { ...settings.agent, thinkingLevel: level } }); }} options={(model?.thinkingLevels ?? [settings.agent.thinkingLevel]).map(level => ({ value: level, label: thinkingLabels[level] }))} /></label>
        <label>超时（分钟）<input type="number" min="1" max="30" value={settings.timeoutMinutes} onChange={event => setSettings({ ...settings, timeoutMinutes: event.target.valueAsNumber })} /></label>
        <label>最大轮次<input type="number" min="2" max="40" value={settings.maxTurns} onChange={event => setSettings({ ...settings, maxTurns: event.target.valueAsNumber })} /></label>
        {!validLimits && <p role="alert">超时须为 1–30 分钟，最大轮次须为 2–40。</p>}
      </fieldset>
      <div className="settings-card-footer"><button type="button" className="btn-primary" disabled={busy || locked || !validLimits} onClick={() => void run(() => getDesktopApi().selectModel(settings))}>保存模型设置</button></div>
    </div>
    <div className="settings-card"><div className="settings-row"><h2>供应商连接</h2><button type="button" disabled={busy || locked} onClick={() => void run(() => getDesktopApi().refreshProviders())}>刷新</button></div>
      <input type="search" aria-label="搜索供应商" placeholder="搜索供应商" value={providerSearch} onChange={event => setProviderSearch(event.target.value)} />
      {agent.catalog.length ? visibleProviders.map(item => <div className="provider-card" key={item.id}><div className="settings-row"><strong>{item.name}</strong><span>{item.configured ? '已配置' : '未连接'}</span></div>{item.warning && <p className="settings-warning">{item.warning}</p>}
        <div className="settings-actions">{item.authTypes.map(type => <button type="button" disabled={busy || locked} key={type} onClick={() => void run(() => getDesktopApi().connectProvider(item.id, type))}>{type === 'api_key' ? 'API Key' : 'OAuth'} 连接</button>)}
          {item.configured && <button type="button" disabled={busy || locked} onClick={() => void run(() => getDesktopApi().disconnectProvider(item.id))}>断开连接</button>}</div>
      </div>) : <p>暂无供应商，请刷新目录。</p>}
      {hiddenCount > 0 && <button type="button" onClick={() => setShowAllProviders(true)}>展开全部 {agent.catalog.length} 个供应商</button>}
      {showAllProviders && !providerSearch.trim() && <button type="button" onClick={() => setShowAllProviders(false)}>收起供应商</button>}
      {agent.auth.state !== 'idle' && <div className="provider-card"><p>{agent.auth.message}</p>
        {agent.auth.state === 'running' && <>{agent.auth.url && agent.authProvider && <button type="button" disabled={busy} onClick={() => void run(() => getDesktopApi().openProviderAuth(agent.authProvider!), false)}>打开授权页面</button>}
          {agent.auth.code && <p>验证码：<strong>{agent.auth.code}</strong></p>}
          {agent.auth.prompt && <form onSubmit={event => { event.preventDefault(); void run(async () => { await getDesktopApi().replyProviderAuth(reply); setReply(''); }); }}><label>{agent.auth.prompt.message}
            {agent.auth.prompt.type === 'select' ? <SettingsSelect label={agent.auth.prompt.message} value={reply} onChange={setReply} options={[{ value: '', label: '请选择' }, ...agent.auth.prompt.options.map(option => ({ value: option.id, label: option.label }))]} /> : <input type={agent.auth.prompt.type === 'secret' ? 'password' : 'text'} value={reply} onChange={event => setReply(event.target.value)} />}</label><button type="submit" disabled={busy || !reply}>提交</button></form>}
          <button type="button" disabled={busy} onClick={() => void run(() => getDesktopApi().cancelProviderAuth())}>取消认证</button></>}
        {!['running', 'cancelling'].includes(agent.auth.state) && <button type="button" disabled={busy} onClick={() => void run(() => getDesktopApi().dismissProviderAuth())}>完成</button>}
      </div>}
    </div>
    <div className="settings-card"><h2>用量记录</h2><form className="settings-actions" onSubmit={event => { event.preventDefault(); void run(loadUsage, false); }}>
      <label>任务<SettingsSelect label="任务" value={taskId} onChange={setTaskId} options={[{ value: '', label: '全部任务' }, ...(workspace?.tasks.map(task => ({ value: task.id, label: task.title })) ?? [])]} /></label>
      <label>起始日期<input type="date" value={from} onChange={event => setFrom(event.target.value)} /></label><label>结束日期<input type="date" value={to} onChange={event => setTo(event.target.value)} /></label><button type="submit" disabled={busy || (!!from && !!to && from > to)}>筛选</button>
    </form>{usage && <><p>总计 {usage.totals.totalTokens.toLocaleString()} tokens · {usage.entries} 条记录</p>
      <h3>按日期</h3>{usage.byDay.length ? usage.byDay.map(row => <div className="settings-row" key={row.date}><span>{row.date}</span><span>{row.totals.totalTokens.toLocaleString()}</span></div>) : <p>暂无记录</p>}
      <h3>按任务</h3>{usage.byTask.length ? usage.byTask.map(row => <div className="settings-row" key={row.taskId}><span>{row.title} {!row.available && <span className="preview-badge">已删除</span>}</span><span>{row.totals.totalTokens.toLocaleString()}</span></div>) : <p>暂无记录</p>}
      <h3>按模型</h3>{usage.byModel.length ? usage.byModel.map(row => <div className="settings-row" key={`${row.provider}:${row.model}`}><span>{row.provider} / {row.model}</span><span>{row.totals.totalTokens.toLocaleString()}</span></div>) : <p>暂无记录</p>}</>}
    </div>
  </section>;
}
