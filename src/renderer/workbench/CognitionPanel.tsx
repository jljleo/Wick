import { useState } from 'react';
import { Plus } from 'reicon-react';
import type {
  CognitionActionCommand, CognitionInspectionSnapshot,
} from '../../electron/contract.ts';
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '../components/ui/alert-dialog.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Input } from '../components/ui/input.tsx';
import { AppSelect } from '../components/ui/select.tsx';
import { SettingRow, SettingSection } from '../components/ui/setting-row.tsx';
import { SegmentedTabsList, SegmentedTabsTrigger, Tabs } from '../components/ui/tabs.tsx';
import { Switch } from '../components/ui/switch.tsx';
import { useAppStore } from '../store/app-store.ts';
import { ProactivitySection } from './ProactivitySection.tsx';

type Preference = CognitionInspectionSnapshot['preferences'][number];
type Scope = Preference['scope'];

const SCOPE_LABELS: Record<Scope, string> = {
  global: '全局', project: '项目', scene: '场景', temporary: '临时',
};
const SCOPE_OPTIONS = Object.entries(SCOPE_LABELS).map(([value, label]) => ({ value, label }));
const IDLE_OPTIONS = [5, 10, 15, 20, 30, 45, 60].map(minutes => (
  { value: String(minutes), label: `${minutes} 分钟` }
));
const DREAM_LIMIT_OPTIONS = [1, 2, 3, 4, 5, 6].map(count => ({ value: String(count), label: `${count} 次` }));

function scopeText(preference: Preference): string {
  if (preference.condition) return preference.condition;
  return preference.scopeKey ? `${SCOPE_LABELS[preference.scope]} · ${preference.scopeKey}` : SCOPE_LABELS[preference.scope];
}

function dreamStatusLabel(status: string): string {
  switch (status) {
    case 'committed': return '已完成';
    case 'skipped_no_delta': return '没有新的对话';
    case 'skipped_disabled': return '已关闭';
    case 'skipped_daily_cap': return '已达今日上限';
    case 'skipped_power': return '等待空闲与电源条件';
    case 'aborted': return '已中断';
    case 'discarded_conflict': return '草稿冲突已丢弃';
    case 'failed': return '整理失败';
    default: return status;
  }
}

function formatTime(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString('zh-CN', {
    month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export function CognitionPanel({ onSelectTask }: { onSelectTask: (taskId: string | null) => void }) {
  const snapshot = useAppStore(state => state.cognitionSnapshot);
  const settings = useAppStore(state => state.cognitionSettings);
  const busy = useAppStore(state => state.cognitionBusy);
  const error = useAppStore(state => state.cognitionError);
  const notice = useAppStore(state => state.cognitionNotice);
  const workspace = useAppStore(state => state.workspace);
  const agentState = useAppStore(state => state.agentState);
  const applyCognitionAction = useAppStore(state => state.applyCognitionAction);
  const updateCognitionSettings = useAppStore(state => state.updateCognitionSettings);
  const triggerCognitionDream = useAppStore(state => state.triggerCognitionDream);
  const setCognitionNotice = useAppStore(state => state.setCognitionNotice);
  const setCognitionError = useAppStore(state => state.setCognitionError);
  const clearCognitionFeedback = useAppStore(state => state.clearCognitionFeedback);

  const [editing, setEditing] = useState<{ id: string; expectedVersion: number; content: string;
    condition: string; scope: Scope; scopeKey: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState<{ scope: Scope; scopeKey: string; condition: string; content: string }>({
    scope: 'global', scopeKey: '', condition: '', content: '',
  });
  const [retractTarget, setRetractTarget] = useState<Preference | null>(null);
  const [clearInferredOpen, setClearInferredOpen] = useState(false);
  const [clearingInferred, setClearingInferred] = useState(false);
  const [preferenceFilter, setPreferenceFilter] = useState<'all' | 'explicit' | 'inferred'>('all');

  const preferences = snapshot?.preferences ?? [];
  const attentions = snapshot?.attentions ?? [];
  const lastDream = snapshot?.lastDreamReport ?? null;
  const explicit = preferences.filter(item => item.origin === 'explicit');
  const inferred = preferences.filter(item => item.origin === 'inferred');

  const run = (command: CognitionActionCommand) => { void applyCognitionAction(command).catch(() => {}); };

  const saveEdit = () => {
    if (!editing || !editing.content.trim()) return;
    run({
      action: 'correct', id: editing.id, expectedVersion: editing.expectedVersion,
      content: editing.content.trim(), condition: editing.condition.trim(), scope: editing.scope,
      scopeKey: editing.scope === 'project' || editing.scope === 'scene'
        ? editing.scopeKey.trim() || undefined : undefined,
    });
    setEditing(null);
  };

  const saveNew = () => {
    if (!draft.content.trim()) return;
    run({
      action: 'remember', scope: draft.scope, content: draft.content.trim(),
      condition: draft.condition.trim() || undefined,
      scopeKey: draft.scope === 'project' || draft.scope === 'scene' ? draft.scopeKey.trim() || undefined : undefined,
    });
    setDraft({ scope: 'global', scopeKey: '', condition: '', content: '' });
    setAdding(false);
  };

  const clearInferred = async () => {
    if (clearingInferred) return;
    setClearingInferred(true);
    // Store feedback (error/notice) is the user-visible surface; keep going so one stale item
    // cannot strand the rest, then close the confirmation with one aggregate result.
    let cleared = 0;
    let failed = 0;
    let lastError: string | null = null;
    try {
      for (const item of inferred) {
        try {
          const result = await applyCognitionAction({
            action: 'retract', id: item.id, expectedVersion: item.version,
            topicSummary: item.condition || item.content.slice(0, 60),
          });
          if (result.ok) cleared += 1;
          else {
            failed += 1;
            lastError = useAppStore.getState().cognitionError;
          }
        } catch {
          failed += 1;
          lastError = useAppStore.getState().cognitionError;
        }
      }
    } finally {
      setClearingInferred(false);
      setClearInferredOpen(false);
    }
    if (failed) {
      // A later success would otherwise overwrite the failure with a single-item notice.
      setCognitionError(cleared === 0 && lastError
        ? lastError
        : `已清空 ${cleared} 条推测偏好，${failed} 条未完成，请重试。原对话记录仍保留。`);
    } else {
      setCognitionNotice(`已清空 ${cleared} 条推测偏好，原对话记录仍保留。`);
    }
  };

  const linkedTaskTitle = (taskId: string) => workspace?.tasks.find(task => task.id === taskId)?.title ?? null;
  const configuredModels = (agentState?.catalog ?? []).filter(provider => provider.configured);
  const dreamerModelValue = settings?.dreamerModel
    ? `${settings.dreamerModel.provider}\u0000${settings.dreamerModel.model}` : 'inherit';
  const dreamerModelOptions = [
    { value: 'inherit', label: '复用当前全局主模型' },
    ...configuredModels.flatMap(provider => provider.models.map(model => ({
      value: `${provider.id}\u0000${model.id}`,
      label: `${provider.name} · ${model.name}`,
    }))),
  ];
  const chooseDreamerModel = (value: string) => {
    if (value === 'inherit') {
      void updateCognitionSettings({ dreamerModel: null }).catch(() => {});
      return;
    }
    const [provider, model] = value.split('\u0000');
    if (!provider || !model) return;
    const thinkingLevels = configuredModels.find(item => item.id === provider)
      ?.models.find(item => item.id === model)?.thinkingLevels ?? [];
    void updateCognitionSettings({
      dreamerModel: { provider, model,
        thinkingLevel: thinkingLevels.includes('low') ? 'low' : thinkingLevels[0] ?? 'medium' },
    }).catch(() => {});
  };

  const renderPreference = (preference: Preference) => {
    const isEditing = editing?.id === preference.id;
    return (
      <article key={preference.id} className="flex flex-col gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-3 shadow-[var(--shadow-control)]">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={preference.origin === 'explicit' ? 'accent' : 'idle'}>
            {preference.origin === 'explicit' ? '你告诉我的' : '我推测的'}
          </Badge>
          <span className="text-[12px] text-[var(--text-muted)]">[{scopeText(preference)}]</span>
          {preference.scope === 'temporary' && <Badge variant="wait">临时</Badge>}
          {!isEditing && (
            <div className="ml-auto flex items-center gap-1">
              <Button type="button" variant="ghost" size="xs" aria-label={`编辑 ${preference.content}`}
                onClick={() => setEditing({ id: preference.id, expectedVersion: preference.version,
                  content: preference.content, condition: preference.condition, scope: preference.scope,
                  scopeKey: preference.scopeKey })}>
                编辑
              </Button>
              <Button type="button" variant="ghost" size="xs" aria-label={`移除 ${preference.content}`}
                onClick={() => setRetractTarget(preference)}>
                移除
              </Button>
            </div>
          )}
        </div>
        {isEditing && editing ? (
          <div className="flex flex-col gap-2">
            <Input aria-label="偏好内容" maxLength={300} value={editing.content}
              onChange={event => setEditing({ ...editing, content: event.target.value })} />
            <div className="flex flex-wrap items-center gap-2">
              <Input aria-label="适用条件" maxLength={200} placeholder="适用条件（可选）" className="min-w-[160px] flex-1"
                value={editing.condition}
                onChange={event => setEditing({ ...editing, condition: event.target.value })} />
              <AppSelect label="适用范围" value={editing.scope} options={SCOPE_OPTIONS}
                onChange={value => setEditing({ ...editing, scope: value as Scope })} />
              {(editing.scope === 'project' || editing.scope === 'scene') && (
                <Input aria-label="范围标识" maxLength={120} placeholder="范围标识" className="w-[140px]"
                  value={editing.scopeKey}
                  onChange={event => setEditing({ ...editing, scopeKey: event.target.value })} />
              )}
              <Button type="button" size="xs" variant="primary" disabled={!editing.content.trim()}
                onClick={saveEdit}>保存</Button>
              <Button type="button" size="xs" variant="ghost" onClick={() => setEditing(null)}>取消</Button>
            </div>
          </div>
        ) : (
          <p className="m-0 text-[14px] leading-6 text-[var(--text-primary)]">{preference.content}</p>
        )}
        {preference.evidenceRefs.length > 0 && (
          <details className="cognition-evidence">
            <summary className="cursor-pointer text-[12px] text-[var(--text-muted)]">出处</summary>
            <ul className="mt-1 mb-0 flex list-disc flex-col gap-0.5 pl-4 text-[12px] text-[var(--text-secondary)]">
              {preference.evidenceRefs.map(ref => <li key={ref} className="break-all">{ref}</li>)}
            </ul>
          </details>
        )}
      </article>
    );
  };

  return (
    <div className="cognition-panel flex min-h-0 flex-1 flex-col overflow-y-auto bg-[var(--bg-app)]">
      <div className="mx-auto flex w-full max-w-[768px] flex-col gap-7 px-6 py-7">
        <header className="flex flex-col gap-1.5">
          <h1 className="m-0 text-[20px] font-semibold tracking-tight text-[var(--text-primary)]">WALLA 眼中的我</h1>
          <p className="m-0 text-[12px] leading-5 text-[var(--text-secondary)]">
            这些是 WALLA 会带进日常对话的偏好与关注。你告诉我的会立即生效；我推测的来自空闲整理，随时可以修改或撤回。
          </p>
        </header>

        {error && (
          <div role="alert" className="flex items-start justify-between gap-3 rounded-lg border border-[var(--danger-border)] bg-[var(--danger-soft)] px-3 py-2 text-[12px] text-[var(--status-red)]">
            <span className="min-w-0">{error}</span>
            <Button type="button" variant="ghost" size="xs" onClick={clearCognitionFeedback}>关闭</Button>
          </div>
        )}
        {notice && (
          <div role="status" className="flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[12px] text-[var(--text-secondary)]">
            <span className="min-w-0">{notice}</span>
            <Button type="button" variant="ghost" size="xs" onClick={clearCognitionFeedback}>知道了</Button>
          </div>
        )}

        <SettingSection
          title="你怎么理解我"
          aside={(
            <Button type="button" variant="secondary" size="sm" onClick={() => setAdding(value => !value)}>
              <Plus size={13} aria-hidden="true" />
              <span>新增偏好</span>
            </Button>
          )}
        >
          {adding && (
            <div className="flex flex-col gap-2 rounded-xl border border-[var(--accent-solid)]/35 bg-[var(--bg-card)] px-3.5 py-3">
              <Input aria-label="新偏好内容" maxLength={300} placeholder="例如：汇报进展时先给结论"
                value={draft.content} onChange={event => setDraft({ ...draft, content: event.target.value })} />
              <div className="flex flex-wrap items-center gap-2">
                <Input aria-label="新偏好条件" maxLength={200} placeholder="适用条件（可选）" className="min-w-[140px] flex-1"
                  value={draft.condition} onChange={event => setDraft({ ...draft, condition: event.target.value })} />
                <AppSelect label="新偏好范围" value={draft.scope} options={SCOPE_OPTIONS}
                  onChange={value => setDraft({ ...draft, scope: value as Scope })} />
                {(draft.scope === 'project' || draft.scope === 'scene') && (
                  <Input aria-label="新偏好范围标识" maxLength={120} placeholder="范围标识"
                    className="w-[140px]" value={draft.scopeKey}
                    onChange={event => setDraft({ ...draft, scopeKey: event.target.value })} />
                )}
                <Button type="button" size="xs" variant="primary" disabled={!draft.content.trim()}
                  onClick={saveNew}>保存</Button>
                <Button type="button" size="xs" variant="ghost" onClick={() => setAdding(false)}>取消</Button>
              </div>
            </div>
          )}

          {preferences.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--border-subtle)] px-4 py-6 text-center">
              <p className="m-0 text-[14px] text-[var(--text-secondary)]">还没有记住任何偏好。</p>
              <p className="m-0 mt-1 text-[12px] text-[var(--text-muted)]">平时在对话或灵动岛里说一句「以后…」，WALLA 就会记住；也可以点右上角手动新增。</p>
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <Tabs value={preferenceFilter}
                onValueChange={value => setPreferenceFilter(value as 'all' | 'explicit' | 'inferred')}>
                <SegmentedTabsList className="grid w-full grid-cols-3" aria-label="偏好来源筛选">
                  <SegmentedTabsTrigger value="all">全部 {preferences.length}</SegmentedTabsTrigger>
                  <SegmentedTabsTrigger value="explicit">你告诉我的 {explicit.length}</SegmentedTabsTrigger>
                  <SegmentedTabsTrigger value="inferred">我推测的 {inferred.length}</SegmentedTabsTrigger>
                </SegmentedTabsList>
              </Tabs>
              {preferenceFilter !== 'inferred' && explicit.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="m-0 text-[12px] font-medium text-[var(--text-muted)]">你明确告诉我的</h3>
                  {explicit.map(renderPreference)}
                </div>
              )}
              {preferenceFilter !== 'explicit' && inferred.length > 0 && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="m-0 text-[12px] font-medium text-[var(--text-muted)]">我从协作中推测的</h3>
                    <Button type="button" variant="ghost" size="xs" onClick={() => setClearInferredOpen(true)}>
                      清空推测
                    </Button>
                  </div>
                  {inferred.map(renderPreference)}
                </div>
              )}
              {preferenceFilter === 'explicit' && explicit.length === 0 && (
                <p className="m-0 rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-4 text-center text-[12px] text-[var(--text-muted)]">
                  还没有你明确告诉我的偏好。
                </p>
              )}
              {preferenceFilter === 'inferred' && inferred.length === 0 && (
                <p className="m-0 rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-4 text-center text-[12px] text-[var(--text-muted)]">
                  还没有推测偏好；空闲整理后有新推测时会出现在这里。
                </p>
              )}
            </div>
          )}
        </SettingSection>

        <SettingSection title="你还在替我留意什么">
          {attentions.length === 0 ? (
            <p className="m-0 rounded-lg border border-dashed border-[var(--border-subtle)] px-4 py-4 text-center text-[12px] text-[var(--text-muted)]">
              目前没有需要持续留意的事。你说「帮我盯着…」时，WALLA 会放在这里。
            </p>
          ) : (
            <div className="flex flex-col gap-2">
              {attentions.map(attention => (
                <article key={attention.id} className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="m-0 text-[14px] leading-6 text-[var(--text-primary)]">{attention.summary}</p>
                    <p className="m-0 text-[12px] text-[var(--text-muted)]">
                      {attention.dueAt ? `截止 ${attention.dueAt.slice(0, 10)}` : '没有硬性截止时间'}
                      {attention.linkedTaskIds.length > 0 && ` · 关联 ${attention.linkedTaskIds.length} 个任务`}
                    </p>
                  </div>
                  {attention.linkedTaskIds.map(taskId => linkedTaskTitle(taskId) ? (
                    <Button key={taskId} type="button" variant="ghost" size="xs"
                      onClick={() => onSelectTask(taskId)}>查看「{linkedTaskTitle(taskId)}」</Button>
                  ) : null)}
                  <Button type="button" variant="secondary" size="xs"
                    onClick={() => run({ action: 'resolve_attention', id: attention.id,
                      expectedVersion: attention.version, status: 'resolved' })}>已解决</Button>
                  <Button type="button" variant="ghost" size="xs"
                    onClick={() => run({ action: 'resolve_attention', id: attention.id,
                      expectedVersion: attention.version, status: 'cancelled' })}>取消关注</Button>
                </article>
              ))}
            </div>
          )}
        </SettingSection>

        <SettingSection
          title="空闲整理"
          aside={(
            <Button type="button" variant={busy ? 'secondary' : 'primary'} size="sm" disabled={busy}
              onClick={() => { void triggerCognitionDream().catch(() => {}); }}>
              {busy ? '正在整理…' : '现在整理'}
            </Button>
          )}
        >
          <div className="flex flex-col gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-card)] px-3.5 py-3">
            <p className="m-0 text-[12px] text-[var(--text-secondary)]">
              {lastDream
                ? `最近一次：${dreamStatusLabel(lastDream.status)} · ${formatTime(lastDream.ranAt)}`
                : '还没有运行过空闲整理。'}
            </p>
            {lastDream && (
              <p className="m-0 text-[12px] text-[var(--text-muted)]">
                处理 {lastDream.processedTurns} 条对话 · 新增 {lastDream.addedInferred} 条推测 · 收窄 {lastDream.narrowedCount} 条 · 过期 {lastDream.expiredCount} 条
              </p>
            )}
            <p className="m-0 text-[12px] text-[var(--text-muted)]">
              只在设备清醒、你离开电脑且没有任务运行时整理；合盖休眠不唤醒，也不补跑错过的时段。
            </p>
          </div>

          {settings && (
            <div className="flex flex-col">
              <SettingRow as="label" label="开启个人认知">
                <Switch checked={settings.enabled} ariaLabel="开启个人认知"
                  onCheckedChange={value => { void updateCognitionSettings({ enabled: value }).catch(() => {}); }} />
              </SettingRow>
              <SettingRow as="label" label="开启空闲整理" description="关闭后不再在空闲时推测偏好，已有条目仍可手动管理。">
                <Switch checked={settings.dreamerEnabled} ariaLabel="开启空闲整理"
                  onCheckedChange={value => { void updateCognitionSettings({ dreamerEnabled: value }).catch(() => {}); }} />
              </SettingRow>
              <SettingRow as="label" label="允许使用电池时整理" description="默认只在使用电源时整理，避免额外耗电。">
                <Switch checked={settings.allowOnBattery} ariaLabel="允许使用电池时整理"
                  onCheckedChange={value => { void updateCognitionSettings({ allowOnBattery: value }).catch(() => {}); }} />
              </SettingRow>
              <SettingRow as="label" label="空闲多久后整理">
                <AppSelect label="空闲阈值" value={String(settings.idleThresholdMinutes)}
                  options={IDLE_OPTIONS}
                  onChange={value => {
                    void updateCognitionSettings({ idleThresholdMinutes: Number(value) }).catch(() => {});
                  }} />
              </SettingRow>
              <SettingRow as="label" label="每日整理上限">
                <AppSelect label="每日整理上限" value={String(settings.maxDreamsPerDay)}
                  options={DREAM_LIMIT_OPTIONS}
                  onChange={value => {
                    void updateCognitionSettings({ maxDreamsPerDay: Number(value) }).catch(() => {});
                  }} />
              </SettingRow>
              <SettingRow as="label" label="整理模型" description="默认复用当前全局主模型；也可以固定一个更轻的模型。">
                <AppSelect label="整理模型" value={dreamerModelValue} options={dreamerModelOptions}
                  onChange={chooseDreamerModel} />
              </SettingRow>
              <p className="m-0 px-2 pt-1 text-[12px] leading-5 text-[var(--text-muted)]">
                空闲整理只读取上次整理之后的新对话；没有新增时不会调用模型。整理结果在「我推测的」里可随时纠正或移除。
              </p>
            </div>
          )}
        </SettingSection>

        <ProactivitySection />
      </div>

      <AlertDialog open={retractTarget !== null} onOpenChange={open => { if (!open) setRetractTarget(null); }}>
        <AlertDialogContent overlayClassName="workbench-overlay" className="workbench-dialog max-w-[420px]">
          <AlertDialogHeader>
            <AlertDialogTitle>停止使用这条偏好？</AlertDialogTitle>
            <AlertDialogDescription>
              WALLA 会立即停止在后续对话中使用它，并写入一条撤回记录，避免从历史回答里重新学回来。
              原始对话记录仍会保留；当前版本只提供 L1「停止使用」，不会删除原文。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="dialog-actions">
            <AlertDialogCancel asChild>
              <Button type="button" variant="secondary">取消</Button>
            </AlertDialogCancel>
            <Button type="button" variant="danger" onClick={() => {
              if (!retractTarget) return;
              run({ action: 'retract', id: retractTarget.id, expectedVersion: retractTarget.version,
                topicSummary: retractTarget.condition || retractTarget.content.slice(0, 60) });
              setRetractTarget(null);
            }}>
              停止使用
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={clearInferredOpen} onOpenChange={open => {
        // 清空是逐条异步提交，关闭弹窗不能取消已开始的批次；期间保持可见，避免误以为已中止。
        if (!clearingInferred) setClearInferredOpen(open);
      }}>
        <AlertDialogContent overlayClassName="workbench-overlay" className="workbench-dialog max-w-[420px]">
          <AlertDialogHeader>
            <AlertDialogTitle>清空所有推测偏好？</AlertDialogTitle>
            <AlertDialogDescription>
              「你明确告诉我的」偏好不受影响。清空只停止使用 WALLA 从协作中推测的条目，原始对话记录仍会保留。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="dialog-actions">
            <AlertDialogCancel asChild>
              <Button type="button" variant="secondary" disabled={clearingInferred}>取消</Button>
            </AlertDialogCancel>
            <Button type="button" variant="danger" disabled={clearingInferred} onClick={() => void clearInferred()}>
              {clearingInferred ? '正在清空…' : '清空推测'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
