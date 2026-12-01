import { useState } from 'react';
import type { CompanionHotkey } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { Button } from '../components/ui/button.tsx';
import { AppSelect } from '../components/ui/select.tsx';
import { ToggleSwitch } from '../components/ToggleSwitch.tsx';
import { useAppStore } from '../store/app-store.ts';

const HOTKEYS: { value: CompanionHotkey; label: string }[] = [
  { value: 'Alt+Space', label: '⌥ Space (Alt+Space)' },
  { value: 'CommandOrControl+Shift+Space', label: '⌘ ⇧ Space' },
  { value: 'CommandOrControl+Shift+K', label: '⌘ ⇧ K' },
  { value: 'Alt+Shift+Space', label: '⌥ ⇧ Space' },
  { value: 'disabled', label: '关闭' },
];

export function HotkeyCompanionSection() {
  const state = useAppStore(store => store.companionState);
  const [error, setError] = useState('');
  const run = async (action: () => Promise<unknown>) => {
    try {
      setError('');
      await action();
    } catch (caught) {
      setError(formatUiError(caught).message);
    }
  };

  return (
    <section className="settings-section space-y-8">
      <h1 className="m-0 text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">快捷键与伴侣</h1>
      {error && (
        <p role="alert" className="m-0 rounded-lg bg-[rgba(240,110,123,0.1)] px-4 py-2.5 text-[12.5px] text-[var(--status-red)]">
          {error}
        </p>
      )}
      {state?.hotkeyConflict && (
        <div role="alert" className="settings-warning flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--accent-soft)] px-4 py-2.5 text-[12.5px] text-[var(--status-amber)]">
          <div className="space-y-0.5">
            <p className="m-0 font-medium">{`快捷键已被占用（${state.hotkey}），请选择其他快捷键。`}</p>
            <p className="m-0 text-[12px] text-[var(--text-secondary)]">请检查 macOS 的 Spotlight 或输入法快捷键是否占用该组合键。</p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="xs"
            onClick={() => {
              const alternatives = HOTKEYS.filter(item => item.value !== 'disabled' && item.value !== state.hotkey);
              const fallback = alternatives[0]?.value ?? 'Alt+Shift+Space';
              void run(() => getDesktopApi().setCompanionHotkey({ hotkey: fallback }));
            }}
          >
            切换为备选快捷键
          </Button>
        </div>
      )}

      <section className="space-y-3.5">
        <h2 className="m-0 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">唤出快捷键</h2>
        <div className="setting-row -mx-2 flex items-center justify-between gap-4 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--bg-hover)]/45">
          <span className="text-[13.5px] font-medium text-[var(--text-primary)]">快捷键</span>
          <AppSelect
            label="快捷键"
            value={state?.hotkey ?? 'Alt+Space'}
            onChange={value => {
              const hotkey = HOTKEYS.find(item => item.value === value)?.value;
              if (hotkey) void run(() => getDesktopApi().setCompanionHotkey({ hotkey }));
            }}
            options={HOTKEYS}
            className="min-w-[200px]"
          />
        </div>
      </section>

      <section className="space-y-4">
        <h2 className="m-0 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">桌面伴侣</h2>
        <label className="setting-row -mx-2 flex items-center justify-between gap-4 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--bg-hover)]/45">
          <span className="text-[13.5px] font-medium text-[var(--text-primary)]">在桌面显示 WALLA 小方盒</span>
          <ToggleSwitch
            ariaLabel="在桌面显示 WALLA 小方盒"
            checked={state?.visible ?? false}
            onCheckedChange={visible => void run(() => getDesktopApi().setCompanionVisible({ visible }))}
          />
        </label>

        <div className="settings-actions flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => void run(() => getDesktopApi().setCompanionMode({ mode: 'command', focus: true }))}>
            唤出投喂口
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => void run(() => getDesktopApi().resetCompanionPosition())}>
            重置小方盒位置
          </Button>
        </div>
      </section>
    </section>
  );
}
