const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[char]);

import { icon } from './icons.js';

const authMethods = {
  api_key: { label: 'API Key', description: '输入服务商提供的 API Key', icon: 'key' },
  oauth: { label: '账号授权', description: '通过浏览器完成账号授权', icon: 'arrowUpRight' },
};

export function renderProviderList(catalog, { query = '', locked = false } = {}) {
  const search = query.trim().toLocaleLowerCase();
  const providers = catalog.filter(provider => `${provider.name} ${provider.id}`.toLocaleLowerCase().includes(search));
  return [true, false].map(configured => {
    const group = providers.filter(provider => provider.configured === configured)
      .sort((a, b) => a.name.localeCompare(b.name));
    const rows = group.map(provider => {
      const id = escapeHtml(provider.id);
      const mode = configured ? 'disconnect' : 'connect';
      return `<article class="provider-card">
        <div class="provider-row">
          <div class="provider-name">
            <strong>${escapeHtml(provider.name)}</strong>
            <span class="provider-connection ${configured ? 'configured' : ''}"
              title="${configured ? '已保存认证配置，实际可用性需模型请求验证' : '尚未配置认证'}">
              <span aria-hidden="true">${configured ? '✓' : '○'}</span> ${configured ? '已配置' : '未配置'}
            </span>
            ${provider.warning ? `<span class="provider-model-warning" role="note">${escapeHtml(provider.warning)}</span>` : ''}
          </div>
          <button type="button" class="${configured ? 'provider-disconnect-trigger' : 'provider-connect-trigger'}"
            data-provider-action="${mode}" data-provider-id="${id}"
            ${configured ? 'aria-haspopup="dialog"' : ''} ${locked ? 'disabled' : ''}>
            ${configured ? '断开连接' : '连接模型'}
            ${configured ? '' : icon('arrowRight')}
          </button>
        </div>
      </article>`;
    }).join('');
    return `<section class="provider-section">
      <h4>${configured ? '已配置' : '未配置'} <span>${group.length}</span></h4>
      <div class="provider-list">${rows || `<div class="provider-group-empty">${search ? '无匹配供应商' : configured ? '尚未配置供应商' : '所有供应商均已配置'}</div>`}</div>
    </section>`;
  }).join('');
}

export function renderProviderDisconnectDialog(provider, locked = false) {
  const id = escapeHtml(provider.id);
  const name = escapeHtml(provider.name);
  return `<div class="provider-modal-header">
      <div class="provider-modal-eyebrow">供应商管理</div>
      <h2 id="provider-action-title">断开 ${name}</h2>
      <p id="provider-action-description">断开后，这个供应商将不再用于模型选择。</p>
      <button class="provider-modal-close" type="button" data-provider-cancel aria-label="关闭弹窗">×</button>
    </div>
    <div class="provider-modal-body">
      <div class="provider-disconnect-note">将删除 CodeLead 保存的凭证。相关会话保留原模型选择，并标记为不可用；供应商账号和外部环境变量不受影响。</div>
      <div class="provider-modal-actions">
        <button class="provider-modal-secondary" type="button" data-provider-cancel>保留连接</button>
        <button class="provider-modal-confirm" type="button" data-provider-confirm="${id}" ${locked ? 'disabled' : ''}>确认断开</button>
      </div>
    </div>`;
}

export function renderProviderMethods(provider, locked = false) {
  const methods = provider.authTypes.filter(type => authMethods[type]);
  return `<div class="provider-method-list">${methods.map(type => {
    const method = authMethods[type];
    return `<button class="provider-method" type="button" data-provider-auth="${escapeHtml(provider.id)}" data-auth-type="${type}" ${locked ? 'disabled' : ''}>
      <span class="provider-method-icon" aria-hidden="true">${icon(method.icon)}</span>
      <span class="provider-method-content"><strong>${method.label}</strong><small>${method.description}</small></span>
      <span class="provider-method-arrow" aria-hidden="true">${icon('arrowRight')}</span>
    </button>`;
  }).join('') || '<p>这个供应商暂未提供可用的连接方式。</p>'}</div>`;
}
