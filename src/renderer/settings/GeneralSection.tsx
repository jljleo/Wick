import { useState } from 'react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore } from '../store/app-store.ts';
import { ToggleSwitch } from '../components/ToggleSwitch.tsx';

export function GeneralSection() {
  const state = useAppStore(store => store.companionState);
  const [error, setError] = useState('');
  const apply = async (input: { theme?: 'dark' | 'light'; reduceMotion?: boolean }) => {
    try { setError(''); await getDesktopApi().setAppPreferences(input); } catch (caught) { setError(formatUiError(caught).message); }
  };
  return <section className="settings-section"><h1>通用</h1>{error && <p role="alert">{error}</p>}
    <div className="settings-card"><h2>外观</h2><div className="setting-choices" role="group" aria-label="主题">
      <button type="button" aria-pressed={state?.theme !== 'light'} onClick={() => void apply({ theme: 'dark' })}>深色石墨</button>
      <button type="button" aria-pressed={state?.theme === 'light'} onClick={() => void apply({ theme: 'light' })}>温润浅色</button>
    </div><label className="setting-row"><span>减弱动态效果</span><ToggleSwitch ariaLabel="减弱动态效果" checked={state?.reduceMotion ?? false} onCheckedChange={reduceMotion => void apply({ reduceMotion })} /></label></div>
    <div className="settings-card"><h2>应用</h2><p>WALLA · 本地桌面助手</p></div>
  </section>;
}
