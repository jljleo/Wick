import { useEffect, useState } from 'react';
import { ChevronRight } from 'reicon-react';
import type { MaterialEntry } from '../../electron/material-contract.ts';
import { formatUiError } from '../lib/errors.ts';
import { getDesktopApi } from '../lib/bridge.ts';

export function IslandMaterials() {
  const [entries, setEntries] = useState<MaterialEntry[]>();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let current = 0;
    const load = async () => {
      const token = ++current;
      try {
        const results = await getDesktopApi().listMaterials({ query });
        if (token === current) { setEntries(results); setError(''); }
      } catch (caught) {
        if (token === current) { setEntries([]); setError(formatUiError(caught).message); }
      }
    };
    setEntries(undefined);
    const timer = setTimeout(load, query ? 150 : 0);
    const unsubscribe = getDesktopApi().onCompanionEvent(event => {
      if (event.kind === 'material-library' || (event.kind === 'sync' && event.scope === 'workspace')) void load();
    });
    return () => { current++; clearTimeout(timer); unsubscribe(); };
  }, [query]);

  return (
    <section className="grid min-w-0 gap-2" aria-label="桌面资料">
      <input type="search" aria-label="搜索资料" placeholder="搜索标题、内容或批注" maxLength={200}
        className="w-full min-w-0 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2 text-[14px] focus-visible:outline-offset-[-2px]"
        value={query} onChange={event => setQuery(event.target.value)} />
      {error && <div role="alert">{error}</div>}
      {!entries && <div role="status">正在查找资料…</div>}
      {entries?.length === 0 && !error && <p className="island-empty-copy">
        {query ? '没有找到匹配的资料。' : '在回答、图片或简报上点“放到桌面”。编辑或保留的资料可以在这里找回。'}
      </p>}
      {entries?.map(item => (
        <button key={JSON.stringify(item.source)} type="button"
          className="flex min-w-0 items-center gap-2 rounded-xl bg-[var(--bg-elevated)] px-3 py-2 text-left hover:bg-[var(--bg-hover)]"
          onClick={() => void getDesktopApi().openMaterial(item.source).catch(reason => setError(formatUiError(reason).message))}>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate text-[12px] text-[var(--accent-text)]">{item.origin}{item.open ? ' · 桌面已打开' : ''}</span>
            <strong className="truncate text-[14px]">{item.title}</strong>
            {item.preview && <span className="truncate text-[12px] text-[var(--text-secondary)]">{item.preview}</span>}
          </span>
          <ChevronRight size={14} aria-hidden="true" />
        </button>
      ))}
    </section>
  );
}
