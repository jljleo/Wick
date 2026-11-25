import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

export async function startBridgeChromiumClient(htmlPath) {
  const html = await readFile(htmlPath, 'utf8');
  const server = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(html);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const pageUrl = `http://127.0.0.1:${address.port}/`;
  const browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  const pages = new Map();
  const sessions = new Map();
  let nextTabId = 1;
  let socket = null;

  const closeSocket = () => {
    const current = socket;
    socket = null;
    for (const cdp of sessions.values()) void cdp.detach().catch(() => {});
    sessions.clear();
    if (current && current.readyState <= WebSocket.OPEN) current.close(1000, 'Done');
  };

  const connect = async ({ port, approve }) => {
    closeSocket();
    const ws = new WebSocket(`ws://127.0.0.1:${port}/bridge`);
    socket = ws;
    const send = payload => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(payload)); };
    const syncTabs = async () => {
      const tabs = [];
      for (const [tabId, page] of pages) {
        tabs.push({ tabId, windowId: 1, title: await page.title(), url: page.url(), active: true, pinned: false, debuggerAttached: false });
      }
      send({ type: 'tabs_snapshot', tabs });
    };
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', () => {
        send({ type: 'pair_request', browserId: 'fixture-chrome', browserName: 'Chrome' });
      }, { once: true });
      ws.addEventListener('error', () => reject(new Error('Bridge WS connect failed')), { once: true });
      ws.addEventListener('message', async event => {
        const cmd = JSON.parse(String(event.data));
        if (cmd.type === 'pair_pending') {
          try {
            if (!/^\d{4}$/.test(cmd.verificationCode)) throw new Error('Invalid pairing verification code');
            await approve(cmd.requestId);
          } catch (error) {
            reject(error);
          }
          return;
        }
        if (cmd.type === 'pair_approved') {
          await syncTabs();
          resolve();
          return;
        }
        if (cmd.type === 'pair_rejected') {
          reject(new Error(`Bridge pairing rejected: ${cmd.reason}`));
          return;
        }
        if (!cmd.id) return;
        try {
          if (cmd.type === 'open_tab') {
            const page = await context.newPage();
            await page.goto(cmd.url);
            const tabId = nextTabId++;
            pages.set(tabId, page);
            send({ type: 'tab_upserted', tab: { tabId, windowId: 1, title: await page.title(), url: page.url(), active: true, pinned: false, debuggerAttached: false } });
            send({ type: 'response', id: cmd.id, ok: true, result: { tabId } });
          } else if (cmd.type === 'focus_tab') {
            await pages.get(cmd.tabId)?.bringToFront().catch(() => {});
            send({ type: 'response', id: cmd.id, ok: true });
          } else if (cmd.type === 'debugger_attach') {
            const page = pages.get(cmd.tabId);
            if (!page) throw new Error('Tab not found');
            const cdp = await page.context().newCDPSession(page);
            sessions.set(cmd.tabId, cdp);
            for (const method of ['Runtime.executionContextCreated', 'Runtime.executionContextDestroyed',
              'Runtime.executionContextsCleared', 'Page.frameNavigated', 'Page.lifecycleEvent',
              'Target.attachedToTarget', 'Target.detachedFromTarget']) {
              cdp.on(method, params => send({ type: 'cdp_event', tabId: cmd.tabId, method, params }));
            }
            send({ type: 'response', id: cmd.id, ok: true });
          } else if (cmd.type === 'debugger_detach') {
            const cdp = sessions.get(cmd.tabId);
            sessions.delete(cmd.tabId);
            await cdp?.detach().catch(() => {});
            send({ type: 'response', id: cmd.id, ok: true });
          } else if (cmd.type === 'debugger_send') {
            const cdp = sessions.get(cmd.tabId);
            if (!cdp) throw new Error('Tab not attached');
            const result = await cdp.send(cmd.method, cmd.params);
            send({ type: 'response', id: cmd.id, ok: true, ...(result !== undefined ? { result } : {}) });
          }
        } catch (error) {
          send({ type: 'response', id: cmd.id, ok: false, error: error instanceof Error ? error.message : 'failed' });
        }
      });
    });
  };

  return {
    pageUrl,
    connect,
    async close() {
      closeSocket();
      await browser.close().catch(() => {});
      await new Promise(resolve => server.close(() => resolve()));
    },
  };
}
