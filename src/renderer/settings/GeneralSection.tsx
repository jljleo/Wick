import { useState } from 'react';
import { Folder } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Button } from '../components/ui/button.tsx';
import { SettingRow, SettingSection } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';
import { useAppStore } from '../store/app-store.ts';

export function GeneralSection() {
  const state = useAppStore(store => store.companionState);
  const [error, setError] = useState('');
  const apply = async (input: { theme?: 'dark' | 'light'; reduceMotion?: boolean }) => {
    try {
      setError('');
      await getDesktopApi().setAppPreferences(input);
    } catch (caught) {
      setError(formatUiError(caught).message);
    }
  };
  const isLight = state?.theme === 'light';

  return (
    <section className="settings-section">
      <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">通用</h1>
      {error && <Alert as="p">{error}</Alert>}

      <SettingSection title="外观">
        <div className="setting-choices grid grid-cols-2 gap-3" role="group" aria-label="主题">
          <button
            type="button"
            aria-pressed={!isLight}
            onClick={() => void apply({ theme: 'dark' })}
            className={cn(
              'flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60',
              !isLight
                ? 'border-[var(--accent-solid)]/60 bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                : 'border-[var(--border-subtle)] bg-[var(--bg-card)]/70 text-[var(--text-primary)] hover:bg-[var(--bg-hover)]',
            )}
          >
            <span aria-hidden="true" className="inline-flex h-8 w-10 shrink-0 items-end justify-end rounded-lg border border-white/15 bg-[#171719] p-1">
              <span className="h-2 w-2 rounded-full bg-[#D98416]" />
            </span>
            <span className="text-[14px]">深色石墨</span>
          </button>

          <button
            type="button"
            aria-pressed={isLight}
            onClick={() => void apply({ theme: 'light' })}
            className={cn(
              'flex items-center gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60',
              isLight
                ? 'border-[var(--accent-solid)]/60 bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium'
                : 'border-[var(--border-subtle)] bg-[var(--bg-card)]/70 text-[var(--text-primary)] hover:bg-[var(--bg-hover)]',
            )}
          >
            <span aria-hidden="true" className="inline-flex h-8 w-10 shrink-0 items-end justify-end rounded-lg border border-black/15 bg-[#FAF8F4] p-1">
              <span className="h-2 w-2 rounded-full bg-[#C87810]" />
            </span>
            <span className="text-[14px]">温润浅色</span>
          </button>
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
        aside={<span className="text-[12px] text-[var(--text-muted)] tabular-nums">WALLA v0.1.0</span>}
        className="space-y-3.5"
      >
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void getDesktopApi().revealAppDirectory({ kind: 'data' }).catch(caught => setError(formatUiError(caught).message))}
          >
            <Folder size={13} aria-hidden="true" />
            <span>打开数据目录</span>
          </Button>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void getDesktopApi().revealAppDirectory({ kind: 'logs' }).catch(caught => setError(formatUiError(caught).message))}
          >
            <Folder size={13} aria-hidden="true" />
            <span>打开日志目录</span>
          </Button>
        </div>
      </SettingSection>
    </section>
  );
}
