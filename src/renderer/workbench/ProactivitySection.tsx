import { useEffect, useMemo, useState } from 'react';
import { Plus } from 'reicon-react';
import type { McpSnapshot, McpServerView } from '../../mcp/mcp-contract.ts';
import type { ProactivityActiveState, ProactivitySettings } from '../../electron/contract.ts';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Input, Textarea } from '../components/ui/input.tsx';
import { AppSelect } from '../components/ui/select.tsx';
import { SegmentedControl } from '../components/ui/segmented-control.tsx';
import { SettingRow, SettingSection } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore } from '../store/app-store.ts';

type SourceKey = keyof ProactivitySettings['sources'];
type CommitmentRecord = ProactivityActiveState['activeCommitments'][number];
type MuteRecord = ProactivityActiveState['activeMutes'][number];
type McpProactiveSourceConfig = ProactivitySettings['mcpSources'][number];

const SOURCE_ROWS: Array<{ key: SourceKey; label: string; description: string }> = [
  { key: 'internalTasks', label: '内部任务提醒', description: '任务结束、交付或阻塞时给出下一步建议。' },
  { key: 'commitments', label: '守约到期提醒', description: '到点只读复查你委托的一次性守约。' },
  { key: 'dreamerCandidates', label: 'Dreamer 候选', description: '空闲整理发现的新关注点，仅在 B 档生效。' },
  { key: 'externalMcp', label: '外部只读 MCP 信号源', description: '轮询你显式绑定的只读工具，仅在 B 档生效。' },
];

const BUDGET_OPTIONS = [0, 4, 8, 12, 16, 24, 32, 48, 64, 100].map(value => ({
  value: String(value), label: value === 0 ? '不调用模型判定' : `${value} 次 / 天`,
}));

const MUTE_SCOPE_OPTIONS = [
  { value: 'category', label: '按类别' },
  { value: 'entity', label: '按实体' },
];

const MUTE_DURATION_OPTIONS = [
  { value: '24', label: '24 小时' },
  { value: 'permanent', label: '永久' },
];

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

function remainingLabel(expiresAt: string | null): string {
  if (!expiresAt) return '永久';
  const remaining = new Date(expiresAt).getTime() - Date.now();
  if (!Number.isFinite(remaining) || remaining <= 0) return '已到期';
  return `剩余约 ${Math.ceil(remaining / 3_600_000)} 小时`;
}

function commitmentLabel(status: CommitmentRecord['status']): { text: string; variant: 'idle' | 'wait' | 'done' | 'error' | 'accent' } {
  switch (status) {
    case 'pending': return { text: '等待检查', variant: 'wait' };
    case 'offered': return { text: '已提醒', variant: 'accent' };
    case 'resolved_silently': return { text: '已静默归档', variant: 'done' };
    case 'unverifiable': return { text: '无法核实', variant: 'error' };
    case 'expired_missed': return { text: '已错过', variant: 'idle' };
    case 'cancelled': return { text: '已取消', variant: 'idle' };
    default: return { text: status, variant: 'idle' };
  }
}

function eligibleServers(snapshot: McpSnapshot | null): McpServerView[] {
  return (snapshot?.servers ?? []).filter(server => server.enabled && server.status === 'trusted');
}

function readOnlyTools(server: McpServerView | undefined) {
  return (server?.tools ?? []).filter(tool => tool.readOnly && !tool.destructive && tool.enabled);
}

type BindingDraft = {
  id: string;
  serverId: string;
  toolName: string;
  label: string;
  category: string;
  pollIntervalMinutes: string;
  argumentsText: string;
  enabled: boolean;
};

export function ProactivitySection() {
  const proactivity = useAppStore(state => state.proactivity);
  const busy = useAppStore(state => state.proactivityBusy);
  const error = useAppStore(state => state.proactivityError);
  const notice = useAppStore(state => state.proactivityNotice);
  const refreshProactivity = useAppStore(state => state.refreshProactivity);
  const updateSettings = useAppStore(state => state.updateProactivitySettings);
  const cancelCommitment = useAppStore(state => state.cancelProactivityCommitment);
  const createMute = useAppStore(state => state.createProactivityMute);
  const revokeMute = useAppStore(state => state.revokeProactivityMute);
  const clearFeedback = useAppStore(state => state.clearProactivityFeedback);

  const [mcpSnapshot, setMcpSnapshot] = useState<McpSnapshot | null>(null);
  const [mcpLoadError, setMcpLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState<BindingDraft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [mcpError, setMcpError] = useState<string | null>(null);
  const [muteOpen, setMuteOpen] = useState(false);
  const [muteDraft, setMuteDraft] = useState({
    scopeKind: 'category' as 'category' | 'entity', scopeKey: '', label: '', duration: '24',
  });
  const [muteError, setMuteError] = useState<string | null>(null);

  useEffect(() => { void refreshProactivity(); }, [refreshProactivity]);

  useEffect(() => {
    let active = true;
    void getDesktopApi().mcpList()
      .then(snapshot => { if (active) { setMcpSnapshot(snapshot); setMcpLoadError(null); } })
      .catch(error => { if (active) setMcpLoadError(formatUiError(error).message); });
    return () => { active = false; };
  }, []);

  const settings = proactivity?.settings ?? null;
  const commitments = useMemo(() => [
    ...(proactivity?.activeCommitments ?? []),
    ...(proactivity?.settledCommitments ?? []),
  ], [proactivity?.activeCommitments, proactivity?.settledCommitments]);
  const mutes = proactivity?.activeMutes ?? [];
  const bindings = settings?.mcpSources ?? [];
  const trusted = eligibleServers(mcpSnapshot);
  const budgetOptions = useMemo(() => {
    if (!settings || BUDGET_OPTIONS.some(option => option.value === String(settings.maxGateCallsPerDay))) {
      return BUDGET_OPTIONS;
    }
    return [...BUDGET_OPTIONS, {
      value: String(settings.maxGateCallsPerDay), label: `${settings.maxGateCallsPerDay} 次 / 天`,
    }].sort((left, right) => Number(left.value) - Number(right.value));
  }, [settings?.maxGateCallsPerDay]);

  const saveSettings = (patch: Parameters<typeof updateSettings>[0]) => {
    void updateSettings(patch).catch(() => {});
  };

  const startAddBinding = () => {
    const server = trusted[0];
    const tool = readOnlyTools(server)[0];
    setEditingId(null);
    setMcpError(null);
    setDraft({
      id: crypto.randomUUID(),
      serverId: server?.id ?? '',
      toolName: tool?.name ?? '',
      label: '',
      category: 'external_signal',
      pollIntervalMinutes: '30',
      argumentsText: '{}',
      enabled: true,
    });
  };

  const startEditBinding = (binding: McpProactiveSourceConfig) => {
    setEditingId(binding.id);
    setMcpError(null);
    setDraft({
      id: binding.id,
      serverId: binding.serverId,
      toolName: binding.toolName,
      label: binding.label,
      category: binding.category,
      pollIntervalMinutes: String(binding.pollIntervalMinutes),
      argumentsText: JSON.stringify(binding.arguments, null, 2),
      enabled: binding.enabled,
    });
  };

  const changeServer = (serverId: string) => {
    setDraft(current => current ? {
      ...current,
      serverId,
      toolName: readOnlyTools(trusted.find(server => server.id === serverId))[0]?.name ?? '',
    } : current);
  };

  const saveBinding = async () => {
    if (!draft || !settings) return;
    const server = trusted.find(item => item.id === draft.serverId);
    const tool = readOnlyTools(server).find(item => item.name === draft.toolName);
    // New bindings must target a currently trusted read-only tool. Editing an already-saved
    // binding whose server drifted may still rename/label it; the host re-validates any target
    // change and returns the same 400/403 the section surfaces.
    if (!editingId && (!server || !tool)) {
      setMcpError('请选择已信任且启用的只读工具。');
      return;
    }
    if (!draft.serverId || !draft.toolName) {
      setMcpError('请选择信号源 Server 与只读工具。');
      return;
    }
    const label = draft.label.trim();
    const category = draft.category.trim();
    if (!label || !category) {
      setMcpError('请填写信号源名称与类别。');
      return;
    }
    const interval = Number(draft.pollIntervalMinutes);
    if (!Number.isInteger(interval) || interval < 15 || interval > 1440) {
      setMcpError('轮询间隔必须是 15–1440 分钟之间的整数。');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(draft.argumentsText.trim() || '{}');
    } catch {
      setMcpError('参数必须是 JSON 对象，例如 {"query":"today"}。');
      return;
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      setMcpError('参数必须是 JSON 对象，例如 {"query":"today"}。');
      return;
    }
    const binding: McpProactiveSourceConfig = {
      id: draft.id,
      serverId: draft.serverId,
      toolName: draft.toolName,
      arguments: parsed as Record<string, unknown>,
      category,
      label,
      enabled: draft.enabled,
      pollIntervalMinutes: interval,
    };
    const next = editingId
      ? bindings.map(item => item.id === editingId ? binding : item)
      : [...bindings, binding];
    setMcpError(null);
    try {
      await updateSettings({ mcpSources: next });
      setDraft(null);
      setEditingId(null);
    } catch {
      // The store error banner carries the host's 400/403 explanation.
    }
  };

  const toggleBinding = (binding: McpProactiveSourceConfig, enabled: boolean) => {
    setMcpError(null);
    void updateSettings({
      mcpSources: bindings.map(item => item.id === binding.id ? { ...item, enabled } : item),
    }).catch(() => {});
  };

  const removeBinding = (binding: McpProactiveSourceConfig) => {
    setMcpError(null);
    if (editingId === binding.id) {
      setDraft(null);
      setEditingId(null);
    }
    void updateSettings({ mcpSources: bindings.filter(item => item.id !== binding.id) }).catch(() => {});
  };

  const saveMute = async () => {
    const scopeKey = muteDraft.scopeKey.trim();
    const label = muteDraft.label.trim();
    if (!scopeKey || !label) {
      setMuteError('请填写静音范围与名称。');
      return;
    }
    setMuteError(null);
    try {
      await createMute({
        scopeKind: muteDraft.scopeKind,
        scopeKey,
        label,
        durationHours: muteDraft.duration === 'permanent' ? null : Number(muteDraft.duration),
      });
      setMuteDraft({ scopeKind: 'category', scopeKey: '', label: '', duration: '24' });
      setMuteOpen(false);
    } catch {
      // Store error banner is the user-visible surface.
    }
  };

  const editingServer = draft ? trusted.find(server => server.id === draft.serverId) : undefined;
  const serverOptions = trusted.map(server => ({ value: server.id, label: server.name }));
  const draftServerInOptions = Boolean(draft && serverOptions.some(option => option.value === draft.serverId));
  if (draft && !draftServerInOptions) {
    serverOptions.unshift({ value: draft.serverId, label: `${draft.serverId}（待重新信任）` });
  }
  const toolOptions = readOnlyTools(editingServer).map(tool => ({ value: tool.name, label: tool.name }));
  if (draft && !toolOptions.some(option => option.value === draft.toolName)) {
    toolOptions.unshift({ value: draft.toolName, label: `${draft.toolName}（待重新信任）` });
  }

  return (
    <SettingSection
      title="守约与主动提醒"
      aside={settings ? (
        <Badge variant={settings.enabled ? 'accent' : 'idle'}>{settings.enabled ? '已开启' : '已关闭'}</Badge>
      ) : undefined}
    >
      <div data-testid="proactivity-section" className="flex min-w-0 flex-col gap-4">
        {error && (
          <div role="alert" className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--status-red)]">
            <span className="min-w-0 break-words">{error}</span>
            <Button type="button" variant="ghost" size="xs" onClick={clearFeedback}>关闭</Button>
          </div>
        )}
        {notice && (
          <div role="status" className="flex min-w-0 items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
            <span className="min-w-0 break-words">{notice}</span>
            <Button type="button" variant="ghost" size="xs" onClick={clearFeedback}>知道了</Button>
          </div>
        )}

        {!settings ? (
          <p className="m-0 rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-4 text-center text-[12px] text-[var(--text-muted)]">
            正在读取主动提醒设置…
          </p>
        ) : (
          <>
            <div className="flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2">
              <SettingRow as="label" label="开启主动提醒" description="关闭后不再生成新的守约提醒、请缨或外部信号轮询；已有记录仍可查看。">
                <Switch checked={settings.enabled} ariaLabel="开启主动提醒"
                  onCheckedChange={value => saveSettings({ enabled: value })} />
              </SettingRow>
              <SettingRow label="主动档位" description="A 档只启用内部任务与守约；Dreamer 候选与外部 MCP 信号源在 A 档保持关闭。">
                <div data-testid="proactivity-tier-toggle" className="w-[176px] shrink-0">
                  <SegmentedControl label="主动提醒档位" value={settings.tier}
                    options={[{ value: 'A', label: 'A 稳妥' }, { value: 'B', label: 'B 扩展' }]}
                    onChange={tier => saveSettings({ tier })} />
                </div>
              </SettingRow>
              <p className="m-0 px-2 pb-1 text-[12px] leading-5 text-[var(--text-muted)]">
                切到 B 档后，Dreamer 候选与外部只读 MCP 信号源才会按下方开关生效。
              </p>
            </div>

            <div className="flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-2">
              {SOURCE_ROWS.map(source => {
                const lockedByTier = settings.tier === 'A'
                  && (source.key === 'dreamerCandidates' || source.key === 'externalMcp');
                return (
                  <SettingRow key={source.key} as="label" label={source.label}
                    description={lockedByTier ? `${source.description} 当前 A 档不生效。` : source.description}>
                    <Switch checked={settings.sources[source.key]} disabled={lockedByTier}
                      ariaLabel={source.label}
                      onCheckedChange={value => saveSettings({ sources: { [source.key]: value } })} />
                  </SettingRow>
                );
              })}
              <SettingRow label="每日模型判定预算"
                description={`今日已用 ${settings.gateCallsToday} / ${settings.maxGateCallsPerDay} 次；只统计守约到点的模型判定，不包含零模型扫描。`}>
                <AppSelect label="每日主动提醒预算" value={String(settings.maxGateCallsPerDay)}
                  options={budgetOptions}
                  onChange={value => saveSettings({ maxGateCallsPerDay: Number(value) })} />
              </SettingRow>
            </div>

            <div data-testid="commitment-list" className="flex min-w-0 flex-col gap-2">
              <h3 className="m-0 text-[12px] font-medium text-[var(--text-muted)]">守约（进行中与最近完成）</h3>
              {commitments.length === 0 ? (
                <p className="m-0 rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-4 text-center text-[12px] text-[var(--text-muted)]">
                  还没有守约。对 WALLA 说「九点半再查一次」时，它会放在这里。
                </p>
              ) : commitments.map(commitment => {
                const label = commitmentLabel(commitment.status);
                return (
                  <article key={commitment.id}
                    className="flex min-w-0 flex-wrap items-start gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <Badge variant={label.variant}>{label.text}</Badge>
                        <p className="m-0 min-w-0 break-words text-[14px] leading-6 text-[var(--text-primary)]">{commitment.summary}</p>
                      </div>
                      <p className="m-0 mt-1 break-words text-[12px] leading-5 text-[var(--text-secondary)]">条件：{commitment.condition}</p>
                      <p className="m-0 text-[12px] leading-5 text-[var(--text-muted)]">
                        检查 {formatTime(commitment.checkAt)} · 截止 {formatTime(commitment.expiresAt)}
                      </p>
                      {commitment.resultSummary && (
                        <p className="m-0 break-words text-[12px] leading-5 text-[var(--text-secondary)]">结果：{commitment.resultSummary}</p>
                      )}
                    </div>
                    {(commitment.status === 'pending' || commitment.status === 'offered') && (
                      <Button type="button" variant="ghost" size="xs"
                        aria-label={`取消守约 ${commitment.summary}`}
                        onClick={() => void cancelCommitment(commitment.id).catch(() => {})}>
                        取消
                      </Button>
                    )}
                  </article>
                );
              })}
            </div>

            <div data-testid="mute-rule-list" className="flex min-w-0 flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="m-0 text-[12px] font-medium text-[var(--text-muted)]">静音规则</h3>
                <Button type="button" variant="ghost" size="xs" onClick={() => setMuteOpen(value => !value)}>
                  新增静音
                </Button>
              </div>
              {muteOpen && (
                <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--accent-solid)]/35 bg-[var(--bg-card)] px-3.5 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <AppSelect label="静音范围" value={muteDraft.scopeKind} options={MUTE_SCOPE_OPTIONS}
                      onChange={value => setMuteDraft({ ...muteDraft, scopeKind: value as 'category' | 'entity' })} />
                    <Input aria-label="静音范围标识" maxLength={200} placeholder="类别或实体标识"
                      className="min-w-[140px] flex-1" value={muteDraft.scopeKey}
                      onChange={event => setMuteDraft({ ...muteDraft, scopeKey: event.target.value })} />
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Input aria-label="静音名称" maxLength={120} placeholder="例如：审阅提醒"
                      className="min-w-[140px] flex-1" value={muteDraft.label}
                      onChange={event => setMuteDraft({ ...muteDraft, label: event.target.value })} />
                    <AppSelect label="静音时长" value={muteDraft.duration} options={MUTE_DURATION_OPTIONS}
                      onChange={value => setMuteDraft({ ...muteDraft, duration: value })} />
                    <Button type="button" variant="primary" size="xs" disabled={busy} onClick={() => void saveMute()}>
                      保存静音
                    </Button>
                    <Button type="button" variant="ghost" size="xs" onClick={() => { setMuteOpen(false); setMuteError(null); }}>
                      取消
                    </Button>
                  </div>
                  {muteError && <p role="alert" className="m-0 break-words text-[12px] text-[var(--status-red)]">{muteError}</p>}
                </div>
              )}
              {mutes.length === 0 ? (
                <p className="m-0 rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-4 text-center text-[12px] text-[var(--text-muted)]">
                  没有静音规则。主动提醒里的「先不用」可以按类别限时或永久静音。
                </p>
              ) : mutes.map((mute: MuteRecord) => (
                <article key={mute.id}
                  className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="m-0 break-words text-[14px] leading-6 text-[var(--text-primary)]">{mute.label}</p>
                    <p className="m-0 break-words text-[12px] leading-5 text-[var(--text-muted)]">
                      {mute.scopeKind === 'category' ? '类别' : '实体'} · {mute.scopeKey} · {remainingLabel(mute.expiresAt)}
                    </p>
                  </div>
                  <Button type="button" variant="ghost" size="xs" aria-label={`撤销静音 ${mute.label}`}
                    onClick={() => void revokeMute(mute.id).catch(() => {})}>
                    撤销
                  </Button>
                </article>
              ))}
            </div>

            <div data-testid="mcp-source-list" className="flex min-w-0 flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="m-0 text-[12px] font-medium text-[var(--text-muted)]">外部只读 MCP 信号源</h3>
                <Button type="button" variant="ghost" size="xs" disabled={!trusted.length}
                  onClick={startAddBinding}>
                  <Plus size={12} aria-hidden="true" />
                  <span>新增信号源</span>
                </Button>
              </div>
              <p className="m-0 break-words text-[12px] leading-5 text-[var(--text-muted)]">
                只能选择已信任且已启用、声明为只读且非破坏性的工具；参数按静态 JSON 保存，轮询间隔至少 15 分钟。
              </p>
              {mcpLoadError && <p role="alert" className="m-0 break-words text-[12px] text-[var(--status-red)]">{mcpLoadError}</p>}
              {mcpError && <p role="alert" className="m-0 break-words text-[12px] text-[var(--status-red)]">{mcpError}</p>}
              {!trusted.length && (
                <p className="m-0 break-words text-[12px] text-[var(--text-muted)]">
                  还没有已信任并启用的 MCP Server；先在「命令、技能与 MCP」中测试并信任一个只读工具。
                </p>
              )}
              {bindings.length === 0 ? (
                <p className="m-0 rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-4 text-center text-[12px] text-[var(--text-muted)]">
                  还没有绑定外部信号源。
                </p>
              ) : bindings.map(binding => {
                const server = mcpSnapshot?.servers.find(item => item.id === binding.serverId);
                const paused = !binding.enabled || !server || server.status !== 'trusted' || !server.enabled;
                // Rug Pull pauses the binding (`enabled: false`) but the server snapshot stays untrusted:
                // surface the required re-trust instead of a generic paused label.
                const needsRetrust = Boolean(server && server.status !== 'trusted')
                  || (binding.enabled && (!server || !server.enabled));
                return (
                  <article key={binding.id}
                    className="flex min-w-0 flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <p className="m-0 min-w-0 break-words text-[14px] leading-6 text-[var(--text-primary)]">{binding.label}</p>
                        <Badge variant={paused ? 'wait' : 'done'}>{!paused ? '轮询中' : needsRetrust ? '待重新信任' : '已暂停'}</Badge>
                      </div>
                      <p className="m-0 break-words text-[12px] leading-5 text-[var(--text-muted)]">
                        {server?.name ?? binding.serverId} · {binding.toolName} · 每 {binding.pollIntervalMinutes} 分钟 · {binding.category}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <Switch checked={binding.enabled} ariaLabel={`启用信号源 ${binding.label}`}
                        onCheckedChange={value => toggleBinding(binding, value)} />
                      <Button type="button" variant="ghost" size="xs" onClick={() => startEditBinding(binding)}>编辑</Button>
                      <Button type="button" variant="ghost" size="xs" aria-label={`移除信号源 ${binding.label}`}
                        onClick={() => removeBinding(binding)}>
                        移除
                      </Button>
                    </div>
                  </article>
                );
              })}

              {draft && (
                <div className="flex min-w-0 flex-col gap-2 rounded-xl border border-[var(--accent-solid)]/35 bg-[var(--bg-card)] px-3.5 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <AppSelect label="信号源 Server" value={draft.serverId} options={serverOptions}
                      onChange={changeServer} />
                    <AppSelect label="只读工具" value={draft.toolName} options={toolOptions}
                      onChange={toolName => setDraft({ ...draft, toolName })} />
                  </div>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <Input aria-label="信号源名称" maxLength={120} placeholder="例如：今日待办"
                      className="min-w-[140px] flex-1" value={draft.label}
                      onChange={event => setDraft({ ...draft, label: event.target.value })} />
                    <Input aria-label="信号源类别" maxLength={80} placeholder="类别"
                      className="w-[132px]" value={draft.category}
                      onChange={event => setDraft({ ...draft, category: event.target.value })} />
                    <Input aria-label="轮询间隔（分钟）" type="number" min={15} max={1440}
                      className="w-[132px]" value={draft.pollIntervalMinutes}
                      onChange={event => setDraft({ ...draft, pollIntervalMinutes: event.target.value })} />
                  </div>
                  <Textarea aria-label="只读参数 JSON" className="min-h-[72px] font-mono text-[12px]"
                    value={draft.argumentsText}
                    onChange={event => setDraft({ ...draft, argumentsText: event.target.value })} />
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <label className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                      <Switch checked={draft.enabled} ariaLabel="启用信号源"
                        onCheckedChange={enabled => setDraft({ ...draft, enabled })} />
                      启用
                    </label>
                    <span className="min-w-0 flex-1" />
                    <Button type="button" variant="primary" size="xs" disabled={busy} onClick={() => void saveBinding()}>
                      保存信号源
                    </Button>
                    <Button type="button" variant="ghost" size="xs"
                      onClick={() => { setDraft(null); setEditingId(null); setMcpError(null); }}>
                      取消
                    </Button>
                  </div>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </SettingSection>
  );
}
