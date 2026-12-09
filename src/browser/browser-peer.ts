import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BrowserAction, BrowserResultData } from './browser-bridge-contract.ts';
import type { BrowserBridgeServer } from './browser-bridge.ts';
import { BrowserDriver, StaleRefError } from './browser-driver.ts';
import { UserError } from '../storage/domain.ts';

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
      const opened = data.openedTab
        ? ` · 新标签 ${data.openedTab.tabId}${data.openedTab.title ? ` (${singleLine(data.openedTab.title, 60)})` : ''}`
        : '';
      summary = `点击 ${action.ref}${coords}${opened}`;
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
    const timeout = error.name === 'TimeoutError' || /\b(?:timed out|timeout)\b/i.test(message) || message.includes('超时') || message.includes('504');
    return { code: timeout ? 'TIMEOUT' : 'BROWSER_ACTION_FAILED', message };
  }
  return { code: 'BROWSER_ACTION_FAILED', message: fallback };
}

export interface BrowserPeer {
  execute(action: BrowserAction): Promise<BrowserResultData>;
  close(): Promise<void>;
  currentTarget?(): { browserId: string; tabId: number } | undefined;
  captureScreenshot?(): Promise<{ browserId: string; tabId: number; title?: string; url?: string; screenshot: string } | null>;
  createdTabs?(): Array<{ browserId: string; tabId: number }>;
  closeCreatedTabs?(): Promise<void>;
  activeForegroundTab?(): Promise<{ browserId: string; browserName: string; tabId: number; title: string; url: string } | null>;
}

export class BrowserPeerSession implements BrowserPeer {
  private current: { browserId: string; tabId: number; driver: Promise<BrowserDriver> } | undefined;
  private closing: Promise<void> | undefined;
  private busy = false;
  private readonly abortWaits = new Set<() => void>();
  private readonly bridge: BrowserBridgeServer;
  private readonly directory: string;
  private readonly openedTabWaitMs: number;
  private readonly createdTabIds = new Map<string, Set<number>>();

  constructor(bridge: BrowserBridgeServer, directory: string, options?: { openedTabWaitMs?: number }) {
    this.bridge = bridge;
    this.directory = directory;
    this.openedTabWaitMs = Math.max(0, options?.openedTabWaitMs ?? 150);
  }

  currentTarget(): { browserId: string; tabId: number } | undefined {
    const current = this.current;
    return current ? { browserId: current.browserId, tabId: current.tabId } : undefined;
  }

  async activeForegroundTab(): Promise<{ browserId: string; browserName: string; tabId: number; title: string; url: string } | null> {
    return this.bridge.getActiveForegroundTab();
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
      if (action.name === 'open_tab') {
        const result = await this.bridge.openTab(action.browserId, action.url, { background: action.background ?? true });
        this.trackCreatedTab(action.browserId, result.tabId);
        return result;
      }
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
      try {
        switch (action.name) {
          case 'navigate': await driver.navigate(action.url); return {};
          case 'click': {
            const result = await this.executeClick(driver, action.browserId, action.tabId, action.ref);
            if (result.openedTab) this.trackCreatedTab(action.browserId, result.openedTab.tabId);
            return result;
          }
          case 'fill': return await driver.fill(action.ref, action.text, action.submit);
          case 'press': await driver.press(action.key); return {};
          case 'scroll': await driver.scroll(action.direction); return {};
          case 'wait_for': await driver.waitFor('text' in action ? { text: action.text } : { ms: action.ms }); return {};
          case 'observe': {
            const { screenshot, ...result } = await driver.observe(action.screenshot);
            if (!screenshot) return result;
            const path = await this.saveScreenshot(screenshot);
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

  async captureScreenshot(): Promise<{ browserId: string; tabId: number; title?: string; url?: string; screenshot: string } | null> {
    const currentEntry = this.current;
    if (this.closing || this.busy || !currentEntry) return null;
    this.busy = true;
    try {
      const driver = await currentEntry.driver.catch(() => null);
      if (!driver || this.closing || this.current !== currentEntry || !driver.isConnected()) return null;
      const { title, url, screenshot } = await driver.screenshot();
      if (this.closing || this.current !== currentEntry) return null;
      const path = await this.saveScreenshot(screenshot);
      return {
        browserId: currentEntry.browserId,
        tabId: currentEntry.tabId,
        title: singleLine(title, 500),
        url: url.slice(0, 4096),
        screenshot: path,
      };
    } finally {
      this.busy = false;
    }
  }

  createdTabs(): Array<{ browserId: string; tabId: number }> {
    return [...this.createdTabIds.entries()].flatMap(([browserId, tabIds]) => [...tabIds].map(tabId => ({ browserId, tabId })));
  }

  async closeCreatedTabs(): Promise<void> {
    const entries = [...this.createdTabIds.entries()];
    this.createdTabIds.clear();
    for (const [browserId, tabIds] of entries) {
      for (const tabId of tabIds) {
        await this.bridge.closeTab(browserId, tabId).catch(() => {});
      }
    }
  }

  close(): Promise<void> {
    return this.closing ??= (async () => {
      for (const wake of [...this.abortWaits]) wake();
      this.abortWaits.clear();
      const current = this.current;
      this.current = undefined;
      if (current) {
        const driver = await current.driver.catch(() => null);
        await driver?.close();
      }
    })();
  }

  private trackCreatedTab(browserId: string, tabId: number) {
    let tabIds = this.createdTabIds.get(browserId);
    if (!tabIds) {
      tabIds = new Set();
      this.createdTabIds.set(browserId, tabIds);
    }
    tabIds.add(tabId);
  }

  private async saveScreenshot(buffer: Buffer): Promise<string> {
    if (buffer.length > 10 * 1024 * 1024) throw new Error('截图超过 10 MiB 大小限制。');
    // 只落地真实 PNG：驱动异常时不要写入无法解码的字节。
    if (buffer.length < 8 || buffer.readUInt32BE(0) !== 0x89504e47 || buffer.readUInt32BE(4) !== 0x0d0a1a0a) {
      throw new Error('截图数据不是有效的 PNG 图片。');
    }
    const path = `browser-${randomUUID()}.png`;
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    await writeFile(join(this.directory, path), buffer, { flag: 'wx', mode: 0o600 });
    return path;
  }

  private async executeClick(
    driver: BrowserDriver,
    browserId: string,
    tabId: number,
    ref: string,
  ): Promise<BrowserResultData> {
    const existingTabIds = new Set(
      this.bridge.getTree().browsers.find(item => item.browserId === browserId)?.tabs.map(tab => tab.tabId) ?? [],
    );
    let openedTab: { tabId: number; title: string; url: string } | undefined;
    let notifyOpened: (() => void) | undefined;
    const recordOpened = (tab: { tabId: number; openerTabId?: number; title: string; url: string }) => {
      if (tab.tabId === tabId || tab.openerTabId !== tabId || existingTabIds.has(tab.tabId)) return;
      if (openedTab && openedTab.tabId !== tab.tabId) return;
      openedTab = {
        tabId: tab.tabId,
        title: tab.title.slice(0, 500),
        url: tab.url.slice(0, 4096),
      };
      notifyOpened?.();
    };
    const syncFromTree = () => {
      const tabs = this.bridge.getTree().browsers.find(item => item.browserId === browserId)?.tabs ?? [];
      if (openedTab) {
        const latest = tabs.find(tab => tab.tabId === openedTab!.tabId);
        if (latest) {
          openedTab = {
            tabId: latest.tabId,
            title: latest.title.slice(0, 500),
            url: latest.url.slice(0, 4096),
          };
        }
        return;
      }
      for (const tab of tabs) recordOpened(tab);
    };
    const unsubscribe = this.bridge.onTabUpserted(event => {
      if (event.browserId === browserId) recordOpened(event.tab);
    });
    try {
      const point = await driver.click(ref);
      syncFromTree();
      if (!openedTab && this.openedTabWaitMs > 0 && !this.closing) {
        await new Promise<void>(resolve => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            this.abortWaits.delete(finish);
            if (notifyOpened === finish) notifyOpened = undefined;
            resolve();
          };
          const timer = setTimeout(finish, this.openedTabWaitMs);
          timer.unref?.();
          notifyOpened = finish;
          this.abortWaits.add(finish);
        });
        syncFromTree();
      }
      return openedTab ? { ...point, openedTab } : point;
    } finally {
      unsubscribe();
    }
  }
}
