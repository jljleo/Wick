import { useEffect, useState } from 'react';
import { Check, Copy, Globe } from 'reicon-react';
import { getDesktopApi } from '../lib/bridge.ts';
import { cn } from '../lib/cn.ts';
import { formatUiError } from '../lib/errors.ts';
import { Badge } from '../components/ui/badge.tsx';
import { Button } from '../components/ui/button.tsx';
import { Input } from '../components/ui/input.tsx';
import { useAppStore } from '../store/app-store.ts';

function normalizeBrowserUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) return trimmed;
  if (/^[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}([/:?#]|$)/.test(trimmed) || /^localhost(:\d+)?([/:?#]|$)/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return trimmed;
}

export function BrowserSection() {
  const tree = useAppStore(state => state.browserTree);
  const info = useAppStore(state => state.browserBridgeInfo);
  const refresh = useAppStore(state => state.refreshBrowser);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedPath, setCopiedPath] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const pendingCount = tree?.pendingPairings.length ?? 0;
  useEffect(() => {
    if (!pendingCount) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [pendingCount]);

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return false;
    setBusy(true);
    setError('');
    try {
      await action();
      await refresh();
      return true;
    } catch (caught) {
      setError(formatUiError(caught).message);
      return false;
    } finally {
      setBusy(false);
    }
  };

  const connectedCount = tree?.browsers.length ?? 0;
  const statusText = !info?.running
    ? '桥接服务未运行'
    : connectedCount > 0
      ? `● 已连接 ${connectedCount} 个浏览器 · 端口 ${info.port}`
      : `桥接服务就绪（端口 ${info.port}）· 等待浏览器连接`;

  return (
    <section className="settings-section space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="m-0 text-[22px] font-semibold tracking-tight text-[var(--text-primary)]">日常浏览器</h1>
        <Badge
          variant={!info?.running ? 'idle' : connectedCount > 0 ? 'done' : 'accent'}
          className={info?.running && connectedCount > 0 ? 'browser-live' : undefined}
        >
          {statusText}
        </Badge>
      </div>
      {error && (
        <p role="alert" className="settings-error m-0 rounded-lg bg-[rgba(240,110,123,0.1)] px-4 py-2.5 text-[12.5px] text-[var(--status-red)]">
          {error}
        </p>
      )}

      <section className="space-y-3.5">
        <div className="flex items-center justify-between gap-3">
          <h2 className="m-0 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">扩展安装</h2>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => void run(() => getDesktopApi().revealBrowserExtension())}
          >
            打开扩展目录
          </Button>
        </div>
        {info?.error && (
          <p role="alert" className="settings-warning m-0 rounded-lg bg-[var(--accent-soft)] px-3 py-2 text-[12.5px] text-[var(--status-amber)]">
            {info.error}
          </p>
        )}
        <ol className="m-0 list-decimal space-y-1 pl-5 text-[12.5px] text-[var(--text-secondary)]">
          <li>在 Chrome 或 Edge 地址栏打开 <code className="rounded bg-[var(--bg-elevated)] px-1.5 py-0.5 text-[11.5px] text-[var(--text-primary)]">chrome://extensions</code></li>
          <li>开启右上角「开发者模式」开关</li>
          <li>点击「加载已解压的扩展程序」，选择下方扩展目录完成配对</li>
        </ol>
        {info?.extensionPath && (
          <div className="group flex items-center justify-between gap-2 rounded-lg bg-[var(--bg-elevated)]/55 px-3 py-2 text-[12px]">
            <code className="min-w-0 flex-1 truncate font-mono text-[var(--text-secondary)]" title={info.extensionPath}>
              {info.extensionPath}
            </code>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              className={cn(
                'shrink-0 transition-opacity',
                copiedPath
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
              )}
              onClick={() => {
                void navigator.clipboard
                  ?.writeText(info.extensionPath)
                  .then(() => {
                    setCopiedPath(true);
                    setTimeout(() => setCopiedPath(false), 2000);
                  })
                  .catch(() => setError('复制扩展路径失败，请手动打开目录。'));
              }}
            >
              {copiedPath ? <Check size={11} aria-hidden="true" /> : <Copy size={11} aria-hidden="true" />}
              <span>{copiedPath ? '已复制路径' : '复制路径'}</span>
            </Button>
          </div>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="m-0 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">配对请求</h2>
        {tree?.pendingPairings.length ? (
          <div className="space-y-1">
            {tree.pendingPairings.map(pairing => {
              const remainingSeconds = Math.max(0, Math.ceil((pairing.expiresAt - now) / 1000));
              return (
                <div className="settings-row -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--bg-hover)]/45" key={pairing.requestId}>
                  <span className="text-[13px] text-[var(--text-primary)]">
                    {pairing.browserName} · 核对码{' '}
                    <strong className="rounded bg-[var(--bg-elevated)] px-2 py-0.5 font-mono text-[var(--accent-text)]">
                      {pairing.verificationCode}
                    </strong>
                    <span className="ml-2 text-[11.5px] text-[var(--text-muted)] tabular-nums">
                      {remainingSeconds > 0 ? `剩余 ${remainingSeconds}s` : '已过期'}
                    </span>
                  </span>
                  <div className="settings-actions flex items-center gap-2">
                    <Button
                      type="button"
                      variant="primary"
                      size="xs"
                      disabled={busy}
                      onClick={() => void run(() => getDesktopApi().respondBrowserPairing({ requestId: pairing.requestId, approved: true }))}
                    >
                      允许配对
                    </Button>
                    <Button
                      type="button"
                      variant="secondary"
                      size="xs"
                      disabled={busy}
                      onClick={() => void run(() => getDesktopApi().respondBrowserPairing({ requestId: pairing.requestId, approved: false }))}
                    >
                      拒绝
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <p className="m-0 text-[13px] text-[var(--text-muted)]">暂无配对请求</p>
        )}
        <p className="settings-hint m-0 text-[12px] text-[var(--text-muted)]">
          若配对被拒绝、已过期或处于冷却，冷却结束后请回到浏览器扩展重新申请配对。
        </p>
      </section>

      <section className="space-y-3">
        <h2 className="m-0 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">已配对浏览器</h2>
        {info?.pairedBrowsers.length ? (
          <div className="space-y-1">
            {info.pairedBrowsers.map(browser => (
              <div className="settings-row group -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-2 transition-colors hover:bg-[var(--bg-hover)]/45" key={browser.browserId}>
                <div className="flex items-center gap-2 text-[13px] text-[var(--text-primary)]">
                  <Globe size={14} className="text-[var(--text-muted)]" aria-hidden="true" />
                  <span>
                    {browser.browserName} · {browser.connected ? '已连接' : '离线'}
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  className="text-[var(--status-red)] opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                  onClick={() => void run(() => getDesktopApi().revokeBrowserPairing({ browserId: browser.browserId }))}
                >
                  撤销配对
                </Button>
              </div>
            ))}
          </div>
        ) : (
          <p className="m-0 text-[13px] text-[var(--text-muted)]">暂无已配对浏览器</p>
        )}
      </section>

      <section className="space-y-4">
        <h2 className="m-0 text-[13px] font-semibold tracking-tight text-[var(--text-secondary)]">打开的网页</h2>
        {tree?.browsers.length ? (
          <div className="space-y-6">
            {tree.browsers.map(browser => (
              <div key={browser.browserId} className="space-y-2.5">
                <h3 className="m-0 text-[13.5px] font-semibold text-[var(--text-primary)]">{browser.browserName}</h3>
                <div className="space-y-0.5">
                  {browser.tabs.map(tab => (
                    <div className="settings-row group -mx-2 flex items-center justify-between gap-3 rounded-lg px-2 py-1.5 transition-colors hover:bg-[var(--bg-hover)]/45" key={tab.tabId}>
                      <span className="min-w-0 truncate text-[12.5px] text-[var(--text-secondary)]">
                        {tab.title || tab.url}
                      </span>
                      <Button
                        type="button"
                        variant="secondary"
                        size="xs"
                        disabled={busy}
                        className="shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100"
                        onClick={() => void run(() => getDesktopApi().focusBrowserTab({ browserId: browser.browserId, tabId: tab.tabId }))}
                      >
                        切换至此标签
                      </Button>
                    </div>
                  ))}
                </div>
                <form
                  className="settings-actions flex items-center gap-2 pt-1"
                  onSubmit={event => {
                    event.preventDefault();
                    const url = normalizeBrowserUrl(urls[browser.browserId] ?? '');
                    if (!url) return;
                    void run(() => getDesktopApi().openBrowserTab({ browserId: browser.browserId, url })).then(ok => {
                      if (ok) setUrls(current => ({ ...current, [browser.browserId]: '' }));
                    });
                  }}
                >
                  <Input
                    aria-label={`新网页链接 ${browser.browserName}`}
                    value={urls[browser.browserId] ?? ''}
                    onChange={event => setUrls(current => ({ ...current, [browser.browserId]: event.target.value }))}
                    placeholder="输入网址，如 example.com 或 https://..."
                    className="flex-1"
                  />
                  <Button type="submit" variant="primary" size="md" disabled={busy || !urls[browser.browserId]?.trim()}>
                    打开网页
                  </Button>
                </form>
              </div>
            ))}
          </div>
        ) : (
          <p className="m-0 text-[13px] text-[var(--text-muted)]">暂无已连接的网页</p>
        )}
      </section>

      <p className="settings-note m-0 text-[12px] text-[var(--text-muted)]">
        暂停、停止、归档、删除任务或退出 WALLA 时，不会关闭你的浏览器或已有标签页。
      </p>
    </section>
  );
}
