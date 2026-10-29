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
  if (search && !providers.length) return '<div class="provider-group-empty">没有匹配的供应商</div>';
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
            ${provider.warning ? `<span class="provider-model-warning" role="note">${escapeHtml(provider.warning)}</span>` : ''}
          </div>
          <button type="button" class="${configured ? 'provider-disconnect-trigger' : 'provider-connect-trigger'}"
            data-provider-action="${mode}" data-provider-id="${id}"
            aria-label="${configured ? '断开连接' : '连接'} ${escapeHtml(provider.name)}"
            ${configured ? 'aria-haspopup="dialog"' : ''} ${locked ? 'disabled' : ''}>
            ${configured ? '断开连接' : '连接'}
            ${configured ? '' : icon('arrowRight')}
          </button>
        </div>
      </article>`;
    }).join('');
    const groupKey = configured ? 'configured' : 'unconfigured';
    return `<section class="provider-section" aria-labelledby="provider-group-${groupKey}-title" aria-describedby="provider-group-${groupKey}-description">
      <div class="provider-group-heading">
        <h4 id="provider-group-${groupKey}-title">${configured ? '已配置' : '未配置'} <span>${group.length}</span></h4>
        <p class="provider-group-description" id="provider-group-${groupKey}-description">${configured ? '已保存认证配置，不代表模型请求已验证' : '尚未保存认证配置'}</p>
      </div>
      <div class="provider-list">${rows || `<div class="provider-group-empty">${search ? '无匹配供应商' : configured ? '尚未配置供应商' : '所有供应商均已配置'}</div>`}</div>
    </section>`;
  }).join('');
}

export function renderProviderDisconnectDialog(provider, locked = false) {
  const id = escapeHtml(provider.id);
  const name = escapeHtml(provider.name);
  return `<div class="provider-modal-header">
      <h2 id="provider-action-title">断开 ${name}</h2>
      <p id="provider-action-description">将删除 GoalLead 保存的本机凭证，不会删除供应商账号或外部凭证。</p>
      <button class="provider-modal-close" type="button" data-provider-cancel aria-label="关闭弹窗">×</button>
    </div>
    <div class="provider-modal-actions">
      <button class="provider-modal-secondary" type="button" data-provider-cancel>取消</button>
      <button class="provider-modal-confirm" type="button" data-provider-confirm="${id}" ${locked ? 'disabled' : ''}>确认断开</button>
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
