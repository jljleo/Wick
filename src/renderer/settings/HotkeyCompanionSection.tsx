import { useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { CompanionHotkey } from '../../electron/contract.ts';
import type { VoiceHotkey } from '../../voice/voice-contract.ts';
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

const VOICE_HOTKEYS: { value: VoiceHotkey; label: string }[] = [
  { value: 'RightOption', label: '右 ⌥（推荐，长按/短按）' },
  { value: 'LeftOption', label: '左 ⌥' },
  { value: 'Fn', label: 'Fn' },
  { value: 'Alt+Shift+V', label: '⌥ ⇧ V' },
  { value: 'CommandOrControl+Shift+V', label: '⌘ ⇧ V' },
  { value: 'disabled', label: '关闭' },
  { value: 'Custom', label: '自定义按键' },
];

function recordedAccelerator(event: ReactKeyboardEvent): { accelerator: string; label: string; preset?: VoiceHotkey; keyCode?: number; modifier?: 'option' | 'control' | 'shift' | 'command' | 'function' } | null {
  const code = event.code;
  if (!code) return null;
  const side = event.location === 1 ? '左' : event.location === 2 ? '右' : '';
  if (code === 'Fn') return { accelerator: 'Function', label: event.key || 'Fn', keyCode: 63, modifier: 'function' };
  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) return { accelerator: code.replace(/^Key/, ''), label: event.key || code };
  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.altKey && /^Alt/.test(code)) {
    return { accelerator: side === '右' ? 'RightOption' : 'LeftOption', label: `${side || '左'} ⌥`, preset: side === '右' ? 'RightOption' : 'LeftOption' };
  }
  const modifierOnly = /^(Alt|Control|Shift|Meta|Fn)/.test(code) && [event.altKey, event.ctrlKey, event.shiftKey, event.metaKey].filter(Boolean).length <= 1;
  if (modifierOnly) {
    const modifier = code.startsWith('Alt') ? 'option' : code.startsWith('Control') ? 'control' : code.startsWith('Shift') ? 'shift' : code.startsWith('Meta') ? 'command' : 'function';
    const keyCodes: Record<string, number> = {
      AltLeft: 58, AltRight: 61, ControlLeft: 59, ControlRight: 62,
      ShiftLeft: 56, ShiftRight: 60, MetaLeft: 55, MetaRight: 54, Fn: 63,
    };
    return { accelerator: modifier.charAt(0).toUpperCase() + modifier.slice(1), label: event.key || code, keyCode: keyCodes[code], modifier };
  }
  const modifiers = [event.metaKey ? 'CommandOrControl' : '', event.ctrlKey ? 'Control' : '', event.altKey ? 'Alt' : '', event.shiftKey ? 'Shift' : ''].filter(Boolean);
  const key = code.replace(/^Key/, '').replace(/^Digit/, '');
  if (/^(Alt|Meta|Control|Shift)/.test(key)) return null;
  return { accelerator: [...modifiers, key].join('+'), label: `${modifiers.join(' ')} ${event.key || key}`.trim() };
}

export function HotkeyCompanionSection({ onOpenVoiceSettings }: { onOpenVoiceSettings?: () => void }) {
  const state = useAppStore(store => store.companionState);
  const voiceState = useAppStore(store => store.voiceState);
  const [error, setError] = useState('');
  const [recording, setRecording] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  // 快捷键写入会重注册全局热键：串行执行，避免快速连续修改互相覆盖。
  const run = (action: () => Promise<unknown>) => {
    queue.current = queue.current.then(async () => {
      try {
        setError('');
        await action();
      } catch (caught) {
        setError(formatUiError(caught).message);
      }
    });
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
        <SettingRow label="文字指令快捷键" description="用于唤出灵动岛并直接输入文字指令，默认 ⌥ Space。">
          <AppSelect
            label="文字指令快捷键"
            value={state?.hotkey ?? 'Alt+Space'}
            disabled={!state}
            onChange={value => {
              const hotkey = HOTKEYS.find(item => item.value === value)?.value;
              if (hotkey) void run(() => getDesktopApi().setCompanionHotkey({ hotkey }));
            }}
            options={HOTKEYS}
            className="w-[220px] shrink-0"
          />
        </SettingRow>

        <SettingRow label="语音快捷键" description="长按对讲、短按免手按；右 Option 靠近方向键，不与其他快捷键冲突。">
          <AppSelect
            label="语音快捷键"
            value={voiceState?.settings.voiceHotkey ?? 'RightOption'}
            disabled={!voiceState}
            onChange={value => {
              const voiceHotkey = VOICE_HOTKEYS.find(item => item.value === value)?.value;
              const settings = voiceState?.settings;
              if (voiceHotkey && settings) {
                void run(() => getDesktopApi().setVoiceSettings({ ...settings, voiceHotkey, recordedVoiceHotkey: voiceHotkey === 'Custom' ? settings.recordedVoiceHotkey : undefined }));
              }
            }}
            options={VOICE_HOTKEYS}
            className="w-[220px] shrink-0"
          />
          {voiceState?.settings.voiceHotkey === 'Custom' && (
            <Button type="button" variant="secondary" size="sm" onClick={() => setRecording(true)} onKeyDown={event => {
              if (!recording) return;
              event.preventDefault();
              const captured = recordedAccelerator(event);
              if (!captured || !voiceState) return;
              setRecording(false);
              const settings = voiceState.settings;
              void run(() => getDesktopApi().setVoiceSettings({ ...settings, voiceHotkey: captured.preset ?? 'Custom', recordedVoiceHotkey: captured.preset ? undefined : { accelerator: captured.accelerator, label: captured.label, keyCode: captured.keyCode, modifier: captured.modifier } }));
            }}>
            {recording ? '请按下要使用的按键' : (voiceState.settings.recordedVoiceHotkey?.label ?? '录入实际按键')}
          </Button>
          )}
        </SettingRow>

        <div className="settings-actions flex flex-wrap gap-2">
          <Button type="button" variant="secondary" size="sm" onClick={() => onOpenVoiceSettings?.()}>
            前往语音交互设置
          </Button>
        </div>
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
            disabled={!state}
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
