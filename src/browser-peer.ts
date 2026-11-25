import { randomUUID } from 'node:crypto';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowserAction, BrowserResultData } from './agent-contract.ts';
import type { BrowserBridgeServer } from './browser-bridge.ts';
import { BrowserDriver, StaleRefError, type BrowserScreencastFrame } from './browser-driver.ts';
import { UserError } from './domain.ts';

function singleLine(text: string, maxLength = 300): string {
  const line = text
    .split(/\r?\n/)
    .map(part => part.trim())
    .find(Boolean) ?? '';
  const collapsed = line.replace(/\s+/g, ' ').trim();
  return collapsed.length > maxLength ? `${collapsed.slice(0, maxLength - 1)}…` : collapsed;
}

export function summarizeBrowserAction(action: BrowserAction, data: BrowserResultData): string {
  let summary: string;
  switch (action.name) {
    case 'list_tabs':
      summary = `读取到 ${data.tree?.browsers.length ?? 0} 个浏览器`;
      break;
    case 'open_tab':
      summary = `打开标签页 ${data.tabId ?? ''} · ${action.url}`.trim();
      break;
    case 'focus_tab':
      summary = `聚焦标签页 ${action.tabId}`;
      break;
    case 'navigate':
      summary = `导航至 ${action.url}`;
      break;
    case 'observe': {
      const title = data.title ? singleLine(data.title, 120) : String(action.tabId);
      summary = data.screenshot ? `观察页面并截图 · ${title}` : `观察页面 · ${title}`;
      break;
    }
    case 'click': {
      const coords = data.x !== undefined && data.y !== undefined ? ` (${Math.round(data.x)}, ${Math.round(data.y)})` : '';
      summary = `点击 ${action.ref}${coords}`;
      break;
    }
    case 'fill': {
      const coords = data.x !== undefined && data.y !== undefined ? ` (${Math.round(data.x)}, ${Math.round(data.y)})` : '';
      summary = `填写 ${action.ref}${action.submit ? ' 并提交' : ''}${coords}`;
      break;
    }
    case 'press':
      summary = `按键 ${action.key}`;
      break;
    case 'scroll':
      summary = action.direction === 'down' ? '向下滚动' : '向上滚动';
      break;
    case 'wait_for':
      summary = 'text' in action ? `等待文本出现：${singleLine(action.text, 80)}` : `等待 ${action.ms} ms`;
      break;
  }
  return singleLine(summary, 300);
}

export function classifyBrowserError(
  action: BrowserAction,
  error: unknown,
  aborted: boolean,
): { code: string; message: string } {
  if (error instanceof StaleRefError || (error instanceof Error && 'code' in error && error.code === 'STALE_REF')) {
    return { code: 'STALE_REF', message: '页面引用已失效，请重新 observe。' };
  }
  if (aborted) {
    return { code: 'CANCELLED', message: '浏览器动作已停止。' };
  }
  const fallback = '浏览器动作失败，请检查连接与页面状态。';
  const sanitize = (raw: string): string => {
    const redacted = action.name === 'fill' && action.text.length >= 4 ? raw.replaceAll(action.text, '[已省略]') : raw;
    return singleLine(redacted, 300) || fallback;
  };
  if (error instanceof UserError) {
    const message = sanitize(error.message);
    if (error.status === 503 || error.message.includes('目标浏览器尚未连接')) {
      return { code: 'BRIDGE_UNAVAILABLE', message };
    }
    if (error.status === 404) {
      return { code: 'TAB_NOT_FOUND', message };
    }
    if (error.status === 504) {
      return { code: 'TIMEOUT', message };
    }
    return { code: 'BROWSER_ACTION_FAILED', message };
  }
  if (error instanceof Error) {
    const message = sanitize(error.message);
    const timeout = error.name === 'TimeoutError' || /\b(?:timed out|timeout)\b/i.test(message);
    return { code: timeout ? 'TIMEOUT' : 'BROWSER_ACTION_FAILED', message };
  }
  return { code: 'BROWSER_ACTION_FAILED', message: fallback };
}

export interface BrowserPeer {
  execute(action: BrowserAction): Promise<BrowserResultData>;
  close(): Promise<void>;
  currentTarget?(): { browserId: string; tabId: number } | undefined;
  onFrame?(listener: (frame: BrowserPeerFrame) => void): () => void;
}

export interface BrowserPeerFrame extends BrowserScreencastFrame {
  browserId: string;
  tabId: number;
}

export class BrowserPeerSession implements BrowserPeer {
  private current: { browserId: string; tabId: number; driver: Promise<BrowserDriver> } | undefined;
  private closing: Promise<void> | undefined;
  private busy = false;
  private streamDriver: BrowserDriver | undefined;
  private screencastSync: Promise<void> = Promise.resolve();
  private readonly frameListeners = new Set<(frame: BrowserPeerFrame) => void>();
  private readonly bridge: BrowserBridgeServer;
  private readonly directory: string;

  constructor(bridge: BrowserBridgeServer, directory: string) {
    this.bridge = bridge;
    this.directory = directory;
  }

  currentTarget(): { browserId: string; tabId: number } | undefined {
    const current = this.current;
    return current ? { browserId: current.browserId, tabId: current.tabId } : undefined;
  }

  onFrame(listener: (frame: BrowserPeerFrame) => void): () => void {
    if (this.closing) return () => {};
    this.frameListeners.add(listener);
    void this.syncScreencast();
    return () => {
      this.frameListeners.delete(listener);
      if (this.frameListeners.size === 0) void this.syncScreencast();
    };
  }

  async execute(action: BrowserAction): Promise<BrowserResultData> {
    if (this.closing) throw new Error('浏览器会话已关闭。');
    if (this.busy) throw new Error('浏览器动作正在执行。');
    this.busy = true;
    try {
      if (action.name === 'list_tabs') {
        const { running, port, error, browsers } = this.bridge.getTree();
        return { tree: { running, port, error, browsers } };
      }
      if (action.name === 'open_tab') return await this.bridge.openTab(action.browserId, action.url);
      if (action.name === 'focus_tab') {
        await this.bridge.focusTab(action.browserId, action.tabId);
        return {};
      }
      const previous = this.current;
      if (previous) {
        const sameTarget = previous.browserId === action.browserId && previous.tabId === action.tabId;
        let existing: BrowserDriver | null = null;
        try {
          existing = await previous.driver;
        } catch {
          if (this.current === previous) this.current = undefined;
        }
        if (existing && (!sameTarget || !existing.isConnected())) {
          if (this.current === previous) this.current = undefined;
          await this.screencastSync;
          if (sameTarget) await existing.close().catch(() => {});
          else await existing.close();
        }
      }
      if (this.closing) throw new Error('浏览器会话已关闭。');
      if (!this.current) {
        const driver = BrowserDriver.connect(this.bridge, action.browserId, action.tabId);
        this.current = { browserId: action.browserId, tabId: action.tabId, driver };
        void driver.catch(() => { if (this.current?.driver === driver) this.current = undefined; });
      }
      const currentEntry = this.current;
      const driver = await currentEntry.driver;
      if (this.closing) throw new Error('浏览器会话已关闭。');
      await this.syncScreencast();
      try {
        switch (action.name) {
          case 'navigate': await driver.navigate(action.url); return {};
          case 'click': return await driver.click(action.ref);
          case 'fill': return await driver.fill(action.ref, action.text, action.submit);
          case 'press': await driver.press(action.key); return {};
          case 'scroll': await driver.scroll(action.direction); return {};
          case 'wait_for': await driver.waitFor('text' in action ? { text: action.text } : { ms: action.ms }); return {};
          case 'observe': {
            const { screenshot, ...result } = await driver.observe(action.screenshot);
            if (!screenshot) return result;
            if (screenshot.length > 10 * 1024 * 1024) throw new Error('截图超过 10 MiB 大小限制。');
            const path = `browser-${randomUUID()}.png`;
            await writeFile(join(this.directory, path), screenshot, { flag: 'wx', mode: 0o600 });
            return { ...result, screenshot: path };
          }
        }
      } catch (error) {
        if (!driver.isConnected()) {
          if (this.current === currentEntry) this.current = undefined;
          await driver.close().catch(() => {});
        }
        throw error;
      }
    } finally {
      this.busy = false;
    }
  }

  close(): Promise<void> {
    return this.closing ??= (async () => {
      this.frameListeners.clear();
      const current = this.current;
      this.current = undefined;
      await this.syncScreencast();
      if (current) {
        const driver = await current.driver.catch(() => null);
        await driver?.close();
      }
    })();
  }

  private syncScreencast(): Promise<void> {
    const syncing = this.screencastSync.then(() => this.updateScreencast());
    this.screencastSync = syncing.catch(() => {});
    return syncing;
  }

  private async updateScreencast(): Promise<void> {
    const source = this.current;
    const driver = source && this.frameListeners.size > 0 && !this.closing
      ? await source.driver.catch(() => undefined)
      : undefined;
    if (!driver || this.current !== source || this.closing || this.frameListeners.size === 0) {
      const previous = this.streamDriver;
      this.streamDriver = undefined;
      await previous?.stopScreencast().catch(() => {});
      return;
    }
    if (this.streamDriver === driver) return;
    const previous = this.streamDriver;
    this.streamDriver = driver;
    await previous?.stopScreencast().catch(() => {});
    const target = { browserId: source!.browserId, tabId: source!.tabId };
    try {
      await driver.startScreencast(frame => {
        if (this.streamDriver !== driver || this.current !== source) return;
        for (const listener of this.frameListeners) {
          try { listener({ ...frame, ...target }); } catch { /* Keep streaming for other subscribers. */ }
        }
      });
    } catch {
      if (this.streamDriver === driver) this.streamDriver = undefined;
    }
  }
}
