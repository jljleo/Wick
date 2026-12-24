import { useState } from 'react';
import { Folder } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { SettingRow, SettingSection, SettingsPageHeader } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';
import { useAppStore } from '../store/app-store.ts';

export function GeneralSection() {
  const state = useAppStore(store => store.companionState);
  const [error, setError] = useState('');
  const apply = async (input: { theme?: 'dark' | 'light' | 'system'; reduceMotion?: boolean }) => {
    try {
      setError('');
      await getDesktopApi().setAppPreferences(input);
    } catch (caught) {
      setError(formatUiError(caught).message);
    }
  };
  const selected = state?.followSystem ? 'system' : state?.theme ?? 'system';

  return (
    <section className="settings-section">
      <SettingsPageHeader
        title="通用"
        description="选择工作台、卡片和资料窗口的外观。灵动岛始终保持深色。"
        aside={<Badge variant="accent">{state?.theme === 'light' ? '浅色' : '深色'}</Badge>}
      />
      {error && <Alert as="p">{error}</Alert>}

      <SettingSection title="外观">
        <div className="setting-choices grid grid-cols-3 gap-3" role="group" aria-label="主题">
          {([['system', '跟随系统'], ['light', '浅色'], ['dark', '深色']] as const).map(([theme, name]) => (
            <button
              key={theme}
              type="button"
              aria-pressed={selected === theme}
              onClick={() => void apply({ theme })}
              className={cn(
                'flex items-center gap-2 rounded-xl border px-3 py-3 text-left text-[14px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60',
                selected === theme
                  ? 'border-[var(--accent-solid)]/60 bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                  : 'border-[var(--border-subtle)] bg-[var(--bg-card)]/70 text-[var(--text-primary)] hover:bg-[var(--bg-hover)]',
              )}
            >
              <span aria-hidden="true" className="theme-swatch" data-swatch={theme}><i /></span>
              {name}
            </button>
          ))}
        </div>

        <SettingRow as="label" label="减弱动态效果">
          <Switch
            ariaLabel="减弱动态效果"
            checked={state?.reduceMotion ?? false}
            onCheckedChange={reduceMotion => void apply({ reduceMotion })}
          />
        </SettingRow>
      </SettingSection>

      <SettingSection
        title="应用与诊断目录"
        className="space-y-3.5"
      >
        <p className="m-0 text-[12px] leading-relaxed text-[var(--text-secondary)]">
          数据目录包含任务、模型配置与历史用量。日志目录只用于排查问题，分享日志前请先检查其中是否包含敏感信息。
        </p>
        <div className="divide-y divide-[var(--border-subtle)]">
          <SettingRow label="数据目录" description="任务、模型、认证与用户配置的本机存储位置。">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void getDesktopApi().revealAppDirectory({ kind: 'data' }).catch(caught => setError(formatUiError(caught).message))}
            >
              <Folder size={13} aria-hidden="true" />
              <span>打开数据目录</span>
            </Button>
          </SettingRow>
          <SettingRow label="日志目录" description="运行日志与诊断信息，遇到故障时可以从这里导出。">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void getDesktopApi().revealAppDirectory({ kind: 'logs' }).catch(caught => setError(formatUiError(caught).message))}
            >
              <Folder size={13} aria-hidden="true" />
              <span>打开日志目录</span>
            </Button>
          </SettingRow>
        </div>
      </SettingSection>
    </section>
  );
}
