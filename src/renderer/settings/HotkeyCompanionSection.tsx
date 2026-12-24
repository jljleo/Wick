import { useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { CompanionHotkey } from '../../electron/contract.ts';
import type { DictationHotkey, VoiceHotkey, VoiceSettings } from '../../voice/voice-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { Alert } from '../components/ui/alert.tsx';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { AppSelect } from '../components/ui/select.tsx';
import { SettingRow, SettingSection, SettingsPageHeader } from '../components/ui/setting-row.tsx';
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
  { value: 'RightOption', label: '右 ⌥（推荐，按住说话）' },
  { value: 'LeftOption', label: '左 ⌥' },
  { value: 'Fn', label: 'Fn' },
  { value: 'Alt+Shift+V', label: '⌥ ⇧ V' },
  { value: 'CommandOrControl+Shift+V', label: '⌘ ⇧ V' },
  { value: 'disabled', label: '关闭' },
  { value: 'Custom', label: '自定义按键' },
];

const DICTATION_KEYS: { value: DictationHotkey; label: string }[] = [
  { value: 'RightOption', label: '右 ⌥' },
  { value: 'LeftOption', label: '左 ⌥' },
  { value: 'Fn', label: 'Fn' },
  { value: 'disabled', label: '关闭' },
];

type CapturedHotkey = {
  accelerator: string;
  label: string;
  preset?: VoiceHotkey;
  keyCode?: number;
  modifier?: 'option' | 'control' | 'shift' | 'command' | 'function';
};

const MODIFIER_KEY_CODES: Record<string, { keyCode: number; modifier: NonNullable<CapturedHotkey['modifier']>; sideLabel: string }> = {
  AltLeft: { keyCode: 58, modifier: 'option', sideLabel: '左 ⌥' },
  AltRight: { keyCode: 61, modifier: 'option', sideLabel: '右 ⌥' },
  ControlLeft: { keyCode: 59, modifier: 'control', sideLabel: '左 ⌃' },
  ControlRight: { keyCode: 62, modifier: 'control', sideLabel: '右 ⌃' },
  ShiftLeft: { keyCode: 56, modifier: 'shift', sideLabel: '左 ⇧' },
  ShiftRight: { keyCode: 60, modifier: 'shift', sideLabel: '右 ⇧' },
  MetaLeft: { keyCode: 55, modifier: 'command', sideLabel: '左 ⌘' },
  MetaRight: { keyCode: 54, modifier: 'command', sideLabel: '右 ⌘' },
  Fn: { keyCode: 63, modifier: 'function', sideLabel: 'Fn' },
};

const ELECTRON_CODE_MAP: Record<string, string> = {
  Space: 'Space',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Insert: 'Insert',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
};

function toElectronKey(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1\d|2[0-4])$/.test(code)) return code;
  return ELECTRON_CODE_MAP[code] ?? null;
}

function captureSingleModifier(code: string): (CapturedHotkey & { code: string }) | null {
  const info = MODIFIER_KEY_CODES[code];
  if (!info) return null;
  if (code === 'AltLeft') return { code, accelerator: 'LeftOption', label: info.sideLabel, preset: 'LeftOption' };
  if (code === 'AltRight') return { code, accelerator: 'RightOption', label: info.sideLabel, preset: 'RightOption' };
  const accelerator = info.modifier === 'function'
    ? 'Function'
    : info.modifier.charAt(0).toUpperCase() + info.modifier.slice(1);
  return { code, accelerator, label: info.sideLabel, keyCode: info.keyCode, modifier: info.modifier };
}

function captureComboHotkey(event: ReactKeyboardEvent): CapturedHotkey | null {
  const code = event.code;
  if (!code || code in MODIFIER_KEY_CODES) return null;
  const key = toElectronKey(code);
  if (!key) return null;
  const modifiers = [
    event.metaKey ? 'CommandOrControl' : '',
    event.ctrlKey ? 'Control' : '',
    event.altKey ? 'Alt' : '',
    event.shiftKey ? 'Shift' : '',
  ].filter(Boolean);
  const isFunctionKey = /^F([1-9]|1\d|2[0-4])$/.test(key);
  // 禁止裸绑普通字符或导航键为全局快捷键，避免劫持系统正常输入。
  if (!modifiers.length && !isFunctionKey) return null;
  const modifierSymbols = [
    event.metaKey ? '⌘' : '',
    event.ctrlKey ? '⌃' : '',
    event.altKey ? '⌥' : '',
    event.shiftKey ? '⇧' : '',
  ].filter(Boolean);
  return {
    accelerator: [...modifiers, key].join('+'),
    label: [...modifierSymbols, key].join(' '),
  };
}

export function HotkeyCompanionSection({ onOpenVoiceSettings }: { onOpenVoiceSettings?: () => void }) {
  const state = useAppStore(store => store.companionState);
  const voiceState = useAppStore(store => store.voiceState);
  const [error, setError] = useState('');
  const [recording, setRecording] = useState(false);
  const pendingModifierRef = useRef<(CapturedHotkey & { code: string }) | null>(null);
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
  const saveHotkey = (patch: Partial<VoiceSettings>) => run(async () => {
    const latest = useAppStore.getState().voiceState?.settings;
    if (!latest) return;
    await getDesktopApi().setVoiceSettings({ ...latest, ...patch });
  });
  const commitCaptured = (captured: CapturedHotkey) => {
    if (!voiceState) return;
    pendingModifierRef.current = null;
    setRecording(false);
    saveHotkey({
      voiceHotkey: captured.preset ?? 'Custom',
      recordedVoiceHotkey: captured.preset
        ? undefined
        : { accelerator: captured.accelerator, label: captured.label, keyCode: captured.keyCode, modifier: captured.modifier },
    });
  };

  return (
    <section className="settings-section">
      <SettingsPageHeader
        title="灵动岛与快捷键"
        description="设置唤出 Wick 的文字与语音快捷键，并控制顶部灵动岛在演示和专注时的可见性。"
        aside={<Badge variant={!state ? 'idle' : state.stealth ? 'idle' : 'done'}>{!state ? '正在读取状态' : state.stealth ? '灵动岛已隐藏' : '灵动岛可见'}</Badge>}
      />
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

        <SettingRow label="语音快捷键" description="按住单键向 Wick 提问，松开结束。">
          <AppSelect
            label="语音快捷键"
            value={voiceState?.settings.voiceHotkey ?? 'RightOption'}
            disabled={!voiceState}
            onChange={value => {
              const voiceHotkey = VOICE_HOTKEYS.find(item => item.value === value)?.value;
              const settings = voiceState?.settings;
              if (voiceHotkey && settings) {
                saveHotkey({ voiceHotkey, recordedVoiceHotkey: voiceHotkey === 'Custom' ? settings.recordedVoiceHotkey : undefined });
              }
            }}
            options={VOICE_HOTKEYS}
            className="w-[220px] shrink-0"
          />
          {voiceState?.settings.voiceHotkey === 'Custom' && (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => {
                pendingModifierRef.current = null;
                setRecording(true);
              }}
              onBlur={() => {
                pendingModifierRef.current = null;
                setRecording(false);
              }}
              onKeyDown={event => {
                if (!recording) return;
                event.preventDefault();
                if (event.key === 'Escape' || event.code === 'Escape') {
                  pendingModifierRef.current = null;
                  setRecording(false);
                  return;
                }
                if (event.code in MODIFIER_KEY_CODES) {
                  const heldCount = [event.altKey, event.ctrlKey, event.shiftKey, event.metaKey].filter(Boolean).length;
                  // 仅单个修饰键按下时暂存，等松手若无其他键才记为单修饰键；组合键由非修饰键 keydown 提交。
                  pendingModifierRef.current = heldCount <= 1 ? captureSingleModifier(event.code) : null;
                  return;
                }
                pendingModifierRef.current = null;
                const captured = captureComboHotkey(event);
                if (captured) commitCaptured(captured);
              }}
              onKeyUp={event => {
                if (!recording) return;
                const pending = pendingModifierRef.current;
                if (pending && event.code === pending.code) {
                  event.preventDefault();
                  commitCaptured(pending);
                }
              }}
            >
              {recording ? '请按下要使用的按键' : (voiceState.settings.recordedVoiceHotkey?.label ?? '录入实际按键')}
            </Button>
          )}
        </SettingRow>

        <SettingRow label="听写快捷键" description="按住口述，松开填入原编辑框，不发送。需要辅助功能权限和桌面操控开关。">
          <AppSelect
            label="听写快捷键"
            value={voiceState?.settings.dictationHotkey ?? 'disabled'}
            disabled={!voiceState}
            options={DICTATION_KEYS}
            onChange={value => {
              const dictationHotkey = DICTATION_KEYS.find(item => item.value === value)?.value;
              if (dictationHotkey) saveHotkey({ dictationHotkey });
            }}
            className="w-[220px] shrink-0"
          />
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
