import type { JSX } from 'react';
import type { IslandDisplayForm, IslandSurface } from '../../electron/island-machine.ts';

export interface IslandReservedSlotsProps {
  surface: Extract<IslandSurface, 'desktop_control'>;
  form: IslandDisplayForm;
}

export function IslandReservedSlots({ form }: IslandReservedSlotsProps): JSX.Element {
  return (
    <div className="island-wings-grid" aria-live="polite" aria-label="桌面操控预留">
      <div className="island-reserved-left">
        <span className="island-pulse-dot" aria-hidden="true" />
        <span className="island-wing-copy">
          <span className="island-wing-title">桌面操控</span>
          <span className="island-wing-meta">Wave 4 接入</span>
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
        <span className="island-reserved-chip">急停槽位已预留</span>
      </div>
    </div>
  );
}
