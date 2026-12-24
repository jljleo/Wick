import { useState } from 'react';
import type { JSX } from 'react';
import type { IslandDisplayForm } from '../../electron/island-machine.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore } from '../store/app-store.ts';
import './island-cards.css';

/** Priority-1 island surface while a Task drives the desktop: always shows what and how to stop it. */
export function IslandDesktopControlBanner({ form }: { form: IslandDisplayForm }): JSX.Element {
  const banner = useAppStore(state => state.companionState?.desktopControl ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const label = banner?.stopShortcutLabel ?? '点击急停';
  const summary = error || banner?.actionSummary || '等待桌面动作';

  const stop = async () => {
    setBusy(true);
    setError('');
    try {
      await getDesktopApi().stopDesktopControl();
    } catch (failure) {
      setError(formatUiError(failure).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="island-wings-grid" data-island-hit="true" aria-live="polite" aria-label="桌面操控">
      <div className="island-reserved-left">
        <span className="island-pulse-dot" aria-hidden="true" />
        <span className="island-wing-copy">
          <span className="island-wing-title">{banner?.targetApp ?? '桌面操控'}</span>
          <span className="island-wing-meta" title={summary}>{summary}</span>
        </span>
      </div>
      <div
        data-testid="island-notch-safe-zone"
        className="island-notch-safe-zone"
        aria-hidden="true"
        style={form === 'notch' ? { width: 'var(--island-notch-width)', pointerEvents: 'none' } : { pointerEvents: 'none' }}
        hidden={form === 'pill'}
      />
      <div className="island-reserved-right">
        <button
          type="button"
          className="island-reserved-chip island-stop-chip"
          disabled={busy}
          onClick={() => void stop()}
          aria-label={`急停 ${label}`}
        >
          {busy ? '停止中…' : `急停 ${label}`}
        </button>
      </div>
    </div>
  );
}
