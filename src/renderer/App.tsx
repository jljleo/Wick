import { useEffect, useState } from 'react';
import * as Tabs from '@radix-ui/react-tabs';
import * as Dialog from '@radix-ui/react-dialog';
import { Box, Layout, Moon, Sidebar, Sun } from 'reicon-react';
import type { MainWindowView, SettingsSection } from '../electron/contract.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { QuickLookView } from './components/QuickLookView.tsx';
import { CompanionRoot } from './companion/CompanionRoot.tsx';
import { getDesktopApi } from './lib/bridge.ts';
import { resolveWindowRole } from './lib/window-role.ts';
import { useAppStore } from './store/app-store.ts';
import { SettingsView } from './settings/SettingsView.tsx';
import { WorkbenchView } from './workbench/WorkbenchView.tsx';
import './settings/settings.css';

function AppContent() {
  const bootstrap = useAppStore(state => state.bootstrap);
  const hydrated = useAppStore(state => state.hydrated);
  const error = useAppStore(state => state.lastError);
  const companion = useAppStore(state => state.companionState);
  const browser = useAppStore(state => state.browserBridgeInfo);
  const navigation = useAppStore(state => state.activeNavigation);
  const clearNavigation = useAppStore(state => state.clearNavigation);
  const [view, setView] = useState<MainWindowView>('workbench');
  const [section, setSection] = useState<SettingsSection>('model-usage');
  const [taskId, setTaskId] = useState<string | null>(null);
  const [quickLookTaskId, setQuickLookTaskId] = useState<string | null>(null);
  const [quickLookDraftDirty, setQuickLookDraftDirty] = useState(false);
  const [todoPanelOpen, setTodoPanelOpen] = useState(true);
  const [startupError, setStartupError] = useState('');
  useEffect(() => {
    let mounted = true;
    let unsubscribe: (() => void) | undefined;
    void bootstrap().then(cleanup => { if (mounted) unsubscribe = cleanup; else cleanup(); }).catch(() => { if (mounted) setStartupError('无法连接桌面服务，请重新启动 WALLA。'); });
    return () => { mounted = false; unsubscribe?.(); };
  }, [bootstrap]);
  useEffect(() => {
    if (!navigation) return;
    setView(navigation.view);
    if (navigation.taskId) setTaskId(navigation.taskId);
    if (navigation.settingsSection) setSection(navigation.settingsSection);
    clearNavigation();
  }, [navigation, clearNavigation]);
  if (startupError) return <main role="alert">{startupError}</main>;
  const role = resolveWindowRole(window.location.search);
  if (role === 'companion') return <CompanionRoot />;
  const openSettings = (next: SettingsSection = 'model-usage') => { setSection(next); setView('settings'); };
  const closeQuickLook = () => { setQuickLookTaskId(null); setQuickLookDraftDirty(false); };
  return <div className="app-shell">
    <header className="app-topbar">
      <nav aria-label="主导航"><h1 className="app-brand"><Box aria-hidden="true" />WALLA</h1><Tabs.Root value={view} onValueChange={value => setView(value === 'settings' ? 'settings' : 'workbench')}><Tabs.List aria-label="主导航" className="topbar-tabs"><Tabs.Trigger value="workbench" data-testid="nav-workbench">工作台</Tabs.Trigger><Tabs.Trigger value="settings" data-testid="nav-settings">设置</Tabs.Trigger></Tabs.List></Tabs.Root></nav>
      <div className="topbar-actions">
        <button type="button" className="btn btn-ghost" onClick={() => openSettings('browser')}><span className={`browser-dot${browser?.running && browser.pairedBrowsers.length > 0 ? ' is-online' : ''}`} />浏览器 {browser?.pairedBrowsers.length ?? 0}</button>
        <button type="button" className="btn btn-icon" aria-label={companion?.theme === 'light' ? '切换深色主题' : '切换浅色主题'} onClick={() => void getDesktopApi().setAppPreferences({ theme: companion?.theme === 'light' ? 'dark' : 'light' })}>{companion?.theme === 'light' ? <Moon aria-hidden="true" /> : <Sun aria-hidden="true" />}</button>
        {view === 'workbench' && <button type="button" className="btn btn-icon" aria-label="切换任务面板" aria-pressed={todoPanelOpen} onClick={() => setTodoPanelOpen(value => !value)}><Sidebar aria-hidden="true" /></button>}
        <button type="button" className="btn btn-icon" aria-label="唤出投喂口" onClick={() => void getDesktopApi().setCompanionMode({ mode: 'command', focus: true })}><Layout aria-hidden="true" /></button>
      </div>
    </header>
    {error && <div role="alert" className="app-error">{error}</div>}
    {!hydrated && <div role="status" className="app-loading">正在加载 WALLA…</div>}
    <div className="app-content" hidden={!hydrated}>
      <div className="app-workbench" hidden={view !== 'workbench'}><WorkbenchView selectedTaskId={taskId} onSelectTask={setTaskId} onOpenSettings={openSettings} todoPanelOpen={todoPanelOpen} onOpenQuickLook={setQuickLookTaskId} /></div>
      {view === 'settings' && <SettingsView section={section} onSelectSection={setSection} />}
    </div>
    <Dialog.Root open={quickLookTaskId !== null} onOpenChange={open => { if (!open) closeQuickLook(); }}><Dialog.Portal><Dialog.Overlay className="quick-look-overlay" /><Dialog.Content className="quick-look-dialog" onEscapeKeyDown={event => { if (quickLookDraftDirty) event.preventDefault(); }}><Dialog.Title className="sr-only">任务预览</Dialog.Title><Dialog.Description className="sr-only">查看任务结果并继续追问</Dialog.Description>{quickLookTaskId && <QuickLookView taskId={quickLookTaskId} onClose={closeQuickLook} onDraftDirtyChange={setQuickLookDraftDirty} onOpenInWorkbench={id => { setTaskId(id); setView('workbench'); closeQuickLook(); }} />}</Dialog.Content></Dialog.Portal></Dialog.Root>
  </div>;
}

export function App() { return <ErrorBoundary><AppContent /></ErrorBoundary>; }
