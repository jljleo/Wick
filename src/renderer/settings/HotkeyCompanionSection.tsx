import { useState } from 'react';
import * as Select from '@radix-ui/react-select';
import { ToggleSwitch } from '../components/ToggleSwitch.tsx';
import type { CompanionHotkey } from '../../electron/contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore } from '../store/app-store.ts';

const HOTKEYS: { value: CompanionHotkey; label: string }[] = [{ value: 'Alt+Space', label: '⌥ Space (Alt+Space)' }, { value: 'CommandOrControl+Shift+Space', label: '⌘ ⇧ Space' }, { value: 'CommandOrControl+Shift+K', label: '⌘ ⇧ K' }, { value: 'Alt+Shift+Space', label: '⌥ ⇧ Space' }, { value: 'disabled', label: '关闭' }];
export function HotkeyCompanionSection() {
  const state = useAppStore(store => store.companionState);
  const [error, setError] = useState('');
  const run = async (action: () => Promise<unknown>) => { try { setError(''); await action(); } catch (caught) { setError(formatUiError(caught).message); } };
  return <section className="settings-section"><h1>快捷键与伴侣</h1>{error && <p role="alert">{error}</p>}
    {state?.hotkeyConflict && <p role="alert" className="settings-warning">快捷键已被占用，请选择其他快捷键。</p>}
    <div className="settings-card"><h2>唤出快捷键</h2><div className="setting-row"><span>快捷键</span><Select.Root value={state?.hotkey ?? 'Alt+Space'} onValueChange={value => { const hotkey = HOTKEYS.find(item => item.value === value)?.value; if (hotkey) void run(() => getDesktopApi().setCompanionHotkey({ hotkey })); }}><Select.Trigger className="settings-select" aria-label="快捷键"><Select.Value /></Select.Trigger><Select.Portal><Select.Content className="settings-select-menu" position="popper"><Select.Viewport>{HOTKEYS.map(item => <Select.Item key={item.value} value={item.value}><Select.ItemText>{item.label}</Select.ItemText></Select.Item>)}</Select.Viewport></Select.Content></Select.Portal></Select.Root></div></div>
    <div className="settings-card"><h2>桌面伴侣</h2><label className="setting-row"><span>在桌面显示 WALLA 小方盒</span><ToggleSwitch ariaLabel="在桌面显示 WALLA 小方盒" checked={state?.visible ?? false} onCheckedChange={visible => void run(() => getDesktopApi().setCompanionVisible({ visible }))} /></label>
      <div className="settings-actions"><button type="button" onClick={() => void run(() => getDesktopApi().setCompanionMode({ mode: 'command', focus: true }))}>唤出投喂口</button><button type="button" onClick={() => void run(() => getDesktopApi().resetCompanionPosition())}>重置小方盒位置</button></div>
    </div>
  </section>;
}
