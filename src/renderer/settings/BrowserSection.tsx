import { useState } from 'react';
import { getDesktopApi } from '../lib/bridge.ts';
import { formatUiError } from '../lib/errors.ts';
import { useAppStore } from '../store/app-store.ts';

export function BrowserSection() {
  const tree = useAppStore(state => state.browserTree);
  const info = useAppStore(state => state.browserBridgeInfo);
  const refresh = useAppStore(state => state.refreshBrowser);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); await refresh(); } catch (caught) { setError(formatUiError(caught).message); }
    finally { setBusy(false); }
  };
  return <section className="settings-section"><h1>日常浏览器</h1>
    {error && <p role="alert" className="settings-error">{error}</p>}
    <div className="settings-card"><h2>连接状态</h2><p className={info?.running ? 'browser-live' : undefined}>{info?.running ? `● 已运行 · 端口 ${info.port}` : '未连接'}</p>
      {info?.error && <p role="alert" className="settings-warning">{info.error}</p>}
      <button type="button" disabled={busy} onClick={() => void run(() => getDesktopApi().revealBrowserExtension())}>打开扩展目录</button><span className="settings-hint">在浏览器中加载扩展后核对配对码。</span>
    </div>
    <div className="settings-card"><h2>配对请求</h2>{tree?.pendingPairings.length ? tree.pendingPairings.map(pairing => <div className="settings-row" key={pairing.requestId}>
      <span>{pairing.browserName} · 核对码 <strong>{pairing.verificationCode}</strong></span><div className="settings-actions">
        <button type="button" disabled={busy} onClick={() => void run(() => getDesktopApi().respondBrowserPairing({ requestId: pairing.requestId, approved: true }))}>允许配对</button>
        <button type="button" disabled={busy} onClick={() => void run(() => getDesktopApi().respondBrowserPairing({ requestId: pairing.requestId, approved: false }))}>拒绝</button>
      </div></div>) : <p>暂无配对请求</p>}</div>
    <div className="settings-card"><h2>已配对浏览器</h2>{info?.pairedBrowsers.length ? info.pairedBrowsers.map(browser => <div className="settings-row" key={browser.browserId}><span>{browser.browserName} · {browser.connected ? '已连接' : '离线'}</span><button type="button" disabled={busy} onClick={() => void run(() => getDesktopApi().revokeBrowserPairing({ browserId: browser.browserId }))}>撤销配对</button></div>) : <p>暂无已配对浏览器</p>}</div>
    <div className="settings-card"><h2>打开的网页</h2>{tree?.browsers.length ? tree.browsers.map(browser => <div key={browser.browserId}><h3>{browser.browserName}</h3>
      {browser.tabs.map(tab => <div className="settings-row" key={tab.tabId}><span>{tab.title || tab.url}</span><button type="button" disabled={busy} onClick={() => void run(() => getDesktopApi().focusBrowserTab({ browserId: browser.browserId, tabId: tab.tabId }))}>切换至此标签</button></div>)}
      <form className="settings-actions" onSubmit={event => { event.preventDefault(); const url = urls[browser.browserId]?.trim(); if (url) void run(() => getDesktopApi().openBrowserTab({ browserId: browser.browserId, url })); }}>
        <input aria-label={`新网页链接 ${browser.browserName}`} value={urls[browser.browserId] ?? ''} onChange={event => setUrls(current => ({ ...current, [browser.browserId]: event.target.value }))} placeholder="输入网页链接" />
        <button type="submit" disabled={busy || !urls[browser.browserId]?.trim()}>打开网页</button>
      </form>
    </div>) : <p>暂无已连接的网页</p>}</div>
    <p className="settings-note">暂停、停止、归档、删除任务或退出 WALLA 时，不会关闭你的浏览器或已有标签页。</p>
  </section>;
}
