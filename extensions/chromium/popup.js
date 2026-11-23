const STATUS_LABELS = {
  connected: '已连接',
  connecting: '连接中',
  auth_failed: '配对失败',
  unpaired: '未配对',
  disconnected: '未连接',
};

const statusDot = document.getElementById('status-dot');
const statusLabel = document.getElementById('status-label');
const browserNameEl = document.getElementById('browser-name');
const tokenInput = document.getElementById('token-input');
const portInput = document.getElementById('port-input');
const toggleTokenBtn = document.getElementById('toggle-token');
const form = document.getElementById('config-form');
const reconnectBtn = document.getElementById('reconnect-btn');
const disconnectBtn = document.getElementById('disconnect-btn');
const statusNote = document.getElementById('status-note');

function render(state) {
  const status = state?.status || 'disconnected';
  statusDot.dataset.status = status;
  statusLabel.textContent = STATUS_LABELS[status] || STATUS_LABELS.disconnected;
  if (state?.browserName) browserNameEl.textContent = state.browserName;
  if (state?.port && document.activeElement !== portInput) portInput.value = String(state.port);
  tokenInput.placeholder = state?.hasToken
    ? '已保存配对码（留空保持不变）'
    : '粘贴 CodeLead 配对码';

  if (state?.lastError) {
    statusNote.dataset.tone = status === 'auth_failed' ? 'error' : '';
    statusNote.textContent = state.lastError;
  } else if (status === 'connected') {
    statusNote.dataset.tone = 'ok';
    statusNote.textContent = `已实时同步标签页至 127.0.0.1:${state.port || 37219}`;
  } else if (status === 'unpaired') {
    statusNote.dataset.tone = '';
    statusNote.textContent = '请粘贴 CodeLead 提供的本机配对码后连接。';
  } else {
    statusNote.dataset.tone = '';
    statusNote.textContent = '';
  }
}

async function sendAction(payload) {
  const state = await chrome.runtime.sendMessage(payload);
  render(state);
  return state;
}

toggleTokenBtn.addEventListener('click', () => {
  const showing = tokenInput.type === 'text';
  tokenInput.type = showing ? 'password' : 'text';
  toggleTokenBtn.textContent = showing ? '显示' : '隐藏';
});

form.addEventListener('submit', async event => {
  event.preventDefault();
  const pairingToken = tokenInput.value.trim();
  const port = Number(portInput.value) || 37219;
  const next = await sendAction({ type: 'save_config', pairingToken, port });
  if (pairingToken && next?.hasToken) tokenInput.value = '';
});

reconnectBtn.addEventListener('click', () => { void sendAction({ type: 'reconnect' }); });
disconnectBtn.addEventListener('click', () => { void sendAction({ type: 'disconnect' }); });

chrome.runtime.onMessage.addListener(message => {
  if (message?.type === 'bridge_status' && message.state) {
    render(message.state);
  }
});

void sendAction({ type: 'get_status' });
