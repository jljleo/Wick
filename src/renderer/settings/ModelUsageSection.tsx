import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { Refresh, Search } from 'reicon-react';
import type { ConnectionTestResult } from '../../electron/contract.ts';
import type { PiSettings } from '../../pi/pi-contract.ts';
import type { UsageFilter, UsageSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { thinkingLevelLabels } from '../lib/thinking-levels.ts';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Input } from '../components/ui/input.tsx';
import { AppSelect } from '../components/ui/select.tsx';
import { useAppStore } from '../store/app-store.ts';

export type ModelDraftState = {
  settings: PiSettings;
  timeoutInput: string;
  maxTurnsInput: string;
  dirty: boolean;
};

const POPULAR_PROVIDER_ORDER = ['anthropic', 'openai', 'google', 'deepseek', 'kimi-coding', 'qwen', 'zhipu'];

function localDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function localStartIso(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y!, m! - 1, d!, 0, 0, 0, 0).toISOString();
}

function localNextDayIso(dateStr: string): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(y!, m! - 1, d! + 1, 0, 0, 0, 0).toISOString();
}

function parseBoundedInt(raw: string, min: number, max: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isInteger(value) && value >= min && value <= max ? value : null;
}

export function ModelUsageSection({
  draft,
  setDraft,
  onResetDraft,
  modelTaskId,
}: {
  draft?: ModelDraftState | null;
  setDraft?: Dispatch<SetStateAction<ModelDraftState | null>>;
  onResetDraft?: () => void;
  modelTaskId?: string;
}) {
  const agent = useAppStore(state => state.agentState);
  const workspace = useAppStore(state => state.workspace);
  const refresh = useAppStore(state => state.refreshAgent);
  const [localDraft, setLocalDraft] = useState<ModelDraftState | null>(null);
  const activeDraft = draft !== undefined ? draft : localDraft;
  const updateDraftState = setDraft ?? setLocalDraft;

  const [reply, setReply] = useState('');
  const prompt = agent?.auth.state === 'running' ? agent.auth.prompt : null;
  const authIdentity = `${agent?.auth.state ?? 'idle'}:${agent?.authProvider ?? ''}:${prompt?.type ?? ''}:${prompt?.message ?? ''}`;
  useEffect(() => {
    // 换了认证步骤就必须丢掉上一步的明文回复，否则会把旧密钥提交给新流程。
    setReply('');
  }, [authIdentity]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [taskId, setTaskId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [providerSearch, setProviderSearch] = useState('');
  const [showAllProviders, setShowAllProviders] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const settingsKey = JSON.stringify(agent?.settings);
  useEffect(() => {
    if (draft !== undefined || !agent) return;
    setLocalDraft(current =>
      !current || !current.dirty
        ? {
            settings: agent.settings,
            timeoutInput: String(agent.settings.timeoutMinutes),
            maxTurnsInput: String(agent.settings.maxTurns),
            dirty: false,
          }
        : current,
    );
  }, [settingsKey, draft]);

  const settings = activeDraft?.settings ?? null;
  const resetToSaved = () => {
    if (onResetDraft) {
      onResetDraft();
    } else if (agent) {
      setLocalDraft({
        settings: agent.settings,
        timeoutInput: String(agent.settings.timeoutMinutes),
        maxTurnsInput: String(agent.settings.maxTurns),
        dirty: false,
      });
    }
    setTestResult(null);
  };

  const useGlobalDefault = () => {
    if (!agent) return;
    setTestResult(null);
    updateDraftState(current =>
      current ? { ...current, dirty: true, settings: { ...current.settings, agent: agent.settings.agent } } : current,
    );
  };

  const loadUsage = async (override?: { taskId?: string; from?: string; to?: string }) => {
    const nextTaskId = override?.taskId !== undefined ? override.taskId : taskId;
    const nextFrom = override?.from !== undefined ? override.from : from;
    const nextTo = override?.to !== undefined ? override.to : to;
    if (nextFrom && nextTo && nextFrom > nextTo) return;
    const filter: UsageFilter = {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    };
    if (nextTaskId) filter.taskId = nextTaskId;
    if (nextFrom) filter.from = localStartIso(nextFrom);
    if (nextTo) filter.to = localNextDayIso(nextTo);
    setUsage(await getDesktopApi().getUsage(filter));
  };

  useEffect(() => {
    void loadUsage().catch(caught => setError(formatUiError(caught).message));
  }, []);

  const run = async (action: () => Promise<unknown>, options: { refreshAgent?: boolean; after?: () => void } = {}) => {
    const { refreshAgent = true, after } = options;
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await action();
      after?.();
      if (refreshAgent) await refresh();
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  if (!agent || !activeDraft || !settings) {
    return (
      <section className="settings-section">
        <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">模型与用量</h1>
        <p role="status" className="text-[14px] text-[var(--text-secondary)]">
          正在加载…
        </p>
      </section>
    );
  }

  const locked = agent.configurationLocked === true && !agent.backgroundRefresh;
  const activeContainers = [
    ...(workspace?.home ? [workspace.home] : []),
    ...(workspace?.tasks ?? []),
  ];
  const runningProviders = new Set(activeContainers
    .filter(task => task.status === 'running' || task.status === 'waiting')
    .flatMap(task => task.participants.map(participant => participant.model.provider)));
  const provider = agent.catalog.find(item => item.id === settings.agent.provider);
  const model = provider?.models.find(item => item.id === settings.agent.model);
  const matches = agent.catalog.filter(item =>
    `${item.name} ${item.id}`.toLocaleLowerCase().includes(providerSearch.trim().toLocaleLowerCase()),
  );
  const configured = matches.filter(item => item.configured);
  const unconfigured = [...matches.filter(item => !item.configured)].sort((a, b) => {
    const ia = POPULAR_PROVIDER_ORDER.indexOf(a.id);
    const ib = POPULAR_PROVIDER_ORDER.indexOf(b.id);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return 0;
  });
  const visibleProviders =
    providerSearch.trim() || showAllProviders
      ? matches
      : [...configured, ...unconfigured.slice(0, Math.max(0, 6 - configured.length))];
  const hiddenCount = matches.length - visibleProviders.length;

  const parsedTimeout = parseBoundedInt(activeDraft.timeoutInput, 1, 30);
  const parsedMaxTurns = parseBoundedInt(activeDraft.maxTurnsInput, 2, 40);
  const validLimits = parsedTimeout !== null && parsedMaxTurns !== null;
  const authProviderName =
    (agent.authProvider && agent.catalog.find(item => item.id === agent.authProvider)?.name) || agent.authProvider || '';
  const authVisibleInRow = Boolean(agent.authProvider && visibleProviders.some(item => item.id === agent.authProvider));
  const invalidDateRange = Boolean(from && to && from > to);

  const changeProvider = (id: string) => {
    const next = agent.catalog.find(item => item.id === id);
    const first = next?.models[0];
    setTestResult(null);
    updateDraftState(current =>
      current
        ? {
            ...current,
            dirty: true,
            settings: {
              ...current.settings,
              agent: { provider: id, model: first?.id ?? '', thinkingLevel: first?.thinkingLevels[0] ?? 'medium' },
            },
          }
        : current,
    );
  };

  const renderAuthCard = () =>
    agent.auth.state !== 'idle' && (
      <div className="provider-auth-card mt-1 space-y-2.5 rounded-lg bg-[var(--accent-soft)]/50 px-3.5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {authProviderName && <Badge variant="accent">{authProviderName}</Badge>}
          {agent.auth.state === 'cancelling' && (
            <Refresh size={13} className="animate-spin text-[var(--accent-text)]" aria-hidden="true" />
          )}
          <p className="m-0 text-[14px] text-[var(--text-primary)]">{agent.auth.message}</p>
        </div>
        {agent.auth.state === 'running' && (
          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center gap-2">
              {agent.auth.url && agent.authProvider && (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  disabled={busy}
                  onClick={() => void run(() => getDesktopApi().openProviderAuth(agent.authProvider!), { refreshAgent: false })}
                >
                  打开授权页面
                </Button>
              )}
              {agent.auth.code && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--bg-card)] px-2.5 py-1 text-[12px]">
                  <span>验证码：</span>
                  <span className="font-mono font-semibold text-[var(--accent-text)]">{agent.auth.code}</span>
                </span>
              )}
            </div>
            {agent.auth.prompt && (() => {
              // 只有密钥与授权码不可能是空串；文本提示允许留空提交。
              const requiresReply = agent.auth.prompt.type === 'secret' || agent.auth.prompt.type === 'manual_code';
              return (
              <form
                className="flex flex-wrap items-end gap-2"
                onSubmit={event => {
                  event.preventDefault();
                  if (requiresReply && !reply.trim()) return;
                  void run(async () => {
                    await getDesktopApi().replyProviderAuth(reply);
                    setReply('');
                  });
                }}
              >
                <div className="grid min-w-[200px] flex-1 gap-1.5">
                  {agent.auth.prompt.type === 'manual_code' && (
                    <span className="text-[12px] text-[var(--accent-text)]">
                      请复制浏览器授权完成后的完整回调链接或授权码粘贴到下方：
                    </span>
                  )}
                  <label className="grid gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
                    <span>{agent.auth.prompt.message}</span>
                    {agent.auth.prompt.type === 'select' ? (
                      <AppSelect
                        label={agent.auth.prompt.message}
                        value={reply}
                        onChange={setReply}
                        options={[
                          { value: '', label: '请选择' },
                          ...agent.auth.prompt.options.map(option => ({ value: option.id, label: option.label })),
                        ]}
                      />
                    ) : (
                      <Input
                        type={agent.auth.prompt.type === 'secret' ? 'password' : 'text'}
                        value={reply}
                        onChange={event => setReply(event.target.value)}
                      />
                    )}
                  </label>
                </div>
                <Button
                  type="submit"
                  variant="primary"
                  size="md"
                  disabled={busy || (requiresReply && !reply.trim())}
                >
                  提交
                </Button>
              </form>
              );
            })()}
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => void run(() => getDesktopApi().cancelProviderAuth())}
            >
              取消认证
            </Button>
          </div>
        )}
        {!['running', 'cancelling'].includes(agent.auth.state) && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void run(() => getDesktopApi().dismissProviderAuth())}
          >
            完成
          </Button>
        )}
      </div>
    );

  const applyPreset = (days: number | 'today' | 'all') => {
    if (days === 'all') {
      setFrom('');
      setTo('');
      void run(() => loadUsage({ from: '', to: '' }), { refreshAgent: false });
      return;
    }
    const nowDate = new Date();
    const end = localDateInputValue(nowDate);
    const startDate = new Date(nowDate);
    if (days !== 'today') startDate.setDate(startDate.getDate() - (days - 1));
    const start = localDateInputValue(startDate);
    setFrom(start);
    setTo(end);
    void run(() => loadUsage({ from: start, to: end }), { refreshAgent: false });
  };

  return (
    <section className="settings-section">
      <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">模型与用量</h1>

      {error && (
        <p role="alert" className="settings-error m-0 rounded-lg bg-[var(--danger-soft)] px-4 py-2.5 text-[12px] text-[var(--status-red)]">
          {error}
        </p>
      )}

      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="m-0 text-[14px] font-semibold tracking-tight text-[var(--text-secondary)]">供应商连接</h2>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={busy || locked}
            onClick={() => void run(() => getDesktopApi().refreshProviders())}
          >
            <Refresh size={13} aria-hidden="true" />
            <span>刷新</span>
          </Button>
        </div>

        {agent.backgroundRefresh && !locked && (
          <p role="status" className="m-0 text-[12px] text-[var(--text-muted)]">
            正在后台更新模型目录…
          </p>
        )}
        {locked && (
          <p className="settings-warning m-0 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-[12px] text-[var(--status-amber)]">
            认证或配置保存期间无法修改模型设置。
          </p>
        )}
        <div className="relative">
          <Search
            size={14}
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <Input
            type="search"
            aria-label="搜索供应商"
            placeholder="搜索供应商"
            value={providerSearch}
            onChange={event => setProviderSearch(event.target.value)}
            className="pl-8"
          />
        </div>

        {agent.catalog.length ? (
          <div className="space-y-0.5">
            {visibleProviders.map(item => {
              return (
                <div
                  className="provider-card group -mx-2.5 flex flex-col gap-2 rounded-lg px-2.5 py-2 transition-colors hover:bg-[var(--bg-hover)]/45"
                  key={item.id}
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex min-w-0 items-center gap-2">
                      <strong className="truncate text-[14px] font-medium text-[var(--text-primary)]">{item.name}</strong>
                      <Badge variant={item.configured ? 'done' : 'idle'}>
                        {item.configured ? '已配置' : '未连接'}
                      </Badge>
                    </div>
                    <div className="settings-actions flex flex-wrap items-center gap-1.5">
                      {item.authTypes.map(type => (
                        <Button
                          type="button"
                          variant="secondary"
                          size="xs"
                          disabled={busy || locked}
                          key={type}
                          onClick={() => void run(() => getDesktopApi().connectProvider(item.id, type))}
                        >
                          {type === 'api_key' ? 'API Key' : 'OAuth'} 连接
                        </Button>
                      ))}
                      {item.configured && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="xs"
                          disabled={busy || locked || runningProviders.has(item.id)}
                          className="text-[var(--status-red)]"
                          onClick={() => void run(() => getDesktopApi().disconnectProvider(item.id), {
                            // 断开后目录里的默认模型可能已失效：无论草稿是否改动都要回到已保存快照。
                            after: () => resetToSaved(),
                          })}
                        >
                          断开连接
                        </Button>
                      )}
                    </div>
                  </div>
                  {item.warning && (
                    <p className="settings-warning m-0 text-[12px] text-[var(--status-amber)]">{item.warning}</p>
                  )}
                  {agent.authProvider === item.id && renderAuthCard()}
                </div>
              );
            })}
          </div>
        ) : (
          <p className="m-0 text-[14px] text-[var(--text-secondary)]">暂无供应商，请刷新目录。</p>
        )}

        {(hiddenCount > 0 || (showAllProviders && !providerSearch.trim())) && (
          <div className="flex flex-wrap gap-2">
            {hiddenCount > 0 && (
              <Button type="button" variant="secondary" size="sm" onClick={() => setShowAllProviders(true)}>
                展开全部 {agent.catalog.length} 个供应商
              </Button>
            )}
            {showAllProviders && !providerSearch.trim() && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowAllProviders(false)}>
                收起供应商
              </Button>
            )}
          </div>
        )}

        {!authVisibleInRow && renderAuthCard()}
      </section>

      <section className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="m-0 text-[14px] font-semibold tracking-tight text-[var(--text-secondary)]">默认模型</h2>
          {activeDraft.dirty && <Badge variant="wait">有未保存更改</Badge>}
        </div>

        {modelTaskId && (
          <p className="m-0 flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
            <span>模型设置仅作用于该任务。</span>
            <Button type="button" variant="ghost" size="xs" onClick={useGlobalDefault}>
              改用全局默认
            </Button>
          </p>
        )}

        <fieldset disabled={busy || locked} className="m-0 grid grid-cols-1 gap-3.5 border-0 p-0 sm:grid-cols-2">
          <label className="grid gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
            <span>供应商</span>
            <AppSelect
              label="供应商"
              disabled={busy || locked}
              value={settings.agent.provider}
              onChange={changeProvider}
              options={[{ value: '', label: '请选择' }, ...agent.catalog.map(item => ({ value: item.id, label: item.name }))]}
              className="w-full"
            />
          </label>

          <label className="grid gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
            <span>模型</span>
            <AppSelect
              label="模型"
              disabled={busy || locked}
              value={settings.agent.model}
              onChange={value => {
                const next = provider?.models.find(item => item.id === value);
                setTestResult(null);
                updateDraftState(current =>
                  current
                    ? {
                        ...current,
                        dirty: true,
                        settings: {
                          ...current.settings,
                          agent: { ...current.settings.agent, model: value, thinkingLevel: next?.thinkingLevels[0] ?? 'medium' },
                        },
                      }
                    : current,
                );
              }}
              options={[
                { value: '', label: '请选择' },
                ...(provider?.models.map(item => ({ value: item.id, label: item.name })) ?? []),
              ]}
              className="w-full"
            />
          </label>

          <label className="grid gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
            <span>思考强度</span>
            <AppSelect
              label="思考强度"
              disabled={busy || locked}
              value={settings.agent.thinkingLevel}
              onChange={value => {
                const level = (model?.thinkingLevels ?? [settings.agent.thinkingLevel]).find(item => item === value);
                if (level) {
                  updateDraftState(current =>
                    current
                      ? {
                          ...current,
                          dirty: true,
                          settings: { ...current.settings, agent: { ...current.settings.agent, thinkingLevel: level } },
                        }
                      : current,
                  );
                }
              }}
              options={(model?.thinkingLevels ?? [settings.agent.thinkingLevel]).map(level => ({
                value: level,
                label: thinkingLevelLabels[level],
              }))}
              className="w-full"
            />
          </label>

          <div className="sm:col-span-2">
            <button
              type="button"
              aria-expanded={showAdvanced || !validLimits}
              onClick={() => setShowAdvanced(value => !value)}
              className="-mx-2 flex w-[calc(100%+16px)] cursor-pointer items-center justify-between rounded-lg border-0 bg-transparent px-2 py-2 text-left text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)]/45 hover:text-[var(--text-primary)]"
            >
              <span>高级参数（超时与轮次）</span>
              <span className="text-[12px] text-[var(--text-muted)] tabular-nums">
                {`${activeDraft.timeoutInput || '—'} 分钟 · ${activeDraft.maxTurnsInput || '—'} 轮`}
              </span>
            </button>
            {(showAdvanced || !validLimits) && (
              <div className="mt-2.5 grid grid-cols-2 gap-3.5">
                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                  <span>超时（分钟）</span>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={activeDraft.timeoutInput}
                    onChange={event => {
                      const raw = event.target.value;
                      const parsed = parseBoundedInt(raw, 1, 30);
                      updateDraftState(current =>
                        current
                          ? {
                              ...current,
                              dirty: true,
                              timeoutInput: raw,
                              settings: parsed !== null ? { ...current.settings, timeoutMinutes: parsed } : current.settings,
                            }
                          : current,
                      );
                    }}
                    className="tabular-nums"
                  />
                </label>

                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                  <span>最大轮次</span>
                  <Input
                    type="text"
                    inputMode="numeric"
                    value={activeDraft.maxTurnsInput}
                    onChange={event => {
                      const raw = event.target.value;
                      const parsed = parseBoundedInt(raw, 2, 40);
                      updateDraftState(current =>
                        current
                          ? {
                              ...current,
                              dirty: true,
                              maxTurnsInput: raw,
                              settings: parsed !== null ? { ...current.settings, maxTurns: parsed } : current.settings,
                            }
                          : current,
                      );
                    }}
                    className="tabular-nums"
                  />
                </label>
              </div>
            )}
          </div>
        </fieldset>

        {!validLimits && (
          <p role="alert" className="m-0 text-[12px] text-[var(--status-red)]">
            超时须为 1–30 分钟，最大轮次须为 2–40。
          </p>
        )}

        {testResult && (
          <p
            role="status"
            className={`m-0 rounded-lg px-3 py-2 text-[12px] ${
              testResult.ok
                ? 'bg-[rgba(60,197,135,0.1)] text-[var(--status-green)]'
                : 'bg-[var(--danger-soft)] text-[var(--status-red)]'
            }`}
          >
            {testResult.message}（{testResult.latencyMs}ms）
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="primary"
              size="md"
              disabled={busy || locked || !validLimits || !settings.agent.provider || !settings.agent.model}
              onClick={() =>
                void run(async () => {
                  const nextSettings: PiSettings = {
                    ...settings,
                    timeoutMinutes: parsedTimeout!,
                    maxTurns: parsedMaxTurns!,
                  };
                  if (modelTaskId) await getDesktopApi().selectTaskModel({ taskId: modelTaskId, ...nextSettings.agent });
                  else await getDesktopApi().selectModel(nextSettings);
                  updateDraftState(current => (current ? { ...current, settings: nextSettings, dirty: false } : current));
                })
              }
            >
              保存模型设置
            </Button>
            {activeDraft.dirty && (
              <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={resetToSaved}>
                放弃更改
              </Button>
            )}
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || testing || locked || !settings.agent.provider || !settings.agent.model}
            onClick={() => {
              setTesting(true);
              setTestResult(null);
              void getDesktopApi()
                .testProviderConnection({ provider: settings.agent.provider, model: settings.agent.model })
                .then(result => setTestResult(result))
                .catch(caught => setTestResult({ ok: false, latencyMs: 0, message: formatUiError(caught).message }))
                .finally(() => setTesting(false));
            }}
          >
            {testing ? '检测中…' : '测试连接'}
          </Button>
        </div>
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-[14px] font-semibold tracking-tight text-[var(--text-secondary)]">用量记录</h2>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="快捷日期范围">
            <Button type="button" variant="ghost" size="xs" onClick={() => applyPreset('today')}>今天</Button>
            <Button type="button" variant="ghost" size="xs" onClick={() => applyPreset(7)}>近 7 天</Button>
            <Button type="button" variant="ghost" size="xs" onClick={() => applyPreset(30)}>近 30 天</Button>
            <Button type="button" variant="ghost" size="xs" onClick={() => applyPreset('all')}>全部</Button>
          </div>
        </div>

        <form
          className="flex flex-wrap items-end gap-2.5"
          onSubmit={event => {
            event.preventDefault();
            void run(loadUsage, { refreshAgent: false });
          }}
        >
          <label className="grid min-w-[150px] flex-1 gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
            <span>任务</span>
            <AppSelect
              label="任务"
              value={taskId}
              onChange={setTaskId}
              options={[
                { value: '', label: '全部任务' },
                ...(workspace?.tasks.map(task => ({ value: task.id, label: task.title })) ?? []),
              ]}
            />
          </label>
          <label className="grid gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
            <span>起始日期</span>
            <Input type="date" value={from} onChange={event => setFrom(event.target.value)} className="w-[144px] tabular-nums" />
          </label>
          <label className="grid gap-1 text-[12px] font-medium text-[var(--text-secondary)]">
            <span>结束日期</span>
            <Input type="date" value={to} onChange={event => setTo(event.target.value)} className="w-[144px] tabular-nums" />
          </label>
          <Button type="submit" variant="secondary" size="md" disabled={busy || invalidDateRange}>
            筛选
          </Button>
        </form>

        {invalidDateRange && (
          <p role="alert" className="m-0 text-[12px] text-[var(--status-red)]">
            起始日期不得晚于结束日期。
          </p>
        )}

        {usage && (
          <div className="space-y-5 pt-1">
            <div>
              <p className="m-0 text-[16px] font-semibold text-[var(--text-primary)] tabular-nums">
                总计 {usage.totals.totalTokens.toLocaleString()} tokens · {usage.entries} 条记录
              </p>
              <p className="mt-1 mb-0 text-[12px] text-[var(--text-muted)] tabular-nums">
                {`输入 ${usage.totals.input.toLocaleString()} · 输出 ${usage.totals.output.toLocaleString()} · 缓存读取 ${usage.totals.cacheRead.toLocaleString()}`}
              </p>
            </div>

            {usage.entries === 0 && !usage.byDay.length && !usage.byTask.length && !usage.byModel.length ? (
              <p className="m-0 py-4 text-[12px] text-[var(--text-muted)]">
                暂无符合条件的用量记录
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-5">
                <div>
                  <h3 className="mt-0 mb-1.5 text-[12px] font-semibold text-[var(--text-muted)]">按日期</h3>
                  {usage.byDay.length ? (
                    <div className="space-y-0.5">
                      {usage.byDay.map(row => (
                        <div className="-mx-2 flex items-center justify-between rounded-lg px-2 py-1.5 text-[12px] transition-colors hover:bg-[var(--bg-hover)]/40 tabular-nums" key={row.date}>
                          <span className="text-[var(--text-primary)]">{row.date}</span>
                          <span className="font-mono text-[var(--text-secondary)]">{row.totals.totalTokens.toLocaleString()}</span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="m-0 text-[12px] text-[var(--text-muted)]">暂无记录</p>
                  )}
                </div>

                <div>
                  <h3 className="mt-0 mb-1.5 text-[12px] font-semibold text-[var(--text-muted)]">按任务</h3>
                  {usage.byTask.length ? (
                    <div className="space-y-0.5">
                      {usage.byTask.map(row => (
                        <div className="-mx-2 flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[12px] transition-colors hover:bg-[var(--bg-hover)]/40 tabular-nums" key={row.taskId}>
                          <span className="flex min-w-0 items-center gap-2 text-[var(--text-primary)]">
                            <span className="truncate">{row.title}</span>
                            {!row.available && <Badge variant="idle">已删除</Badge>}
                          </span>
                          <span className="shrink-0 font-mono text-[var(--text-secondary)]">
                            {row.totals.totalTokens.toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="m-0 text-[12px] text-[var(--text-muted)]">暂无记录</p>
                  )}
                </div>

                <div>
                  <h3 className="mt-0 mb-1.5 text-[12px] font-semibold text-[var(--text-muted)]">按模型</h3>
                  {usage.byModel.length ? (
                    <div className="space-y-0.5">
                      {usage.byModel.map(row => (
                        <div className="-mx-2 flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-[12px] transition-colors hover:bg-[var(--bg-hover)]/40 tabular-nums" key={`${row.provider}:${row.model}`}>
                          <span className="truncate text-[var(--text-primary)]">
                            {row.provider} / {row.model}
                          </span>
                          <span className="shrink-0 font-mono text-[var(--text-secondary)]">
                            {row.totals.totalTokens.toLocaleString()}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="m-0 text-[12px] text-[var(--text-muted)]">暂无记录</p>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </section>
    </section>
  );
}
