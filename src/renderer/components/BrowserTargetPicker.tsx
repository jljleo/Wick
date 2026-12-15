import { useState } from 'react';
import { Check, ChevronDown, Globe } from 'reicon-react';
import type { BrowserTarget } from '../../electron/contract.ts';
import { useAppStore } from '../store/app-store.ts';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.tsx';
import { cn } from '../lib/cn.ts';

function targetKey(target: BrowserTarget): string {
  return `${target.browserId}:${target.tabId}`;
}

/** Explicit, per-message foreground browser Context. Only ids are retained in renderer drafts. */
export function BrowserTargetPicker({
  value,
  onChange,
  disabled = false,
  onOpenChange,
}: {
  value: BrowserTarget | null;
  onChange: (target: BrowserTarget | null) => void;
  disabled?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const tree = useAppStore(state => state.browserTree);
  const [open, setOpen] = useState(false);
  const entries = (tree?.browsers ?? []).flatMap(browser => browser.tabs.map(tab => ({
    key: targetKey({ browserId: browser.browserId, tabId: tab.tabId }),
    target: { browserId: browser.browserId, tabId: tab.tabId },
    label: `${browser.browserName} · ${tab.title || tab.url || `标签 ${tab.tabId}`}`,
  })));
  const selectedKey = value ? targetKey(value) : '';
  if (value && !entries.some(entry => entry.key === selectedKey)) {
    entries.push({ key: selectedKey, target: value, label: `已关闭标签页 · ${value.tabId}` });
  }
  if (!entries.length) return null;
  const selectedLabel = value ? entries.find(entry => entry.key === selectedKey)?.label ?? '不附带标签页' : '不附带标签页';

  const handleOpenChange = (next: boolean) => {
    setOpen(next);
    onOpenChange?.(next);
  };
  const choose = (target: BrowserTarget | null) => {
    onChange(target);
    handleOpenChange(false);
  };

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="选择浏览器标签页"
          aria-haspopup="dialog"
          aria-expanded={open}
          disabled={disabled}
          className="inline-flex h-7 max-w-[220px] items-center gap-1 rounded-lg border border-transparent px-2 text-[12px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60 disabled:opacity-45"
        >
          <Globe size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
          <span className="min-w-0 truncate">{selectedLabel}</span>
          <ChevronDown size={12} className="shrink-0" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        aria-label="浏览器标签页"
        className="flex max-h-[min(320px,var(--radix-popover-content-available-height))] w-[min(320px,var(--radix-popover-content-available-width),calc(100vw-32px))] flex-col"
      >
        <div role="listbox" aria-label="浏览器标签页" className="min-h-0 flex-1 overflow-y-auto pr-1">
          <button
            type="button"
            role="option"
            aria-selected={value === null}
            onClick={() => choose(null)}
            className={cn(
              'flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60',
              value === null && 'bg-[var(--bg-hover)] font-medium',
            )}
          >
            <span className="min-w-0 flex-1 truncate">不附带标签页</span>
            {value === null && <Check size={12} className="text-[var(--accent-text)]" aria-hidden="true" />}
          </button>
          {entries.map(entry => {
            const selected = value !== null && entry.key === selectedKey;
            const stale = selected && !(tree?.browsers.some(browser => browser.browserId === value.browserId
              && browser.tabs.some(tab => tab.tabId === value.tabId)));
            return (
              <button
                type="button"
                role="option"
                aria-selected={selected}
                key={entry.key}
                disabled={Boolean(stale)}
                onClick={() => choose(entry.target)}
                className={cn(
                  'flex h-7 w-full items-center gap-2 rounded-lg px-2 text-left text-[12px] hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent-solid)]/60 disabled:opacity-45',
                  selected && 'bg-[var(--bg-hover)] font-medium',
                )}
              >
                <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                {selected && <Check size={12} className="text-[var(--accent-text)]" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      </PopoverContent>
    </Popover>
  );
}
