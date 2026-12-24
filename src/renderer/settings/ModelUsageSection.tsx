import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { Refresh, Search } from 'reicon-react';
import type { ConnectionTestResult } from '../../electron/contract.ts';
import type { PiSettings } from '../../pi/pi-contract.ts';
import type { UsageFilter, UsageSummary } from '../../storage/workspace-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { thinkingLevelLabels } from '../lib/thinking-levels.ts';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { ComposerModelPicker } from '../components/ComposerModelPicker.tsx';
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
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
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
  const [showProviderDirectory, setShowProviderDirectory] = useState(false);
  const [showAllAvailable, setShowAllAvailable] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [reconnectProviderId, setReconnectProviderId] = useState<string | null>(null);
  const limitsSaveRef = useRef<{
    promise: Promise<void> | null;
    pending: { timeoutMinutes: number; maxTurns: number } | null;
  }>({
    promise: null,
    pending: null,
  });
  const draftRef = useRef<ModelDraftState | null>(activeDraft);
  draftRef.current = activeDraft;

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
    if (!agent || !modelTaskId) return;
    const next = agent.settings.agent;
    setTestResult(null);
    void run(
      async () => {
        await getDesktopApi().selectTaskModel({ taskId: modelTaskId, ...next });
        await refreshWorkspace();
      },
      {
        after: () =>
          updateDraftState(current =>
            current ? { ...current, dirty: false, settings: { ...current.settings, agent: next } } : current,
          ),
      },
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
      // 等待失焦自动保存落盘后再发变更，避免在真实宿主上触发 409 configIdle 冲突。
      await limitsSaveRef.current.promise;
      await action();
      after?.();
      if (refreshAgent) await refresh();
    } catch (caught) {
      setError(formatUiError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  const flushRuntimeLimits = (): Promise<void> => {
    if (limitsSaveRef.current.promise) return limitsSaveRef.current.promise;
    const task = (async () => {
      try {
        while (limitsSaveRef.current.pending) {
          const target = limitsSaveRef.current.pending;
          limitsSaveRef.current.pending = null;
          const base = useAppStore.getState().agentState?.settings ?? agent?.settings;
          if (!base) break;
          if (base.timeoutMinutes === target.timeoutMinutes && base.maxTurns === target.maxTurns) continue;
          const nextSettings: PiSettings = { ...base, ...target };
          setError('');
          await getDesktopApi().selectModel(nextSettings);
          await refresh();
          updateDraftState(current => {
            if (!current) return current;
            const matchesSaved =
              parseBoundedInt(current.timeoutInput, 1, 30) === target.timeoutMinutes
              && parseBoundedInt(current.maxTurnsInput, 2, 40) === target.maxTurns;
            return matchesSaved
              ? { ...current, settings: { ...current.settings, ...target }, dirty: false }
              : current;
          });
        }
      } catch (caught) {
        setError(formatUiError(caught).message);
      } finally {
        limitsSaveRef.current.promise = null;
        if (limitsSaveRef.current.pending) void flushRuntimeLimits();
      }
    })();
    limitsSaveRef.current.promise = task;
    return task;
  };

  const persistRuntimeLimits = () => {
    const isLocked = agent?.configurationLocked === true && !agent?.backgroundRefresh;
    if (modelTaskId || isLocked || !draftRef.current) return;
    const timeoutMinutes = parseBoundedInt(draftRef.current.timeoutInput, 1, 30);
    const maxTurns = parseBoundedInt(draftRef.current.maxTurnsInput, 2, 40);
    if (timeoutMinutes === null || maxTurns === null) return;
    const base = useAppStore.getState().agentState?.settings ?? agent?.settings;
    if (!limitsSaveRef.current.promise && base && base.timeoutMinutes === timeoutMinutes && base.maxTurns === maxTurns) {
      if (draftRef.current.dirty) {
        updateDraftState(current => (current ? { ...current, dirty: false } : current));
      }
      return;
    }
    limitsSaveRef.current.pending = { timeoutMinutes, maxTurns };
    void flushRuntimeLimits();
  };

  if (!agent || !activeDraft || !settings) {
    return (
      <section className="settings-section">
        <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">模型与用量</h1>
        <p data-testid="settings-page-description" role="status" className="text-[14px] text-[var(--text-secondary)]">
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
  const configuredProviders = agent.catalog.filter(item => item.configured);
  const searchNeedle = providerSearch.trim().toLocaleLowerCase();
  const availableProviders = agent.catalog
    .filter(item => !item.configured && `${item.name} ${item.id}`.toLocaleLowerCase().includes(searchNeedle))
    .sort((a, b) => {
    const ia = POPULAR_PROVIDER_ORDER.indexOf(a.id);
    const ib = POPULAR_PROVIDER_ORDER.indexOf(b.id);
    if (ia >= 0 && ib >= 0) return ia - ib;
    if (ia >= 0) return -1;
    if (ib >= 0) return 1;
    return 0;
  });
  const visibleAvailableProviders = showProviderDirectory
    ? (providerSearch.trim() || showAllAvailable ? availableProviders : availableProviders.slice(0, 6))
    : [];
  const visibleProviders = [...configuredProviders, ...visibleAvailableProviders];
  const hiddenCount = availableProviders.length - visibleAvailableProviders.length;

  const parsedTimeout = parseBoundedInt(activeDraft.timeoutInput, 1, 30);
  const parsedMaxTurns = parseBoundedInt(activeDraft.maxTurnsInput, 2, 40);
  const validLimits = parsedTimeout !== null && parsedMaxTurns !== null;
  const authProviderName =
    (agent.authProvider && agent.catalog.find(item => item.id === agent.authProvider)?.name) || agent.authProvider || '';
  const authVisibleInRow = Boolean(agent.authProvider && visibleProviders.some(item => item.id === agent.authProvider));
  const invalidDateRange = Boolean(from && to && from > to);
  const selectionStatus = !settings.agent.provider || !settings.agent.model
    ? '未选择'
    : !provider || !model
      ? '模型不可用'
      : provider.configured
        ? '可用'
        : '待连接';
  const selectionStatusVariant = selectionStatus === '可用'
    ? 'done'
    : selectionStatus === '待连接'
      ? 'wait'
      : selectionStatus === '模型不可用'
        ? 'error'
        : 'idle';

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

  const renderProviderRow = (item: typeof agent.catalog[number]) => (
    <div
      className="provider-card group -mx-2.5 flex flex-col gap-2 rounded-lg px-2.5 py-2 transition-colors hover:bg-[var(--bg-hover)]/45"
      key={item.id}
    >
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <strong className="truncate text-[14px] font-medium text-[var(--text-primary)]">{item.name}</strong>
          <Badge variant={item.configured ? 'done' : 'idle'}>
            {item.configured ? '已连接' : '未连接'}
          </Badge>
        </div>
        <div className="settings-actions flex flex-wrap items-center gap-1.5">
          {!item.configured && item.authTypes.map(type => (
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
              variant="secondary"
              size="xs"
              disabled={busy || locked}
              aria-expanded={reconnectProviderId === item.id}
              onClick={() => setReconnectProviderId(current => current === item.id ? null : item.id)}
            >
              管理连接
            </Button>
          )}
          {item.configured && (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={busy || locked || runningProviders.has(item.id)}
              className="text-[var(--status-red)]"
              onClick={() => void run(() => getDesktopApi().disconnectProvider(item.id), {
                // 断开后目录里的当前模型可能已失效，恢复已保存快照避免继续提交旧选择。
                after: () => resetToSaved(),
              })}
            >
              断开连接
            </Button>
          )}
        </div>
      </div>
      {item.configured && reconnectProviderId === item.id && (
        <div className="flex flex-wrap items-center gap-1.5 border-t border-[var(--border-subtle)] pt-2" role="group" aria-label={`${item.name}连接方式`}>
          <span className="mr-1 text-[12px] text-[var(--text-muted)]">重新认证</span>
          {item.authTypes.map(type => (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              disabled={busy || locked}
              key={type}
              onClick={() => void run(() => getDesktopApi().connectProvider(item.id, type))}
            >
              {type === 'api_key' ? 'API Key' : 'OAuth'} 连接
            </Button>
          ))}
        </div>
      )}
      {item.warning && (
        <p className="settings-warning m-0 text-[12px] text-[var(--status-amber)]">{item.warning}</p>
      )}
      {agent.authProvider === item.id && renderAuthCard()}
    </div>
  );

  return (
    <section className="settings-section">
      <div className="space-y-1.5">
        <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">模型与用量</h1>
        <p data-testid="settings-page-description" className="m-0 max-w-[620px] text-[12px] leading-relaxed text-[var(--text-secondary)]">
          先选择 Wick 要使用的模型，再按需连接其他供应商。连接状态会影响模型是否可以立即运行。
        </p>
      </div>

      {error && (
        <p role="alert" className="settings-error m-0 rounded-lg bg-[var(--danger-soft)] px-4 py-2.5 text-[12px] text-[var(--status-red)]">
          {error}
        </p>
      )}

      <section className="space-y-4" aria-labelledby="current-model-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 id="current-model-heading" className="m-0 text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
              {modelTaskId ? '当前任务模型' : '当前默认模型'}
            </h2>
            <p className="m-0 text-[12px] text-[var(--text-muted)]">
              {modelTaskId ? '模型设置仅作用于该任务，其他会话继续使用全局默认。' : 'Wick 专属对话和新分派的内置任务默认使用此模型。'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {activeDraft.dirty && <Badge variant="wait">有未保存更改</Badge>}
            <Badge data-testid="model-selection-status" variant={selectionStatusVariant}>{selectionStatus}</Badge>
          </div>
        </div>

        <div data-testid="model-current-summary" className="rounded-xl bg-[var(--bg-card)] px-4 py-3 shadow-[var(--shadow-card)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <p className="m-0 text-[12px] font-medium text-[var(--accent-text)]">正在使用</p>
              <p className="m-0 truncate text-[16px] font-semibold text-[var(--text-primary)]">
                {provider?.name || '尚未选择供应商'}
                <span className="px-1.5 text-[var(--text-muted)]">·</span>
                {model?.name || '请选择模型'}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {model && model.thinkingLevels.length > 1 && (
                <Badge variant="idle">思考强度：{thinkingLevelLabels[settings.agent.thinkingLevel]}</Badge>
              )}
              {model?.supportsImage && <Badge variant="accent">支持图片</Badge>}
            </div>
          </div>
          {modelTaskId && (
            <p className="m-0 mt-2 flex flex-wrap items-center gap-2 text-[12px] text-[var(--text-secondary)]">
              <span>当前选择只用于这个任务。</span>
              <Button type="button" variant="ghost" size="xs" disabled={busy || locked} onClick={useGlobalDefault}>
                改用全局默认
              </Button>
            </p>
          )}
          {!settings.agent.provider || !settings.agent.model ? (
            <p role="status" className="m-0 mt-2 text-[12px] text-[var(--status-amber)]">
              请选择一个模型，Wick 会立即使用新的选择。
            </p>
          ) : !provider || !model ? (
            <p role="status" className="m-0 mt-2 text-[12px] text-[var(--status-amber)]">
              已保存的模型（{settings.agent.model}）已不在当前目录中，请重新选择模型。
            </p>
          ) : !provider.configured ? (
            <p role="status" className="m-0 mt-2 text-[12px] text-[var(--status-amber)]">
              该模型所属的供应商尚未连接账号。完成下方连接后即可使用。
            </p>
          ) : null}
        </div>

        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 py-1">
            <div className="min-w-0 space-y-0.5">
              <p className="m-0 text-[14px] font-medium text-[var(--text-primary)]">选择模型</p>
              <p className="m-0 text-[12px] text-[var(--text-secondary)]">供应商会随模型一起设置，选择后立即保存。</p>
            </div>
            <ComposerModelPicker
              taskId={modelTaskId}
              model={settings.agent}
              side="bottom"
              onManageProviders={() => setShowProviderDirectory(true)}
              onApplied={next => {
                setTestResult(null);
                updateDraftState(current => {
                  if (!current) return current;
                  const saved = useAppStore.getState().agentState?.settings ?? current.settings;
                  const limitsMatch = Boolean(modelTaskId) || (
                    parseBoundedInt(current.timeoutInput, 1, 30) === saved.timeoutMinutes
                    && parseBoundedInt(current.maxTurnsInput, 2, 40) === saved.maxTurns
                  );
                  return {
                    ...current,
                    dirty: limitsMatch ? false : current.dirty,
                    settings: { ...current.settings, agent: next },
                  };
                });
              }}
              triggerClassName="w-[min(100%,260px)] justify-between border-[var(--border-strong)] bg-[var(--bg-card)]"
            />
          </div>

          {!modelTaskId && (
            <details
              open={showAdvanced || !validLimits}
              onToggle={event => setShowAdvanced(event.currentTarget.open)}
              className="border-t border-[var(--border-subtle)] pt-3"
            >
              <summary className="cursor-pointer text-[12px] font-medium text-[var(--text-secondary)]">
                运行限制（高级）
                <span className="ml-2 text-[var(--text-muted)] tabular-nums">{`${activeDraft.timeoutInput || '—'} 分钟 · ${activeDraft.maxTurnsInput || '—'} 轮`}</span>
              </summary>
              <div className="mt-3 grid grid-cols-2 gap-3.5">
                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                  <span>单轮超时（分钟）</span>
                  <Input
                    type="text"
                    inputMode="numeric"
                    disabled={locked}
                    value={activeDraft.timeoutInput}
                    onChange={event => {
                      const raw = event.target.value;
                      const parsed = parseBoundedInt(raw, 1, 30);
                      updateDraftState(current => current ? {
                        ...current,
                        dirty: true,
                        timeoutInput: raw,
                        settings: parsed !== null ? { ...current.settings, timeoutMinutes: parsed } : current.settings,
                      } : current);
                    }}
                    onBlur={persistRuntimeLimits}
                    className="tabular-nums"
                  />
                </label>
                <label className="grid gap-1.5 text-[12px] font-medium text-[var(--text-secondary)]">
                  <span>最大轮次</span>
                  <Input
                    type="text"
                    inputMode="numeric"
                    disabled={locked}
                    value={activeDraft.maxTurnsInput}
                    onChange={event => {
                      const raw = event.target.value;
                      const parsed = parseBoundedInt(raw, 2, 40);
                      updateDraftState(current => current ? {
                        ...current,
                        dirty: true,
                        maxTurnsInput: raw,
                        settings: parsed !== null ? { ...current.settings, maxTurns: parsed } : current.settings,
                      } : current);
                    }}
                    onBlur={persistRuntimeLimits}
                    className="tabular-nums"
                  />
                </label>
                <p className="col-span-2 m-0 text-[12px] text-[var(--text-muted)]">输入完成并离开字段后自动保存。</p>
              </div>
            </details>
          )}
        </div>

        {!validLimits && (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p role="alert" className="m-0 text-[12px] text-[var(--status-red)]">
              超时须为 1–30 分钟，最大轮次须为 2–40。
            </p>
            <Button type="button" variant="ghost" size="xs" onClick={resetToSaved}>
              恢复已保存值
            </Button>
          </div>
        )}

        {testResult && (
          <p
            role="status"
            className={`m-0 rounded-lg px-3 py-2 text-[12px] ${
              testResult.ok
                ? 'bg-[var(--status-green)]/10 text-[var(--status-green)]'
                : 'bg-[var(--danger-soft)] text-[var(--status-red)]'
            }`}
          >
            {testResult.message}（{testResult.latencyMs}ms）
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 pt-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy || testing || locked || !settings.agent.provider || !settings.agent.model}
            onClick={() => {
              setTesting(true);
              setTestResult(null);
              void Promise.resolve(limitsSaveRef.current.promise)
                .then(() => getDesktopApi().testProviderConnection({ provider: settings.agent.provider, model: settings.agent.model }))
                .then(result => setTestResult(result))
                .catch(caught => setTestResult({ ok: false, latencyMs: 0, message: formatUiError(caught).message }))
                .finally(() => setTesting(false));
            }}
          >
            {testing ? '检测中…' : '测试连接'}
          </Button>
        </div>
      </section>

      <section className="space-y-4" aria-labelledby="provider-connections-heading">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1">
            <h2 id="provider-connections-heading" className="m-0 text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">
              供应商连接
            </h2>
            <p className="m-0 text-[12px] text-[var(--text-muted)]">只显示已连接的供应商。其他供应商按需添加，不会干扰当前配置。</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {configuredProviders.length > 0 && <Badge variant="done">{configuredProviders.length} 个已连接</Badge>}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy || locked}
              onClick={() => void run(() => getDesktopApi().refreshProviders())}
            >
              <Refresh size={13} aria-hidden="true" />
              <span>刷新目录</span>
            </Button>
          </div>
        </div>

        {agent.backgroundRefresh && !locked && (
          <p role="status" className="m-0 text-[12px] text-[var(--text-muted)]">正在后台更新模型目录…</p>
        )}
        {locked && (
          <p className="settings-warning m-0 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-[12px] text-[var(--status-amber)]">
            认证或配置保存期间无法修改模型设置。
          </p>
        )}

        {configuredProviders.length ? (
          <div className="space-y-0.5">{configuredProviders.map(renderProviderRow)}</div>
        ) : (
          <div className="space-y-1 py-1">
            <p className="m-0 text-[14px] font-medium text-[var(--text-primary)]">还没有连接供应商</p>
            <p className="m-0 text-[12px] text-[var(--text-secondary)]">添加一个供应商并完成认证后，当前模型才可以运行。</p>
          </div>
        )}

        <Button
          type="button"
          variant={showProviderDirectory ? 'subtle' : 'secondary'}
          size="sm"
          disabled={busy || locked || !agent.catalog.length}
          aria-expanded={showProviderDirectory}
          onClick={() => {
            setShowProviderDirectory(value => {
              if (value) {
                setProviderSearch('');
                setShowAllAvailable(false);
              }
              return !value;
            });
          }}
        >
          {showProviderDirectory ? '收起添加流程' : '添加供应商'}
        </Button>

        {showProviderDirectory && (
          <section role="region" aria-label="添加供应商" className="space-y-3 border-l-2 border-[var(--border-subtle)] pl-3">
            <div className="space-y-1">
              <h3 className="m-0 text-[14px] font-medium text-[var(--text-primary)]">选择供应商并连接账号</h3>
              <p className="m-0 text-[12px] text-[var(--text-secondary)]">连接只保存认证状态，不会自动替换当前模型。</p>
            </div>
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
            {availableProviders.length ? (
              <div className="space-y-0.5">{visibleAvailableProviders.map(renderProviderRow)}</div>
            ) : (
              <p className="m-0 text-[12px] text-[var(--text-secondary)]">没有匹配的未连接供应商。</p>
            )}
            {hiddenCount > 0 && !providerSearch.trim() && (
              <Button type="button" variant="ghost" size="sm" onClick={() => setShowAllAvailable(true)}>
                显示全部 {availableProviders.length} 个供应商
              </Button>
            )}
          </section>
        )}

        {!authVisibleInRow && renderAuthCard()}
      </section>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-[16px] font-semibold tracking-tight text-[var(--text-primary)]">用量记录</h2>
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
