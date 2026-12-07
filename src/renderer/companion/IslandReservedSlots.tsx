import type { JSX } from 'react';
import type { IslandDisplayForm, IslandSurface } from '../../electron/island-machine.ts';

export interface IslandReservedSlotsProps {
  surface: Extract<IslandSurface, 'voice_listening' | 'desktop_control'>;
  form: IslandDisplayForm;
}

export function IslandReservedSlots({ surface, form }: IslandReservedSlotsProps): JSX.Element {
  const voice = surface === 'voice_listening';
  return (
    <div className="island-wings-grid" aria-live="polite" aria-label={voice ? '语音聆听预留' : '桌面操控预留'}>
      <div className="island-reserved-left">
        {voice ? (
          <span className="island-voice-bars" aria-hidden="true"><i /><i /><i /><i /><i /></span>
        ) : (
          <span className="island-pulse-dot" aria-hidden="true" />
        )}
        <span className="island-wing-copy">
          <span className="island-wing-title">{voice ? '语音聆听' : '桌面操控'}</span>
          <span className="island-wing-meta">{voice ? 'Wave 2 接入' : 'Wave 4 接入'}</span>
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
        <span className="island-reserved-chip">{voice ? '尚未开始聆听' : '急停槽位已预留'}</span>
      </div>
    </div>
  );
}
