import { chromium, type Browser, type CDPSession, type Locator, type Page } from 'playwright-core';
import { BROWSER_KEYS } from './agent-contract.ts';
import type { BrowserBridgeServer } from './browser-bridge.ts';
import { validateHttpUrl } from './browser-bridge-contract.ts';
import { CdpRelay } from './cdp-relay.ts';

const actionTimeout = 10000;
const maxWait = 60000;
const allowedKeys = new Set<string>(BROWSER_KEYS);

export interface BrowserScreencastFrame {
  data: string;
  sessionId: number;
  width: number;
  height: number;
  viewport: {
    width: number;
    height: number;
    offsetTop: number;
    scale: number;
  };
  at: number;
}

interface CdpScreencastFrame {
  data: string;
  metadata: {
    deviceWidth: number;
    deviceHeight: number;
    offsetTop: number;
    pageScaleFactor: number;
  };
  sessionId: number;
}

interface Screencast {
  session: CDPSession;
  onFrame: (frame: BrowserScreencastFrame) => void;
  onCdpFrame: (frame: CdpScreencastFrame) => void;
}

function jpegSize(data: string): { width: number; height: number } | undefined {
  const bytes = Buffer.from(data, 'base64');
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return undefined;
  let offset = 2;
  while (offset + 3 < bytes.length) {
    if (bytes[offset++] !== 0xff) return undefined;
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (marker === undefined || marker === 0xd9 || marker === 0xda) return undefined;
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) continue;
    if (offset + 1 >= bytes.length) return undefined;
    const length = bytes.readUInt16BE(offset);
    if (length < 2 || offset + length > bytes.length) return undefined;
    const isFrame = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      if (length < 7) return undefined;
      return { width: bytes.readUInt16BE(offset + 5), height: bytes.readUInt16BE(offset + 3) };
    }
    offset += length;
  }
  return undefined;
}

export class StaleRefError extends Error {
  readonly code = 'STALE_REF';
  constructor() {
    super('页面引用已失效，请重新 observe。');
  }
}

export class BrowserDriver {
  private refs = new Set<string>();
  private connected = true;
  private closing: Promise<void> | undefined;
  private screencast: Screencast | undefined;
  private screencastStarting: Promise<void> | undefined;
  private rejectDisconnected: ((error: Error) => void) | undefined;
  private readonly disconnected: Promise<never>;
  private readonly relay: CdpRelay;
  private readonly browser: Browser;
  private readonly page: Page;

  private constructor(relay: CdpRelay, browser: Browser, page: Page) {
    this.relay = relay;
    this.browser = browser;
    this.page = page;
    this.disconnected = new Promise((_resolve, reject) => { this.rejectDisconnected = reject; });
    this.disconnected.catch(() => {});
    page.setDefaultTimeout(actionTimeout);
    browser.on('disconnected', () => {
      this.connected = false;
      this.refs.clear();
      this.rejectDisconnected?.(new Error('浏览器调试连接已断开。'));
    });
    page.on('framenavigated', frame => {
      if (frame === page.mainFrame()) this.refs.clear();
    });
  }

  static async connect(bridge: BrowserBridgeServer, browserId: string, tabId: number): Promise<BrowserDriver> {
    const relay = new CdpRelay(bridge, browserId, tabId);
    let browser: Browser | undefined;
    try {
      browser = await chromium.connectOverCDP(await relay.start(), { timeout: actionTimeout });
      const page = browser.contexts()[0]?.pages()[0];
      if (!page) throw new Error('未找到连接的浏览器标签页。');
      return new BrowserDriver(relay, browser, page);
    } catch (error) {
      try {
        await relay.close().catch(() => {});
      } finally {
        await browser?.close().catch(() => {});
      }
      throw error;
    }
  }

  isConnected(): boolean {
    return this.connected && !this.closing && this.relay.isConnected() && this.browser.isConnected();
  }

  async observe(screenshot = false): Promise<{ title: string; url: string; snapshot: string; screenshot?: Buffer }> {
    this.refs.clear();
    const snapshot = (await this.page.ariaSnapshot({ mode: 'ai', timeout: actionTimeout })).slice(0, 30000);
    for (const match of snapshot.matchAll(/\[ref=([^\]]+)\]/g)) this.refs.add(match[1]!);
    return {
      title: await this.page.title(),
      url: this.page.url(),
      snapshot,
      ...(screenshot ? { screenshot: await this.page.screenshot({ type: 'png', timeout: actionTimeout }) } : {}),
    };
  }

  async click(ref: string): Promise<{ x: number; y: number }> {
    const locator = await this.target(ref);
    const point = await this.center(locator);
    await locator.click({ position: { x: point.width / 2, y: point.height / 2 } });
    return { x: point.x, y: point.y };
  }

  async fill(ref: string, text: string, submit = false): Promise<{ x: number; y: number }> {
    const locator = await this.target(ref);
    const point = await this.center(locator);
    await locator.fill(text);
    if (submit) await locator.press('Enter');
    return { x: point.x, y: point.y };
  }

  async navigate(url: string): Promise<void> {
    const safeUrl = validateHttpUrl(url);
    this.refs.clear();
    await this.page.goto(safeUrl, { waitUntil: 'domcontentloaded', timeout: actionTimeout });
  }

  async press(key: string): Promise<void> {
    if (!allowedKeys.has(key)) throw new Error('不支持此按键。');
    await this.page.keyboard.press(key);
  }

  async scroll(direction: 'up' | 'down'): Promise<void> {
    if (direction !== 'up' && direction !== 'down') throw new Error('滚动方向无效。');
    await this.page.mouse.wheel(0, direction === 'down' ? 600 : -600);
  }

  async waitFor(options: { text: string } | { ms: number }): Promise<void> {
    if ('text' in options) {
      if (!options.text || options.text.length > 1000) throw new Error('等待文本无效。');
      await this.page.getByText(options.text).first().waitFor({ state: 'visible', timeout: actionTimeout });
    } else {
      if (!Number.isInteger(options.ms) || options.ms < 0 || options.ms > maxWait) throw new Error('等待时间无效。');
      await this.page.waitForTimeout(options.ms);
    }
  }

  startScreencast(onFrame: (frame: BrowserScreencastFrame) => void): Promise<void> {
    if (this.closing || !this.isConnected()) return Promise.reject(new Error('浏览器驱动已关闭。'));
    if (this.screencast) {
      this.screencast.onFrame = onFrame;
      return Promise.resolve();
    }
    if (this.screencastStarting) return this.screencastStarting;
    const starting = (async () => {
      const session = await Promise.race([this.page.context().newCDPSession(this.page), this.disconnected]);
      const stream: Screencast = {
        session,
        onFrame,
        onCdpFrame: frame => {
          if (this.screencast !== stream) return;
          void session.send('Page.screencastFrameAck', { sessionId: frame.sessionId }).catch(() => {});
          const size = jpegSize(frame.data);
          if (!size) return;
          stream.onFrame({
            data: frame.data,
            sessionId: frame.sessionId,
            width: size.width,
            height: size.height,
            viewport: {
              width: frame.metadata.deviceWidth,
              height: frame.metadata.deviceHeight,
              offsetTop: frame.metadata.offsetTop,
              scale: frame.metadata.pageScaleFactor,
            },
            at: Date.now(),
          });
        },
      };
      this.screencast = stream;
      session.on('Page.screencastFrame', stream.onCdpFrame);
      try {
        await Promise.race([session.send('Page.startScreencast', {
          format: 'jpeg', quality: 60, maxWidth: 1280, everyNthFrame: 1, maxFramesInFlight: 1,
        }), this.disconnected]);
      } catch (error) {
        if (this.screencast === stream) this.screencast = undefined;
        session.off('Page.screencastFrame', stream.onCdpFrame);
        await session.detach().catch(() => {});
        throw error;
      }
    })();
    this.screencastStarting = starting;
    return starting.finally(() => {
      if (this.screencastStarting === starting) this.screencastStarting = undefined;
    });
  }

  async stopScreencast(): Promise<void> {
    await this.screencastStarting?.catch(() => {});
    const stream = this.screencast;
    if (!stream) return;
    this.screencast = undefined;
    stream.session.off('Page.screencastFrame', stream.onCdpFrame);
    try {
      await stream.session.send('Page.stopScreencast');
    } finally {
      await stream.session.detach().catch(() => {});
    }
  }

  close(): Promise<void> {
    return this.closing ??= (async () => {
      this.connected = false;
      try {
        await this.stopScreencast().catch(() => {});
        await this.relay.close();
      } finally {
        await this.browser.close().catch(() => {});
      }
    })();
  }

  private async target(ref: string): Promise<Locator> {
    if (!this.refs.has(ref)) throw new StaleRefError();
    const locator = this.page.getByRef(ref);
    if (await locator.count() === 0) throw new StaleRefError();
    return locator;
  }

  private async center(locator: Locator): Promise<{ x: number; y: number; width: number; height: number }> {
    await locator.scrollIntoViewIfNeeded();
    const box = await locator.boundingBox();
    if (!box) throw new Error('元素不可见，无法确定坐标。');
    return { x: box.x + box.width / 2, y: box.y + box.height / 2, width: box.width, height: box.height };
  }
}
