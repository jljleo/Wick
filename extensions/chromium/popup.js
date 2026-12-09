const STATUS_LABELS = {
  connected: '已连接',
  connecting: '连接中',
  pending_approval: '等待授权',
  rejected: '已拒绝',
  expired: '已超时',
  revoked: '已取消授权',
  unpaired: '未连接',
  disconnected: '未连接',
};
const BLOCKED_STATUSES = new Set(['rejected', 'expired', 'revoked']);

const statusDot = document.getElementById('status-dot');
const statusLabel = document.getElementById('status-label');
const browserNameEl = document.getElementById('browser-name');
const portInput = document.getElementById('port-input');
const connectBtn = document.getElementById('connect-btn');
const disconnectBtn = document.getElementById('disconnect-btn');
const savePortBtn = document.getElementById('save-port-btn');
const statusNote = document.getElementById('status-note');
const verification = document.getElementById('verification');
const verificationCode = document.getElementById('verification-code');

function render(state) {
  const status = state?.status || 'disconnected';
  statusDot.dataset.status = status;
  statusLabel.textContent = STATUS_LABELS[status] || STATUS_LABELS.disconnected;
  if (state?.browserName) browserNameEl.textContent = state.browserName;
  if (state?.port && document.activeElement !== portInput) portInput.value = String(state.port);

  const pending = status === 'pending_approval';
  verification.hidden = !pending;
  verificationCode.textContent = pending ? state?.verificationCode || '----' : '';
  connectBtn.disabled = pending || status === 'connecting';
  connectBtn.textContent = pending
    ? '等待桌面端授权'
    : status === 'connecting'
      ? '连接中…'
      : BLOCKED_STATUSES.has(status)
        ? '重新申请连接'
        : status === 'connected'
          ? '重新连接'
          : '连接 WALLA';

  statusNote.dataset.tone = BLOCKED_STATUSES.has(status) ? 'error' : status === 'connected' ? 'ok' : '';
  if (state?.lastError) {
    statusNote.textContent = state.lastError;
  } else if (status === 'connected') {
    statusNote.textContent = '已实时同步标签页至 WALLA。';
  } else if (pending) {
    statusNote.textContent = '核对双端 4 位核对码一致后，在桌面端允许连接。';
  } else if (status === 'connecting') {
    statusNote.textContent = '正在连接本机 WALLA…';
  } else {
    statusNote.textContent = '点击「连接 WALLA」，然后在桌面端允许连接。';
  }
}

async function sendAction(payload) {
  const state = await chrome.runtime.sendMessage(payload);
  render(state);
  return state;
}

connectBtn.addEventListener('click', () => { void sendAction({ type: 'reconnect' }); });
disconnectBtn.addEventListener('click', () => { void sendAction({ type: 'disconnect' }); });
savePortBtn.addEventListener('click', () => {
  const port = Number(portInput.value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    statusNote.textContent = '端口必须是 1 到 65535 之间的整数。';
    return;
  }
  void sendAction({ type: 'save_port', port });
});

chrome.runtime.onMessage.addListener(message => {
  if (message?.type === 'bridge_status' && message.state) render(message.state);
});

void sendAction({ type: 'get_status' });
