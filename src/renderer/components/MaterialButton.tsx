import { useState } from 'react';
import { Expand } from 'reicon-react';
import type { MaterialSource } from '../../electron/material-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';

export function MaterialButton({ source, compact = false }: { source: MaterialSource; compact?: boolean }) {
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const label = '将' + ({ message: '回答', image: '图片', codex: '简报' })[source.kind] + '放到桌面';
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
      <button type="button" title={label} aria-label={label} disabled={pending}
        className="inline-flex shrink-0 items-center gap-1 rounded-lg px-1.5 py-1 text-[12px] whitespace-nowrap text-[var(--accent-text)] hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]"
        onClick={async () => {
          setPending(true);
          setError('');
          try { await getDesktopApi().openMaterial(source); }
          catch (caught) { setError(formatUiError(caught).message); }
          finally { setPending(false); }
        }}>
        <Expand size={14} aria-hidden="true" />
        {!compact && <span>{source.kind === 'image' ? '展开图片' : '放到桌面'}</span>}
      </button>
      {error && <span role="alert" className="text-[12px] text-[var(--status-red)]">{error}</span>}
    </span>
  );
}
