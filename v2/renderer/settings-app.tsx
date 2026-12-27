import { useCallback, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Box, Check, CheckCircle, ChevronDown, ChevronRight, Loader, Moon, Plus, Power, Refresh, Sun } from 'reicon-react';
import type { AuthMethod, Failure, Level, ModelCommand, ModelSnapshot, ProviderInfo } from '../core/model.ts';
import type { SettingsBridge, SettingsView } from '../core/settings.ts';
import { Dialog, Logo, catalogMessages, messages, methodName, type Run } from './settings-common.tsx';
import { Connect } from './settings-connect.tsx';
import { Picker, Providers, type Browse } from './settings-pickers.tsx';
import { Button } from './ui/basic.tsx';
import { Hint } from './ui/hint.tsx';
import { Checkbox, IconButton, Segments } from './ui/controls.tsx';

declare global { interface Window { settings: SettingsBridge } }
const names: Record<Level, string> = { off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高' };
type Panel =
  | { page: 'add'; browse: Browse }
  | { page: 'pick'; filter: string }
  | { page: 'connect'; id: string; method: AuthMethod; previous?: Browse }
  | { page: 'detail' | 'remove'; id: string };

function StatusIcon({ label, busy = false }: { label: string; busy?: boolean }) {
  const Icon = busy ? Loader : CheckCircle;
  return <Hint text={label}>
    <span className={busy ? 'status-icon loading' : 'status-icon success'} role="img" aria-label={label}>
      <Icon aria-hidden="true" /><span className="sr-only">{label}</span>
    </span>
  </Hint>;
}

function ProviderDetail({ provider, model, run, close, remove }: {
  provider: ProviderInfo; model: ModelSnapshot; run: Run; close(): void; remove(): void;
}) {
  const [draft, setDraft] = useState(new Map<string, boolean>());
  const [refreshed, setRefreshed] = useState(false);
  useEffect(() => {
    if (!refreshed) return;
    const timer = setTimeout(() => setRefreshed(false), 1600);
    return () => clearTimeout(timer);
  }, [refreshed]);
  const refreshing = model.refreshing.includes(provider.id);
  const RefreshIcon = refreshing ? Loader : refreshed ? Check : Refresh;
  const current = model.selection?.providerId === provider.id ? model.selection.modelId : null;
  const choices = [...provider.models.map(item => ({ ...item, enabled: true })),
    ...(provider.disabledModels ?? []).map(item => ({ ...item, enabled: false }))]
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) || a.id.localeCompare(b.id));
  const changes = choices.flatMap(({ id, enabled }) => draft.has(id) && draft.get(id) !== enabled
    ? [{ modelId: id, enabled: !enabled }] : []);
  const count = choices.filter(item => draft.get(item.id) ?? item.enabled).length;
  const locked = model.saving || provider.issue === 'reconnect';

  const connectionLocked = model.saving || (changes.length > 0 && !locked);

  async function save() {
    if (await run({ type: 'save-models', providerId: provider.id, changes })) close();
  }

  return <>
    <div className="catalog-tools">
      <span>{methodName(provider.method!)}</span>
      {choices.length > 0 && <span className="grow" role="status">已选 {count} / {choices.length} 个模型</span>}
      <IconButton label="刷新模型目录" aria-busy={refreshing}
        className={refreshed ? 'success' : undefined} disabled={refreshing || locked} onClick={async () => {
          setRefreshed(false);
          const result = await run({ type: 'refresh', providerId: provider.id });
          if (result?.providers.some(p => p.id === provider.id && p.method && !p.issue)) setRefreshed(true);
        }}><RefreshIcon aria-hidden="true" /></IconButton>
      <span className="sr-only" role="status">{refreshing ? '正在刷新模型目录' : refreshed ? '目录已刷新' : ''}</span>
    </div>
    {provider.issue && !refreshing && <p className={provider.issue === 'reconnect' ? 'note danger' : 'note warning'} role="alert">{catalogMessages[provider.issue]}</p>}
    {choices.length > 0 && <div className="model-choices" role="group" aria-label="启用模型">
      {choices.map(item => <label key={item.id}>
        <span>{item.name}</span>
        {item.id === current && <small>当前默认</small>}
        <Checkbox checked={draft.get(item.id) ?? item.enabled} disabled={item.id === current || locked}
          onCheckedChange={checked => setDraft(new Map(draft).set(item.id, checked))} />
      </label>)}
    </div>}
    <div className="connection-actions" role="group" aria-label="连接管理">
      <Button className="danger" disabled={connectionLocked} onClick={remove}>断开连接</Button>
      <Button className="save-models" disabled={locked || refreshing || !changes.length} onClick={save}>保存</Button>
    </div>
  </>;
}

function ModelPage({ model, run, error, clear, testPending }: {
  model: ModelSnapshot; run: Run; error?: Failure; clear(): void; testPending: boolean;
}) {
  const [requested, setPanel] = useState<Panel>();
  const { selection, test, status, saving } = model;
  const connected = model.providers.filter(p => p.method);
  const panel = (requested?.page === 'detail' || requested?.page === 'remove') &&
    !connected.some(p => p.id === requested.id) ? undefined : requested;
  const source = model.providers.find(p => p.id === selection?.providerId);
  const disconnected = source && !source.method;
  const loadingSelection = source && model.refreshing.includes(source.id);
  const selected = source?.models.find(m => m.id === selection?.modelId);
  const provider = panel && 'id' in panel ? model.providers.find(p => p.id === panel.id) : undefined;
  const available = status === 'ready' && selected && selection;
  const open = (next?: Panel) => { clear(); setPanel(next); };
  const close = () => open();
  const add = () => open({ page: 'add', browse: { query: '', expanded: false, scroll: 0 } });
  const pick = (filter = '') => open({ page: 'pick', filter });
  const connect = (p: ProviderInfo, previous?: Browse) => open({ page: 'connect', id: p.id, method: p.method ?? p.methods[0]!, previous });

  async function disconnect(id: string) {
    if (await run({ type: 'disconnect', providerId: id, confirm: true })) {
      close();
    }
  }

  return <>
    <div className="head">
      <h2>默认模型</h2>
      {available && <div className="test">
        {test === 'passed' && <span role="status"><StatusIcon label="文字测试通过" /></span>}
        {test === 'running' ? <span role="status"><StatusIcon busy label="正在测试…" /></span>
          : testPending && (!test || test === 'cancelled') && <span role="status">正在结束上次测试…</span>}
        {test === 'running'
          ? <Button className="link" onClick={() => run({ type: 'stop-test' })}>取消测试</Button>
          : <Button className="link" disabled={testPending || saving || !!model.auth} onClick={() => run({ type: 'test' })}>
            {test ? '重新测试' : '测试连接'}</Button>}
      </div>}
    </div>
    <div className="group">
      <Hint text={selection && connected.length ? '切换模型' : undefined}>
        <Button className="row hero" data-default disabled={saving} onClick={() => connected.length ? pick() : add()}>
          <Logo id={source?.id} />
          <span className="grow">
            <strong>{selected?.name ?? selection?.modelId ?? (connected.length ? '选择默认模型' : '连接第一个服务商')}</strong>
            {selection && <small>{source?.name ?? selection.providerId}{!available && ' · 暂不可用'}</small>}
          </span>
          {selection && connected.length ? <><span className="sr-only">切换模型</span><ChevronDown aria-hidden="true" /></> : <ChevronRight />}
        </Button>
      </Hint>
      {available && selected.levels.length > 1 && <div className="row reason">
        <span id="strength">推理强度</span>
        <Segments<Level> options={selected.levels} label={level => names[level]} aria-labelledby="strength"
          name="strength" disabled={saving} value={selection.thinkingLevel}
          onValueChange={thinkingLevel => run({ type: 'select', selection: { ...selection, thinkingLevel } })} />
      </div>}
    </div>
    {available && <p className="note">测试仅发短文本。推理和回复可能消耗额度，限额因模型而异。</p>}
    {model.notice && <p className="note" role="status">原档位已不可用，已调整为{selection?.thinkingLevel ? '“' + names[selection.thinkingLevel] + '”' : '无推理强度'}。</p>}
    {selection && !available && loadingSelection && <p className="note" role="status">正在获取可用模型…</p>}
    {selection && !available && !loadingSelection && <p className={disconnected || status === 'reconnect' ? 'note danger' : 'note warning'} role="alert">{disconnected
      ? '连接已断开，未能清除默认模型。请检查文件权限和磁盘空间后重新选择。'
      : catalogMessages[status === 'reconnect' ? 'reconnect' : source?.issue ?? 'unavailable']}</p>}
    {test === 'cancelled' && !testPending && <p role="status" className="note">文字测试已取消。</p>}
    {test && test !== 'passed' && test !== 'running' && test !== 'cancelled' && status !== 'reconnect' &&
      <p role="alert" className="note danger">文字测试未通过。{messages[test]}</p>}
    {error && !panel && !(disconnected && error === 'storage') && <p className="note danger" role="alert">{messages[error]}</p>}
    {connected.length > 0 && <>
      <div className="head"><h2>服务商</h2>
        {connected.length < model.providers.length && <Button className="link" onClick={add}><Plus />添加服务商</Button>}
      </div>
      <div className="group">{connected.map(p => {
        const refreshing = model.refreshing.includes(p.id);
        const expired = p.issue === 'reconnect';
        const failedTest = selection?.providerId === p.id && (test === 'offline' || test === 'timeout' || test === 'limited');
        return <div key={p.id} className="connection-row">
          <Button className="row" data-detail={p.id} onClick={() => open({ page: 'detail', id: p.id })}>
            <Logo id={p.id} />
            <span className="grow" id={'connection-' + p.id}>{p.name}<small>{methodName(p.method!)}{selection?.providerId === p.id && ' · 当前默认'}</small>
              {p.issue && !expired && !refreshing && <small className="warning">{catalogMessages[p.issue]}{(p.issue === 'offline' || p.issue === 'timeout') && !!p.models.length && ' 已保留本机目录。'}</small>}
            </span>
            {refreshing ? <StatusIcon busy label="刷新中…" />
              : expired ? <span className="sr-only">凭据已失效</span>
              : p.issue || failedTest ? <><AlertTriangle className="warning" aria-hidden="true" /><span className="sr-only">已连接</span></>
              : <StatusIcon label="已连接" />}
            <ChevronRight />
          </Button>
          {expired && !refreshing && <Button className="reconnect" aria-describedby={'connection-' + p.id}
            disabled={saving || !!model.auth} onClick={() => connect(p)}>重新连接</Button>}
        </div>;
      })}</div>
    </>}
    {panel?.page === 'add' && <Providers model={model} browse={panel.browse} close={close} connect={connect} />}
    {panel?.page === 'pick' && <Picker model={model} filter={panel.filter} close={close} run={run} error={error} add={add} />}
    {panel?.page === 'connect' && provider && <Connect key={panel.method} provider={provider} model={model}
      method={panel.method} close={close} run={run} error={error} choose={() => pick(provider.id)}
      switchTo={method => open({ ...panel, method })}
      back={() => open(panel.previous ? { page: 'add', browse: panel.previous } : undefined)} />}
    {panel?.page === 'detail' && provider && <Dialog title={provider.name} icon={<Logo id={provider.id} />} close={close} error={error}>
      <ProviderDetail key={provider.id} provider={provider} model={model} run={run} close={close}
        remove={() => open({ page: 'remove', id: provider.id })} />
    </Dialog>}
    {panel?.page === 'remove' && provider && <Dialog title={'断开 ' + provider.name + '？'} close={close} error={error}>
      <p>此设备上的连接凭据和模型目录将被清除。{selection?.providerId === provider.id
        ? '当前默认模型将被清空，请重新选择。' : '其他服务商和默认选择不受影响。'}</p>
      <div className="actions">
        <Button data-focus className="plain" disabled={saving} onClick={close}>取消</Button>
        <Button className="destructive" disabled={saving} onClick={() => disconnect(provider.id)}>确认断开</Button>
      </div>
    </Dialog>}
  </>;
}

export function Settings() {
  const [dark, setDark] = useState(() => window.matchMedia('(prefers-color-scheme: dark)').matches);
  const [view, setView] = useState<SettingsView>();
  const [error, setError] = useState<Failure>();
  const [testPending, setTestPending] = useState(false);
  const pending = useRef(new Set<string>());
  const panel = useRef(0);
  const sequence = useRef(-1);
  const apply = useCallback((next: SettingsView) => {
    if (next.sequence <= sequence.current) return;
    sequence.current = next.sequence;
    if (next.kind === 'ready' && next.model.test === 'running') {
      setTestPending(pending.current.has('test'));
    }
    setView(next);
  }, []);

  const run: Run = useCallback(async (cmd: ModelCommand) => {
    const key = cmd.type === 'refresh' ? cmd.type + ':' + cmd.providerId : cmd.type;
    if (pending.current.has(key)) return;
    pending.current.add(key);
    const opened = panel.current;
    setError(undefined);
    try {
      const result = await window.settings.run(cmd);
      if (result.kind === 'error') {
        if (opened === panel.current) setError(result.error);
      } else if (result.kind !== 'quitting') {
        apply(result);
        if (result.kind === 'ready' && (opened === panel.current || cmd.type === 'start')) return result.model;
      }
    } catch { if (opened === panel.current) setError('invalid'); }
    finally {
      pending.current.delete(key);
      if (cmd.type === 'test') setTestPending(false);
    }
  }, [apply]);

  useEffect(() => {
    const off = window.settings.subscribe(apply);
    void run({ type: 'read' });
    return off;
  }, [apply, run]);

  return <div className="settings" data-theme={dark ? 'dark' : 'light'}>
    <div className="titlebar" />
    <aside>
      <div className="brand"><svg aria-hidden="true" viewBox="0 0 30 30" stroke="currentColor" strokeWidth="3.8" strokeLinecap="round">
        <path d="M3 13v4M9 7v16M15 3v24M21 9v12M27 13v4" /></svg>Wick</div>
      <div className="active" aria-current="page"><Box />模型</div>
      <div className="grow" />
      <Button onClick={() => setDark(!dark)}>{dark ? <Sun /> : <Moon />}{dark ? '浅色外观' : '深色外观'}</Button>
      <Button onClick={() => window.settings.run({ type: 'quit' }).catch(() => setError('closing'))}><Power />退出 Wick V2</Button>
    </aside>
    <main>
      <h1>模型</h1>
      {view?.kind === 'ready' ? <ModelPage model={view.model} run={run} error={error} testPending={testPending}
        clear={() => { panel.current++; setError(undefined); }} />
        : view?.kind === 'unreadable' || error ? <div className="notice">
          <p role="alert">无法读取本地配置。为保护原有内容，已停止修改。</p>
          <Button className="link" onClick={() => run({ type: 'read' })}>重新读取</Button>
        </div> : <p className="notice" role="status">正在读取本机配置…</p>}
    </main>
  </div>;
}
