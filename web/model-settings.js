import { DEFAULT_UI_SETTINGS, initSettingsChoices, loadUiSettings, saveUiSettings, showSettingsPage } from '/settings.js';
import { renderProviderDisconnectDialog, renderProviderList, renderProviderMethods } from '/provider-list.js';
import { icon } from '/icons.js';

export function createModelSettings({ $, escape, toast, refresh, changed = () => {} }) {
let modelState = null;
let providerPromptSignature = '';
let providerCardsSignature = '';
let providerMethodsSignature = '';
let modelListSignature = '';
let thinkingListSignature = '';
let defaultModelSignature = '';
let modelSavePending = false;
let providerDetailId = null;
let providerAuthObserved = false;
let providerConnecting = false;
let providerAutoOpenedAuthUrl = '';
let settingsReturnFocus = null;

let uiSettings = loadUiSettings(localStorage);
function activeModel() { return modelState?.settings.agent; }
function modelReady(selection = activeModel()) {
  if (!modelState || !selection) return false;
  const provider = modelState.catalog.find(p => p.id === selection.provider);
  return !!provider?.configured && provider.models.some(m => m.id === selection.model);
}
function render() { if (modelState) { renderProviders(modelState); renderModelSelector(modelState); } changed(); }
/* ---------- 设置 ---------- */
function applyUiSettings() {
  document.documentElement.dataset.uiDensity = uiSettings.density;
  document.documentElement.dataset.reduceMotion = uiSettings.reduceMotion ? 'always' : 'system';
  const hint = uiSettings.sendShortcut === 'enter' ? 'Enter 发送 · Shift+Enter 换行' : '⌘/Ctrl+Enter 发送';
  $('#message').title = hint;
  $('#send').title = hint;
}
const settingsChoices = initSettingsChoices($('#settings-dialog'));
function syncUiSettingsControls() {
  document.querySelectorAll('[data-ui-setting]').forEach(control => {
    const value = uiSettings[control.dataset.uiSetting];
    if (control.type === 'checkbox') control.checked = value;
    else control.value = value;
  });
  settingsChoices.sync();
}
function uiSettingsError(message = '') {
  $('#settings-pref-error').textContent = message;
  $('#settings-pref-error').hidden = !message;
}
function updateUiSettings(next) {
  let saved;
  try { saved = saveUiSettings(localStorage, next); }
  catch (error) { uiSettingsError(`保存界面设置失败：${error.message}`); syncUiSettingsControls(); return; }
  uiSettings = saved;
  applyUiSettings();
  uiSettingsError();
  syncUiSettingsControls();
}
$('#settings-dialog').addEventListener('change', event => {
  const control = event.target.closest('[data-ui-setting]');
  if (!control) return;
  updateUiSettings({ ...uiSettings, [control.dataset.uiSetting]: control.type === 'checkbox' ? control.checked : control.value });
});
$('#settings-reset').addEventListener('click', () => updateUiSettings(DEFAULT_UI_SETTINGS));
function settingsError(message = '') {
  $('#settings-error').textContent = message;
  $('#settings-error').hidden = !message;
  syncProviderStickyOffset();
}
function settingsModelError(message = '') {
  $('#settings-model-error').textContent = message;
  $('#settings-model-error').hidden = !message;
}
function openSettings(page = 'general') {
  const dialog = $('#settings-dialog');
  if (dialog.open) {
    if (page !== 'general') showSettingsPage(dialog, page, { focus: true });
    syncProviderStickyOffset();
    return;
  }
  settingsReturnFocus = document.activeElement;
  setModelPickerOpen(false);
  setThinkingPickerOpen(false);
  syncUiSettingsControls();
  showSettingsPage(dialog, page);
  dialog.showModal();
  syncProviderStickyOffset();
  (page === 'providers' ? (providerDetailId ? $('#provider-detail-title') : $('#provider-search')) : $(`#settings-${page}-title`)).focus();
}
$('#open-settings').addEventListener('click', () => openSettings());
$('#settings-dialog').addEventListener('click', event => {
  const button = event.target.closest('[data-settings-page]');
  if (!button) return;
  showSettingsPage($('#settings-dialog'), button.dataset.settingsPage, { focus: !button.closest('.settings-nav') });
  syncProviderStickyOffset();
});
$('#close-settings').addEventListener('click', () => $('#settings-dialog').close());
$('#settings-dialog').addEventListener('cancel', event => {
  if ($('#provider-action-dialog').open) event.preventDefault();
});
$('#settings-dialog').addEventListener('close', () => {
  $('#provider-auth-value').value = '';
  if (modelState) renderProviders(modelState);
  const target = settingsReturnFocus?.getClientRects().length ? settingsReturnFocus : $('#open-settings');
  target.focus();
});
document.addEventListener('keydown', event => {
  if ((event.metaKey || event.ctrlKey) && event.key === ',') {
    event.preventDefault();
    if (!document.querySelector('dialog[open]')) openSettings();
  }
});

/* ---------- 模型与供应商 ---------- */
function modelKey(provider, model) { return `${provider}/${model}`; }
const thinkingLabels = { off: '关闭', minimal: '最低', low: '低', medium: '中', high: '高', xhigh: '极高', max: '最高' };
function availableModels(state) {
  return state.catalog.filter(p => p.configured).flatMap(p => p.models.map(m => ({ provider: p.id, model: m.id, levels: m.thinkingLevels, value: modelKey(p.id, m.id), label: `${p.name} · ${m.name}` })));
}
function configurationBlockReason(state) {
  if (!state) return '模型状态加载中…';
  if (modelSavePending) return '正在保存模型配置…';
  if (state.locked) return '任务、设置或认证进行中，请完成后重试';
  if (state.configurationLocked) return '设置操作进行中，请完成后重试';
  return '';
}
function syncChoiceState(select, disabled, reason) {
  select.disabled = disabled;
  select.dataset.busy = String(modelSavePending);
  if (reason) select.dataset.disabledReason = reason;
  else delete select.dataset.disabledReason;
}
function renderSettingsModelSelection(state, role, options) {
  const selection = state.settings[role];
  const modelSelect = $(`#${role}-model-select`);
  const thinkingSelect = $(`#${role}-thinking-select`);
  const selectedValue = modelKey(selection.provider, selection.model);
  const valid = options.some(option => option.value === selectedValue);
  const status = !options.length ? '无可用模型'
    : !selection.provider && !selection.model ? '尚未选择模型'
      : !valid ? `原选择不可用：${selectedValue}` : '';
  const groups = state.catalog.filter(provider => provider.configured).map(provider =>
    `<optgroup label="${escape(provider.name)}">${provider.models.map(model => `<option value="${escape(modelKey(provider.id, model.id))}">${escape(model.name)}</option>`).join('')}</optgroup>`
  ).join('');
  modelSelect.innerHTML = (status ? `<option value="">${escape(status)}</option>` : '') + groups;
  modelSelect.value = valid ? selectedValue : '';
  const levels = state.catalog.find(p => p.id === selection.provider)?.models.find(m => m.id === selection.model)?.thinkingLevels ?? [];
  const thinkingStatus = !levels.length ? (!options.length ? '无可用思考等级' : status || '尚未选择模型') : '';
  thinkingSelect.innerHTML = levels.length ? levels.map(level => `<option value="${level}">${thinkingLabels[level]}</option>`).join('') : `<option value="">${escape(thinkingStatus)}</option>`;
  thinkingSelect.value = levels.includes(selection.thinkingLevel) ? selection.thinkingLevel : levels.includes('medium') ? 'medium' : levels[0] ?? '';
  const blocked = configurationBlockReason(state);
  syncChoiceState(modelSelect, !!blocked || !options.length, blocked || (!options.length ? '请先连接提供模型的供应商' : ''));
  syncChoiceState(thinkingSelect, !!blocked || levels.length <= 1, blocked || (levels.length <= 1 ? '当前模型没有可调整的思考等级' : ''));
  settingsChoices.sync();
}
function renderModelSelector(state) {
  const options = availableModels(state);
  const defaultSignature = JSON.stringify([options, state.settings.agent, configurationBlockReason(state)]);
  if (defaultModelSignature !== defaultSignature) {
    defaultModelSignature = defaultSignature;
    renderSettingsModelSelection(state, 'agent', options);
  }
  const selection = activeModel();
  const query = $('#model-search').value.trim().toLocaleLowerCase();
  const usable = modelReady();
  const provider = state.catalog.find(item => item.id === selection.provider);
  const selectedModel = provider?.models.find(model => model.id === selection.model);
  const blocked = configurationBlockReason(state);
  if (blocked && !modelSavePending) {
    const ownsFocus = pickerOwnsFocus($('#model-popover')) || pickerOwnsFocus($('#thinking-popover'));
    setModelPickerOpen(false);
    setThinkingPickerOpen(false);
    if (ownsFocus) focusComposerControl();
  }
  $('#model-trigger').disabled = !!blocked;
  $('#model-trigger').setAttribute('aria-busy', String(modelSavePending));
  $('#model-trigger-label').textContent = !options.length ? '无可用模型' : usable && selectedModel ? selectedModel.name : selection.model ? `不可用 · ${selectedModel?.name ?? selection.model}` : '尚未选择模型';
  $('#model-trigger').title = blocked || (usable && selectedModel ? `${provider.name} · ${selectedModel.id}` : '新目标使用的默认模型');
  const groups = state.catalog.filter(p => p.configured).map(p => ({
    provider: p,
    models: p.models.filter(model => `${p.name} ${model.name} ${model.id}`.toLocaleLowerCase().includes(query)),
  })).filter(group => group.models.length);
  const currentKey = modelKey(selection.provider, selection.model);
  const nextListSignature = JSON.stringify([groups, currentKey, blocked, query]);
  if (modelListSignature !== nextListSignature) {
    modelListSignature = nextListSignature;
    $('#model-list').innerHTML = groups.length ? groups.map(({ provider, models }) => `<section class="model-group"><h3>${escape(provider.name)}</h3>${models.map(model => {
      const selected = modelKey(provider.id, model.id) === currentKey;
      return `<button class="model-option ${selected ? 'selected' : ''}" type="button" role="option" aria-selected="${selected}" title="${escape(`${provider.name} · ${model.name} (${model.id})`)}" data-provider="${escape(provider.id)}" data-model="${escape(model.id)}" ${blocked ? 'disabled' : ''}><span class="model-option-name">${escape(model.name)}</span><span class="model-check">${selected ? '✓' : ''}</span></button>`;
    }).join('')}</section>`).join('') : `<div class="model-empty">${query ? '没有匹配的模型' : '还没有已连接的模型'}${!query ? '<button type="button" id="connect-first-provider">连接供应商 ' + icon('arrowUpRight') + '</button>' : ''}</div>`;
  }
  renderThinkingSelector(state, selectedModel, selection.thinkingLevel);
}
function renderThinkingSelector(state, model, selectedLevel) {
  const levels = model?.thinkingLevels ?? [];
  const current = levels.includes(selectedLevel) ? selectedLevel : levels.includes('medium') ? 'medium' : levels[0] ?? 'off';
  const blocked = configurationBlockReason(state);
  $('#thinking-trigger-value').textContent = thinkingLabels[current];
  $('#thinking-trigger').disabled = !!blocked || !model || levels.length <= 1;
  $('#thinking-trigger').setAttribute('aria-busy', String(modelSavePending));
  $('#thinking-trigger').title = blocked || (!model ? '先选择默认模型' : levels.length <= 1 ? '当前模型不支持调整思考等级' : `思考等级：${thinkingLabels[current]}`);
  const nextThinkingSignature = JSON.stringify([levels, current, blocked]);
  if (thinkingListSignature !== nextThinkingSignature) {
    thinkingListSignature = nextThinkingSignature;
    $('#thinking-list').innerHTML = levels.map(level => `<button class="thinking-option ${level === current ? 'selected' : ''}" type="button" role="option" aria-selected="${level === current}" data-thinking-level="${level}" ${blocked ? 'disabled' : ''}><span>${thinkingLabels[level]}</span><span>${level === current ? '✓' : ''}</span></button>`).join('');
  }
}
function maybeAutoOpenProviderAuth(state) {
  const auth = state.auth;
  if (auth.state !== 'running' || !auth.url || !state.authProvider || auth.url === providerAutoOpenedAuthUrl) return;
  providerAutoOpenedAuthUrl = auth.url;
  void window.goallead.openProviderAuth(state.authProvider).catch(() => {
    settingsError('未能自动打开浏览器，请使用“重新打开授权页面”。');
  });
}
function renderProviderAuth(state) {
  const auth = state.auth;
  $('#provider-auth-panel').hidden = state.authProvider !== providerDetailId || !['running', 'failed'].includes(auth.state);
  $('#provider-auth-panel').dataset.state = auth.state;
  const provider = state.catalog.find(item => item.id === state.authProvider);
  $('#provider-auth-title').textContent = provider ? `${provider.name} · ${auth.state === 'running' ? '认证中' : '需要处理'}` : '认证状态';
  $('#provider-auth-status').textContent = auth.state === 'idle' ? '选择供应商并开始连接。' : `${auth.message}${auth.state === 'running' && auth.code ? `\n设备码：${auth.code}` : ''}`;
  $('#provider-open-auth').hidden = auth.state !== 'running' || !auth.url;
  $('#provider-open-auth').dataset.provider = state.authProvider || '';
  $('#provider-cancel-auth').hidden = auth.state !== 'running';
  $('#provider-dismiss-auth').hidden = auth.state !== 'failed';
  const prompt = auth.state === 'running' ? auth.prompt : null;
  $('#provider-auth-form').hidden = !prompt;
  $('#provider-manual').hidden = !prompt;
  $('#provider-auth-panel').dataset.input = prompt?.type ?? '';
  $('#provider-auth-panel .provider-auth-summary').hidden = prompt?.type === 'secret';
  const nextPrompt = JSON.stringify(prompt);
  if (providerPromptSignature !== nextPrompt) {
    providerPromptSignature = nextPrompt; $('#provider-auth-value').value = ''; $('#provider-auth-select').innerHTML = '';
    $('#provider-auth-inline-error').hidden = true; $('#provider-auth-inline-error').textContent = '';
    if (prompt) {
      $('#provider-prompt-label').htmlFor = prompt.type === 'select' ? 'provider-auth-select' : 'provider-auth-value';
      $('#provider-prompt-label').textContent = prompt.type === 'secret' ? 'API Key' : prompt.type === 'manual_code' ? '授权码或回调地址' : prompt.message;
      $('#provider-manual').open = prompt.type !== 'manual_code';
      $('#provider-manual summary').hidden = prompt.type !== 'manual_code';
      $('#provider-auth-value').type = prompt.type === 'secret' || prompt.type === 'manual_code' ? 'password' : 'text';
      $('#provider-auth-value').hidden = prompt.type === 'select';
      $('#provider-auth-select').closest('.settings-choice').hidden = prompt.type !== 'select';
      $('#provider-auth-select').innerHTML = prompt.options.map(option => `<option value="${escape(option.id)}">${escape(option.label)}</option>`).join('');
      if (prompt.type !== 'manual_code' && providerDetailId === state.authProvider && $('#settings-dialog').open && !$('#settings-providers').hidden) (prompt.type === 'select' ? $('#provider-auth-select').closest('.settings-choice').querySelector('button') : $('#provider-auth-value')).focus();
    }
    settingsChoices.sync();
  }
}
function syncProviderStickyOffset() {
  const toolbar = $('.provider-directory-toolbar');
  const height = toolbar.getBoundingClientRect().height;
  const stickyTop = Number.parseFloat(getComputedStyle(toolbar).top) || 0;
  if (height > 0) $('#provider-directory').style.setProperty('--provider-group-top', `${Math.max(0, height + stickyTop)}px`);
}
window.addEventListener('resize', syncProviderStickyOffset);
function renderProviders(state) {
  maybeAutoOpenProviderAuth(state);
  const query = $('#provider-search').value.trim().toLocaleLowerCase();
  const nextCardsSignature = JSON.stringify([state.catalog, state.locked, query]);
  if (providerCardsSignature !== nextCardsSignature) {
    const cards = $('#provider-cards');
    const focusedProviderId = cards.contains(document.activeElement)
      ? document.activeElement.closest('[data-provider-id]')?.dataset.providerId : null;
    providerCardsSignature = nextCardsSignature;
    cards.innerHTML = renderProviderList(state.catalog, { query, locked: state.locked });
    if (!state.catalog.length) cards.innerHTML = `<div class="empty-state"><strong>模型供应商暂不可用</strong>${escape(state.detail || '请刷新状态重试。')}</div>`;
    if (focusedProviderId) {
      const target = [...cards.querySelectorAll('[data-provider-id]')].find(item => item.dataset.providerId === focusedProviderId);
      (target && !target.disabled ? target : $('#provider-search')).focus();
    }
  }
  $('#provider-refresh').disabled = state.locked;
  renderProviderDetail(state);
  syncProviderStickyOffset();
  renderProviderAuth(state);
  renderModelSelector(state);
}
function renderProviderDetail(state) {
  const active = ['running', 'failed'].includes(state.auth.state);
  const provider = state.catalog.find(item => item.id === providerDetailId);
  if (providerDetailId === state.authProvider && state.auth.state === 'running') providerAuthObserved = true;
  if (providerAuthObserved && providerDetailId && providerDetailId === state.authProvider && ['succeeded', 'cancelled'].includes(state.auth.state) && !providerConnecting) {
    returnProviderDirectory();
    return;
  }
  $('#settings-providers').setAttribute('aria-labelledby', provider ? 'provider-detail-title' : 'settings-providers-title');
  const error = $('#settings-error');
  const errorParent = provider ? $('#provider-detail') : $('.provider-directory-toolbar');
  if (error.parentElement !== errorParent) {
    if (provider) errorParent.prepend(error);
    else errorParent.append(error);
  }
  $('#provider-directory').hidden = !!provider;
  $('#provider-detail').hidden = !provider;
  $('#provider-resume').hidden = !active;
  $('#provider-resume').textContent = `${state.catalog.find(item => item.id === state.authProvider)?.name ?? '供应商'} · ${state.auth.state === 'running' ? '认证进行中，继续 →' : '认证未完成，查看 →'}`;
  if (!provider) return;
  $('#provider-detail-title').textContent = `连接 ${provider.name}`;
  const authenticating = active && state.authProvider === provider.id;
  $('#provider-methods').hidden = authenticating;
  const key = JSON.stringify([provider.id, provider.authTypes, state.locked, providerConnecting]);
  if (key !== providerMethodsSignature) {
    providerMethodsSignature = key;
    $('#provider-methods').innerHTML = renderProviderMethods(provider, state.locked || providerConnecting);
  }
}
function returnProviderDirectory() {
  const id = providerDetailId;
  providerDetailId = null;
  providerAuthObserved = false;
  $('#provider-auth-value').value = '';
  if (modelState) renderProviders(modelState);
  const target = [...$('#provider-cards').querySelectorAll('[data-provider-id]')].find(item => item.dataset.providerId === id);
  if ($('#settings-dialog').open && !$('#settings-providers').hidden) (target && !target.disabled ? target : $('#provider-search')).focus();
}
$('#provider-back').addEventListener('click', returnProviderDirectory);
$('#provider-resume').addEventListener('click', () => {
  providerDetailId = modelState?.authProvider;
  renderProviders(modelState);
  $('#provider-detail-title').focus();
});
$('#provider-methods').addEventListener('click', async event => {
  const method = event.target.closest('[data-auth-type]');
  if (!method || providerConnecting || modelState?.locked) return;
  const provider = modelState.catalog.find(item => item.id === providerDetailId);
  if (!provider || !provider.authTypes.includes(method.dataset.authType)) return;
  providerConnecting = true;
  providerAutoOpenedAuthUrl = '';
  settingsError();
  renderProviders(modelState);
  try {
    modelState = await window.goallead.connectProvider(provider.id, method.dataset.authType);
  } catch (error) { settingsError(error.message); }
  finally { providerConnecting = false; renderProviders(modelState); }
});
$('#provider-search').addEventListener('input', () => {
  if (!modelState) return;
  renderProviders(modelState);
  $('.settings-body').scrollTop = 0;
});
$('#provider-refresh').addEventListener('click', async () => {
  try { modelState = await window.goallead.refreshProviders(); settingsError(); renderProviders(modelState); }
  catch (error) { settingsError(error.message); }
});
$('#provider-cards').addEventListener('click', async event => {
  const disconnectButton = event.target.closest('[data-provider-action="disconnect"]');
  if (disconnectButton) {
    const provider = modelState.catalog.find(item => item.id === disconnectButton.dataset.providerId);
    if (!provider || modelState?.locked) return;
    const dialog = $('#provider-action-dialog');
    $('#provider-action-content').innerHTML = renderProviderDisconnectDialog(provider);
    dialog.showModal();
    return;
  }
  const card = event.target.closest('[data-provider-id]');
  if (card && !card.disabled) { providerDetailId = card.dataset.providerId; renderProviders(modelState); $('#provider-detail-title').focus(); }
});
$('#provider-action-dialog').addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if (button.hasAttribute('data-provider-cancel')) { $('#provider-action-dialog').close(); return; }
  const confirmButton = button.closest('[data-provider-confirm]');
  if (!confirmButton) return;
  confirmButton.disabled = true;
  try {
    modelState = await window.goallead.disconnectProvider(confirmButton.dataset.providerConfirm);
    settingsError();
    $('#provider-action-dialog').close();
    renderProviders(modelState);
  } catch (error) { settingsError(error.message); confirmButton.disabled = false; }
});
$('#provider-auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const prompt = modelState?.auth.prompt;
  const value = prompt?.type === 'select' ? $('#provider-auth-select').value : $('#provider-auth-value').value;
  try { modelState = await window.goallead.replyProviderAuth(value); renderProviders(modelState); }
  catch (error) { $('#provider-auth-inline-error').textContent = error.message; $('#provider-auth-inline-error').hidden = false; }
});
$('#provider-auth-value').addEventListener('input', () => {
  $('#provider-auth-inline-error').hidden = true; $('#provider-auth-inline-error').textContent = '';
});
$('#provider-dismiss-auth').addEventListener('click', async () => {
  try { modelState = await window.goallead.dismissProviderAuth(); renderProviders(modelState); }
  catch (error) { settingsError(error.message); }
});
$('#provider-open-auth').addEventListener('click', async event => {
  try { await window.goallead.openProviderAuth(event.currentTarget.dataset.provider); } catch { settingsError('未能打开浏览器，请检查系统默认浏览器设置。'); }
});
$('#provider-cancel-auth').addEventListener('click', async () => {
  $('#provider-auth-value').value = '';
  try { modelState = await window.goallead.cancelProviderAuth(); renderProviders(modelState); } catch (error) { settingsError(error.message); }
});
function findConfiguredModel(value) { return availableModels(modelState).find(option => option.value === value); }
async function updateSettingsModel(role) {
  if (!modelState || configurationBlockReason(modelState)) return;
  const select = $(`#${role}-model-select`);
  const found = findConfiguredModel(select.value);
  if (!found) return;
  const current = modelState.settings[role];
  const thinkingLevel = found.levels.includes(current.thinkingLevel) ? current.thinkingLevel : found.levels.includes('medium') ? 'medium' : found.levels[0] ?? 'off';
  modelSavePending = true;
  renderModelSelector(modelState);
  try {
    modelState = await window.goallead.selectModel({ ...modelState.settings, [role]: { provider: found.provider, model: found.model, thinkingLevel } });
    settingsModelError(); await refresh();
  } catch (error) { settingsModelError(error.message); }
  finally {
    modelSavePending = false; defaultModelSignature = '';
    if (modelState) renderModelSelector(modelState);
    if (document.activeElement === document.body || !document.activeElement?.getClientRects().length) select.closest('.settings-choice').querySelector('button').focus();
  }
}
async function updateSettingsThinking(role) {
  if (!modelState?.settings[role].model || configurationBlockReason(modelState)) return;
  const select = $(`#${role}-thinking-select`);
  const selection = modelState.settings[role];
  const levels = modelState.catalog.find(provider => provider.id === selection.provider)?.models.find(model => model.id === selection.model)?.thinkingLevels ?? [];
  const level = select.value;
  if (!levels.includes(level)) return;
  modelSavePending = true;
  renderModelSelector(modelState);
  try {
    modelState = await window.goallead.selectModel({ ...modelState.settings, [role]: { ...selection, thinkingLevel: level } });
    settingsModelError(); await refresh();
  } catch (error) { settingsModelError(error.message); }
  finally {
    modelSavePending = false; defaultModelSignature = '';
    if (modelState) renderModelSelector(modelState);
    if (document.activeElement === document.body || !document.activeElement?.getClientRects().length) select.closest('.settings-choice').querySelector('button').focus();
  }
}
for (const role of ['agent']) {
  $(`#${role}-model-select`).addEventListener('change', () => { void updateSettingsModel(role); });
  $(`#${role}-thinking-select`).addEventListener('change', () => { void updateSettingsThinking(role); });
}
function enabledMenuOptions(list) { return [...list.querySelectorAll('button:not(:disabled)')]; }
function preferredMenuOption(list) { return list.querySelector('button.selected') ?? enabledMenuOptions(list)[0]; }
function moveMenuOption(list, key) {
  const options = enabledMenuOptions(list);
  if (!options.length) return;
  const current = options.indexOf(document.activeElement);
  const index = key === 'Home' ? 0 : key === 'End' ? options.length - 1
    : current < 0 ? (key === 'ArrowUp' ? options.length - 1 : 0)
      : (current + (key === 'ArrowUp' ? -1 : 1) + options.length) % options.length;
  options[index].focus();
}
function positionComposerPopover(popover, trigger) {
  const anchor = trigger.getBoundingClientRect();
  const showBelow = anchor.top < 160 && innerHeight - anchor.bottom > anchor.top;
  popover.style.top = showBelow ? 'calc(100% + 8px)' : 'auto';
  popover.style.bottom = showBelow ? 'auto' : 'calc(100% + 8px)';
  popover.style.maxHeight = `${Math.max(0, showBelow ? innerHeight - anchor.bottom - 16 : anchor.top - 16)}px`;
  popover.style.left = '0px';
  popover.style.right = 'auto';
  const rect = popover.getBoundingClientRect();
  let offset = 0;
  if (rect.right > innerWidth - 8) offset = innerWidth - 8 - rect.right;
  if (rect.left + offset < 8) offset = 8 - rect.left;
  popover.style.left = `${offset}px`;
  popover.style.maxWidth = `${Math.max(0, innerWidth - 16)}px`;
}
function positionComposerPopovers() {
  if (!$('#model-popover').hidden) positionComposerPopover($('#model-popover'), $('#model-trigger'));
  if (!$('#thinking-popover').hidden) positionComposerPopover($('#thinking-popover'), $('#thinking-trigger'));
}
function pickerOwnsFocus(popover) {
  return !popover.hidden && (popover.contains(document.activeElement) || document.activeElement === document.body);
}
function focusComposerControl(preferred) {
  const target = preferred && !preferred.disabled ? preferred : $('#message').disabled ? $('#toggle-messages') : $('#message');
  target.focus();
}
function setModelPickerOpen(open, { restoreFocus = false } = {}) {
  if (open && configurationBlockReason(modelState)) return;
  if (open) setThinkingPickerOpen(false);
  $('#model-popover').hidden = !open;
  $('#model-trigger').setAttribute('aria-expanded', String(open));
  if (open) {
    positionComposerPopover($('#model-popover'), $('#model-trigger'));
    $('#model-search').focus();
  } else if (restoreFocus && !$('#model-trigger').disabled) $('#model-trigger').focus();
}
function setThinkingPickerOpen(open, { restoreFocus = false } = {}) {
  if (open && configurationBlockReason(modelState)) return;
  if (open) setModelPickerOpen(false);
  $('#thinking-popover').hidden = !open;
  $('#thinking-trigger').setAttribute('aria-expanded', String(open));
  if (open) {
    positionComposerPopover($('#thinking-popover'), $('#thinking-trigger'));
    preferredMenuOption($('#thinking-list'))?.focus();
  } else if (restoreFocus && !$('#thinking-trigger').disabled) $('#thinking-trigger').focus();
}
function handleComposerMenuKeydown(kind, event) {
  if (event.isComposing || event.keyCode === 229) return;
  const model = kind === 'model';
  const list = $(model ? '#model-list' : '#thinking-list');
  const close = model ? setModelPickerOpen : setThinkingPickerOpen;
  const trigger = $(model ? '#model-trigger' : '#thinking-trigger');
  if (event.key === 'Escape') {
    event.preventDefault(); event.stopPropagation(); close(false, { restoreFocus: true }); return;
  }
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault(); moveMenuOption(list, event.key); return;
  }
  if ((event.key === 'Enter' || event.key === ' ') && enabledMenuOptions(list).includes(document.activeElement)) {
    event.preventDefault(); document.activeElement.click(); return;
  }
  if (event.key === 'Tab') {
    event.preventDefault(); close(false);
    if (event.shiftKey) { trigger.focus(); return; }
    const candidates = model ? [$('#thinking-trigger'), $('#send'), $('#message'), $('#toggle-messages')] : [$('#send'), $('#message'), $('#toggle-messages')];
    candidates.find(control => !control.disabled)?.focus();
  }
}
$('#model-list').addEventListener('click', async event => {
  if (event.target.closest('#connect-first-provider')) { setModelPickerOpen(false); openSettings('providers'); return; }
  const option = event.target.closest('[data-provider]');
  if (!option || !modelState || configurationBlockReason(modelState)) return;
  const provider = modelState.catalog.find(p => p.id === option.dataset.provider);
  const model = provider?.models.find(m => m.id === option.dataset.model);
  if (!provider?.configured || !model) return;
  const current = modelState.settings.agent;
  const levels = model.thinkingLevels;
  const thinkingLevel = levels.includes(current.thinkingLevel) ? current.thinkingLevel : levels.includes('medium') ? 'medium' : levels[0] ?? 'off';
  modelSavePending = true;
  renderModelSelector(modelState);
  let succeeded = false;
  try {
    modelState = await window.goallead.selectModel({ ...modelState.settings, agent: { provider: provider.id, model: model.id, thinkingLevel } });
    succeeded = true;
  } catch (error) { toast(error.message); }
  finally {
    const restoreFocus = pickerOwnsFocus($('#model-popover'));
    modelSavePending = false;
    if (succeeded) {
      setModelPickerOpen(false); render();
      if (restoreFocus) focusComposerControl($('#model-trigger'));
    }
    else {
      renderModelSelector(modelState);
      if (restoreFocus) [...$('#model-list').querySelectorAll('[data-provider]')].find(item => item.dataset.provider === provider.id && item.dataset.model === model.id)?.focus();
    }
  }
});
$('#thinking-list').addEventListener('click', async event => {
  const option = event.target.closest('[data-thinking-level]');
  if (!option || !modelState || configurationBlockReason(modelState)) return;
  const level = option.dataset.thinkingLevel;
  modelSavePending = true;
  renderModelSelector(modelState);
  let succeeded = false;
  try {
    modelState = await window.goallead.selectModel({ ...modelState.settings, agent: { ...modelState.settings.agent, thinkingLevel: level } });
    succeeded = true;
  } catch (error) { toast(error.message); }
  finally {
    const restoreFocus = pickerOwnsFocus($('#thinking-popover'));
    modelSavePending = false;
    if (succeeded) {
      setThinkingPickerOpen(false); render();
      if (restoreFocus) focusComposerControl($('#thinking-trigger'));
    }
    else {
      renderModelSelector(modelState);
      if (restoreFocus) [...$('#thinking-list').querySelectorAll('[data-thinking-level]')].find(item => item.dataset.thinkingLevel === level)?.focus();
    }
  }
});
$('#manage-providers').addEventListener('click', () => { setModelPickerOpen(false); openSettings('providers'); });
$('#model-trigger').addEventListener('click', () => setModelPickerOpen($('#model-popover').hidden));
$('#thinking-trigger').addEventListener('click', () => setThinkingPickerOpen($('#thinking-popover').hidden));
for (const [trigger, kind] of [[$('#model-trigger'), 'model'], [$('#thinking-trigger'), 'thinking']]) {
  trigger.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault(); trigger.click(); return;
    }
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    event.preventDefault();
    const open = kind === 'model' ? setModelPickerOpen : setThinkingPickerOpen;
    open(true);
    preferredMenuOption($(kind === 'model' ? '#model-list' : '#thinking-list'))?.focus();
  });
}
$('#model-search').setAttribute('aria-controls', 'model-list');
$('#model-search').addEventListener('input', () => { if (modelState) renderModelSelector(modelState); });
$('#model-search').addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229) return;
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault(); moveMenuOption($('#model-list'), event.key); return;
  }
  handleComposerMenuKeydown('model', event);
});
$('#model-list').addEventListener('keydown', event => handleComposerMenuKeydown('model', event));
$('#thinking-list').addEventListener('keydown', event => handleComposerMenuKeydown('thinking', event));
document.addEventListener('pointerdown', event => {
  if (!$('#model-popover').hidden && !event.target.closest('#model-picker')) setModelPickerOpen(false);
  if (!$('#thinking-popover').hidden && !event.target.closest('#thinking-picker')) setThinkingPickerOpen(false);
});
window.addEventListener('resize', positionComposerPopovers);
document.addEventListener('scroll', event => {
  if (event.target !== $('#model-list') && event.target !== $('#thinking-list')) positionComposerPopovers();
}, true);


applyUiSettings();
return {
  open: openSettings,
  state: () => modelState,
  preferences: () => uiSettings,
  ready: modelReady,
  async refresh() {
    const before = modelState;
    const next = await window.goallead.getAgentState();
    if (modelState === before) { modelState = next; render(); }
  },
};
}
