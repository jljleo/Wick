const DEFAULT_PORT = 37219;
const ALARM_NAME = 'wick-bridge-keepalive';
const LEGACY_ALARM_NAME = 'codelead-bridge-keepalive';
const MAX_TABS = 500;
const BACKOFF_MS = [2000, 4000, 8000, 15000];
const HEARTBEAT_MS = 20000;
// Kept under the bridge's 16 MiB WebSocket frame ceiling so one huge response cannot kill the socket.
const MAX_FRAME_BYTES = 15 * 1024 * 1024;
const BLOCKED_STATUSES = new Set(['rejected', 'expired', 'revoked']);
const DEFAULT_GROUP_TITLE = 'Wick';
const GROUP_COLOR = 'orange';

async function addTabToGroup(tabId, windowId, rawTitle) {
  const title = typeof rawTitle === 'string' && rawTitle.trim()
    ? rawTitle.trim().slice(0, 64)
    : DEFAULT_GROUP_TITLE;
  try {
    const groups = chrome.tabGroups;
    if (!groups?.query || typeof chrome.tabs.group !== 'function') return;
    const existing = (await groups.query({ windowId })).find(group => group.title === title);
    const groupId = await chrome.tabs.group({ tabIds: [tabId], ...(existing ? { groupId: existing.id } : {}) });
    if (!existing && groups.update) await groups.update(groupId, { title, color: GROUP_COLOR });
  } catch {
    // tabGroups 不可用或受限时静默降级为普通后台标签。
  }
}

let ws = null;
let authenticated = false;
let status = 'unpaired';
let lastError = '';
let verificationCode = '';
let pairExpiresAt = 0;
let reconnectTimer = null;
let reconnectAttempt = 0;
let manualDisconnect = false;
let heartbeatTimer = null;
let connectEpoch = 0;
let focusEpoch = 0;
const attachedTabs = new Set();

function detectBrowserName() {
  const brands = navigator.userAgentData?.brands?.map(item => item.brand) ?? [];
  const ua = navigator.userAgent || '';
  if (brands.some(b => /Edge/i.test(b)) || /\bEdg\//.test(ua)) return 'Edge';
  if (brands.some(b => /Brave/i.test(b)) || /\bBrave\//.test(ua)) return 'Brave';
  if (brands.some(b => /Arc/i.test(b)) || /\bArc\//.test(ua)) return 'Arc';
  if (brands.some(b => /Google Chrome/i.test(b)) || /\bChrome\//.test(ua)) return 'Chrome';
  return 'Chromium';
}

function normalizePort(value) {
  const num = Number(value);
  return Number.isInteger(num) && num >= 1 && num <= 65535 ? num : DEFAULT_PORT;
}

function errorMessage(error) {
  return String(error?.message || error || 'Command failed').slice(0, 1000);
}

function isAllowedHttpUrl(raw) {
  try {
    const parsed = new URL(raw);
    return ['http:', 'https:'].includes(parsed.protocol) && !parsed.username && !parsed.password;
  } catch {
    return false;
  }
}

let configLoading = null;

function loadConfig() {
  // MV3 冷启动会并发调用：共享同一次读取，避免两次都生成 browserId 互相覆盖。
  configLoading ??= loadConfigOnce().finally(() => { configLoading = null; });
  return configLoading;
}

async function loadConfigOnce() {
  const stored = await chrome.storage.local.get(['browserId', 'pairingToken', 'pairingBlocked', 'port', 'manualDisconnect']);
  const browserName = detectBrowserName();
  let browserId = typeof stored.browserId === 'string' ? stored.browserId.trim() : '';
  if (!browserId) {
    browserId = `${browserName.toLowerCase()}-${crypto.randomUUID()}`;
    await chrome.storage.local.set({ browserId });
  }
  let pairingToken = typeof stored.pairingToken === 'string' ? stored.pairingToken.trim() : '';
  // Legacy 18-byte base64url tokens require one re-approval; current 24-byte tokens are 32 chars.
  if (pairingToken.length === 24) {
    pairingToken = '';
    await chrome.storage.local.set({ pairingToken });
  }
  // A persisted manual disconnect survives MV3 service-worker restarts.
  if (stored.manualDisconnect === true) manualDisconnect = true;
  return {
    browserId,
    browserName,
    pairingToken,
    pairingBlocked: typeof stored.pairingBlocked === 'string' && BLOCKED_STATUSES.has(stored.pairingBlocked) ? stored.pairingBlocked : '',
    port: normalizePort(stored.port),
  };
}

function sanitizeTab(tab) {
  if (!tab || typeof tab.id !== 'number' || !Number.isInteger(tab.id) || tab.id <= 0) return null;
  const favIconUrl = typeof tab.favIconUrl === 'string' && tab.favIconUrl.length > 0 && tab.favIconUrl.length <= 4096
    ? tab.favIconUrl
    : undefined;
  const openerTabId = typeof tab.openerTabId === 'number' && Number.isInteger(tab.openerTabId) && tab.openerTabId > 0
    ? tab.openerTabId
    : undefined;
  return {
    tabId: tab.id,
    windowId: typeof tab.windowId === 'number' && Number.isInteger(tab.windowId) && tab.windowId >= 0 ? tab.windowId : 0,
    title: String(tab.title || tab.url || tab.pendingUrl || 'New Tab').slice(0, 500),
    url: String(tab.url || tab.pendingUrl || '').slice(0, 4096),
    ...(favIconUrl ? { favIconUrl } : {}),
    ...(openerTabId !== undefined ? { openerTabId } : {}),
    active: Boolean(tab.active),
    pinned: Boolean(tab.pinned),
    debuggerAttached: attachedTabs.has(tab.id),
  };
}

function sendJson(payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return false;
  const serialized = JSON.stringify(payload);
  if (new TextEncoder().encode(serialized).byteLength > MAX_FRAME_BYTES) return false;
  ws.send(serialized);
  return true;
}

function startHeartbeat() {
  stopHeartbeat();
  heartbeatTimer = setInterval(() => sendIfAuthenticated({ type: 'heartbeat' }), HEARTBEAT_MS);
}

function stopHeartbeat() {
  if (heartbeatTimer !== null) {
    clearInterval(heartbeatTimer);
    heartbeatTimer = null;
  }
}

function sendIfAuthenticated(payload) {
  if (authenticated) sendJson(payload);
}

async function syncTabsSnapshot() {
  const epoch = focusEpoch;
  const rawTabs = await chrome.tabs.query({});
  const window = await chrome.windows.getLastFocused().catch(() => null);
  const tabs = rawTabs.map(sanitizeTab).filter(Boolean).slice(0, MAX_TABS);
  const focusedWindowId = epoch === focusEpoch && Number.isInteger(window?.id) && window.id >= 0 ? window.id : undefined;
  sendIfAuthenticated({ type: 'tabs_snapshot', tabs, ...(focusedWindowId !== undefined ? { focusedWindowId } : {}) });
}

async function detachAllAttached() {
  const tabIds = [...attachedTabs];
  attachedTabs.clear();
  await Promise.allSettled(tabIds.map(tabId => chrome.debugger.detach({ tabId }).catch(() => {})));
}

function clearReconnectTimer() {
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect() {
  if (manualDisconnect || BLOCKED_STATUSES.has(status) || status === 'pending_approval' || reconnectTimer !== null) return;
  const delay = BACKOFF_MS[Math.min(reconnectAttempt, BACKOFF_MS.length - 1)];
  reconnectAttempt += 1;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    void connect();
  }, delay);
}

function closeActiveSocket(code, reason) {
  ++connectEpoch;
  clearReconnectTimer();
  stopHeartbeat();
  const current = ws;
  ws = null;
  authenticated = false;
  void detachAllAttached();
  if (current && (current.readyState === WebSocket.OPEN || current.readyState === WebSocket.CONNECTING)) {
    current.close(code, reason);
  }
}

function disconnect(reasonStatus = 'disconnected') {
  manualDisconnect = true;
  closeActiveSocket(1000, 'User disconnected');
  void chrome.storage.local.set({ manualDisconnect: true });
  void chrome.alarms.clear?.(ALARM_NAME)?.catch?.(() => {});
  status = reasonStatus;
  lastError = '';
  verificationCode = '';
  pairExpiresAt = 0;
  notifyPopup();
}

function blockedMessage(status) {
  if (status === 'rejected') return '连接申请已被拒绝。确认后可点击「重新申请连接」。';
  if (status === 'expired') return '授权请求已超时，请点击「重新申请连接」。';
  return '授权已取消或凭证已失效，请点击「重新申请连接」。';
}

async function blockPairing(nextStatus, revokeCredential = false) {
  status = nextStatus;
  lastError = blockedMessage(nextStatus);
  verificationCode = '';
  pairExpiresAt = 0;
  await chrome.storage.local.set({
    pairingBlocked: nextStatus,
    ...(revokeCredential ? { pairingToken: '' } : {}),
  });
  notifyPopup();
}

async function handleHostCommand(cmd) {
  if (!cmd || typeof cmd.type !== 'string') return;
  if (cmd.type === 'pair_pending') {
    status = 'pending_approval';
    verificationCode = String(cmd.verificationCode || '').slice(0, 4);
    pairExpiresAt = typeof cmd.expiresAt === 'number' ? cmd.expiresAt : 0;
    lastError = '';
    notifyPopup();
    return;
  }
  if (cmd.type === 'pair_approved') {
    if (typeof cmd.pairingToken !== 'string' || !cmd.pairingToken) return;
    await chrome.storage.local.set({ pairingToken: cmd.pairingToken, pairingBlocked: '', manualDisconnect: false });
    manualDisconnect = false;
    await ensureKeepAliveAlarm();
    authenticated = true;
    status = 'connected';
    lastError = '';
    verificationCode = '';
    pairExpiresAt = 0;
    reconnectAttempt = 0;
    notifyPopup();
    await syncTabsSnapshot();
    return;
  }
  if (cmd.type === 'pair_rejected') {
    if (cmd.reason === 'denied') await blockPairing('rejected');
    else if (cmd.reason === 'expired') await blockPairing('expired');
    else {
      status = 'disconnected';
      lastError = '授权请求较多，请稍后重试。';
      notifyPopup();
    }
    return;
  }
  if (cmd.type === 'welcome') {
    authenticated = true;
    status = 'connected';
    lastError = '';
    verificationCode = '';
    pairExpiresAt = 0;
    notifyPopup();
    await syncTabsSnapshot();
    return;
  }
  const id = cmd.id;
  if (typeof id !== 'string' || !id) return;
  try {
    if (cmd.type === 'focus_tab') {
      const tab = await chrome.tabs.update(cmd.tabId, { active: true });
      if (tab && typeof tab.windowId === 'number') {
        await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      }
      sendJson({ type: 'response', id, ok: true });
      return;
    }
    if (cmd.type === 'open_tab') {
      if (typeof cmd.url !== 'string' || !isAllowedHttpUrl(cmd.url)) {
        sendJson({ type: 'response', id, ok: false, error: '仅支持打开不带凭据的 http 或 https 链接。' });
        return;
      }
      const background = cmd.background === true;
      const created = await chrome.tabs.create({ url: cmd.url, active: !background });
      if (!created || typeof created.id !== 'number' || created.id <= 0) {
        sendJson({ type: 'response', id, ok: false, error: '无法创建浏览器标签页。' });
        return;
      }
      if (background) await addTabToGroup(created.id, created.windowId, cmd.groupTitle);
      const item = sanitizeTab(created);
      if (item) sendIfAuthenticated({ type: 'tab_upserted', tab: item });
      sendJson({ type: 'response', id, ok: true, result: { tabId: created.id } });
      return;
    }
    if (cmd.type === 'close_tab') {
      if (!Number.isInteger(cmd.tabId) || cmd.tabId <= 0) {
        sendJson({ type: 'response', id, ok: false, error: '标签页编号无效。' });
        return;
      }
      if (attachedTabs.has(cmd.tabId)) {
        await chrome.debugger.detach({ tabId: cmd.tabId }).catch(() => {});
        attachedTabs.delete(cmd.tabId);
      }
      try {
        await chrome.tabs.remove(cmd.tabId);
      } catch (error) {
        // 标签页已不存在时幂等成功；绝不因清理失败而关闭窗口或其他标签。
        if (!/No tab with id|Invalid tab ID|not found/i.test(errorMessage(error))) throw error;
      }
      sendJson({ type: 'response', id, ok: true });
      return;
    }
    if (cmd.type === 'debugger_attach') {
      const socket = ws;
      if (!attachedTabs.has(cmd.tabId)) {
        await chrome.debugger.attach({ tabId: cmd.tabId }, '1.3');
        attachedTabs.add(cmd.tabId);
        // 附加后自检归属：标签页关闭或发起命令的连接已断开时立刻解除，避免调试器长期挂在幽灵标签上。
        try {
          await chrome.tabs.get(cmd.tabId);
          if (!authenticated || ws !== socket) throw new Error('调试连接已断开，已解除附加。');
        } catch (error) {
          attachedTabs.delete(cmd.tabId);
          await chrome.debugger.detach({ tabId: cmd.tabId }).catch(() => {});
          throw error;
        }
      }
      sendJson({ type: 'response', id, ok: true });
      return;
    }
    if (cmd.type === 'debugger_detach') {
      if (attachedTabs.has(cmd.tabId)) {
        try {
          await chrome.debugger.detach({ tabId: cmd.tabId });
        } finally {
          attachedTabs.delete(cmd.tabId);
        }
      }
      sendJson({ type: 'response', id, ok: true });
      return;
    }
    if (cmd.type === 'debugger_send') {
      const target = { tabId: cmd.tabId, ...(cmd.sessionId !== undefined ? { sessionId: cmd.sessionId } : {}) };
      const result = await chrome.debugger.sendCommand(target, cmd.method, cmd.params ?? {});
      if (!sendJson({ type: 'response', id, ok: true, ...(result !== undefined ? { result } : {}) })) {
        sendJson({ type: 'response', id, ok: false, error: '页面截图或响应体超过传输上限。' });
      }
      return;
    }
    sendJson({ type: 'response', id, ok: false, error: `Unsupported command: ${cmd.type}` });
  } catch (error) {
    sendJson({ type: 'response', id, ok: false, error: errorMessage(error) });
  }
}

async function connect() {
  clearReconnectTimer();
  const epoch = ++connectEpoch;
  const config = await loadConfig();
  if (epoch !== connectEpoch || manualDisconnect) return;
  if (config.pairingBlocked) {
    status = config.pairingBlocked;
    lastError = blockedMessage(status);
    notifyPopup();
    return;
  }
  if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;

  status = 'connecting';
  lastError = '';
  notifyPopup();
  const socket = new WebSocket(`ws://127.0.0.1:${config.port}/bridge`);
  ws = socket;

  socket.addEventListener('open', () => {
    if (ws !== socket) return;
    reconnectAttempt = 0;
    startHeartbeat();
    if (config.pairingToken) {
      sendJson({
        type: 'hello',
        browserId: config.browserId,
        browserName: config.browserName,
        pairingToken: config.pairingToken,
      });
    } else {
      sendJson({ type: 'pair_request', browserId: config.browserId, browserName: config.browserName });
    }
  });

  socket.addEventListener('message', event => {
    if (ws !== socket) return;
    try {
      const cmd = JSON.parse(String(event.data));
      void handleHostCommand(cmd).catch(error => {
        lastError = errorMessage(error);
        notifyPopup();
      });
    } catch {
      /* Ignore malformed host frames cleanly without dropping user browser state. */
    }
  });

  socket.addEventListener('close', event => {
    if (ws !== socket) return;
    ws = null;
    authenticated = false;
    stopHeartbeat();
    void detachAllAttached();
    if (event.code === 4002) {
      status = 'disconnected';
      lastError = '认证超时，正在重试…';
      if (!manualDisconnect) scheduleReconnect();
      notifyPopup();
      return;
    }
    if (event.code === 4001) {
      void blockPairing('revoked', true);
      return;
    }
    if (event.code === 4003) {
      void blockPairing('rejected');
      return;
    }
    if (event.code === 4004) {
      void blockPairing('expired');
      return;
    }
    if (event.code === 4000) {
      status = 'disconnected';
      lastError = '已被新连接替代。';
      notifyPopup();
      return;
    }
    status = 'disconnected';
    if (!manualDisconnect) {
      lastError = lastError || '等待 Wick 桌面端启动…';
      scheduleReconnect();
    }
    notifyPopup();
  });

  socket.addEventListener('error', () => {
    if (ws !== socket) return;
    lastError = '无法连接本机 127.0.0.1 桥接端口，请确认 Wick 已运行。';
    notifyPopup();
  });
}

async function getStatus() {
  const config = await loadConfig();
  return {
    status,
    browserName: config.browserName,
    browserId: config.browserId,
    port: config.port,
    verificationCode,
    expiresAt: pairExpiresAt,
    lastError,
  };
}

function notifyPopup() {
  void getStatus()
    .then(state => {
      try {
        const res = chrome.runtime.sendMessage({ type: 'bridge_status', state });
        if (res && typeof res.catch === 'function') res.catch(() => {});
      } catch {
        /* Popup may be closed; ignore missing receiver errors. */
      }
    })
    .catch(() => {});
}

async function reconnectNow(reason) {
  closeActiveSocket(1000, reason);
  manualDisconnect = false;
  reconnectAttempt = 0;
  await chrome.storage.local.set({ pairingBlocked: '', manualDisconnect: false });
  await ensureKeepAliveAlarm();
  await connect();
  return getStatus();
}

async function handlePopupMessage(message) {
  if (!message || typeof message.type !== 'string') return getStatus();
  if (message.type === 'get_status') return getStatus();
  if (message.type === 'save_port') {
    const nextPort = Number(message.port);
    if (!Number.isInteger(nextPort) || nextPort < 1 || nextPort > 65535) {
      lastError = '端口必须是 1 到 65535 之间的整数。';
      notifyPopup();
      return getStatus();
    }
    await chrome.storage.local.set({ port: nextPort });
    return reconnectNow('Reconfiguring bridge');
  }
  if (message.type === 'reconnect') return reconnectNow('Manual reconnect');
  if (message.type === 'disconnect') {
    disconnect('disconnected');
    return getStatus();
  }
  return getStatus();
}

async function ensureKeepAliveAlarm() {
  if (manualDisconnect) return;
  // 被吊销/拒绝/过期阻断的扩展不得保活重连：闹钟只服务于仍持有授权的会话。
  const { pairingBlocked } = await chrome.storage.local.get(['pairingBlocked']).catch(() => ({}));
  if (manualDisconnect || (typeof pairingBlocked === 'string' && pairingBlocked)) return;
  await Promise.resolve(chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.5 })).catch(() => {});
}

async function startBridge() {
  const stored = await chrome.storage.local.get(['manualDisconnect']).catch(() => ({}));
  if (stored.manualDisconnect === true) return;
  await ensureKeepAliveAlarm();
  await connect();
}

chrome.runtime.onInstalled.addListener(() => {
  void Promise.resolve(chrome.alarms?.clear?.(LEGACY_ALARM_NAME))
    .catch(() => {})
    .then(() => startBridge());
});

chrome.runtime.onStartup.addListener(() => { void startBridge(); });

chrome.alarms.onAlarm.addListener(alarm => {
  if (alarm?.name !== ALARM_NAME) return;
  void chrome.storage.local.get(['manualDisconnect']).then(stored => {
    if (stored.manualDisconnect === true) return;
    void connect();
  }).catch(() => {});
});

chrome.tabs.onCreated.addListener(tab => {
  const item = sanitizeTab(tab);
  if (item) sendIfAuthenticated({ type: 'tab_upserted', tab: item });
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (
    changeInfo.title === undefined
    && changeInfo.url === undefined
    && changeInfo.favIconUrl === undefined
    && changeInfo.pinned === undefined
    && changeInfo.status !== 'complete'
  ) {
    return;
  }
  const item = sanitizeTab(tab);
  if (item) sendIfAuthenticated({ type: 'tab_upserted', tab: item });
});

chrome.tabs.onActivated.addListener(activeInfo => {
  chrome.tabs.get(activeInfo.tabId)
    .then(tab => {
      const item = sanitizeTab(tab);
      if (item) sendIfAuthenticated({ type: 'tab_upserted', tab: { ...item, active: true } });
    })
    .catch(() => {});
});

chrome.tabs.onRemoved.addListener(tabId => {
  if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId <= 0) return;
  attachedTabs.delete(tabId);
  sendIfAuthenticated({ type: 'tab_removed', tabId });
});

chrome.windows.onFocusChanged.addListener(windowId => {
  if (!Number.isInteger(windowId) || windowId < 0) return;
  focusEpoch += 1;
  sendIfAuthenticated({ type: 'window_focused', windowId });
});

chrome.debugger.onEvent.addListener((source, method, params) => {
  const tabId = source?.tabId;
  if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId <= 0) return;
  if (typeof method !== 'string' || !method) return;
  sendIfAuthenticated({
    type: 'cdp_event',
    tabId,
    ...(source.sessionId !== undefined ? { sessionId: source.sessionId } : {}),
    method: method.slice(0, 200),
    ...(params !== undefined ? { params } : {}),
  });
});

chrome.debugger.onDetach.addListener((source, reason) => {
  const tabId = source?.tabId;
  if (typeof tabId !== 'number' || !Number.isInteger(tabId) || tabId <= 0) return;
  attachedTabs.delete(tabId);
  sendIfAuthenticated({
    type: 'cdp_detached',
    tabId,
    ...(reason ? { reason: String(reason).slice(0, 200) } : {}),
  });
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === 'bridge_status') return false;
  handlePopupMessage(message)
    .then(sendResponse)
    .catch(error => sendResponse({ status: 'disconnected', lastError: errorMessage(error) }));
  return true;
});

void startBridge();
