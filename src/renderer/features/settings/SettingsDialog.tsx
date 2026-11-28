import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { CompanionHotkey } from '../../../electron/contract.ts';
import type { AgentState, PiModelSelection, PiPrompt } from '../../../pi/pi-contract.ts';
import type { WorkspaceSnapshot } from '../../../storage/workspace-contract.ts';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from '../../components/ui/alert-dialog.tsx';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '../../components/ui/dialog.tsx';
import { AppIcon, ChevronDown, Export, HelpCircle, Refresh, RotateLeft, X } from '../../components/ui/icon.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover.tsx';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../components/ui/select.tsx';
import { api } from '../../lib/api.ts';
import { cn } from '../../lib/cn.ts';
import { nextThinkingLevel } from '../../lib/model-selection.ts';
import { useUiSettings } from '../../hooks/use-ui-settings.tsx';
import { nextChoiceIndex } from '../../lib/ui-settings.ts';
import { useShell, type SettingsPage } from '../../stores/shell.ts';

type Choice = { value: string; label: string; group?: string; disabled?: boolean };

const thinkingLabels: Record<string, string> = {
  off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高',
};

function availableModels(state: AgentState | undefined): Choice[] {
  return (state?.catalog ?? []).filter(provider => provider.configured).flatMap(provider =>
    provider.models.map(model => ({
      value: `${provider.id}/${model.id}`,
      label: `${provider.name} · ${model.name}`,
      group: provider.name,
    })));
}

function modelKey(selection: { provider: string; model: string } | null | undefined) {
  return selection?.provider && selection.model ? `${selection.provider}/${selection.model}` : '';
}

function SettingChoice({ id, value, options, disabled, busy, search, labelId, placeholder, status, onChange }: {
  id: string;
  value: string;
  options: Choice[];
  disabled?: boolean;
  busy?: boolean;
  search?: boolean;
  labelId?: string;
  placeholder: string;
  status?: string;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const menu = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const selected = options.find(option => option.value === value);
  const filtered = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase();
    return options.filter(option => !needle || `${option.group ?? ''} ${option.label}`.toLocaleLowerCase().includes(needle));
  }, [options, query]);

  const groups = [...new Set(filtered.map(option => option.group).filter(Boolean))] as string[];
  const items = groups.length ? groups.flatMap(group => [{ header: group }, ...filtered.filter(option => option.group === group)]) : filtered;

  function optionButtons() {
    return [...(menu.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])];
  }

  function move(key: 'ArrowDown' | 'ArrowUp' | 'Home' | 'End') {
    const buttons = optionButtons();
    if (!buttons.length) return;
    const current = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const index = nextChoiceIndex(current, key, buttons.length);
    buttons[index]?.focus();
  }

  function handleKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (!open && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      setOpen(true);
      requestAnimationFrame(() => {
        const buttons = optionButtons();
        (event.key === 'End' || event.key === 'ArrowUp' ? buttons.at(-1) : buttons[0])?.focus();
      });
      return;
    }
    if (!open) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      requestAnimationFrame(() => trigger.current?.focus());
      return;
    }
    if (event.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      event.preventDefault();
      move(event.key as 'ArrowDown' | 'ArrowUp' | 'Home' | 'End');
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && (event.target as HTMLElement).getAttribute('role') === 'option') {
      event.preventDefault();
      (event.target as HTMLElement).click();
    }
  }

  return (
    <div className={cn('settings-choice', id === 'agent-model-select' && 'settings-choice-model')} onKeyDown={handleKeyDown}>
      <Popover open={open} onOpenChange={next => { setOpen(next); if (next) setQuery(''); }}>
        <PopoverTrigger asChild>
          <button
            ref={trigger}
            id={`${id.replace(/-select$/, '')}-trigger`}
            className="settings-choice-trigger"
            type="button"
            role="combobox"
            aria-haspopup="listbox"
            aria-controls={`${id}-options`}
            aria-busy={busy}
            aria-labelledby={labelId ? `${labelId} ${id}-value` : undefined}
            disabled={disabled}
          >
            <span id={`${id}-value`} className="settings-choice-value">{selected?.label ?? placeholder}</span>
            <AppIcon icon={ChevronDown} className="settings-choice-chevron" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          id={`${id}-options`}
          ref={menu}
          className="settings-choice-menu"
          role="listbox"
          aria-label={placeholder}
          sideOffset={5}
          align="end"
          onOpenAutoFocus={event => {
            if (!search) return;
            event.preventDefault();
            requestAnimationFrame(() => menu.current?.querySelector<HTMLInputElement>('input')?.focus());
          }}
        >
          {search ? <input className="settings-choice-search" type="search" autoFocus value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索模型或供应商" aria-label="搜索模型或供应商" /> : null}
          {items.length ? items.map(item => 'header' in item ? (
            <div className="settings-choice-group" key={`group-${item.header}`}>{item.header}</div>
          ) : (
            <button
              className="settings-choice-option"
              id={`${id}-option-${options.indexOf(item)}`}
              key={item.value}
              type="button"
              role="option"
              aria-selected={item.value === value}
              onClick={() => {
                setOpen(false);
                onChange(item.value);
                requestAnimationFrame(() => trigger.current?.focus());
              }}
            >
              {item.label}
            </button>
          )) : <div className="settings-choice-empty">没有匹配的模型</div>}
        </PopoverContent>
      </Popover>
    </div>
  );
}

function ProviderDisconnectDialog({ provider, onClose, onConfirm }: {
  provider?: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <AlertDialog open={!!provider} onOpenChange={next => { if (!next) onClose(); }}>
      <AlertDialogContent id="provider-action-dialog" aria-labelledby="provider-action-title" aria-describedby="provider-action-description">
        <div className="provider-modal-header">
          <AlertDialogTitle asChild><h2 id="provider-action-title">断开 {provider}</h2></AlertDialogTitle>
          <AlertDialogDescription asChild><p id="provider-action-description">将删除 CodeLead 保存的本机凭证，不会删除供应商账号或外部凭证。</p></AlertDialogDescription>
        </div>
        <div className="provider-modal-actions"><AlertDialogCancel asChild><button className="provider-modal-secondary" type="button" onClick={onClose}>取消</button></AlertDialogCancel><button className="provider-modal-confirm" type="button" onClick={onConfirm}>确认断开</button></div>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function ProviderDirectory({ state, onState, onError, onDetail, detail, onBack, onResume }: {
  state: AgentState;
  onState: (state: AgentState) => void;
  onError: (message: string) => void;
  onDetail: (id: string | null) => void;
  detail: string | null;
  onBack: () => void;
  onResume: () => void;
}) {
  const [query, setQuery] = useState('');
  const [connecting, setConnecting] = useState(false);
  const [disconnectId, setDisconnectId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [authValue, setAuthValue] = useState('');
  const [authSelect, setAuthSelect] = useState('');
  const [error, setError] = useState('');
  const [authError, setAuthError] = useState('');
  const observedAuth = useRef(false);
  const autoOpened = useRef('');

  const provider = state.catalog.find(item => item.id === detail);
  const auth = state.auth;
  const authRunning = auth.state === 'running';
  const authUrl = auth.state === 'running' ? auth.url : null;
  const authCancelling = auth.state === 'cancelling';
  const authCancelled = auth.state === 'cancelled';
  const authFailed = auth.state === 'failed';
  const authVisible = !!provider && state.authProvider === provider.id && (authRunning || authCancelling || authCancelled || authFailed);
  const settingsBusy = state.locked || !!state.configurationLocked;
  const prompt = authRunning ? auth.prompt : null;
  const promptSignature = prompt ? JSON.stringify(prompt) : '';

  useEffect(() => {
    setAuthValue('');
    setAuthError('');
    setAuthSelect(prompt?.type === 'select' ? prompt.options[0]?.id ?? '' : '');
  }, [promptSignature]);

  useEffect(() => {
    if (!detail) {
      setAuthValue('');
      setAuthError('');
    }
  }, [detail]);

  useEffect(() => {
    const authProvider = state.authProvider;
    const authAttempt = authRunning && authUrl && authProvider ? `${authProvider}\0${authUrl}` : '';
    if (authAttempt && authProvider && authAttempt !== autoOpened.current) {
      autoOpened.current = authAttempt;
      void api.openProviderAuth(authProvider).catch(() => {
        setError('未能自动打开浏览器，请使用“重新打开授权页面”。');
        onError('未能自动打开浏览器，请使用“重新打开授权页面”。');
      });
      observedAuth.current = true;
    }
    if (detail && authProvider === detail && (auth.state === 'succeeded' || auth.state === 'cancelled') && observedAuth.current) {
      observedAuth.current = false;
      if (auth.state === 'succeeded') onBack();
    }
  }, [auth.state, authUrl, authRunning, detail, onBack, onError, state.authProvider]);

  useEffect(() => {
    if (!detail || (!authCancelled && !authFailed)) return;
    requestAnimationFrame(() => document.getElementById('provider-dismiss-auth')?.focus());
  }, [authCancelled, authFailed, detail]);

  async function refresh() {
    try {
      onState(await api.refreshProviders());
      setError('');
    } catch (error) {
      const message = error instanceof Error ? error.message : '刷新供应商失败。';
      setError(message);
      onError(message);
    }
  }

  async function connect(type: 'api_key' | 'oauth') {
    if (!provider || connecting || settingsBusy) return;
    setConnecting(true);
    try {
      onState(await api.connectProvider(provider.id, type));
      setError('');
    } catch (error) {
      const message = error instanceof Error ? error.message : '连接供应商失败。';
      setError(message);
      onError(message);
    } finally {
      setConnecting(false);
    }
  }

  async function disconnect() {
    if (!disconnectId) return;
    try {
      onState(await api.disconnectProvider(disconnectId));
      setDisconnectId(null);
      setError('');
    } catch (error) {
      const message = error instanceof Error ? error.message : '断开供应商失败。';
      setError(message);
      onError(message);
    }
  }

  const filtered = state.catalog.filter(item => `${item.name} ${item.id}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const groups = [
    { configured: true, label: '已配置', description: '已保存认证配置，不代表模型请求已验证' },
    { configured: false, label: '未配置', description: '尚未保存认证配置' },
  ];
  const helpText = state.backgroundRefresh
    ? '正在自动检查模型配置；完成前不能手动刷新或修改供应商。'
    : state.configurationLocked
      ? '模型设置或认证进行中；完成前不能手动刷新或修改供应商。'
      : state.locked
        ? '任务或设置操作进行中；完成前不能手动刷新或修改供应商。'
        : '启动后自动检查已配置供应商，四小时内使用缓存；点击刷新状态可立即强制检查。';

  if (detail) {
    const methods = provider?.authTypes ?? [];
    return (
      <section id="settings-providers" className="settings-page" data-settings-panel="providers" aria-labelledby="provider-detail-title">
        <div id="provider-directory" hidden />
        <div id="provider-detail">
          <button id="provider-back" className="text-button" type="button" onClick={onBack}>← 供应商列表</button>
          <h3 id="provider-detail-title" tabIndex={-1}>连接 {provider?.name ?? '供应商'}</h3>
          <div className="settings-error" id="settings-error" role="alert" hidden={!error && !state.detail}>{error || state.detail}</div>
          <div id="provider-methods" hidden={authVisible}>
            <div className="provider-method-list">
              {methods.length ? methods.map(type => (
                <button className="provider-method" type="button" data-provider-auth={provider?.id} data-auth-type={type} disabled={settingsBusy || connecting} key={type} onClick={() => void connect(type)}>
                  <span className="provider-method-icon" aria-hidden="true">{type === 'oauth' ? <AppIcon icon={Export} /> : '•'}</span>
                  <span className="provider-method-content"><strong>{type === 'api_key' ? 'API Key' : '账号授权'}</strong></span>
                  <span className="provider-method-arrow" aria-hidden="true">→</span>
                </button>
              )) : <p>这个供应商暂未提供可用的连接方式。</p>}
            </div>
          </div>
          <section className="provider-auth" id="provider-auth-panel" aria-labelledby="provider-auth-title" hidden={!authVisible} data-state={auth.state} data-input={prompt?.type ?? ''}>
            <div className="provider-auth-summary"><strong id="provider-auth-title">{provider?.name ?? '供应商'} · {authRunning ? '认证中' : authCancelling ? '取消中' : authCancelled ? '已取消' : '需要处理'}</strong><span id="provider-auth-status" role="status" aria-live="polite">{auth.state === 'idle' ? '选择供应商并开始连接。' : `${auth.message}${authRunning && auth.code ? `\n设备码：${auth.code}` : ''}`}</span></div>
            <div className="provider-actions">
              <button id="provider-open-auth" className="text-button" type="button" hidden={!authRunning || !authUrl} onClick={() => provider && void api.openProviderAuth(provider.id).catch(() => setError('未能打开浏览器，请检查系统默认浏览器设置。'))}>重新打开授权页面 <AppIcon icon={Export} /></button>
              <button id="provider-cancel-auth" className="text-button" type="button" hidden={!authRunning && !authCancelling} aria-disabled={!authRunning} onClick={() => { if (authRunning) void api.cancelProviderAuth().then(onState).catch(cause => setError(cause.message)); }}>{authCancelling ? '正在取消…' : '取消认证'}</button>
              <button id="provider-dismiss-auth" className="text-button" type="button" hidden={!authFailed && !authCancelled} onClick={() => void api.dismissProviderAuth().then(onState).catch(cause => setError(cause.message))}>重新选择连接方式</button>
            </div>
            <details id="provider-manual" hidden={!prompt} open={prompt?.type !== 'manual_code'}>
              <summary hidden={prompt?.type !== 'manual_code'}>浏览器未自动返回？手动完成</summary>
              <form className="provider-form" hidden={!prompt} onSubmit={event => {
                event.preventDefault();
                if (!authRunning || !prompt) return;
                setAuthError('');
                void api.replyProviderAuth(prompt?.type === 'select' ? authSelect : authValue).then(onState).catch(error => setAuthError(error.message));
              }}>
                <label htmlFor={prompt?.type === 'select' ? 'provider-auth-select' : 'provider-auth-value'}>{prompt?.type === 'secret' ? 'API Key' : prompt?.type === 'manual_code' ? '授权码或回调地址' : prompt?.message}</label>
                {prompt?.type === 'select' ? (
                  <Select value={authSelect} onValueChange={setAuthSelect}>
                    <SelectTrigger id="provider-auth-select" aria-label="认证选项"><SelectValue /></SelectTrigger>
                    <SelectContent>{prompt.options.map(option => <SelectItem key={option.id} value={option.id}>{option.label}</SelectItem>)}</SelectContent>
                  </Select>
                ) : (
                  <input id="provider-auth-value" type={prompt?.type === 'secret' || prompt?.type === 'manual_code' ? 'password' : 'text'} maxLength={16000} autoComplete="off" value={authValue} onChange={event => { setAuthValue(event.target.value); setAuthError(''); }} />
                )}
                <p id="provider-auth-inline-error" className="provider-input-error" role="alert" hidden={!authError}>{authError}</p>
                <div><button className="button primary" type="submit">连接</button></div>
              </form>
            </details>
          </section>
        </div>
        <ProviderDisconnectDialog provider={state.catalog.find(item => item.id === disconnectId)?.name} onClose={() => setDisconnectId(null)} onConfirm={() => void disconnect()} />
      </section>
    );
  }

  return (
    <section id="settings-providers" className="settings-page" data-settings-panel="providers" aria-labelledby="settings-providers-title">
      <div id="provider-directory">
        <div className="provider-directory-toolbar">
          <div className="settings-section-heading">
            <h3 id="settings-providers-title" tabIndex={-1}>模型供应商</h3>
            <div className="provider-refresh-actions">
              <button id="provider-refresh" className="text-button" type="button" disabled={settingsBusy} aria-describedby="provider-refresh-help" onClick={() => void refresh()}>
                <AppIcon icon={Refresh} /> 刷新状态
              </button>
              <span id="provider-refresh-help" className="icon-button provider-refresh-help" role="img" tabIndex={0} aria-label={helpText} title={helpText} onFocus={() => setHelpOpen(true)} onBlur={() => setHelpOpen(false)} onMouseEnter={() => setHelpOpen(true)} onMouseLeave={() => setHelpOpen(false)}>
                <AppIcon icon={HelpCircle} />
              </span>
              {helpOpen ? <span id="action-tooltip" role="tooltip">{helpText}</span> : null}
            </div>
          </div>
          <input id="provider-search" className="settings-search" type="search" placeholder="搜索供应商" aria-label="搜索供应商" autoComplete="off" value={query} onChange={event => { setQuery(event.target.value); }} />
          <div id="settings-error" className={cn('settings-error')} role="alert" hidden={!error}>{error}</div>
        </div>
        {authRunning || authCancelling || authCancelled || authFailed ? <button id="provider-resume" className="provider-resume" type="button" onClick={onResume}>{state.catalog.find(item => item.id === state.authProvider)?.name ?? '供应商'} · {authRunning ? '认证进行中，继续 →' : authCancelling ? '认证取消中，查看 →' : authCancelled ? '认证已取消，查看 →' : '认证未完成，查看 →'}</button> : null}
        <div id="provider-cards">
          {!state.catalog.length ? <div className="empty-state"><strong>模型供应商暂不可用</strong>{state.detail || '请刷新状态重试。'}</div> : !filtered.length ? (
            <div className="provider-group-empty">没有匹配的供应商</div>
          ) : groups.map(group => {
            const rows = filtered.filter(item => item.configured === group.configured).sort((a, b) => a.name.localeCompare(b.name));
            return (
              <section className="provider-section" key={group.label} aria-labelledby={`provider-group-${group.configured}-title`}>
                <div className="provider-group-heading"><h4 id={`provider-group-${group.configured}-title`}>{group.label} <span>{rows.length}</span></h4><p className="provider-group-description">{group.description}</p></div>
                <div className="provider-list">
                  {rows.length ? rows.map(item => (
                    <article className="provider-card" key={item.id}>
                      <div className="provider-row">
                        <div className="provider-name"><strong>{item.name}</strong>{item.warning ? <span className="provider-model-warning" role="note">{item.warning}</span> : null}</div>
                        <div className="provider-actions">
                          {item.configured ? <button
                            type="button"
                            className="provider-connect-trigger"
                            data-provider-action="connect"
                            data-provider-id={item.id}
                            aria-label={`重新连接 ${item.name}`}
                            disabled={settingsBusy}
                            onClick={() => onDetail(item.id)}
                          >重新连接</button> : null}
                          <button
                            type="button"
                            className={item.configured ? 'provider-disconnect-trigger' : 'provider-connect-trigger'}
                            data-provider-action={item.configured ? 'disconnect' : 'connect'}
                            data-provider-id={item.id}
                            aria-label={`${item.configured ? '断开连接' : '连接'} ${item.name}`}
                            aria-haspopup={item.configured ? 'dialog' : undefined}
                            disabled={settingsBusy}
                            onClick={() => item.configured ? setDisconnectId(item.id) : onDetail(item.id)}
                          >{item.configured ? '断开连接' : '连接'} {item.configured ? null : '→'}</button>
                        </div>
                      </div>
                    </article>
                  )) : <div className="provider-group-empty">{query ? '无匹配供应商' : group.configured ? '尚未配置供应商' : '所有供应商均已配置'}</div>}
                </div>
              </section>
            );
          })}
        </div>
      </div>
      <div id="provider-detail" hidden />
      <ProviderDisconnectDialog provider={state.catalog.find(item => item.id === disconnectId)?.name} onClose={() => setDisconnectId(null)} onConfirm={() => void disconnect()} />
    </section>
  );
}

export function SettingsDialog({ workspace: _workspace, agentState, agentLoading, agentError, onAgentStateChange }: {
  workspace?: WorkspaceSnapshot;
  agentState?: AgentState;
  agentLoading: boolean;
  agentError: Error | null;
  onAgentStateChange?: (state: AgentState) => void;
}) {
  const open = useShell(state => state.settingsOpen);
  const page = useShell(state => state.settingsPage);
  const setOpen = useShell(state => state.setSettingsOpen);
  const openSettings = useShell(state => state.openSettings);
  const companionHotkey = useShell(state => state.companionHotkey);
  const companionHotkeyConflict = useShell(state => state.companionHotkeyConflict);
  const applyCompanionWindowState = useShell(state => state.applyCompanionWindowState);
  const notify = useShell(state => state.notify);
  const { settings: ui, update: updateUi, reset: resetUi, error: uiError } = useUiSettings();
  const [state, setState] = useState<AgentState | undefined>(agentState);
  const [providerDetail, setProviderDetail] = useState<string | null>(null);
  const [modelError, setModelError] = useState('');
  const [savingModel, setSavingModel] = useState(false);
  const [hotkeyError, setHotkeyError] = useState('');
  const [savingHotkey, setSavingHotkey] = useState(false);
  const settingsBody = useRef<HTMLDivElement>(null);
  const lastNotifiedError = useRef('');

  useEffect(() => { if (agentState) setState(agentState); }, [agentState]);
  useEffect(() => {
    if (!open) setHotkeyError('');
  }, [open]);

  const isMac = typeof navigator !== 'undefined' && /Mac/i.test(`${navigator.platform} ${navigator.userAgent}`);
  const hotkeyOptions: Array<{ value: CompanionHotkey; label: string }> = [
    { value: 'Alt+Space', label: isMac ? '⌥ + Space (Option+Space)' : 'Alt + Space' },
    { value: 'CommandOrControl+Shift+Space', label: isMac ? '⌘ + ⇧ + Space' : 'Ctrl + Shift + Space' },
    { value: 'CommandOrControl+Shift+K', label: isMac ? '⌘ + ⇧ + K' : 'Ctrl + Shift + K' },
    { value: 'Alt+Shift+Space', label: isMac ? '⌥ + ⇧ + Space' : 'Alt + Shift + Space' },
    { value: 'disabled', label: '停用全局快捷键' },
  ];

  async function saveCompanionHotkey(hotkey: CompanionHotkey) {
    if (savingHotkey) return;
    setSavingHotkey(true);
    setHotkeyError('');
    try {
      const next = await api.setCompanionHotkey({ hotkey });
      applyCompanionWindowState(next);
    } catch (error) {
      setHotkeyError(error instanceof Error ? error.message : '保存全局快捷键失败。');
    } finally {
      setSavingHotkey(false);
    }
  }

  const updateState = (next: AgentState) => {
    setState(next);
    onAgentStateChange?.(next);
  };

  function focusCurrentPage() {
    const target = page === 'providers'
      ? (providerDetail ? document.getElementById('provider-detail-title') : document.getElementById('provider-search'))
      : document.getElementById(`settings-${page}-title`);
    target?.focus();
  }

  useEffect(() => {
    if (open) focusCurrentPage();
  }, [open, page, providerDetail]);

  useEffect(() => {
    if (page !== 'providers') setProviderDetail(null);
  }, [page]);

  useEffect(() => {
    if (!open || !agentError) return;
    if (agentError.message === lastNotifiedError.current) return;
    lastNotifiedError.current = agentError.message;
    notify(agentError.message);
  }, [open, agentError, notify]);

  const models = availableModels(state);
  const selection = state?.settings.agent;
  const selectedModel = modelKey(selection);
  const modelChoice = models.find(option => option.value === selectedModel);
  const levels = state?.catalog.find(provider => provider.id === selection?.provider)?.models.find(model => model.id === selection?.model)?.thinkingLevels ?? [];
  const modelStatus = !state ? '加载模型…'
    : !models.length ? '无可用模型'
      : !selectedModel ? '尚未选择模型'
        : !modelChoice ? `原选择不可用：${selectedModel}` : '';
  const blockedReason = !state ? '模型状态加载中…'
    : savingModel ? '正在保存模型配置…'
      : state.locked ? '任务、设置或认证进行中，请完成后重试'
        : state.configurationLocked ? '设置操作进行中，请完成后重试' : '';

  async function saveModel(next: PiModelSelection) {
    if (!state || blockedReason) return;
    setSavingModel(true);
    setModelError('');
    try {
      const saved = await api.selectModel({ ...state.settings, agent: next as AgentState['settings']['agent'] });
      updateState(saved);
    } catch (error) {
      setModelError(error instanceof Error ? error.message : '保存模型失败。');
    } finally {
      setSavingModel(false);
    }
  }

  const setPage = (next: SettingsPage) => {
    if (settingsBody.current) settingsBody.current.scrollTop = 0;
    openSettings(next);
    if (next !== 'providers') setProviderDetail(null);
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent id="settings-dialog" aria-labelledby="settings-title" aria-describedby="settings-description" showCloseButton={false}
        onOpenAutoFocus={event => {
          event.preventDefault();
          focusCurrentPage();
        }}>
      <DialogDescription id="settings-description" className="sr-only">应用设置</DialogDescription>
      <header className="settings-header"><DialogTitle asChild><h2 id="settings-title">设置</h2></DialogTitle><button id="close-settings" className="icon-button" type="button" aria-label="关闭设置" onClick={() => setOpen(false)}><AppIcon icon={X} /></button></header>
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="设置分类">
          <button type="button" data-settings-page="general" aria-controls="settings-general" className={page === 'general' ? 'selected' : undefined} aria-current={page === 'general' ? 'page' : undefined} onClick={() => setPage('general')}>通用</button>
          <button type="button" data-settings-page="appearance" aria-controls="settings-appearance" className={page === 'appearance' ? 'selected' : undefined} aria-current={page === 'appearance' ? 'page' : undefined} onClick={() => setPage('appearance')}>外观与动效</button>
          <button type="button" data-settings-page="providers" aria-controls="settings-providers" className={page === 'providers' ? 'selected' : undefined} aria-current={page === 'providers' ? 'page' : undefined} onClick={() => setPage('providers')}>模型供应商</button>
        </nav>
        <div className="settings-body" ref={settingsBody}>
          <div id="settings-pref-error" className="settings-error" role="alert" hidden={!uiError}>{uiError}</div>
          {page === 'general' ? (
            <section id="settings-general" className="settings-page" data-settings-panel="general" aria-labelledby="settings-general-title">
              <h3 id="settings-general-title" tabIndex={-1}>通用</h3>
              <div id="settings-model-error" className="settings-error" role="alert" hidden={!modelError}>{modelError}</div>
              <div id="settings-hotkey-error" className="settings-error" role="alert" hidden={!hotkeyError}>{hotkeyError}</div>
              <div className="settings-options">
                <div className="settings-option"><div><label id="agent-model-select-label" htmlFor="agent-model-select">新任务默认模型</label></div><SettingChoice id="agent-model-select" value={modelChoice ? selectedModel : ''} options={models} disabled={agentLoading || !!blockedReason || !models.length} busy={savingModel} search labelId="agent-model-select-label" placeholder={agentLoading ? '加载模型…' : modelStatus || '选择模型'} status={!modelChoice ? modelStatus : undefined} onChange={value => {
                  const found = models.find(option => option.value === value);
                  if (!found) return;
                  const provider = state?.catalog.find(item => item.id === found.value.split('/')[0]);
                  const model = provider?.models.find(item => item.id === found.value.split('/').slice(1).join('/'));
                  const nextLevels = model?.thinkingLevels ?? [];
                  const nextLevel = nextThinkingLevel(nextLevels, selection?.thinkingLevel);
                  void saveModel({ provider: found.value.split('/')[0]!, model: found.value.split('/').slice(1).join('/'), thinkingLevel: nextLevel });
                }} /></div>
                <div className="settings-option"><div><label id="agent-thinking-select-label" htmlFor="agent-thinking-select">新任务的思考等级</label></div><SettingChoice id="agent-thinking-select" value={levels.length ? nextThinkingLevel(levels, selection?.thinkingLevel) : ''} options={levels.map(level => ({ value: level, label: thinkingLabels[level] ?? level }))} disabled={agentLoading || !!blockedReason || levels.length <= 1} placeholder={!levels.length ? '尚未选择模型' : levels.length <= 1 ? '当前模型不支持调整' : '选择思考等级'} onChange={level => { if (selection) void saveModel({ ...selection, thinkingLevel: level as PiModelSelection['thinkingLevel'] }); }} /></div>
                <div className="settings-option"><div><span className="settings-option-title" id="setting-send-shortcut-label">发送快捷键</span></div><SettingChoice id="setting-send-shortcut" value={ui.sendShortcut} options={[{ value: 'mod-enter', label: '⌘/Ctrl + Enter' }, { value: 'enter', label: 'Enter' }]} labelId="setting-send-shortcut-label" placeholder="⌘/Ctrl + Enter" onChange={value => updateUi({ sendShortcut: value === 'enter' ? 'enter' : 'mod-enter' })} /></div>
                <div className="settings-option">
                  <div>
                    <span className="settings-option-title" id="setting-companion-hotkey-label">全局唤出快捷键</span>
                    {companionHotkeyConflict && companionHotkey !== 'disabled' ? (
                      <p id="settings-hotkey-conflict" className="settings-option-warning" role="status">
                        当前全局快捷键注册冲突，可改用其他预设或菜单栏托盘唤出。
                      </p>
                    ) : null}
                  </div>
                  <SettingChoice
                    id="setting-companion-hotkey"
                    value={companionHotkey}
                    options={hotkeyOptions}
                    disabled={savingHotkey}
                    busy={savingHotkey}
                    labelId="setting-companion-hotkey-label"
                    placeholder="选择全局快捷键"
                    onChange={value => { void saveCompanionHotkey(value as CompanionHotkey); }}
                  />
                </div>
              </div>
              <button id="settings-reset" className="text-button settings-reset" type="button" onClick={resetUi}><AppIcon icon={RotateLeft} /> 恢复界面默认设置</button>
            </section>
          ) : null}
          {page === 'appearance' ? (
            <section id="settings-appearance" className="settings-page" data-settings-panel="appearance" aria-labelledby="settings-appearance-title">
              <h3 id="settings-appearance-title" tabIndex={-1}>外观与动效</h3>
              <div className="settings-options">
                <div className="settings-option"><div><span className="settings-option-title" id="setting-density-label">界面密度</span></div><SettingChoice id="setting-density" value={ui.density} options={[{ value: 'comfortable', label: '标准' }, { value: 'compact', label: '紧凑' }]} labelId="setting-density-label" placeholder="标准" onChange={value => updateUi({ density: value === 'compact' ? 'compact' : 'comfortable' })} /></div>
                <div className="settings-option"><div><label htmlFor="setting-reduce-motion">减少动画</label></div><input id="setting-reduce-motion" data-ui-setting="reduceMotion" type="checkbox" checked={ui.reduceMotion} onChange={event => updateUi({ reduceMotion: event.target.checked })} /></div>
              </div>
            </section>
          ) : null}
          {page === 'providers' && state ? <ProviderDirectory state={state} onState={updateState} onError={message => { if (message) notify(message); }} onDetail={setProviderDetail} detail={providerDetail} onBack={() => { setProviderDetail(null); requestAnimationFrame(() => document.getElementById('provider-search')?.focus()); }} onResume={() => { setProviderDetail(state.authProvider); }} /> : null}
          {page === 'providers' && !state ? <p className="page-loading muted">正在读取模型供应商…</p> : null}
        </div>
      </div>
      </DialogContent>
    </Dialog>
  );
}
