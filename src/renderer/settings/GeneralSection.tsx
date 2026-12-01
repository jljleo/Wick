import { useState } from 'react';
import { Folder } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { Button } from '../components/ui/button.tsx';
import { ToggleSwitch } from '../components/ToggleSwitch.tsx';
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
    <section className="settings-section space-y-8">
      <h1 className="m-0 text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">通用</h1>
      {error && (
        <p role="alert" className="m-0 rounded-lg bg-[rgba(240,110,123,0.1)] px-4 py-2.5 text-[12.5px] text-[var(--status-red)]">
          {error}
        </p>
      )}

      <section className="space-y-4">
        <h2 className="m-0 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">外观</h2>
        <div className="setting-choices grid grid-cols-2 gap-3" role="group" aria-label="主题">
          <button
            type="button"
            aria-pressed={!isLight}
            onClick={() => void apply({ theme: 'dark' })}
            className={cn(
              'flex items-center gap-3 rounded-xl px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60',
              !isLight
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium ring-1 ring-[var(--accent-solid)]/60'
                : 'bg-[var(--bg-elevated)]/55 text-[var(--text-primary)] hover:bg-[var(--bg-hover)]',
            )}
          >
            <span aria-hidden="true" className="inline-flex h-8 w-10 shrink-0 items-end justify-end rounded-md border border-white/15 bg-[#171719] p-1">
              <span className="h-2 w-2 rounded-full bg-[#D98416]" />
            </span>
            <span className="text-[13px]">深色石墨</span>
          </button>

          <button
            type="button"
            aria-pressed={isLight}
            onClick={() => void apply({ theme: 'light' })}
            className={cn(
              'flex items-center gap-3 rounded-xl px-3.5 py-3 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60',
              isLight
                ? 'bg-[var(--accent-soft)] text-[var(--accent-text)] font-medium ring-1 ring-[var(--accent-solid)]/60'
                : 'bg-[var(--bg-elevated)]/55 text-[var(--text-primary)] hover:bg-[var(--bg-hover)]',
            )}
          >
            <span aria-hidden="true" className="inline-flex h-8 w-10 shrink-0 items-end justify-end rounded-md border border-black/15 bg-[#FAF8F4] p-1">
              <span className="h-2 w-2 rounded-full bg-[#C87810]" />
            </span>
            <span className="text-[13px]">温润浅色</span>
          </button>
        </div>

        <label className="setting-row -mx-2 flex items-center justify-between gap-4 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--bg-hover)]/45">
          <span className="text-[13.5px] font-medium text-[var(--text-primary)]">减弱动态效果</span>
          <ToggleSwitch
            ariaLabel="减弱动态效果"
            checked={state?.reduceMotion ?? false}
            onCheckedChange={reduceMotion => void apply({ reduceMotion })}
          />
        </label>
      </section>

      <section className="space-y-3.5">
        <div className="flex items-baseline justify-between gap-3">
          <h2 className="m-0 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">应用与诊断目录</h2>
          <span className="text-[12px] text-[var(--text-muted)] tabular-nums">WALLA v0.1.0</span>
        </div>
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
      </section>
    </section>
  );
}
