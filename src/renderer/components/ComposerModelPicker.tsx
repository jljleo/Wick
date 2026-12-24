import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { AlertTriangle, ArrowDown2, Check, Search, Setting2 } from 'reicon-react';
import type { PiModelSelection, ThinkingLevel } from '../../pi/pi-contract.ts';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { thinkingLevelLabels } from '../lib/thinking-levels.ts';
import { useAppStore } from '../store/app-store.ts';
import { Button } from './ui/button.tsx';
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.tsx';
import { SegmentedControl } from './ui/segmented-control.tsx';

const SEARCH_THRESHOLD = 8;

function nextThinkingLevel(levels: ThinkingLevel[], current: ThinkingLevel): ThinkingLevel {
  if (levels.includes(current)) return current;
  return levels.includes('medium') ? 'medium' : levels[0] ?? 'medium';
}

export function ComposerModelPicker({
  taskId,
  model,
  onApplied,
  onManageProviders,
  triggerClassName,
  align = 'start',
  side = 'top',
  onOpenChange,
}: {
  taskId?: string;
  model?: PiModelSelection;
  onApplied?: (model: PiModelSelection) => void;
  onManageProviders?: () => void;
  triggerClassName?: string;
  align?: 'start' | 'end';
  side?: 'top' | 'bottom';
  onOpenChange?: (open: boolean) => void;
}) {
  const agent = useAppStore(state => state.agentState);
  const refreshAgent = useAppStore(state => state.refreshAgent);
  const refreshWorkspace = useAppStore(state => state.refreshWorkspace);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  // 任务级切换不会写全局设置，浮层需要按当前作用域记住刚选的模型，避免切回全局或换任务时串写。
  const [applied, setApplied] = useState<{ scopeKey: string; selection: PiModelSelection } | null>(null);
  const selectedRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // 工作台里的浮层不能越过主区边界伸进侧栏；岛窗没有该祖先，退回视口边界。
  const [collisionBoundary, setCollisionBoundary] = useState<HTMLElement | undefined>();

  const scopeKey = `${taskId ?? 'global'}:${model?.provider ?? ''}:${model?.model ?? ''}:${model?.thinkingLevel ?? ''}`;
  useEffect(() => {
    setApplied(null);
  }, [scopeKey]);
  const fallback: PiModelSelection = (model?.provider && model.model ? model : agent?.settings.agent)
    ?? { provider: '', model: '', thinkingLevel: 'medium' };
  const current: PiModelSelection = applied && applied.scopeKey === scopeKey ? applied.selection : fallback;
  const taskRunning = useAppStore(state => (taskId ? state.workspace?.tasks.find(task => task.id === taskId)?.status === 'running' : false));
  const locked = (agent?.configurationLocked === true && agent.backgroundRefresh !== true) || taskRunning;
  const unconfigured = !current.provider || !current.model;
  const providers = (agent?.catalog ?? []).filter(provider => provider.configured && provider.models.length);
  const totalModels = providers.reduce((count, provider) => count + provider.models.length, 0);
  const needle = query.trim().toLocaleLowerCase();
  const groups = providers.flatMap(provider => {
    const models = provider.models.filter(item => !needle
      || `${provider.name} ${provider.id} ${item.name} ${item.id}`.toLocaleLowerCase().includes(needle));
    return models.length ? [{ provider, models }] : [];
  });
  const currentModelName = providers
    .find(provider => provider.id === current.provider)
    ?.models.find(item => item.id === current.model)?.name;
  const currentLevels = providers
    .find(provider => provider.id === current.provider)
    ?.models.find(item => item.id === current.model)?.thinkingLevels ?? [];

  // 卸载时释放浮层开关：岛窗把“有浮层”当作禁止收起与穿透的依据。
  const openChangeRef = useRef(onOpenChange);
  openChangeRef.current = onOpenChange;
  useEffect(() => () => { openChangeRef.current?.(false); }, []);

  const handleOpenChange = (next: boolean) => {
    if (next) setCollisionBoundary(triggerRef.current?.closest<HTMLElement>('.workbench-main') ?? undefined);
    setOpen(next);
    if (!next) {
      setQuery('');
      setError('');
    }
    onOpenChange?.(next);
  };

  // 打开后把当前选中项居中，并对齐顶部完整行，避免半截模型名贴着搜索框。
  useEffect(() => {
    if (!open) return;
    const frame = requestAnimationFrame(() => {
      const container = listRef.current;
      const target = selectedRef.current;
      if (!container || !target) return;
      target.scrollIntoView?.({ block: 'center' });
      const top = container.getBoundingClientRect().top;
      const first = Array.from(container.querySelectorAll<HTMLElement>('[role="option"]'))
        .find(option => option.getBoundingClientRect().bottom > top + 1);
      if (first) container.scrollTop += first.getBoundingClientRect().top - top;
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const apply = async (next: PiModelSelection) => {
    if (!agent || busy) return;
    setBusy(true);
    setError('');
    try {
      const latestSettings = useAppStore.getState().agentState?.settings ?? agent.settings;
      const settings = { ...latestSettings, agent: next };
      if (taskId) {
        setApplied({ scopeKey, selection: next });
        await getDesktopApi().selectTaskModel({ taskId, ...next });
      } else await getDesktopApi().selectModel(settings);
      await refreshAgent();
      if (taskId) await refreshWorkspace();
      onApplied?.(next);
    } catch (caught) {
      if (taskId) setApplied(null);
      setError(formatUiError(caught).message);
    } finally {
      setBusy(false);
    }
  };

  const manageProviders = () => {
    handleOpenChange(false);
    if (onManageProviders) {
      onManageProviders();
      return;
    }
    void getDesktopApi().openMainWindow({
      view: 'settings',
      settingsSection: 'model-usage',
      ...(taskId ? { taskId } : {}),
    }).catch(() => {});
  };

  const moveOptionFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const container = event.currentTarget;
    const options = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="option"]:not(:disabled)'));
    if (!options.length) return;
    const index = options.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const delta = event.key === 'ArrowDown' ? 1 : -1;
      options[(index + delta + options.length) % options.length]!.focus();
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      options[event.key === 'Home' ? 0 : options.length - 1]!.focus();
    }
  };

  const triggerClass = cn(
    'inline-flex h-7 max-w-[180px] items-center gap-1 rounded-lg border border-transparent bg-[var(--bg-elevated)] px-2 data-[state=open]:bg-[var(--accent-soft)] text-[12px] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-45',
    unconfigured ? 'text-[var(--status-amber)]' : 'text-[var(--text-secondary)]',
    locked && 'opacity-55',
    triggerClassName,
  );

  return (
    <Popover open={open} onOpenChange={handleOpenChange}>
      <PopoverTrigger asChild>
        <button
          ref={triggerRef}
          type="button"
          aria-label="选择模型"
          aria-haspopup="dialog"
          disabled={locked}
          className={triggerClass}
        >
          {unconfigured && <AlertTriangle size={12} strokeWidth={1.6} className="shrink-0" aria-hidden="true" />}
          <span className="min-w-0 truncate">
            {currentModelName || current.model || '未配置模型'}
          </span>
          <ArrowDown2 size={12} strokeWidth={1.6} className="shrink-0" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        side={side}
        align={align}
        sideOffset={8}
        collisionBoundary={collisionBoundary}
        collisionPadding={side === 'top' ? { top: 56, right: 12, bottom: 12, left: 12 } : 12}
        aria-label="模型选择"
        className="flex max-h-[min(344px,var(--radix-popover-content-available-height))] w-[min(332px,var(--radix-popover-content-available-width),calc(100vw-32px))] flex-col"
      >
          {totalModels > SEARCH_THRESHOLD && (
            <div className="mb-1 flex items-center gap-1.5 rounded-lg bg-[var(--bg-elevated)] px-2 transition-shadow focus-within:ring-2 focus-within:ring-[var(--focus-ring)]">
              <Search size={12} className="shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
              <input
                aria-label="搜索模型"
                value={query}
                placeholder="搜索模型"
                onChange={event => setQuery(event.target.value)}
                className="h-7 min-w-0 flex-1 border-0 bg-transparent text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>
          )}

          <div ref={listRef} onKeyDown={moveOptionFocus} className="min-h-0 flex-1 overflow-y-auto pr-1.5">
            {groups.length ? (
              groups.map(({ provider, models }) => (
                <div key={provider.id} role="group" aria-label={provider.name} className="mb-1 last:mb-0">
                  <p className="sticky top-0 z-10 m-0 truncate bg-[var(--bg-card)] px-2 py-1 text-[12px] font-medium text-[var(--text-muted)]">{provider.name}</p>
                  <div role="listbox" aria-label={`${provider.name} 的模型`} className="grid gap-0.5 [&>button]:scroll-mt-7">
                    {models.map(item => {
                      const selected = current.provider === provider.id && current.model === item.id;
                      return (
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          key={item.id}
                          ref={selected ? selectedRef : undefined}
                          disabled={busy || locked}
                          onClick={() => void apply({
                            provider: provider.id,
                            model: item.id,
                            thinkingLevel: nextThinkingLevel(item.thinkingLevels, current.thinkingLevel),
                          })}
                          className={cn(
                            'flex h-8 w-full items-center gap-2 rounded-lg px-2 text-left text-[14px] transition-colors hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[var(--focus-ring)] disabled:opacity-45',
                            selected && 'bg-[var(--accent-soft)] font-medium text-[var(--accent-text)]',
                          )}
                        >
                          <span className="min-w-0 flex-1 truncate">{item.name}</span>
                          <span className="inline-flex w-4 shrink-0 items-center justify-center">
                            {selected && <Check size={12} className="text-[var(--accent-text)]" aria-hidden="true" />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))
            ) : (
              <div className="px-2 py-2">
                <p className="m-0 text-[12px] text-[var(--text-muted)]">
                  {totalModels ? '没有匹配的模型' : '尚未配置任何模型供应商'}
                </p>
                {!totalModels && (
                  <Button type="button" variant="primary" size="xs" className="mt-1.5" onClick={manageProviders}>
                    前往配置供应商
                  </Button>
                )}
              </div>
            )}
          </div>

          {currentLevels.length > 1 && (
            <div className="mt-1.5 border-t border-[var(--border-subtle)] px-2 pt-2">
              <p className="m-0 pb-1.5 text-[12px] font-medium text-[var(--text-muted)]">思考强度</p>
              <SegmentedControl
                label="思考强度"
                value={current.thinkingLevel}
                options={currentLevels.map(level => ({ value: level, label: thinkingLevelLabels[level] }))}
                onChange={level => void apply({ ...current, thinkingLevel: level })}
                disabled={busy || locked}
              />
            </div>
          )}

          {locked && (
            <p className="m-0 px-2 pt-1.5 text-[12px] text-[var(--text-muted)]">任务执行中，暂不可切换模型。</p>
          )}
          {error && (
            <p role="alert" className="m-0 px-2 pt-1.5 text-[12px] text-[var(--status-red)]">{error}</p>
          )}

          <div className="mt-2 border-t border-[var(--border-subtle)] pt-1">
            <Button type="button" variant="ghost" size="sm" className="w-full justify-start" onClick={manageProviders}>
              <Setting2 size={13} aria-hidden="true" />
              <span className="truncate">管理供应商与认证…</span>
            </Button>
          </div>
      </PopoverContent>
    </Popover>
  );
}
