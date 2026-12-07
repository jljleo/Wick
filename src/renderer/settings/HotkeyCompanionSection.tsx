import { useState } from 'react';
import type { CompanionHotkey } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Button } from '../components/ui/button.tsx';
import { AppSelect } from '../components/ui/select.tsx';
import { SettingRow, SettingSection } from '../components/ui/setting-row.tsx';
import { Switch } from '../components/ui/switch.tsx';
import { useAppStore } from '../store/app-store.ts';

const HOTKEYS: { value: CompanionHotkey; label: string }[] = [
  { value: 'Alt+Space', label: '⌥ Space' },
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
    <section className="settings-section">
      <h1 className="m-0 text-[24px] font-semibold tracking-tight text-[var(--text-primary)]">灵动岛与快捷键</h1>
      {error && <Alert as="p">{error}</Alert>}
      {state?.hotkeyConflict && (
        <Alert variant="warning" className="settings-warning flex flex-wrap items-center justify-between gap-3">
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
        </Alert>
      )}

      <SettingSection title="唤出快捷键" className="space-y-3.5">
        <SettingRow label="快捷键">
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
        </SettingRow>
      </SettingSection>

      <SettingSection title="顶部灵动岛">
        <SettingRow
          as="label"
          label="专注/投屏隐身"
          description="开启后在共享屏幕或演示时完全隐藏顶部灵动岛，可随时通过托盘菜单恢复。"
        >
          <Switch
            ariaLabel="专注/投屏隐身"
            checked={state?.stealth ?? false}
            onCheckedChange={stealth => void run(() => getDesktopApi().setCompanionStealth({ stealth }))}
          />
        </SettingRow>

        <div className="settings-actions flex flex-wrap gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void run(() => getDesktopApi().setCompanionSurface({ action: 'open_drawer', tab: 'chat', focus: true }))}
          >
            唤出灵动岛
          </Button>
        </div>
      </SettingSection>
    </section>
  );
}
