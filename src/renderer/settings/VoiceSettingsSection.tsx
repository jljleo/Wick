import { useCallback, useEffect, useRef, useState } from 'react';
import type { DesktopPermissionState } from '../../desktop/desktop-contract.ts';
import type {
  VoiceEnginePreference, VoiceLanguageHint, VoiceMirrorPreference, VoiceModelId, VoiceModelRuntimeState,
  VoicePermissionState, VoiceSettings,
} from '../../voice/voice-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger,
} from '../components/ui/alert-dialog.tsx';
import { Alert } from '../components/ui/alert.tsx';
import { Badge, type BadgeVariant } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Progress } from '../components/ui/progress.tsx';
import { SegmentedControl } from '../components/ui/segmented-control.tsx';
import { AppSelect } from '../components/ui/select.tsx';
import { SettingRow, SettingSection, SettingsPageHeader } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';
import { useAppStore } from '../store/app-store.ts';

const MIRRORS: { value: VoiceMirrorPreference; label: string }[] = [
  { value: 'auto', label: '自动' },
  { value: 'global', label: '国际源' },
  { value: 'cn', label: '国内镜像' },
];

const ENGINES: { value: VoiceEnginePreference; label: string }[] = [
  { value: 'auto', label: '自动优先本地' },
  { value: 'local', label: '仅本地模型' },
  { value: 'native', label: '仅系统原生' },
];

const LANGUAGES: { value: VoiceLanguageHint; label: string }[] = [
  { value: 'auto', label: '中英自动' },
  { value: 'zh', label: '中文优先' },
  { value: 'en', label: '英文优先' },
];

const SPEEDS = ['0.8', '1', '1.2', '1.4'] as const;

const MODELS: { id: VoiceModelId; title: string; description: string; fallbackSize: string }[] = [
  {
    id: 'stt-sensevoice-int8',
    title: '本地语音识别包',
    description: 'Silero VAD + SenseVoice-small int8，含自动打包的 vad-silero，离线完成识别，无需 Apple 语音识别。',
    fallbackSize: '约 156 MB',
  },
  {
    id: 'tts-kokoro-zh-en-int8',
    title: '自然语音播报包（可选）',
    description: 'Kokoro-82M v1.1-zh int8，本地合成更自然的中英播报；未安装时回退系统原生语音。',
    fallbackSize: '约 140 MB',
  },
];

const STATUS_LABELS: Record<VoiceModelRuntimeState['status'], string> = {
  not_installed: '未安装',
  downloading: '下载中',
  verifying: '校验中',
  installed: '已安装',
  error: '下载失败',
};

function permissionBadge(state: VoicePermissionState): { variant: BadgeVariant; label: string } {
  if (state === 'granted') return { variant: 'done', label: '已授权' };
  if (state === 'denied') return { variant: 'error', label: '已拒绝' };
  if (state === 'restricted') return { variant: 'error', label: '受限制' };
  if (state === 'not-determined') return { variant: 'idle', label: '未询问' };
  return { variant: 'idle', label: '未知' };
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 MB';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

export function VoiceSettingsSection({ onOpenHotkeys }: { onOpenHotkeys?: () => void }) {
  const voice = useAppStore(state => state.voiceState);
  const refreshVoice = useAppStore(state => state.refreshVoice);
  const [error, setError] = useState('');
  const [accessibility, setAccessibility] = useState<DesktopPermissionState>('unknown');
  const accessibilitySeq = useRef(0);
  const mounted = useRef(true);
  const refreshAccessibility = useCallback(async () => {
    const seq = ++accessibilitySeq.current;
    try {
      const value = await getDesktopApi().getDesktopPermissions();
      if (mounted.current && seq === accessibilitySeq.current) {
        setAccessibility(value.accessibility);
      }
    } catch {
      // Non-macOS or shutting-down helper keeps the last known state.
    }
  }, []);
  useEffect(() => {
    mounted.current = true;
    void refreshAccessibility();
    return () => { mounted.current = false; };
  }, [refreshAccessibility]);
  const run = async (action: () => Promise<unknown>) => {
    try {
      setError('');
      await action();
    } catch (caught) {
      setError(formatUiError(caught).message);
    }
  };

  const settings = voice?.settings;
  const microphone = voice?.permissions.microphone ?? 'unknown';
  const speech = voice?.permissions.speechRecognition ?? 'unknown';
  const needsLocalBypass = microphone === 'granted' && (speech === 'denied' || speech === 'restricted');
  const localModel = voice?.models['stt-sensevoice-int8'];
  // vad-silero 是识别包的一部分，但下载进度单独回报，两者必须合并展示。
  const vadModel = voice?.models['vad-silero'];
  const localMissingVad = Boolean(localModel?.installed) && Boolean(vadModel) && !vadModel?.installed;
  const localReady = Boolean(localModel?.installed) && !localMissingVad;
  const localActive = settings?.sttEngine !== 'native' && localReady;
  const localOnlyMissing = settings?.sttEngine === 'local' && !localReady;
  const sttUnavailable = needsLocalBypass && !localActive;
  const voiceStatus = !settings
    ? '正在读取状态'
    : microphone !== 'granted'
      ? '需要麦克风授权'
      : sttUnavailable || localOnlyMissing
        ? '待配置识别引擎'
        : localActive
          ? '本地识别可用'
          : '语音输入可用';
  const voiceStatusVariant = !settings
    ? 'idle'
    : microphone === 'granted' && !sttUnavailable && !localOnlyMissing
      ? 'done'
      : 'wait';

  const saveSettings = (patch: Partial<VoiceSettings>) => {
    // 快速连续切换时以 store 最新快照为基底，避免用上一帧的旧值覆盖。
    const latest = useAppStore.getState().voiceState?.settings ?? settings;
    if (!latest) return;
    void run(() => getDesktopApi().setVoiceSettings({ ...latest, ...patch }));
  };

  const downloadModel = (modelId: VoiceModelId) => void run(() => getDesktopApi().downloadVoiceModel({ modelId }));
  const cancelDownload = (modelId: VoiceModelId) =>
    void run(() => getDesktopApi().cancelVoiceModelDownload({ modelId }));
  const deleteModel = (modelId: VoiceModelId) => void run(() => getDesktopApi().deleteVoiceModel({ modelId }));

  return (
    <section className="settings-section">
      <SettingsPageHeader
        title="语音交互"
        description="选择识别与播报策略，管理本地语音模型和系统权限。下载本地模型后，识别可以完全留在这台设备上。"
        aside={<Badge variant={voiceStatusVariant}>{voiceStatus}</Badge>}
      />
      {error && <Alert as="p">{error}</Alert>}

      <SettingSection title="离线语音模型">
        <div className="divide-y divide-[var(--border-subtle)]">
          {MODELS.map(model => {
            const runtime = voice?.models[model.id];
            const status = runtime?.status ?? 'not_installed';
            // vad 仅在自身下载时参与合并；已安装的 vad=100% 不能覆盖识别包进度。
            const vadProgress = model.id === 'stt-sensevoice-int8' && vadModel?.status === 'downloading' ? vadModel.progress : 0;
            const percent = Math.round(Math.min(1, Math.max(0, Math.max(runtime?.progress ?? 0, vadProgress))) * 100);
            const total = runtime?.bytesTotal || runtime?.sizeBytes || 0;
            return (
              <div key={model.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[14px] font-medium text-[var(--text-primary)]">{model.title}</span>
                      <Badge variant={status === 'installed' ? 'done' : status === 'error' ? 'error' : 'idle'}>
                        {STATUS_LABELS[status]}
                      </Badge>
                      <span className="text-[12px] text-[var(--text-muted)]">
                        {runtime?.sizeBytes ? formatBytes(runtime.sizeBytes) : model.fallbackSize}
                      </span>
                    </div>
                    <p className="m-0 max-w-[560px] text-[12px] text-[var(--text-secondary)]">{model.description}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    {status === 'not_installed' && (
                      <Button type="button" variant="secondary" size="xs" disabled={!settings} onClick={() => downloadModel(model.id)}>
                        下载模型
                      </Button>
                    )}
                    {(status === 'downloading' || status === 'verifying') && (
                      <Button type="button" variant="secondary" size="xs" onClick={() => cancelDownload(model.id)}>
                        取消下载
                      </Button>
                    )}
                    {status === 'error' && (
                      <Button type="button" variant="secondary" size="xs" onClick={() => downloadModel(model.id)}>
                        重试下载
                      </Button>
                    )}
                    {status === 'installed' && (
                      <AlertDialog>
                        <AlertDialogTrigger asChild>
                          <Button type="button" variant="ghost" size="xs">
                            删除模型
                          </Button>
                        </AlertDialogTrigger>
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>删除{model.title}？</AlertDialogTitle>
                            <AlertDialogDescription>
                              删除后需要重新下载才能继续离线使用，已保存的语音设置不会受影响。
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel asChild>
                              <Button type="button" variant="secondary" size="sm">
                                取消
                              </Button>
                            </AlertDialogCancel>
                            <AlertDialogAction asChild>
                              <Button type="button" variant="danger" size="sm" onClick={() => deleteModel(model.id)}>
                                删除
                              </Button>
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    )}
                  </div>
                </div>
                {status === 'downloading' ? (
                  <div className="space-y-1">
                    <Progress value={percent} max={100} ariaLabel={`${model.title}下载进度`} />
                    <p className="m-0 text-[12px] text-[var(--text-secondary)]">
                      {`${percent}% · ${formatBytes(runtime?.bytesDownloaded ?? 0)} / ${total ? formatBytes(total) : model.fallbackSize}`}
                    </p>
                  </div>
                ) : null}
                {status === 'error' && runtime?.error ? <Alert as="p">{runtime.error}</Alert> : null}
              </div>
            );
          })}
        </div>
        <SettingRow label="下载源" description="国内镜像可显著提升下载速度；自动模式会按网络情况选择。">
          <AppSelect
            label="下载源"
            value={settings?.downloadMirror ?? 'auto'}
            options={MIRRORS}
            onChange={value => {
              const downloadMirror = MIRRORS.find(item => item.value === value)?.value;
              if (downloadMirror) saveSettings({ downloadMirror });
            }}
            className="min-w-[160px]"
          />
        </SettingRow>
      </SettingSection>

      <SettingSection title="识别与播报行为">
        <SettingRow label="识别引擎策略" description="自动模式优先使用本地模型，失败时回退系统原生识别。">
          <AppSelect
            label="识别引擎策略"
            value={settings?.sttEngine ?? 'auto'}
            options={ENGINES}
            onChange={value => {
              const sttEngine = ENGINES.find(item => item.value === value)?.value;
              if (sttEngine) saveSettings({ sttEngine });
            }}
            className="min-w-[160px]"
          />
        </SettingRow>
        <SettingRow label="语言提示" description="告诉识别引擎优先听取哪种语言，混合说话仍可自动切换。">
          <AppSelect
            label="语言提示"
            value={settings?.languageHint ?? 'auto'}
            options={LANGUAGES}
            onChange={value => {
              const languageHint = LANGUAGES.find(item => item.value === value)?.value;
              if (languageHint) saveSettings({ languageHint });
            }}
            className="min-w-[160px]"
          />
        </SettingRow>
        <SettingRow label="听写文字" description="智能整理会去掉口头禅和重复，保留明确纠正后的说法，并补齐标点。">
          <AppSelect
            label="听写文字"
            value={settings?.dictationMode ?? 'smart'}
            options={[{ value: 'smart', label: '智能整理' }, { value: 'raw', label: '原始转写' }]}
            onChange={value => {
              if (value === 'smart' || value === 'raw') saveSettings({ dictationMode: value });
            }}
            className="min-w-[160px]"
          />
        </SettingRow>
        <SettingRow
          as="label"
          label="识别后直接发送"
          description="仅对语音对话生效，听写不会发送。"
        >
          <Switch
            ariaLabel="识别后直接发送"
            checked={settings?.autoSendAfterTranscription ?? true}
            onCheckedChange={autoSendAfterTranscription => saveSettings({ autoSendAfterTranscription })}
          />
        </SettingRow>
        <SettingRow
          as="label"
          label="语音提问后播报回答"
          description="仅对语音提问生效，手动输入的提示词始终保持静默。"
        >
          <Switch
            ariaLabel="语音提问后播报回答"
            checked={settings?.ttsEnabled ?? true}
            onCheckedChange={ttsEnabled => saveSettings({ ttsEnabled })}
          />
        </SettingRow>
        <SettingRow label="播报引擎策略" description="自动模式优先使用本地模型，失败时回退系统原生语音。">
          <AppSelect
            label="播报引擎策略"
            value={settings?.ttsEngine ?? 'auto'}
            options={ENGINES}
            onChange={value => {
              const ttsEngine = ENGINES.find(item => item.value === value)?.value;
              if (ttsEngine) saveSettings({ ttsEngine });
            }}
            className="min-w-[160px]"
          />
        </SettingRow>
        <SettingRow label="播报语速">
          <SegmentedControl
            label="播报语速"
            value={String(settings?.ttsSpeed ?? 1)}
            options={SPEEDS.map(speed => ({ value: speed, label: `${Number(speed).toFixed(1)}x` }))}
            onChange={value => saveSettings({ ttsSpeed: Number(value) })}
            className="w-[240px]"
          />
        </SettingRow>
        <div className="settings-actions flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => onOpenHotkeys?.()}>
            配置语音快捷键
          </Button>
        </div>
      </SettingSection>

      <SettingSection
        title="权限状态"
        aside={
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={() => void run(async () => { await Promise.all([refreshVoice(), refreshAccessibility()]); })}
          >
            刷新状态
          </Button>
        }
      >
        <SettingRow label="麦克风" description="按住语音快捷键说话时需要此权限。">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={permissionBadge(microphone).variant}>{permissionBadge(microphone).label}</Badge>
            {microphone !== 'granted' && (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => void run(() => getDesktopApi().requestVoicePermission())}
              >
                请求麦克风授权
              </Button>
            )}
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => void run(() => getDesktopApi().openVoicePermissionSettings({ kind: 'microphone' }))}
            >
              前往麦克风设置
            </Button>
          </div>
        </SettingRow>
        <SettingRow label="辅助功能" description="仅单修饰键语音快捷键或桌面操控需要此权限。">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={permissionBadge(accessibility).variant}>{permissionBadge(accessibility).label}</Badge>
            {settings?.voiceHotkey
              && ((settings.dictationHotkey && settings.dictationHotkey !== 'disabled')
                || ['RightOption', 'LeftOption', 'Fn'].includes(settings.voiceHotkey)
                || (settings.voiceHotkey === 'Custom' && Boolean(settings.recordedVoiceHotkey?.modifier)))
              && accessibility !== 'granted' && accessibility !== 'unknown' && (
                <Button
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => void run(() => getDesktopApi().openAccessibilitySettings())}
                >
                  开启辅助功能
                </Button>
              )}
          </div>
        </SettingRow>
        <SettingRow
          label="语音识别（Apple）"
          description="仅系统原生识别回退需要；安装本地离线模型后完全不需要此授权。"
        >
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={permissionBadge(speech).variant}>{permissionBadge(speech).label}</Badge>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => void run(() => getDesktopApi().openVoicePermissionSettings({ kind: 'speechRecognition' }))}
            >
              前往语音识别设置
            </Button>
          </div>
        </SettingRow>
        {needsLocalBypass && (
          <Alert variant="warning" className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <p className="m-0 font-medium">Apple 语音识别未授权，但本地离线模型可完全绕过它。</p>
              <p className="m-0 text-[12px] text-[var(--text-secondary)]">
                下载 SenseVoice-small int8 本地模型后，识别全部在本机完成，不再需要系统语音识别权限。
              </p>
            </div>
            {localModel?.installed && !localMissingVad ? (
              <Badge variant="done">本地模型已安装</Badge>
            ) : localMissingVad ? (
              <Button type="button" variant="secondary" size="xs" disabled={!settings} onClick={() => downloadModel('stt-sensevoice-int8')}>
                补齐 VAD 组件
              </Button>
            ) : (
              <Button
                type="button"
                variant="secondary"
                size="xs"
                onClick={() => downloadModel('stt-sensevoice-int8')}
                disabled={!settings || localModel?.status === 'downloading' || localModel?.status === 'verifying'}
              >
                下载本地模型
              </Button>
            )}
          </Alert>
        )}
      </SettingSection>
    </section>
  );
}
