import { useCallback, useEffect, useRef, useState } from 'react';
import pearl from '../icons/Pearl.png?no-inline';
import { AlertTriangle, ChatRound, Check, CheckCircle, ChevronDown, ChevronRight, Cpu, Loader, Moon, Plus, Power, Refresh, Sun } from 'reicon-react';
import type { AuthMethod, Failure, Level, ModelCommand, ModelSnapshot, ProviderInfo } from '../core/model.ts';
import type { SettingsBridge, SettingsRequest, SettingsView } from '../core/settings.ts';
import type { Preference, Preferences } from '../core/home.ts';
import { Dialog, Logo, canRetryCatalog, catalogMessages, messages, methodName, type Run } from './settings-common.tsx';
import { ErrorDetails } from './model-errors.tsx';
import { VoiceShortcut } from './settings-shortcut.tsx';
import { Connect } from './settings-connect.tsx';
import { Picker, Providers, type Browse } from './settings-pickers.tsx';
import { Button } from './ui/basic.tsx';
import { Hint } from './ui/hint.tsx';
import { Checkbox, IconButton, Segments, Switch } from './ui/controls.tsx';

declare global { interface Window { settings: SettingsBridge } }
const names: Record<Level, string> = { off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高' };
const pages = [
  { id: 'model', label: '模型', icon: Cpu },
  { id: 'conversation', label: '对话', icon: ChatRound },
] as const;
type SettingsPage = typeof pages[number]['id'];
type ProviderPage = 'detail' | 'remove';
type Panel =
  | { page: 'add'; browse: Browse }
  | { page: 'pick'; filter: string }
  | { page: 'connect'; id: string; method: AuthMethod; previous?: Browse }
  | { page: ProviderPage; id: string; fromPicker?: boolean };

function StatusIcon({ label, busy = false }: { label: string; busy?: boolean }) {
  const Icon = busy ? Loader : CheckCircle;
  return <span className={busy ? 'status-icon loading' : 'status-icon success'} role="img" aria-label={label}>
    <Icon aria-hidden="true" />{label}
  </span>;
}

function ProviderDetail({ provider, model, run, error, close, page, changePage, onSaved }: {
  provider: ProviderInfo; model: ModelSnapshot; run: Run; error?: Failure; close(): void;
  page: ProviderPage; changePage(page: ProviderPage): void; onSaved(): void;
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
    .map(item => ({ ...item, checked: item.id === current || (draft.get(item.id) ?? item.enabled) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) || a.id.localeCompare(b.id));
  const editable = choices.filter(item => item.id !== current);
  const allChecked = editable.every(item => item.checked);
  const changes = editable.flatMap(({ id, enabled, checked }) => checked !== enabled
    ? [{ modelId: id, enabled: checked }] : []);
  const count = choices.filter(item => item.checked).length;
  const locked = model.saving || provider.issue === 'reconnect';

  function selectAll(checked: boolean) {
    setDraft(new Map(editable.filter(item => item.enabled !== checked).map(item => [item.id, checked])));
  }

  async function save() {
    if (await run({ type: 'save-models', providerId: provider.id, changes })) onSaved();
  }

  async function disconnect() {
    if (await run({ type: 'disconnect', providerId: provider.id, confirm: true })) close();
  }

  if (page === 'remove') {
    const cancel = changes.length ? () => changePage('detail') : close;
    return <Dialog title={'断开 ' + provider.name + '？'} close={cancel} error={error}>
      <p>此设备上的连接凭据和模型目录将被清除。{model.selection?.providerId === provider.id
        ? '当前默认模型将被清空，请重新选择。' : '其他服务商和默认选择不受影响。'}</p>
      <div className="actions">
        <Button data-focus className="plain" disabled={model.saving} onClick={cancel}>取消</Button>
        <Button className="destructive" disabled={model.saving} onClick={disconnect}>确认断开</Button>
      </div>
    </Dialog>;
  }

  return <Dialog title={provider.name} icon={<Logo id={provider.id} />} close={close} error={error}>
    <div className="catalog-tools">
      <span>{methodName(provider.method!)}</span>
      {choices.length > 0 && <span className="grow" role="status">已选 {count} / {choices.length} 个模型</span>}
      {choices.length > 1 && <Button className="link" disabled={locked || refreshing} onClick={() => selectAll(!allChecked)}>
        {allChecked ? '全部停用' : '全部启用'}
      </Button>}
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
        <Checkbox checked={item.checked} disabled={item.id === current || locked}
          onCheckedChange={checked => setDraft(new Map(draft).set(item.id, checked))} />
      </label>)}
    </div>}
    <div className="connection-actions" role="group" aria-label="连接管理">
      <Button className="danger" data-focus={changes.length ? true : undefined}
        disabled={model.saving} onClick={() => changePage('remove')}>断开连接</Button>
      <Button className="save-models" disabled={locked || refreshing || !changes.length} onClick={save}>保存</Button>
    </div>
  </Dialog>;
}

function ConversationSettings({ values, change, apply }: {
  values: Preferences; change(key: Preference, value: boolean): void; apply(view: SettingsView): void;
}) {
  const options = [
    ['voice', '语音回答', '自动朗读完整回答。'],
    ['captions', '回答字幕', '灵动岛收起时显示回答字幕。'],
    ['inputCaptions', '输入字幕', '按住说话时显示最近识别的几个字，松开直接发送。'],
  ] as const;
  return <div className="group">
    <VoiceShortcut value={values.voiceKey} apply={apply} />
    {options.map(([key, label, hint]) => <div key={key} className="row">
      <div className="grow">
        <span id={'label-' + key}>{label}</span>
        <small id={'hint-' + key}>{hint}</small>
      </div>
      <Switch aria-labelledby={'label-' + key} aria-describedby={'hint-' + key}
        checked={values[key]} onCheckedChange={value => change(key, value)} />
    </div>)}
  </div>;
}

function ModelPage({ model, run, error, clear, testPending }: {
  model: ModelSnapshot; run: Run; error?: Failure; clear(): void; testPending: boolean;
}) {
  const [requested, setPanel] = useState<Panel>();
  const { selection, test, status, saving } = model;
  const testing = test === 'running';
  const testError = test === 'passed' || test === 'running' || test === 'cancelled' ? undefined : test;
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

  return <>
    <main>
      <h1>默认模型</h1>
      <div className="group">
        <Hint text={selection && connected.length ? '切换模型' : undefined}>
          <Button className="row hero" data-default disabled={saving} onClick={() => connected.length ? pick() : add()}>
            {connected.length || selection ? <Logo id={source?.id} />
              : <span className="logo first-connection"><Plus aria-hidden="true" /></span>}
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
        {available && <div className="row test">
          <p id="test-cost" className="grow">仅发短文本，不含对话记录。推理和回复可能消耗额度。</p>
          <span className="test-status" role="status">
            {testing && <StatusIcon busy label="正在测试…" />}
            {test === 'passed' && <StatusIcon label="文字测试通过" />}
            {testPending && (!test || test === 'cancelled') && '正在结束上次测试…'}
            {test === 'cancelled' && !testPending && '文字测试已取消。'}
          </span>
          <Button className="link" aria-describedby={testing ? undefined : 'test-cost'}
            disabled={!testing && (testPending || saving || !!model.auth)}
            onClick={() => run({ type: testing ? 'stop-test' : 'test' })}>
            {testing ? '取消测试' : test ? '重新测试' : '测试连接'}
          </Button>
        </div>}
      </div>
      {testError && status !== 'reconnect' &&
        <p role="alert" className="note danger">文字测试未通过。{messages[testError]}<ErrorDetails error={testError} /></p>}
      {model.notice && <p className="note" role="status">原档位已不可用，已调整为{selection?.thinkingLevel ? '“' + names[selection.thinkingLevel] + '”' : '无推理强度'}。</p>}
      {selection && !available && loadingSelection && <p className="note" role="status">正在获取可用模型…</p>}
      {selection && !available && !loadingSelection && <p className={disconnected || status === 'reconnect' ? 'note danger' : 'note warning'} role="alert">{disconnected
        ? '连接已断开，未能清除默认模型。请检查文件权限和磁盘空间后重新选择。'
        : catalogMessages[status === 'reconnect' ? 'reconnect' : source?.issue ?? 'unavailable']}</p>}
      {error && !panel && !(disconnected && error === 'storage') && <p className="note danger" role="alert">{messages[error]}</p>}
      {connected.length > 0 && <section aria-labelledby="providers-title">
        <div className="head"><h2 id="providers-title">服务商</h2>
          {connected.length < model.providers.length && <Button className="link" onClick={add}><Plus aria-hidden="true" />添加服务商</Button>}
        </div>
        <ul className="group" aria-labelledby="providers-title">{connected.map(p => {
          const refreshing = model.refreshing.includes(p.id);
          const expired = p.issue === 'reconnect';
          const current = selection?.providerId === p.id;
          const testFailed = current && !!testError;
          return <li key={p.id} className="connection-row">
            <Button className="row" data-detail={p.id} aria-current={current || undefined} onClick={() => open({ page: 'detail', id: p.id })}>
              <Logo id={p.id} />
              <span className="grow" id={'connection-' + p.id}>
                <strong>{p.name}
                  {!expired && !refreshing && (p.issue || testFailed) && <AlertTriangle className="warning" aria-hidden="true" />}
                </strong>
                <small>{methodName(p.method!)}{current && ' · 当前默认'}</small>
                {p.issue && !expired && !refreshing && <small className="warning">{catalogMessages[p.issue]}{(p.issue === 'offline' || p.issue === 'timeout') && !!p.models.length && ' 已保留本机目录。'}</small>}
              </span>
              {refreshing ? <StatusIcon busy label="刷新中…" />
                : expired ? <small className="danger">凭据已失效</small>
                : testFailed ? <small className="warning">测试未通过</small> : <small>已连接</small>}
              <ChevronRight aria-hidden="true" />
            </Button>
            {expired && !refreshing && <Button className="reconnect" aria-describedby={'connection-' + p.id}
              disabled={saving || !!model.auth} onClick={() => connect(p)}>重新连接</Button>}
            {canRetryCatalog(p.issue) && !refreshing && <Button className="link retry" aria-describedby={'connection-' + p.id}
              disabled={saving} onClick={event => {
                event.currentTarget.parentElement?.querySelector<HTMLElement>('[data-detail]')?.focus();
                void run({ type: 'refresh', providerId: p.id });
              }}>重试获取模型</Button>}
          </li>;
        })}</ul>
      </section>}
    </main>
    {panel?.page === 'add' && <Providers model={model} browse={panel.browse} close={close} connect={connect} />}
    {panel?.page === 'pick' && <Picker model={model} filter={panel.filter} close={close} run={run} error={error} add={add}
      manage={id => open({ page: 'detail', id, fromPicker: true })} connect={connect} />}
    {panel?.page === 'connect' && provider && <Connect key={provider.id + panel.method} provider={provider} model={model}
      method={panel.method} close={close} run={run} error={error} choose={() => pick(provider.id)}
      switchTo={method => open({ ...panel, method })}
      back={() => open(panel.previous ? { page: 'add', browse: panel.previous } : undefined)} />}
    {(panel?.page === 'detail' || panel?.page === 'remove') && provider &&
      <ProviderDetail key={provider.id} provider={provider} model={model} run={run} error={error} close={close}
        page={panel.page} changePage={page => open({ ...panel, page })}
        onSaved={panel.fromPicker ? () => pick(provider.id) : close} />}
  </>;
}

export function Settings() {
  const [media] = useState(() => window.matchMedia('(prefers-color-scheme: dark)'));
  const [systemDark, setSystemDark] = useState(media.matches);
  const [override, setDark] = useState<boolean>();
  const dark = override ?? systemDark;
  useEffect(() => {
    const sync = () => setSystemDark(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, [media]);
  const [page, setPage] = useState<SettingsPage>('model');
  const [conversationError, setConversationError] = useState<Failure>();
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

  const run = useCallback(async (cmd: ModelCommand | Extract<SettingsRequest, { type: 'preference' }>, report = setError) => {
    const key = cmd.type === 'refresh' ? cmd.type + ':' + cmd.providerId :
      cmd.type === 'preference' ? cmd.type + ':' + cmd.key : cmd.type;
    if (pending.current.has(key)) return;
    pending.current.add(key);
    const opened = panel.current;
    const current = () => cmd.type === 'preference' || cmd.type === 'read' || opened === panel.current;
    report(undefined);
    try {
      const result = await window.settings.run(cmd);
      if (result.kind === 'error') {
        if (current()) report(result.error);
      } else if (result.kind === 'ready' || result.kind === 'unreadable') {
        apply(result);
        if (result.kind === 'ready' && (opened === panel.current || cmd.type === 'start')) return result.model;
      }
    } catch { if (current()) report('invalid'); }
    finally {
      pending.current.delete(key);
      if (cmd.type === 'test') setTestPending(false);
    }
  }, [apply]);

  useEffect(() => {
    const off = window.settings.subscribe(apply, () => setPage('model'));
    void run({ type: 'read' });
    return off;
  }, [apply, run]);

  return <div className="settings" data-theme={dark ? 'dark' : 'light'}>
    <div className="titlebar" />
    <div className="brand"><img src={pearl} alt="" aria-hidden="true" draggable={false} />Wick</div>
    <nav aria-label="设置">
      {pages.map(({ id, label, icon: Icon }) => <Button key={id}
        aria-current={page === id ? 'page' : undefined} onClick={() => setPage(id)}>
        <Icon aria-hidden="true" />{label}
      </Button>)}
    </nav>
    {view?.kind !== 'ready' ? <main className="notice">
      {view?.kind === 'unreadable' || error ? <>
        <p role="alert">无法读取本地配置。为保护原有内容，已停止修改。</p>
        <Button className="link" onClick={() => run({ type: 'read' })}>重新读取</Button>
      </> : <p role="status">正在读取本机配置…</p>}
    </main> : page === 'model' ? <ModelPage model={view.model} run={run} error={error} testPending={testPending}
      clear={() => { panel.current++; setError(undefined); }} /> : <main>
      <h1>对话</h1>
      {view.preferences
        ? <ConversationSettings values={view.preferences} apply={apply} change={(key, value) => void run({ type: 'preference', key, value }, setConversationError)} />
        : <div className="notice">
          <p role="alert">无法读取对话设置。请重新读取，确认语音和字幕的开关状态。</p>
          <Button className="link" onClick={() => run({ type: 'read' }, setConversationError)}>重新读取对话设置</Button>
        </div>}
      {conversationError && <p className="note danger" role="alert">{messages[conversationError]}</p>}
    </main>}
    <footer>
      <Button onClick={() => setDark(!dark)}>{dark ? <Sun /> : <Moon />}{dark ? '浅色外观' : '深色外观'}</Button>
      <Button onClick={() => window.settings.run({ type: 'quit' }).catch(() => {
        if (page === 'conversation') setConversationError('closing');
        else setError('closing');
      })}><Power />退出 Wick V2</Button>
    </footer>
  </div>;
}
