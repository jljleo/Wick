import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ChartNoAxesColumnIncreasing,
  ChevronDown,
  ChevronRight,
  Copy,
  Globe2,
  Layers3,
  PanelLeftClose,
  PlugZap,
  Plus,
  RefreshCw,
  Settings2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { BrowserBridgeInfo, BrowserTreeSnapshot } from '../../../browser-bridge-contract.ts';
import { Button } from '../../components/ui/button.tsx';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '../../components/ui/dialog.tsx';
import { useMediaQuery } from '../../hooks/use-media-query.ts';
import { api } from '../../lib/api.ts';
import { useShell } from '../../stores/shell.ts';

const EMPTY_TREE: BrowserTreeSnapshot = {
  running: false,
  port: null,
  error: null,
  browsers: [],
};

const TONE_COUNT = 5;

/**
 * Allows only inline `data:image/` favicons; all remote URLs degrade to a monogram badge to satisfy CSP.
 */
export function safeFaviconDataUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('data:image/') || /[\r\n\0]/.test(trimmed)) return null;
  return trimmed;
}

/**
 * Computes a compact 1-character badge label and tone bucket from a tab title/URL.
 */
export function tabMonogram(title: string, url: string): { label: string; tone: number } {
  let host = '';
  try {
    host = new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    host = '';
  }
  const source = title.trim() || host || 'W';
  const match = /[A-Za-z0-9\u4e00-\u9fa5]/.exec(source);
  const label = (match?.[0] ?? 'W').toUpperCase();
  const seed = host || source;
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) {
    hash = (hash * 31 + seed.charCodeAt(index)) >>> 0;
  }
  return { label, tone: hash % TONE_COUNT };
}

/**
 * Normalizes a user-entered HTTP(S) URL for opening a tab; rejects non-HTTP schemes.
 */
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

function PairingGuideDetails({
  tree,
  bridgeInfo,
  onCopy,
}: {
  tree: BrowserTreeSnapshot;
  bridgeInfo?: BrowserBridgeInfo;
  onCopy: (label: string, value: string) => void;
}) {
  const connectedBrowsers = tree.browsers;
  const totalTabs = connectedBrowsers.reduce((sum, browser) => sum + browser.tabs.length, 0);
  const browserNames = connectedBrowsers.map(browser => browser.browserName).join('、');

  return (
    <div className="browser-rail__pairing-body">
      {!tree.running ? (
        <p className="browser-rail__pairing-status">
          {`浏览器桥接未运行${tree.error ? `（${tree.error}）` : ''}`}
        </p>
      ) : connectedBrowsers.length > 0 ? (
        <p className="browser-rail__pairing-status browser-rail__pairing-status--connected">
          {`已连接 ${connectedBrowsers.length} 个浏览器（${browserNames}，共 ${totalTabs} 个标签页）。如需接入更多浏览器，可使用下方信息完成配对。`}
        </p>
      ) : (
        <p className="browser-rail__pairing-status">
          尚未连接浏览器，请在 Chrome / Edge 中安装并配对 GoalLead 扩展。
        </p>
      )}
      {bridgeInfo ? (
        <dl className="browser-rail__pairing-meta">
          <div className="browser-rail__pairing-row">
            <dt>本地端口</dt>
            <dd>{bridgeInfo.port ?? '未监听'}</dd>
          </div>
          <div className="browser-rail__pairing-row">
            <dt>扩展目录</dt>
            <dd className="browser-rail__pairing-code">
              <span title={bridgeInfo.extensionPath}>{bridgeInfo.extensionPath}</span>
              <button
                type="button"
                className="browser-rail__copy-btn"
                aria-label="复制扩展目录"
                onClick={() => onCopy('扩展目录', bridgeInfo.extensionPath)}
              >
                <Copy size={12} aria-hidden="true" />
              </button>
            </dd>
          </div>
          <div className="browser-rail__pairing-row">
            <dt>配对密钥</dt>
            <dd className="browser-rail__pairing-code">
              <span>{bridgeInfo.pairingToken}</span>
              <button
                type="button"
                className="browser-rail__copy-btn"
                aria-label="复制配对密钥"
                onClick={() => onCopy('配对密钥', bridgeInfo.pairingToken)}
              >
                <Copy size={12} aria-hidden="true" />
              </button>
            </dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}

/**
 * Collapsible left browser-tree navigation rail with pairing guide and compact footer actions.
 */
export function BrowserTreeRail() {
  const page = useShell(state => state.page);
  const setPage = useShell(state => state.setPage);
  const selectedTarget = useShell(state => state.selectedTarget);
  const setSelectedTarget = useShell(state => state.setSelectedTarget);
  const settingsOpen = useShell(state => state.settingsOpen);
  const newTaskOpen = useShell(state => state.newTaskOpen);
  const taskRailOpen = useShell(state => state.taskRailOpen);
  const setTaskRailOpen = useShell(state => state.setTaskRailOpen);
  const railCollapsed = useShell(state => state.railCollapsed);
  const setRailCollapsed = useShell(state => state.setRailCollapsed);
  const openSettings = useShell(state => state.openSettings);
  const notify = useShell(state => state.notify);

  const queryClient = useQueryClient();
  const narrow = useMediaQuery('(max-width: 830px)');
  const drawerOpen = narrow && taskRailOpen;

  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [newTabBrowserId, setNewTabBrowserId] = useState<string | null>(null);
  const [newTabUrl, setNewTabUrl] = useState('https://');
  const [newTabError, setNewTabError] = useState('');
  const [openingTab, setOpeningTab] = useState(false);
  const [pairingOpen, setPairingOpen] = useState(false);

  const railRef = useRef<HTMLElement>(null);
  const railOpenerRef = useRef<HTMLElement | null>(null);
  const railWasOpenRef = useRef(false);
  const railDialogFocus = useRef({ openedFromRail: false, wasOpen: false });
  const newTabInputRef = useRef<HTMLInputElement>(null);

  const browserTreeQuery = useQuery({
    queryKey: ['browser-tree'],
    queryFn: async () => (await api.getBrowserTree?.()) ?? EMPTY_TREE,
    refetchInterval: 2000,
    refetchIntervalInBackground: false,
  });

  const bridgeInfoQuery = useQuery({
    queryKey: ['browser-bridge-info'],
    queryFn: async () => (await api.getBrowserBridgeInfo?.()) ?? null,
    refetchInterval: pairingOpen ? 2000 : false,
    refetchIntervalInBackground: false,
  });

  const tree = browserTreeQuery.data ?? EMPTY_TREE;
  const bridgeInfo = bridgeInfoQuery.data ?? undefined;

  useEffect(() => {
    if (taskRailOpen && !railWasOpenRef.current) {
      const active = document.activeElement;
      railOpenerRef.current = active instanceof HTMLElement && active !== document.body && active !== document.documentElement
        ? active
        : null;
    }
    if (!taskRailOpen) railOpenerRef.current = null;
    railWasOpenRef.current = taskRailOpen;
  }, [taskRailOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    const shell = document.querySelector<HTMLElement>('.shell');
    if (!shell) return;
    const prevInert = shell.inert === true;
    const prevAriaHidden = shell.getAttribute('aria-hidden');
    shell.inert = true;
    shell.setAttribute('aria-hidden', 'true');
    return () => {
      if (!shell.isConnected) return;
      shell.inert = prevInert;
      if (prevAriaHidden === null) shell.removeAttribute('aria-hidden');
      else shell.setAttribute('aria-hidden', prevAriaHidden);
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (!drawerOpen) return;
    requestAnimationFrame(() => {
      const firstFocusable = railRef.current?.querySelector<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]');
      firstFocusable?.focus();
    });

    function handleDrawerKeys(event: KeyboardEvent) {
      if (event.isComposing || event.keyCode === 229) return;
      const inPortal = event.target instanceof Element && event.target.closest('[data-radix-popper-content-wrapper]');
      const nestedLayer = [...document.querySelectorAll<HTMLElement>('[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]')]
        .find(element => !railRef.current?.contains(element));
      if (event.defaultPrevented || inPortal || nestedLayer || (event.key === 'Escape' && document.querySelector('[data-radix-popper-content-wrapper]'))) {
        return;
      }
      if (event.key === 'Escape') {
        event.preventDefault();
        closeDrawer();
        return;
      }
      if (event.key !== 'Tab' || !railRef.current) return;
      const controls = [...railRef.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), [tabindex="0"]')]
        .filter(element => element.getClientRects().length);
      const first = controls[0];
      const last = controls.at(-1);
      if (!railRef.current.contains(document.activeElement)) {
        event.preventDefault();
        first?.focus();
      } else if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last?.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first?.focus();
      }
    }

    document.addEventListener('keydown', handleDrawerKeys);
    return () => document.removeEventListener('keydown', handleDrawerKeys);
  }, [drawerOpen]);

  useEffect(() => {
    if (newTaskOpen || settingsOpen || pairingOpen) {
      if (railDialogFocus.current.openedFromRail) railDialogFocus.current.wasOpen = true;
      return;
    }
    if (!railDialogFocus.current.openedFromRail || !railDialogFocus.current.wasOpen) return;
    railDialogFocus.current = { openedFromRail: false, wasOpen: false };
    if (!window.matchMedia?.('(max-width: 830px)')?.matches) return;
    let inner = 0;
    const outer = window.setTimeout(() => {
      inner = window.setTimeout(() => {
        const toggle = document.getElementById('toggle-task-nav');
        if (window.matchMedia?.('(max-width: 550px)')?.matches) {
          toggle?.focus();
          return;
        }
        const active = document.activeElement;
        const hiddenRailControl = active instanceof HTMLElement
          && !!active.closest('.browser-rail')
          && !active.closest('.browser-rail[data-open="true"]');
        if (active instanceof HTMLElement && active !== document.body && active !== document.documentElement && !hiddenRailControl) return;
        toggle?.focus();
      }, 0);
    }, 0);
    return () => {
      window.clearTimeout(outer);
      window.clearTimeout(inner);
    };
  }, [newTaskOpen, settingsOpen, pairingOpen]);

  function closeDrawer() {
    const opener = railOpenerRef.current;
    railOpenerRef.current = null;
    setTaskRailOpen(false);
    requestAnimationFrame(() => {
      const restore = () => {
        opener?.focus();
        if (document.activeElement !== opener) document.getElementById('toggle-task-nav')?.focus();
      };
      restore();
      requestAnimationFrame(restore);
    });
  }

  function navigatePage(nextPage: 'taskspace' | 'usage') {
    if (drawerOpen) closeDrawer();
    setPage(nextPage);
  }

  async function copyText(label: string, value: string) {
    try {
      await navigator.clipboard?.writeText(value);
      notify(`已复制${label}`);
    } catch {
      notify(`请手动复制${label}`);
    }
  }

  function startNewTab(browserId: string) {
    setNewTabBrowserId(current => (current === browserId ? null : browserId));
    setNewTabUrl('https://');
    setNewTabError('');
    requestAnimationFrame(() => newTabInputRef.current?.focus());
  }

  async function submitNewTab(browserId: string, browserName: string) {
    const normalized = normalizeOpenTabUrl(newTabUrl);
    if (!normalized) {
      setNewTabError('请输入有效的 http:// 或 https:// 网址');
      return;
    }
    setOpeningTab(true);
    setNewTabError('');
    try {
      const created = await api.openBrowserTab({ browserId, url: normalized });
      setNewTabBrowserId(null);
      setNewTabUrl('https://');
      setSelectedTarget({
        browserId,
        tabId: created.tabId,
        browserName,
        url: normalized,
      });
      if (page !== 'taskspace') setPage('taskspace');
      if (drawerOpen) setTaskRailOpen(false);
      await queryClient.invalidateQueries({ queryKey: ['browser-tree'] });
    } catch (cause) {
      setNewTabError(cause instanceof Error ? cause.message : '新开标签页失败');
    } finally {
      setOpeningTab(false);
    }
  }

  const collapsedOnDesktop = !narrow && railCollapsed;

  return (
    <>
      <aside
        ref={railRef}
        className="browser-rail"
        aria-label="浏览器与工作区导航"
        data-open={drawerOpen ? 'true' : 'false'}
        data-collapsed={collapsedOnDesktop ? 'true' : 'false'}
        role={drawerOpen ? 'dialog' : undefined}
        aria-modal={drawerOpen ? 'true' : undefined}
      >
        <div className="browser-rail__top">
          <button
            className="browser-rail__brand"
            type="button"
            aria-label="CodeLead 当前任务空间"
            onClick={() => navigatePage('taskspace')}
          >
            <span className="browser-rail__logo" aria-hidden="true">
              <Layers3 size={15} />
            </span>
            <span className="browser-rail__brand-text">CodeLead</span>
          </button>
          {narrow ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="browser-rail__collapse-btn"
              aria-label="关闭侧边栏"
              onClick={closeDrawer}
            >
              <X size={15} aria-hidden="true" />
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="browser-rail__collapse-btn"
              aria-label="收起侧边栏"
              title="收起侧边栏"
              onClick={() => setRailCollapsed(true)}
            >
              <PanelLeftClose size={15} aria-hidden="true" />
            </Button>
          )}
        </div>

        <div className="browser-rail__tree" aria-label="已连接浏览器标签树">
          {!tree.running || tree.browsers.length === 0 ? (
            <section className="browser-rail__pairing-inline" aria-label="浏览器连接引导">
              <div className="browser-rail__pairing-title">
                <Globe2 size={15} aria-hidden="true" />
                <strong>{tree.running ? '等待连接浏览器' : '浏览器桥接未运行'}</strong>
              </div>
              <PairingGuideDetails tree={tree} bridgeInfo={bridgeInfo} onCopy={copyText} />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="browser-rail__pairing-btn"
                onClick={() => {
                  void browserTreeQuery.refetch();
                  void bridgeInfoQuery.refetch();
                }}
              >
                <RefreshCw size={13} aria-hidden="true" />
                <span>检查连接</span>
              </Button>
            </section>
          ) : (
            tree.browsers.map(browser => {
              const groupCollapsed = Boolean(collapsedGroups[browser.browserId]);
              const addingHere = newTabBrowserId === browser.browserId;
              return (
                <section
                  key={browser.browserId}
                  className="browser-rail__group"
                  aria-label={browser.browserName}
                >
                  <div className="browser-rail__group-header">
                    <button
                      type="button"
                      className="browser-rail__group-toggle"
                      aria-expanded={!groupCollapsed}
                      onClick={() => setCollapsedGroups(current => ({
                        ...current,
                        [browser.browserId]: !current[browser.browserId],
                      }))}
                    >
                      {groupCollapsed
                        ? <ChevronRight size={12} aria-hidden="true" />
                        : <ChevronDown size={12} aria-hidden="true" />}
                      <span className="browser-rail__group-name">{browser.browserName}</span>
                      <span className="browser-rail__group-count">({browser.tabs.length})</span>
                    </button>
                    <button
                      type="button"
                      className="browser-rail__group-add"
                      aria-label={`在 ${browser.browserName} 新建标签页`}
                      title={`在 ${browser.browserName} 新建标签页`}
                      onClick={() => startNewTab(browser.browserId)}
                    >
                      <Plus size={13} aria-hidden="true" />
                    </button>
                  </div>

                  {addingHere ? (
                    <form
                      noValidate
                      className="browser-rail__new-tab-form"
                      onSubmit={event => {
                        event.preventDefault();
                        void submitNewTab(browser.browserId, browser.browserName);
                      }}
                      onKeyDown={event => {
                        if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                        if (event.key === 'Escape') {
                          event.preventDefault();
                          event.stopPropagation();
                          setNewTabBrowserId(null);
                          setNewTabError('');
                        }
                      }}
                    >
                      <input
                        ref={newTabInputRef}
                        type="text"
                        inputMode="url"
                        aria-label="新标签页网址"
                        placeholder="https://example.com"
                        value={newTabUrl}
                        disabled={openingTab}
                        onChange={event => {
                          setNewTabUrl(event.target.value);
                          if (newTabError) setNewTabError('');
                        }}
                      />
                      <div className="browser-rail__new-tab-actions">
                        <Button type="submit" size="sm" disabled={openingTab}>打开</Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={openingTab}
                          onClick={() => {
                            setNewTabBrowserId(null);
                            setNewTabError('');
                          }}
                        >
                          取消
                        </Button>
                      </div>
                      {newTabError ? <p className="browser-rail__form-error" role="alert">{newTabError}</p> : null}
                    </form>
                  ) : null}

                  {!groupCollapsed ? (
                    <div className="browser-rail__tab-list">
                      {browser.tabs.map(tab => {
                        const isSelected = selectedTarget?.browserId === browser.browserId
                          && selectedTarget?.tabId === tab.tabId;
                        const safeFavicon = safeFaviconDataUrl(tab.favIconUrl);
                        const monogram = tabMonogram(tab.title, tab.url);
                        const title = tab.title || tab.url || `标签页 #${tab.tabId}`;
                        const statusText = tab.debuggerAttached
                          ? '接管中'
                          : isSelected
                            ? '目标'
                            : tab.active
                              ? '当前'
                              : '';
                        const statusTone = tab.debuggerAttached
                          ? 'attached'
                          : isSelected
                            ? 'target'
                            : tab.active
                              ? 'active'
                              : '';

                        return (
                          <button
                            key={`${browser.browserId}:${tab.tabId}`}
                            type="button"
                            className={`browser-rail__tab${isSelected ? ' browser-rail__tab--selected' : ''}`}
                            data-browser-id={browser.browserId}
                            data-tab-id={tab.tabId}
                            aria-pressed={isSelected}
                            title={tab.url ? `${title} (${tab.url})` : title}
                            onClick={() => {
                              setSelectedTarget({
                                browserId: browser.browserId,
                                tabId: tab.tabId,
                                browserName: browser.browserName,
                                title: tab.title,
                                url: tab.url,
                              });
                              if (page !== 'taskspace') setPage('taskspace');
                              if (drawerOpen) closeDrawer();
                            }}
                          >
                            {safeFavicon ? (
                              <img
                                className="browser-rail__favicon-img"
                                src={safeFavicon}
                                alt=""
                                aria-hidden="true"
                              />
                            ) : (
                              <span
                                className={`browser-rail__favicon-badge browser-rail__favicon-badge--${monogram.tone}`}
                                aria-hidden="true"
                              >
                                {monogram.label}
                              </span>
                            )}
                            <span className="browser-rail__tab-title">{title}</span>
                            {statusText ? (
                              <span className={`browser-rail__tab-state browser-rail__tab-state--${statusTone}`}>
                                <span className="browser-rail__tab-dot" aria-hidden="true" />
                                <span>{statusText}</span>
                              </span>
                            ) : null}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </section>
              );
            })
          )}
        </div>

        <div className="browser-rail__footer">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="browser-rail__foot-connect"
            aria-label="连接浏览器"
            onClick={() => {
              railDialogFocus.current.openedFromRail = true;
              setTaskRailOpen(false);
              setPairingOpen(true);
            }}
          >
            <PlugZap size={14} aria-hidden="true" />
            <span>连接浏览器</span>
          </Button>
          <div className="browser-rail__foot-icons">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              data-page="usage"
              className="browser-rail__foot-icon"
              aria-label="用量"
              title="用量"
              aria-current={page === 'usage' ? 'page' : undefined}
              onClick={() => navigatePage('usage')}
            >
              <ChartNoAxesColumnIncreasing size={15} aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              id="open-settings"
              className="browser-rail__foot-icon"
              aria-label="设置"
              title="设置"
              aria-haspopup="dialog"
              aria-controls="settings-dialog"
              onClick={() => {
                railDialogFocus.current.openedFromRail = true;
                setTaskRailOpen(false);
                openSettings('general');
              }}
            >
              <Settings2 size={15} aria-hidden="true" />
            </Button>
          </div>
        </div>
      </aside>

      {drawerOpen ? (
        <button
          type="button"
          className="browser-rail__backdrop"
          aria-label="关闭侧边栏"
          onClick={closeDrawer}
        />
      ) : null}

      <Dialog open={pairingOpen} onOpenChange={setPairingOpen}>
        <DialogContent id="browser-pairing-dialog" aria-label="连接浏览器">
          <DialogHeader>
            <DialogTitle>连接日常浏览器</DialogTitle>
            <DialogDescription>
              将本地 Chromium 扩展接入当前桌面桥接后，即可在左侧选择标签页并实时查看画面。
            </DialogDescription>
          </DialogHeader>
          <PairingGuideDetails tree={tree} bridgeInfo={bridgeInfo} onCopy={copyText} />
          <div className="browser-rail__pairing-dialog-actions">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                void browserTreeQuery.refetch();
                void bridgeInfoQuery.refetch();
              }}
            >
              <RefreshCw size={14} aria-hidden="true" />
              <span>刷新连接状态</span>
            </Button>
            <DialogClose asChild>
              <Button type="button">完成</Button>
            </DialogClose>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
