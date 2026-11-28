import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import type { BrowserTreeSnapshot, PendingBrowserPairing } from '../../../browser/browser-bridge-contract.ts';
import { Button } from '../../components/ui/button.tsx';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '../../components/ui/dialog.tsx';
import { AppIcon, Check, ChevronDown, Globe, Plug, Search, X } from '../../components/ui/icon.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '../../components/ui/popover.tsx';
import { api } from '../../lib/api.ts';
import { nextChoiceIndex } from '../../lib/ui-settings.ts';
import { useShell, type SelectedBrowserTarget } from '../../stores/shell.ts';

const TONE_COUNT = 5;

/** Allows only inline `data:image/` favicons; remote HTTP(S) URLs degrade to monogram badges per CSP. */
export function safeFaviconDataUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('data:image/') || /[\r\n\0]/.test(trimmed)) return null;
  return trimmed;
}

/** Computes a compact 1-character monogram label and tone bucket from a tab title/URL. */
export function tabMonogram(title: string, url: string): { label: string; tone: number } {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    host = '';
  }
  const trimmedTitle = title.trim();
  const titleIsUrl = /^https?:\/\//i.test(trimmedTitle);
  const source = (!titleIsUrl && trimmedTitle) || host || trimmedTitle || 'W';
  const match = /[A-Za-z0-9\u4e00-\u9fa5]/.exec(source);
  const label = (match?.[0] ?? 'W').toUpperCase();
  const seed = host || source;
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return { label, tone: hash % TONE_COUNT };
}

/** Normalizes a user-entered HTTP(S) URL for opening a tab; rejects non-HTTP schemes. */
export function normalizeOpenTabUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const hasScheme = /^[A-Za-z][A-Za-z0-9+.-]*:/.test(trimmed);
  if (hasScheme && !/^https?:/i.test(trimmed)) return null;
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

/** Extracts display hostname without scheme/www prefix for compact metadata display. */
export function formatTabHost(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.hostname.replace(/^www\./i, '');
    }
    return '';
  } catch {
    return '';
  }
}

/** Resolves the active tab only when its window can be identified unambiguously. */
export function findActiveBrowserTab(tree?: BrowserTreeSnapshot): SelectedBrowserTarget | null {
  if (!tree?.browsers.length) return null;
  const candidates = tree.browsers.flatMap(browser =>
    browser.tabs.filter(tab => tab.active && (browser.focusedWindowId === undefined || tab.windowId === browser.focusedWindowId))
      .map(tab => ({ browser, tab })),
  );
  if (candidates.length !== 1) return null;
  const { browser, tab } = candidates[0]!;
  return {
    browserId: browser.browserId,
    tabId: tab.tabId,
    browserName: browser.browserName,
    title: tab.title,
    url: tab.url,
  };
}

function sameSelectedTarget(a: SelectedBrowserTarget | null, b: SelectedBrowserTarget | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.browserId === b.browserId
    && a.tabId === b.tabId
    && a.browserName === b.browserName
    && a.title === b.title
    && a.url === b.url;
}

/**
 * Keeps `useShell.selectedTarget` synchronized with the active Chrome tab while in `'auto'` mode,
 * refreshes pinned `'manual'` tab metadata until closed, and leaves `'none'` untouched for pure chat.
 */
export function useAutoSenseBrowserTab(browserTree?: BrowserTreeSnapshot) {
  const selectedTarget = useShell(state => state.selectedTarget);
  const targetMode = useShell(state => state.targetMode);
  const setSelectedTarget = useShell(state => state.setSelectedTarget);
  const resetTargetToAuto = useShell(state => state.resetTargetToAuto);

  useEffect(() => {
    if (!browserTree) return;
    if (targetMode === 'none') return;

    if (targetMode === 'manual') {
      if (!selectedTarget) {
        resetTargetToAuto();
        return;
      }
      const browser = browserTree.browsers.find(item => item.browserId === selectedTarget.browserId);
      const tab = browser?.tabs.find(item => item.tabId === selectedTarget.tabId);
      if (browser && tab) {
        const refreshed: SelectedBrowserTarget = {
          browserId: browser.browserId,
          tabId: tab.tabId,
          browserName: browser.browserName,
          title: tab.title,
          url: tab.url,
        };
        if (!sameSelectedTarget(selectedTarget, refreshed)) {
          setSelectedTarget(refreshed, 'manual');
        }
      } else if (browserTree.running) {
        setSelectedTarget(null, 'auto');
      }
      return;
    }

    const active = findActiveBrowserTab(browserTree);
    if (!sameSelectedTarget(selectedTarget, active)) {
      setSelectedTarget(active, 'auto');
    }
  }, [browserTree, resetTargetToAuto, selectedTarget, setSelectedTarget, targetMode]);
}

/** Inline Chrome tab target selector supporting `@` quick-switch search, `×` pure-chat clear, and pairing management. */
export function TabPicker({
  browserTree,
  disabled = false,
  open: controlledOpen,
  onOpenChange,
  pairingOpen: controlledPairingOpen,
  onPairingOpenChange,
  compact = false,
  returnFocusTo,
  onSelectComplete,
}: {
  browserTree?: BrowserTreeSnapshot;
  disabled?: boolean;
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  pairingOpen?: boolean;
  onPairingOpenChange?: (open: boolean) => void;
  compact?: boolean;
  returnFocusTo?: RefObject<HTMLElement | null>;
  onSelectComplete?: () => void;
}) {
  const queryClient = useQueryClient();
  const selectedTarget = useShell(state => state.selectedTarget);
  const setSelectedTarget = useShell(state => state.setSelectedTarget);
  const notify = useShell(state => state.notify);

  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const open = controlledOpen ?? uncontrolledOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setUncontrolledOpen(next);
    onOpenChange?.(next);
  };

  const [uncontrolledPairingOpen, setUncontrolledPairingOpen] = useState(false);
  const pairingOpen = controlledPairingOpen ?? uncontrolledPairingOpen;
  const setPairingOpen = (next: boolean) => {
    if (controlledPairingOpen === undefined) setUncontrolledPairingOpen(next);
    onPairingOpenChange?.(next);
  };

  const [query, setQuery] = useState('');
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [revokingBrowserId, setRevokingBrowserId] = useState<string | null>(null);
  const [pairingError, setPairingError] = useState('');
  const [revealing, setRevealing] = useState(false);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const restoreRafRef = useRef<number | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const bridgeInfo = useQuery({
    queryKey: ['browser-bridge-info'],
    queryFn: () => api.getBrowserBridgeInfo(),
    enabled: pairingOpen,
    refetchInterval: pairingOpen ? 2000 : false,
    refetchIntervalInBackground: false,
  });

  useEffect(() => {
    if (open && restoreRafRef.current !== null) {
      cancelAnimationFrame(restoreRafRef.current);
      restoreRafRef.current = null;
    }
    if (!open) {
      setQuery('');
      setPairingError('');
    }
  }, [open]);

  useEffect(() => () => {
    if (restoreRafRef.current !== null) cancelAnimationFrame(restoreRafRef.current);
  }, []);

  const browsers = browserTree?.browsers ?? [];
  const pendingPairings = browserTree?.pendingPairings ?? [];
  const hasConnectedBrowsers = browsers.some(browser => browser.tabs.length > 0);
  const totalTabs = browsers.reduce((sum, browser) => sum + browser.tabs.length, 0);
  const browserNames = browsers.map(browser => browser.browserName).join('、');
  const pairedBrowsers = bridgeInfo.data?.pairedBrowsers ?? [];
  const needle = query.trim().toLocaleLowerCase();

  const filteredGroups = useMemo(() => {
    return browsers
      .map(browser => ({
        browser,
        tabs: browser.tabs.filter(tab =>
          !needle || `${browser.browserName} ${tab.title} ${tab.url}`.toLocaleLowerCase().includes(needle)),
      }))
      .filter(group => group.tabs.length > 0);
  }, [browsers, needle]);

  const selectedTabRecord = useMemo(() => {
    if (!selectedTarget) return null;
    const browser = browsers.find(item => item.browserId === selectedTarget.browserId);
    return browser?.tabs.find(tab => tab.tabId === selectedTarget.tabId) ?? null;
  }, [browsers, selectedTarget]);

  const safeTargetFavicon = safeFaviconDataUrl(selectedTabRecord?.favIconUrl);
  const targetMonogram = selectedTarget
    ? tabMonogram(selectedTarget.title ?? selectedTabRecord?.title ?? '', selectedTarget.url ?? selectedTabRecord?.url ?? '')
    : null;
  const targetHost = formatTabHost(selectedTarget?.url ?? selectedTabRecord?.url);

  function restoreFocus() {
    if (restoreRafRef.current !== null) cancelAnimationFrame(restoreRafRef.current);
    restoreRafRef.current = requestAnimationFrame(() => {
      restoreRafRef.current = null;
      if (openRef.current) return;
      if (document.querySelector('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"], #task-history-popover')) {
        return;
      }
      const active = document.activeElement;
      if (
        active
        && active !== document.body
        && active !== document.documentElement
        && active.isConnected
        && !active.closest('#tab-picker-popover')
        && !active.closest('.tab-picker')
      ) {
        return;
      }
      if (returnFocusTo?.current?.isConnected) {
        returnFocusTo.current.focus();
      } else {
        triggerRef.current?.focus();
      }
    });
  }

  function closeAndRestore() {
    setOpen(false);
    restoreFocus();
  }

  function handleClearTarget() {
    setSelectedTarget(null, 'none');
    setOpen(false);
    restoreFocus();
  }

  function selectTab(target: SelectedBrowserTarget) {
    setSelectedTarget(target, 'manual');
    setOpen(false);
    onSelectComplete?.();
    restoreFocus();
  }

  function selectPureChat() {
    setSelectedTarget(null, 'none');
    setOpen(false);
    onSelectComplete?.();
    restoreFocus();
  }

  async function respondPairing(request: PendingBrowserPairing, approved: boolean) {
    if (busyRequestId) return;
    setBusyRequestId(request.requestId);
    setPairingError('');
    try {
      await api.respondBrowserPairing({ requestId: request.requestId, approved });
      notify(approved ? `已授权 ${request.browserName} 连接` : `已拒绝 ${request.browserName} 的连接请求`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['browser-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['browser-bridge-info'] }),
      ]);
    } catch (cause) {
      setPairingError(cause instanceof Error ? cause.message : '浏览器授权操作失败。');
    } finally {
      setBusyRequestId(null);
    }
  }

  async function revokeBrowser(browserId: string, browserName: string) {
    if (revokingBrowserId) return;
    setRevokingBrowserId(browserId);
    setPairingError('');
    try {
      await api.revokeBrowserPairing({ browserId });
      if (selectedTarget?.browserId === browserId) {
        setSelectedTarget(null, 'auto');
      }
      notify(`已取消 ${browserName} 授权（保留浏览器与标签页）`);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['browser-tree'] }),
        queryClient.invalidateQueries({ queryKey: ['browser-bridge-info'] }),
      ]);
    } catch (cause) {
      setPairingError(cause instanceof Error ? cause.message : '取消授权失败。');
    } finally {
      setRevokingBrowserId(null);
    }
  }

  async function revealExtension() {
    if (revealing) return;
    setRevealing(true);
    try {
      await api.revealBrowserExtension();
      notify('已在访达中打开 CodeLead 扩展目录');
    } catch (cause) {
      notify(cause instanceof Error ? cause.message : '无法打开扩展目录。');
    } finally {
      setRevealing(false);
    }
  }

  function optionButtons() {
    return [...(listRef.current?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])];
  }

  function handlePopoverKeyDown(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      closeAndRestore();
      return;
    }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
      const options = optionButtons();
      if (!options.length) return;
      event.preventDefault();
      const index = nextChoiceIndex(options.indexOf(document.activeElement as HTMLButtonElement), event.key, options.length);
      options[index]?.focus();
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && (event.target as HTMLElement).getAttribute('role') === 'option') {
      event.preventDefault();
      (event.target as HTMLElement).click();
    }
  }

  return (
    <div className={`tab-picker${compact ? ' tab-picker--compact' : ''}`}>
      <Popover open={open} onOpenChange={setOpen}>
        {selectedTarget && targetMonogram ? (
          <div id="companion-target-chip" className="tab-picker__chip">
            <PopoverTrigger asChild>
              <button
                ref={triggerRef}
                id="companion-target-trigger"
                type="button"
                className="tab-picker__chip-btn"
                disabled={disabled}
                aria-haspopup="dialog"
                aria-expanded={open}
                aria-controls="tab-picker-popover"
                title={selectedTarget.url || selectedTarget.title || ''}
              >
                {safeTargetFavicon ? (
                  <img className="tab-picker__favicon" src={safeTargetFavicon} alt="" aria-hidden="true" />
                ) : (
                  <span className={`tab-picker__monogram tab-picker__monogram--${targetMonogram.tone}`} aria-hidden="true">
                    {targetMonogram.label}
                  </span>
                )}
                <span className="tab-picker__chip-title">
                  {selectedTarget.browserName || '浏览器'} · {selectedTarget.title || targetHost || `标签 #${selectedTarget.tabId}`}
                </span>
                <AppIcon icon={ChevronDown} className="tab-picker__caret" />
              </button>
            </PopoverTrigger>
            <button
              id="companion-target-clear"
              type="button"
              className="tab-picker__clear"
              aria-label="切换为纯对话（清除目标标签）"
              title="切换为纯对话"
              disabled={disabled}
              onClick={handleClearTarget}
            >
              <AppIcon icon={X} />
            </button>
          </div>
        ) : (
          <PopoverTrigger asChild>
            <button
              ref={triggerRef}
              id="companion-target-trigger"
              type="button"
              className={`tab-picker__empty-trigger${pendingPairings.length > 0 ? ' is-pending' : ''}`}
              disabled={disabled}
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls="tab-picker-popover"
            >
              <AppIcon icon={pendingPairings.length > 0 ? Plug : Globe} />
              <span>
                {pendingPairings.length > 0
                  ? `待授权 (${pendingPairings.length})`
                  : hasConnectedBrowsers
                    ? '@ 纯对话 · 选择网页'
                    : '@ 未连接浏览器'}
              </span>
              <AppIcon icon={ChevronDown} className="tab-picker__caret" />
            </button>
          </PopoverTrigger>
        )}

        <PopoverContent
          id="tab-picker-popover"
          className="tab-picker__popover"
          side="top"
          align="start"
          sideOffset={8}
          collisionPadding={8}
          onOpenAutoFocus={event => {
            event.preventDefault();
            searchInputRef.current?.focus();
          }}
          onCloseAutoFocus={event => event.preventDefault()}
          onEscapeKeyDown={event => {
            event.stopPropagation();
            closeAndRestore();
          }}
          onKeyDown={handlePopoverKeyDown}
        >
          {pendingPairings.length > 0 ? (
            <div className="tab-picker__pairings" role="region" aria-label="待授权浏览器连接">
              {pairingError ? <p className="inline-error" role="alert">{pairingError}</p> : null}
              {pendingPairings.map(request => (
                <div className="tab-picker__pairing-card" key={request.requestId}>
                  <div className="tab-picker__pairing-meta">
                    <strong>{request.browserName} 请求连接</strong>
                    <span>核对码 {request.verificationCode}</span>
                  </div>
                  <div className="tab-picker__pairing-actions">
                    <Button
                      type="button"
                      size="sm"
                      disabled={busyRequestId === request.requestId}
                      aria-label={`允许 ${request.browserName} 连接`}
                      onClick={() => void respondPairing(request, true)}
                    >
                      允许
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={busyRequestId === request.requestId}
                      aria-label={`拒绝 ${request.browserName} 连接`}
                      onClick={() => void respondPairing(request, false)}
                    >
                      拒绝
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          <label className="tab-picker__search">
            <AppIcon icon={Search} />
            <input
              ref={searchInputRef}
              id="tab-picker-search"
              type="search"
              autoComplete="off"
              aria-label="搜索已连接网页"
              placeholder="搜索网页标题、网址或浏览器"
              value={query}
              onChange={event => setQuery(event.target.value)}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  closeAndRestore();
                } else if (event.key === 'ArrowDown') {
                  const first = optionButtons()[0];
                  if (first) {
                    event.preventDefault();
                    first.focus();
                  }
                }
              }}
            />
          </label>

          <div ref={listRef} id="tab-picker-list" className="tab-picker__list" role="listbox" aria-label="可引用网页列表">
            <button
              id="tab-option-pure-chat"
              type="button"
              role="option"
              className={`tab-picker__option${!selectedTarget ? ' is-selected' : ''}`}
              aria-selected={!selectedTarget}
              onClick={selectPureChat}
            >
              <span className="tab-picker__option-main">
                <strong>纯对话（不绑定网页）</strong>
                <small>不预设目标标签，模型按需回答或新开网页</small>
              </span>
              {!selectedTarget ? <AppIcon icon={Check} /> : null}
            </button>

            {filteredGroups.map(({ browser, tabs }) => (
              <div className="tab-picker__group" key={browser.browserId}>
                <div className="tab-picker__group-title">{browser.browserName}</div>
                {tabs.map(tab => {
                  const isSelected = selectedTarget?.browserId === browser.browserId && selectedTarget.tabId === tab.tabId;
                  const favicon = safeFaviconDataUrl(tab.favIconUrl);
                  const monogram = tabMonogram(tab.title, tab.url);
                  const host = formatTabHost(tab.url);
                  return (
                    <button
                      key={`${browser.browserId}:${tab.tabId}`}
                      id={`tab-option-${browser.browserId}-${tab.tabId}`}
                      type="button"
                      role="option"
                      className={`tab-picker__option${isSelected ? ' is-selected' : ''}`}
                      aria-selected={isSelected}
                      onClick={() => selectTab({
                        browserId: browser.browserId,
                        tabId: tab.tabId,
                        browserName: browser.browserName,
                        title: tab.title,
                        url: tab.url,
                      })}
                    >
                      <span className="tab-picker__option-icon">
                        {favicon ? (
                          <img className="tab-picker__favicon" src={favicon} alt="" aria-hidden="true" />
                        ) : (
                          <span className={`tab-picker__monogram tab-picker__monogram--${monogram.tone}`} aria-hidden="true">
                            {monogram.label}
                          </span>
                        )}
                      </span>
                      <span className="tab-picker__option-main">
                        <strong>{tab.title || host || `标签 #${tab.tabId}`}</strong>
                        <small>{[host, tab.active ? '当前页' : ''].filter(Boolean).join(' · ') || tab.url}</small>
                      </span>
                      {isSelected ? <AppIcon icon={Check} /> : null}
                    </button>
                  );
                })}
              </div>
            ))}

            {!hasConnectedBrowsers ? (
              <div className="tab-picker__guide">
                <p>尚未检测到已连接的 Chrome / Edge 扩展。</p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={revealing}
                  onClick={() => void revealExtension()}
                >
                  {revealing ? '正在打开…' : '在访达中打开扩展目录'}
                </Button>
              </div>
            ) : !filteredGroups.length && needle ? (
              <p className="tab-picker__empty-query">没有匹配的已连接标签页</p>
            ) : null}
          </div>

          <div className="tab-picker__footer">
            <button
              id="open-browser-pairing"
              type="button"
              className="tab-picker__manage-btn"
              onClick={() => {
                setOpen(false);
                setPairingOpen(true);
              }}
            >
              管理浏览器连接
            </button>
          </div>
        </PopoverContent>
      </Popover>

      <Dialog open={pairingOpen} onOpenChange={setPairingOpen}>
        <DialogContent id="browser-pairing-dialog" className="companion-pairing-dialog">
          <DialogHeader>
            <DialogTitle>连接日常浏览器</DialogTitle>
            <DialogDescription>
              安装 CodeLead 浏览器扩展即可直连日常 Chrome / Edge；始终保留你的标签与登录状态。
            </DialogDescription>
          </DialogHeader>
          <div className="companion-pairing-dialog__scroll">
            {pairingError ? <p className="inline-error" role="alert">{pairingError}</p> : null}
            {!browserTree?.running ? (
              <p className="companion-pairing-dialog__status">
                {`浏览器桥接未运行${browserTree?.error ? `（${browserTree.error}）` : ''}`}
              </p>
            ) : browsers.length > 0 ? (
              <p className="companion-pairing-dialog__status is-connected">
                {`已连接 ${browsers.length} 个浏览器（${browserNames}，共 ${totalTabs} 个标签页）。`}
              </p>
            ) : (
              <p className="companion-pairing-dialog__status">
                尚未连接浏览器，请按下面 3 步安装并授权 CodeLead 扩展。
              </p>
            )}

            {pendingPairings.length > 0 ? (
              <div className="tab-picker__pairings" role="region" aria-label="待授权浏览器连接">
                {pendingPairings.map(request => (
                  <div className="tab-picker__pairing-card" key={request.requestId}>
                    <div className="tab-picker__pairing-meta">
                      <strong>{request.browserName} 请求连接</strong>
                      <span>核对码 {request.verificationCode}</span>
                    </div>
                    <div className="tab-picker__pairing-actions">
                      <Button
                        type="button"
                        size="sm"
                        disabled={busyRequestId === request.requestId}
                        aria-label={`允许 ${request.browserName} 连接`}
                        onClick={() => void respondPairing(request, true)}
                      >
                        允许
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyRequestId === request.requestId}
                        aria-label={`拒绝 ${request.browserName} 连接`}
                        onClick={() => void respondPairing(request, false)}
                      >
                        拒绝
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            ) : null}

            <ol className="companion-pairing-dialog__steps">
              <li>
                <strong>1. 在访达中打开扩展目录</strong>
                <Button id="reveal-browser-extension" type="button" variant="outline" size="sm" disabled={revealing} onClick={() => void revealExtension()}>
                  {revealing ? '正在打开…' : '在访达中打开扩展目录'}
                </Button>
              </li>
              <li>
                <strong>2. 在 Chrome / Edge 打开 chrome://extensions，开启开发者模式</strong>
              </li>
              <li>
                <strong>3. 点击「加载未打包的扩展程序」，选择该文件夹</strong>
              </li>
            </ol>

            <section className="companion-pairing-dialog__paired" aria-label="已授权浏览器">
              <h3>已授权浏览器</h3>
              {pairedBrowsers.length > 0 ? (
                <ul>
                  {pairedBrowsers.map(browser => (
                    <li key={browser.browserId}>
                      <span>{browser.browserName}</span>
                      <span className={`companion-pairing-dialog__badge${browser.connected ? ' is-online' : ''}`}>
                        {browser.connected ? '在线' : '离线'}
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`取消授权 ${browser.browserName}`}
                        disabled={revokingBrowserId === browser.browserId}
                        onClick={() => void revokeBrowser(browser.browserId, browser.browserName)}
                      >
                        {revokingBrowserId === browser.browserId ? '正在取消…' : '取消授权'}
                      </Button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="companion-muted">暂无已授权浏览器。</p>
              )}
            </section>
          </div>
          <div className="dialog-actions">
            <DialogClose asChild>
              <Button type="button" variant="outline" size="sm">完成</Button>
            </DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
