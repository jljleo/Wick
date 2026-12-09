import { useCallback, useEffect, useRef, useState } from 'react';
import { Box, Moon, Refresh, Sidebar, Sun, X } from 'reicon-react';
import type { MainWindowView, SettingsSection } from '../electron/contract.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { QuickLookView } from './components/QuickLookView.tsx';
import { Button } from './components/ui/button.tsx';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
} from './components/ui/dialog.tsx';
import { SegmentedTabsList, SegmentedTabsTrigger, Tabs } from './components/ui/tabs.tsx';
import { AppTooltip, TooltipProvider } from './components/ui/tooltip.tsx';
import { CompanionRoot } from './companion/CompanionRoot.tsx';
import { getDesktopApi } from './lib/bridge.ts';
import { cn } from './lib/cn.ts';
import { resolveWindowRole } from './lib/window-role.ts';
import { useAppStore } from './store/app-store.ts';
import { SettingsView } from './settings/SettingsView.tsx';
import { WorkbenchView } from './workbench/WorkbenchView.tsx';

function AppContent() {
  const bootstrap = useAppStore(state => state.bootstrap);
  const bootstrapFailed = useAppStore(state => state.bootstrapFailed);
  const hydrated = useAppStore(state => state.hydrated);
  const error = useAppStore(state => state.lastError);
  const clearError = useAppStore(state => state.clearError);
  const reloadAll = useAppStore(state => state.reloadAll);
  const retryLastError = useAppStore(state => state.retryLastError);
  const companion = useAppStore(state => state.companionState);
  const workspace = useAppStore(state => state.workspace);
  const browser = useAppStore(state => state.browserBridgeInfo);
  const navigation = useAppStore(state => state.activeNavigation);
  const clearNavigation = useAppStore(state => state.clearNavigation);
  const voiceState = useAppStore(state => state.voiceState);

  const [view, setView] = useState<MainWindowView>('workbench');
  const [settingsVisited, setSettingsVisited] = useState(false);
  const [settingsTaskId, setSettingsTaskId] = useState<string | null>(null);
  const [section, setSection] = useState<SettingsSection>('model-usage');
  const [taskId, setTaskId] = useState<string | null>(null);
  const [quickLookTaskId, setQuickLookTaskId] = useState<string | null>(null);
  const [quickLookDraftDirty, setQuickLookDraftDirty] = useState(false);
  const [quickLookHint, setQuickLookHint] = useState('');
  const quickLookEscapeAt = useRef(0);
  const quickLookHintTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [todoPanelOpen, setTodoPanelOpen] = useState(true);
  const [startupError, setStartupError] = useState('');
  const cleanupRef = useRef<(() => void) | undefined>(undefined);
  const role = resolveWindowRole(window.location.search);

  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  const runBootstrap = useCallback(async () => {
    cleanupRef.current?.();
    setStartupError('');
    try {
      const cleanup = await bootstrap();
      if (!mountedRef.current) { cleanup(); return; }
      cleanupRef.current = cleanup;
    } catch {
      // 卸载后到达的失败不得把状态写回，否则会覆盖下一次真实结果。
      if (!mountedRef.current) return;
      setStartupError('无法连接桌面服务，请重新启动或重连 WALLA。');
    }
  }, [bootstrap]);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      try {
        const cleanup = await bootstrap();
        if (mounted) cleanupRef.current = cleanup;
        else cleanup();
      } catch {
        if (mounted) setStartupError('无法连接桌面服务，请重新启动或重连 WALLA。');
      }
    })();
    return () => {
      mounted = false;
      cleanupRef.current?.();
      cleanupRef.current = undefined;
    };
  }, [bootstrap]);

  useEffect(() => {
    if (companion?.todoPanelOpen !== undefined) setTodoPanelOpen(companion.todoPanelOpen);
  }, [companion?.todoPanelOpen]);

  useEffect(() => {
    if (!navigation) return;
    // A dirty QuickLook survives unrelated navigation; only an explicit other view/task discards it.
    if (navigation.view !== view || (navigation.taskId !== undefined && navigation.taskId !== quickLookTaskId)) {
      setQuickLookTaskId(null);
      setQuickLookDraftDirty(false);
    }
    setView(navigation.view);
    setSettingsTaskId(navigation.view === 'settings' ? navigation.taskId ?? null : null);
    if (navigation.taskId) setTaskId(navigation.taskId);
    if (navigation.resetTask) {
      setTaskId(null);
      setQuickLookTaskId(null);
      setQuickLookDraftDirty(false);
    }
    if (navigation.settingsSection) setSection(navigation.settingsSection);
    clearNavigation();
  }, [navigation, clearNavigation, quickLookTaskId, view]);

  useEffect(() => {
    if (view === 'settings') setSettingsVisited(true);
  }, [view]);

  useEffect(() => {
    if (taskId && workspace && !workspace.tasks.some(task => task.id === taskId)) {
      setTaskId(null);
    }
  }, [taskId, workspace]);

  const toggleTodoPanel = useCallback(() => {
    setTodoPanelOpen(current => {
      const next = !current;
      void getDesktopApi().setAppPreferences({ todoPanelOpen: next }).catch(() => {});
      return next;
    });
  }, []);

  useEffect(() => {
    if (role === 'companion') return;
    const cancelVoiceOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      const phase = voiceState?.phase;
      // 任何语音错误都必须能被 Esc 收起，不能只看 error 是否自带动作。
      if (phase === 'starting' || phase === 'listening' || phase === 'transcribing' || phase === 'error') {
        event.preventDefault();
        void getDesktopApi().cancelVoiceCapture().catch(() => {});
      }
    };
    window.addEventListener('keydown', cancelVoiceOnEscape);
    return () => window.removeEventListener('keydown', cancelVoiceOnEscape);
  }, [role, voiceState?.phase]);

  useEffect(() => {
    if (role === 'companion') return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || quickLookTaskId !== null) return;
      // 弹窗打开时快捷键必须让位，否则 Cmd+1/2 会在确认框后面偷偷切视图。
      if (document.querySelector('[role="dialog"]')) return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      if (event.key === '1') {
        event.preventDefault();
        setView('workbench');
      } else if (event.key === '2') {
        event.preventDefault();
        setView('settings');
      } else if (event.key === '\\' && view === 'workbench') {
        event.preventDefault();
        toggleTodoPanel();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [role, view, quickLookTaskId, toggleTodoPanel]);

  useEffect(() => () => {
    if (quickLookHintTimer.current) clearTimeout(quickLookHintTimer.current);
  }, []);

  if (startupError) {
    if (role === 'companion') {
      return (
        <main data-island-hit="true" className="companion-root island-root items-center">
          <section className="island-shell island-form-pill island-bootstrap">
            <div role="alert" className="companion-card island-bootstrap-card">
              <span>连接中断</span>
              <Button type="button" variant="secondary" size="xs" onClick={() => void runBootstrap()}>
                重连
              </Button>
            </div>
          </section>
        </main>
      );
    }
    return (
      <main role="alert" className="flex h-full flex-col items-center justify-center gap-3 bg-[var(--bg-app)] p-6 text-center text-[var(--text-primary)]">
        <p className="m-0 text-[14px] text-[var(--status-red)]">{startupError}</p>
        <div className="flex items-center gap-2">
          <Button type="button" variant="primary" size="sm" onClick={() => void runBootstrap()}>
            重新连接
          </Button>
          <Button type="button" variant="secondary" size="sm" onClick={() => window.location.reload()}>
            重新加载
          </Button>
        </div>
      </main>
    );
  }

  if (role === 'companion') return <CompanionRoot />;

  const isMac = /mac/i.test(navigator.platform || navigator.userAgent);
  const effectiveTheme = companion?.theme ?? window.goallead?.initialTheme ?? 'dark';
  const openSettings = (next: SettingsSection = 'model-usage') => {
    setSettingsTaskId(null);
    setSection(next);
    setView('settings');
  };
  const closeQuickLook = () => {
    setQuickLookTaskId(null);
    setQuickLookDraftDirty(false);
    setQuickLookHint('');
    quickLookEscapeAt.current = 0;
  };
  const flashQuickLookHint = (message: string) => {
    setQuickLookHint(message);
    if (quickLookHintTimer.current) clearTimeout(quickLookHintTimer.current);
    quickLookHintTimer.current = setTimeout(() => {
      quickLookHintTimer.current = null;
      setQuickLookHint('');
    }, 2400);
  };
  const browserCount = browser?.pairedBrowsers.length ?? 0;
  const browserOnline = Boolean(browser?.running && browserCount > 0);

  return (
    <TooltipProvider delayDuration={350}>
      <div className="app-shell flex h-full min-w-0 flex-col overflow-hidden bg-[var(--bg-app)] text-[var(--text-primary)]">
        <header
          className={cn(
            'app-topbar flex h-[44px] shrink-0 items-center justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] pr-4 select-none',
            isMac ? 'pl-[76px]' : 'pl-4',
          )}
        >
          <nav aria-label="主导航" className="flex items-center gap-3">
            <h1 className="app-brand m-0 flex items-center gap-2 text-[14px] font-semibold tracking-[0.06em] text-[var(--text-primary)]">
              <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg bg-[var(--accent-soft)] text-[var(--accent-text)]">
                <Box size={14} aria-hidden="true" />
              </span>
              <span>WALLA</span>
            </h1>
            <Tabs value={view} onValueChange={value => {
              setSettingsTaskId(null);
              setView(value === 'settings' ? 'settings' : 'workbench');
            }}>
              <SegmentedTabsList aria-label="视图切换">
                <SegmentedTabsTrigger value="workbench" data-testid="nav-workbench">
                  工作台
                </SegmentedTabsTrigger>
                <SegmentedTabsTrigger value="settings" data-testid="nav-settings">
                  设置
                </SegmentedTabsTrigger>
              </SegmentedTabsList>
            </Tabs>
          </nav>

          <div className="topbar-actions flex items-center gap-1.5">
            <AppTooltip label={browserOnline ? `已连接 ${browserCount} 个浏览器` : browser?.running ? '浏览器未配对，点击配置' : '浏览器桥接未运行'}>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => openSettings('browser')}
                className="gap-2 tabular-nums"
              >
                <span aria-hidden="true" className={`browser-dot${browserOnline ? ' is-online' : ''}`} />
                <span>浏览器 {browserCount}</span>
              </Button>
            </AppTooltip>

            <AppTooltip label={effectiveTheme === 'light' ? '切换深色主题' : '切换浅色主题'}>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={effectiveTheme === 'light' ? '切换深色主题' : '切换浅色主题'}
                onClick={() =>
                  void getDesktopApi()
                    .setAppPreferences({ theme: effectiveTheme === 'light' ? 'dark' : 'light' })
                    .catch(() => {})
                }
              >
                {effectiveTheme === 'light' ? <Moon size={16} aria-hidden="true" /> : <Sun size={16} aria-hidden="true" />}
              </Button>
            </AppTooltip>

            {view === 'workbench' && (
              <AppTooltip label="切换任务面板" shortcut="⌘\">
                <Button
                  type="button"
                  variant={todoPanelOpen ? 'subtle' : 'ghost'}
                  size="icon-sm"
                  aria-label="切换任务面板"
                  aria-pressed={todoPanelOpen}
                  onClick={toggleTodoPanel}
                >
                  <Sidebar size={16} aria-hidden="true" />
                </Button>
              </AppTooltip>
            )}
          </div>
        </header>

        {error && (
          <div
            role="alert"
            className="app-error flex items-center justify-between gap-3 border-b border-[var(--danger-border)] bg-[var(--danger-soft)] px-4 py-2 text-[12px] text-[var(--status-red)]"
          >
            <span className="min-w-0 truncate">{error}</span>
            <div className="flex shrink-0 items-center gap-1.5">
              <Button type="button" variant="secondary" size="xs" onClick={() => void (bootstrapFailed ? reloadAll() : retryLastError())}>
                <Refresh size={11} aria-hidden="true" />
                <span>重试</span>
              </Button>
              <Button type="button" variant="ghost" size="icon-sm" aria-label="关闭错误提示" className="h-6 w-6" onClick={clearError}>
                <X size={12} aria-hidden="true" />
              </Button>
            </div>
          </div>
        )}

        {!hydrated && (
          <div role="status" className="flex flex-1 items-center justify-center p-6 text-[var(--text-secondary)]">
            正在加载 WALLA…
          </div>
        )}

        <div className={hydrated ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'} hidden={!hydrated}>
          <div className={view === 'workbench' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'} hidden={view !== 'workbench'}>
            <WorkbenchView
              selectedTaskId={taskId}
              onSelectTask={setTaskId}
              onOpenSettings={openSettings}
              todoPanelOpen={todoPanelOpen}
              onOpenQuickLook={setQuickLookTaskId}
              active={view === 'workbench'}
            />
          </div>
          {settingsVisited && (
            <div className={view === 'settings' ? 'flex min-h-0 flex-1 flex-col overflow-hidden' : 'hidden'} hidden={view !== 'settings'}>
              <SettingsView section={section} onSelectSection={setSection} modelTaskId={settingsTaskId ?? undefined} />
            </div>
          )}
        </div>

        <Dialog
          open={quickLookTaskId !== null}
          onOpenChange={open => {
            if (!open) closeQuickLook();
          }}
        >
          <DialogPortal>
            <DialogOverlay />
            <DialogContent
              className="h-[min(560px,90vh)] w-[min(680px,90vw)] overflow-hidden p-0"
              onEscapeKeyDown={event => {
                if (!quickLookDraftDirty) return;
                const now = Date.now();
                if (now - quickLookEscapeAt.current <= 1800) {
                  quickLookEscapeAt.current = 0;
                  setQuickLookHint('');
                  return;
                }
                quickLookEscapeAt.current = now;
                event.preventDefault();
                flashQuickLookHint('草稿已保留：再按一次 Esc 放弃草稿并关闭');
              }}
              onPointerDownOutside={event => {
                if (!quickLookDraftDirty) return;
                event.preventDefault();
                flashQuickLookHint('草稿已保留：再按一次 Esc 放弃草稿并关闭');
              }}
              onInteractOutside={event => {
                if (!quickLookDraftDirty) return;
                event.preventDefault();
                flashQuickLookHint('草稿已保留：再按一次 Esc 放弃草稿并关闭');
              }}
            >
              {quickLookHint && (
                <div
                  role="status"
                  className="pointer-events-none absolute inset-x-0 bottom-3 z-[95] mx-auto w-fit max-w-[calc(100%_-_32px)] rounded-lg bg-[var(--bg-elevated)] px-3 py-1.5 text-[12px] text-[var(--text-primary)] shadow-[var(--shadow-popover)]"
                >
                  {quickLookHint}
                </div>
              )}
              <DialogTitle className="sr-only">任务预览</DialogTitle>
              <DialogDescription className="sr-only">查看任务结果并继续追问</DialogDescription>
              {quickLookTaskId && (
                <QuickLookView
                  taskId={quickLookTaskId}
                  onClose={closeQuickLook}
                  onDraftDirtyChange={setQuickLookDraftDirty}
                />
              )}
            </DialogContent>
          </DialogPortal>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}

export function App() {
  const island = /[?&]window=companion/.test(window.location.search);
  return (
    <ErrorBoundary variant={island ? 'island' : 'app'}>
      <AppContent />
    </ErrorBoundary>
  );
}
