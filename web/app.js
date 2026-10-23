import { DEFAULT_UI_SETTINGS, initSettingsChoices, loadUiSettings, saveUiSettings, shouldSendOnKeydown, showSettingsPage } from '/settings.js';
import { renderProviderDisconnectDialog, renderProviderList, renderProviderMethods } from '/provider-list.js';
import { icon } from '/icons.js';
const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const format = text => escape(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');

let modelState = null;
let providerPromptSignature = '';
let providerCardsSignature = '';
let providerMethodsSignature = '';
let modelListSignature = '';
let thinkingListSignature = '';
let defaultModelSignature = '';
let providerDetailId = null;
let providerAuthObserved = false;
let providerConnecting = false;
let providerAutoOpenedAuthUrl = '';
let settingsReturnFocus = null;

let projects = [];
let current = null; // ProjectDetail | null
let selected = null;
let selectionVersion = 0;
let eventCursor = 0;
let streamingText = '';
let streamingRun = null;
let refreshing = false;
let refreshAgain = false;
let submitting = false;
let signature = '';
const drafts = new Map();

let uiSettings = loadUiSettings(localStorage);
if (uiSettings.restoreLastProject) {
  const saved = localStorage.getItem('codelead-project');
  if (saved && /^[0-9a-f-]{36}$/i.test(saved)) selected = saved;
}

function toast(text) { $('#toast').textContent = text; $('#toast').hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { $('#toast').hidden = true; }, 6500); }
function time(at) { return new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }); }
function busy() { return !!current?.busy; }
function modelReady() {
  if (!modelState) return false;
  const provider = modelState.catalog.find(p => p.id === modelState.settings.provider);
  return !!provider?.configured && provider.models.some(m => m.id === modelState.settings.model);
}

/* ---------- 项目切换与下拉 ---------- */
function renderSwitcher() {
  $('#project-switcher-name').textContent = current?.name ?? '选择项目';
  $('#project-switcher').title = current?.path ?? '';
}
function renderProjectMenu() {
  const menu = $('#project-menu');
  menu.innerHTML = projects.map(p =>
    `<button type="button" role="menuitemradio" aria-checked="${p.id === selected}" data-project-select="${p.id}">${escape(p.name)}${p.busy ? ' <small>处理中</small>' : ''}<small>${escape(p.path)}</small></button>`
  ).join('') + (projects.length ? '<div class="project-menu-divider" role="separator"></div>' : '') +
    '<button type="button" role="menuitem" data-project-add="true">' + icon('plus') + ' 添加本机项目…</button>' +
    (current ? '<button type="button" role="menuitem" data-project-delete="true" class="danger-text">' + icon('trash') + ' 删除当前项目…</button>' : '');
}
let menuJustOpened = false;
$('#project-switcher').addEventListener('click', () => {
  const menu = $('#project-menu');
  if (menu.matches(':popover-open')) { menu.hidePopover(); return; }
  renderProjectMenu();
  const anchor = $('#project-switcher').getBoundingClientRect();
  menu.style.left = Math.max(8, Math.min(anchor.left + anchor.width / 2 - 150, innerWidth - 316)) + 'px';
  menu.showPopover();
  menuJustOpened = true;
  setTimeout(() => { menuJustOpened = false; }, 0);
  $('#project-switcher').setAttribute('aria-expanded', 'true');
  menu.querySelector(`[data-project-select="${selected}"]`)?.focus();
});
$('#project-menu').addEventListener('toggle', event => {
  if (event.newState !== 'open') $('#project-switcher').setAttribute('aria-expanded', 'false');
});
$('#project-menu').addEventListener('click', async event => {
  if (menuJustOpened) return;
  const button = event.target.closest('button');
  if (!button) return;
  const menu = $('#project-menu');
  if (button.dataset.projectAdd) {
    menu.hidePopover();
    try {
      const choice = await window.codelead.chooseProjectDirectory();
      if (!choice) return;
      const added = await window.codelead.addProject({ selectionId: choice.selectionId });
      selectProject(added.id);
      await refresh();
    } catch (error) { toast(error.message); }
    return;
  }
  if (button.dataset.projectDelete) {
    menu.hidePopover();
    if (!current) return;
    if (!confirm(`删除项目「${current.name}」及全部对话记录？磁盘源码保留，此操作无法撤销。`)) return;
    const deletedId = current.id;
    try {
      await window.codelead.deleteProject({ id: deletedId });
      if (selected === deletedId) selectProject(projects.find(p => p.id !== deletedId)?.id ?? null);
      drafts.delete(deletedId);
      await refresh();
    } catch (error) { toast(error.message); }
    return;
  }
  if (button.dataset.projectSelect) {
    menu.hidePopover();
    if (button.dataset.projectSelect === selected) return;
    selectProject(button.dataset.projectSelect);
    await refresh();
  }
});
$('#project-menu').addEventListener('keydown', event => {
  if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault();
  const items = [...$('#project-menu').querySelectorAll('button')];
  const i = items.indexOf(document.activeElement);
  items[(i + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
});
function rememberSelected() {
  if (!uiSettings.restoreLastProject) return;
  try { selected ? localStorage.setItem('codelead-project', selected) : localStorage.removeItem('codelead-project'); } catch { /* 导航提示是尽力而为 */ }
}
function selectProject(id) {
  if (id === selected) return;
  queueDraft();
  selected = id;
  selectionVersion++;
  current = null; eventCursor = 0; streamingText = ''; streamingRun = null; signature = '';
  rememberSelected();
  restoreDraft();
  render();
}

/* ---------- 消息抽屉（非常驻） ---------- */
let messagesOpen = false;
function setMessagesOpen(open) {
  messagesOpen = open;
  $('#manager-panel').classList.toggle('open', open);
  $('#toggle-messages').setAttribute('aria-expanded', String(open));
  if (open) requestAnimationFrame(() => { const box = $('#manager-messages'); box.scrollTop = box.scrollHeight; $('#message').focus(); });
}
$('#toggle-messages').addEventListener('click', () => setMessagesOpen(!messagesOpen));
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && messagesOpen && !document.querySelector('dialog[open]')) setMessagesOpen(false);
});

/* ---------- manager 消息列表 ---------- */
function renderMessages() {
  const container = $('#manager-messages');
  const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
  const messages = current?.messages ?? [];
  const items = messages.map(message =>
    `<article class="message ${message.role}"><div class="text-block">${format(message.text)}</div><div class="message-meta"><time>${time(message.at)}</time></div></article>`
  );
  if (busy()) {
    items.push(streamingText
      ? `<article class="message assistant streaming"><div class="text-block">${format(streamingText)}</div></article>`
      : '<article class="message assistant typing"><div class="text-block"><span class="typing-dots"><i></i><i></i><i></i></span></div></article>');
  }
  container.innerHTML = items.join('') || '<div class="manager-empty">暂无对话</div>';
  if (nearBottom || submitting || busy()) container.scrollTop = container.scrollHeight;
}

/* ---------- 任务组与任务方块 ---------- */
function taskOrder(group) {
  const tasks = group.tasks ?? [];
  const byId = new Map(tasks.map(task => [task.id, task]));
  const memo = new Map();
  const depth = (task, visiting = new Set()) => {
    if (memo.has(task.id)) return memo.get(task.id);
    if (visiting.has(task.id)) return 0;
    const next = new Set(visiting); next.add(task.id);
    const value = Math.max(0, ...((task.dependsOn ?? []).map(id => byId.has(id) ? depth(byId.get(id), next) + 1 : 0)));
    memo.set(task.id, value); return value;
  };
  return [...tasks].sort((a, b) => depth(a) - depth(b) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
function renderTasks() {
  const empty = $('#agent-empty'), grid = $('#agent-grid');
  const groups = current?.taskGroups ?? [];
  const nextSignature = JSON.stringify([current?.id ?? null, groups]);
  if (renderTasks.signature === nextSignature) return;
  const sameProject = !!current && grid.dataset.projectId === current.id;
  const openTasks = new Set(sameProject
    ? [...grid.querySelectorAll('.task-details[open]')].map(detail => detail.closest('.task-card').dataset.taskId) : []);
  const focusedTask = sameProject && document.activeElement?.matches('.task-details > summary')
    ? document.activeElement.closest('.task-card').dataset.taskId : null;
  const area = $('#agent-area'), scrollTop = sameProject ? area.scrollTop : 0;
  grid.dataset.projectId = current?.id ?? '';
  if (!current || !groups.length) {
    grid.hidden = true; grid.innerHTML = '';
    empty.hidden = false;
    empty.innerHTML = current
      ? '<div><strong>暂无任务</strong><span>总管通过任务工具记录的任务组会显示在这里。</span></div>'
      : '<div><strong>选择项目</strong><span>选择本机项目后查看任务规划。</span></div>';
    renderTasks.signature = nextSignature;
    return;
  }
  empty.hidden = true; grid.hidden = false;
  grid.innerHTML = groups.map(group => {
    const tasks = taskOrder(group), byId = new Map(tasks.map(task => [task.id, task]));
    const cards = tasks.map(task => {
      const dependencies = (task.dependsOn ?? []).map(id => byId.get(id)?.title ?? '未知任务');
      const waiting = dependencies.length > 0;
      const state = waiting ? 'waiting' : 'pending';
      const status = waiting ? '等待前置' : '待执行';
      const action = waiting ? `等待前置：${dependencies.join('、')}` : '待执行';
      const description = task.description?.trim() || '暂无补充说明。';
      return `<article class="task-card" data-task-id="${escape(task.id)}">
        <header class="task-card-header"><h3 title="${escape(task.title)}">${escape(task.title)}</h3><span class="task-status" data-state="${state}">${status}</span></header>
        <div class="task-action"><span>当前动作</span><strong>${escape(action)}</strong></div>
        <details class="task-details"><summary>详情</summary><div class="task-detail-body"><p>${escape(description)}</p><dl><div><dt>状态</dt><dd>${status}</dd></div><div><dt>依赖</dt><dd>${dependencies.length ? escape(dependencies.join('、')) : '无'}</dd></div></dl></div></details>
      </article>`;
    }).join('');
    return `<section class="task-group" data-group-id="${escape(group.id)}" aria-labelledby="task-group-${escape(group.id)}">
      <header class="task-group-header"><div><span>任务组</span><h2 id="task-group-${escape(group.id)}" title="${escape(group.title)}">${escape(group.title)}</h2></div><small>${tasks.length} 个任务</small></header>
      <div class="task-list">${cards || '<div class="task-group-empty">暂无任务</div>'}</div>
    </section>`;
  }).join('');
  for (const card of grid.querySelectorAll('.task-card')) {
    if (openTasks.has(card.dataset.taskId)) card.querySelector('.task-details').open = true;
    if (card.dataset.taskId === focusedTask) card.querySelector('.task-details > summary').focus({ preventScroll: true });
  }
  area.scrollTop = scrollTop;
  renderTasks.signature = nextSignature;
}

/* ---------- 渲染 ---------- */
function render() {
  renderSwitcher();
  renderMessages();
  renderTasks();
  const ready = !!current && modelReady() && !modelState?.configurationLocked && modelState?.auth.state !== 'running';
  $('#message').disabled = !current;
  const sendBusy = busy();
  if (sendBusy !== render.lastBusy) {
    render.lastBusy = sendBusy;
    $('#send').classList.toggle('stopping', sendBusy);
    $('#send').innerHTML = sendBusy ? '停止' : '发送 ' + icon('arrowUpRight');
  }
  $('#send').disabled = sendBusy ? false : !ready || submitting;
  $('#toggle-messages').classList.toggle('has-activity', sendBusy);
  $('#model-trigger').disabled = !!modelState?.configurationLocked;
  if (modelState) renderModelSelector(modelState);
}

/* ---------- 对话发送 ---------- */
function queueDraft() {
  if (!selected) return;
  const text = $('#message').value;
  // 对象身份就是草稿版本；切换但未编辑时保留，编辑后让旧发送应答失效。
  if (drafts.get(selected)?.text !== text) drafts.set(selected, { text });
}
$('#message').addEventListener('input', queueDraft);
function restoreDraft() { $('#message').value = drafts.get(selected)?.text ?? ''; }

$('#chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const text = $('#message').value.trim();
  if (!current) return;
  if (busy()) {
    try { await window.codelead.cancelManagerRun({ id: current.id }); } catch (error) { toast(error.message); }
    return;
  }
  if (!text || $('#send').disabled) return;
  const submittedProject = current.id;
  queueDraft();
  const submittedDraft = drafts.get(submittedProject);
  submitting = true; render();
  try {
    streamingText = ''; streamingRun = null;
    await window.codelead.sendManagerMessage({ id: submittedProject, text });
    if (drafts.get(submittedProject) === submittedDraft) {
      drafts.delete(submittedProject);
      if (selected === submittedProject) restoreDraft();
    }
    if (selected === submittedProject) setMessagesOpen(true);
    await refresh();
  } catch (error) { toast(error.message); }
  finally {
    submitting = false; render();
    if (selected === submittedProject && messagesOpen) $('#message').focus();
  }
});
$('#message').addEventListener('keydown', event => {
  if (shouldSendOnKeydown(event, uiSettings.sendShortcut)) { event.preventDefault(); $('#chat-form').requestSubmit(); }
});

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
}
function openSettings(page = 'overview') {
  const dialog = $('#settings-dialog');
  if (dialog.open) {
    if (page !== 'overview') showSettingsPage(dialog, page, { focus: true });
    return;
  }
  settingsReturnFocus = document.activeElement;
  setModelPickerOpen(false);
  $('#thinking-popover').hidden = true;
  $('#thinking-trigger').setAttribute('aria-expanded', 'false');
  syncUiSettingsControls();
  showSettingsPage(dialog, page);
  dialog.showModal();
  (page === 'providers' ? (providerDetailId ? $('#provider-detail-title') : $('#provider-search')) : $(`#settings-${page}-title`)).focus();
}
$('#open-settings').addEventListener('click', () => openSettings());
$('#settings-dialog').addEventListener('click', event => {
  const button = event.target.closest('[data-settings-page]');
  if (!button) return;
  showSettingsPage($('#settings-dialog'), button.dataset.settingsPage, { focus: !button.closest('.settings-nav') });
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
function renderModelSelector(state) {
  const defaults = state.catalog.filter(p => p.configured).flatMap(p => p.models.map(m => ({ value: modelKey(p.id, m.id), label: `${p.name} · ${m.name}` })));
  const defaultSignature = JSON.stringify([defaults, state.settings.provider, state.settings.model, state.settings.thinkingLevel, state.locked]);
  if (defaultModelSignature !== defaultSignature) {
    defaultModelSignature = defaultSignature;
    $('#default-model-select').innerHTML = defaults.length ? defaults.map(o => `<option value="${escape(o.value)}">${escape(o.label)}</option>`).join('') : '<option value="">尚未连接模型</option>';
    $('#default-model-select').value = modelKey(state.settings.provider, state.settings.model);
    const levels = state.catalog.find(p => p.id === state.settings.provider)?.models.find(m => m.id === state.settings.model)?.thinkingLevels ?? [];
    $('#default-thinking-select').innerHTML = levels.map(l => `<option value="${l}">${thinkingLabels[l]}</option>`).join('') || '<option value="off">Off</option>';
    $('#default-thinking-select').value = levels.includes(state.settings.thinkingLevel) ? state.settings.thinkingLevel : levels.includes('medium') ? 'medium' : levels[0] ?? 'off';
    $('#default-thinking-select').disabled = !levels.length;
  }
  $('#default-model-select').disabled = state.locked || !defaults.length;
  const query = $('#model-search').value.trim().toLocaleLowerCase();
  const usable = modelReady();
  const provider = state.catalog.find(item => item.id === state.settings.provider);
  const selectedModel = provider?.models.find(model => model.id === state.settings.model);
  $('#model-trigger-label').textContent = usable && selectedModel ? selectedModel.name : state.settings.model ? `不可用 · ${selectedModel?.name ?? state.settings.model}` : '选择模型';
  $('#model-trigger').title = usable && selectedModel ? `${provider.name} · ${selectedModel.id}` : '选择一个已连接的模型';
  const groups = state.catalog.filter(p => p.configured).map(p => ({
    provider: p,
    models: p.models.filter(model => `${p.name} ${model.name} ${model.id}`.toLocaleLowerCase().includes(query)),
  })).filter(group => group.models.length);
  const currentKey = modelKey(state.settings.provider, state.settings.model);
  const nextListSignature = JSON.stringify([groups, currentKey, state.configurationLocked, busy(), query]);
  if (modelListSignature !== nextListSignature) {
    modelListSignature = nextListSignature;
    $('#model-list').innerHTML = groups.length ? groups.map(({ provider, models }) => `<section class="model-group"><h3>${escape(provider.name)}</h3>${models.map(model => {
      const selected = modelKey(provider.id, model.id) === currentKey;
      return `<button class="model-option ${selected ? 'selected' : ''}" type="button" role="option" aria-selected="${selected}" title="${escape(model.id)}" data-provider="${escape(provider.id)}" data-model="${escape(model.id)}" ${state.configurationLocked || busy() ? 'disabled' : ''}><span class="model-option-name">${escape(model.name)}</span><span class="model-check">${selected ? '✓' : ''}</span></button>`;
    }).join('')}</section>`).join('') : `<div class="model-empty">${query ? '没有匹配的模型' : '还没有已连接的模型'}${!query ? '<button type="button" id="connect-first-provider">连接供应商 ' + icon('arrowUpRight') + '</button>' : ''}</div>`;
  }
  renderThinkingSelector(state, selectedModel);
}
const thinkingLabels = { off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
function renderThinkingSelector(state, model) {
  const levels = model?.thinkingLevels ?? [];
  const current = levels.includes(state.settings.thinkingLevel) ? state.settings.thinkingLevel : levels.includes('medium') ? 'medium' : levels[0] ?? 'off';
  $('#thinking-trigger-value').textContent = thinkingLabels[current];
  $('#thinking-trigger').disabled = state.configurationLocked || busy() || !model || levels.length <= 1;
  $('#thinking-trigger').title = !model ? '先选择模型' : levels.length <= 1 ? '当前模型不支持调整思考等级' : `思考等级：${thinkingLabels[current]}`;
  const nextThinkingSignature = JSON.stringify([levels, current, state.configurationLocked, busy()]);
  if (thinkingListSignature !== nextThinkingSignature) {
    thinkingListSignature = nextThinkingSignature;
    $('#thinking-list').innerHTML = levels.map(level => `<button class="thinking-option ${level === current ? 'selected' : ''}" type="button" role="option" aria-selected="${level === current}" data-thinking-level="${level}" ${state.configurationLocked || busy() ? 'disabled' : ''}><span>${thinkingLabels[level]}</span><span>${level === current ? '✓' : ''}</span></button>`).join('');
  }
}
function maybeAutoOpenProviderAuth(state) {
  const auth = state.auth;
  if (auth.state !== 'running' || !auth.url || !state.authProvider || auth.url === providerAutoOpenedAuthUrl) return;
  providerAutoOpenedAuthUrl = auth.url;
  void window.codelead.openProviderAuth(state.authProvider).catch(() => {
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
      $('#provider-auth-value').hidden = prompt.type === 'select'; $('#provider-auth-select').hidden = prompt.type !== 'select';
      $('#provider-auth-select').innerHTML = prompt.options.map(option => `<option value="${escape(option.id)}">${escape(option.label)}</option>`).join('');
      if (prompt.type !== 'manual_code' && providerDetailId === state.authProvider && $('#settings-dialog').open && !$('#settings-providers').hidden) (prompt.type === 'select' ? $('#provider-auth-select') : $('#provider-auth-value')).focus();
    }
  }
}
function renderProviders(state) {
  maybeAutoOpenProviderAuth(state);
  $('#connected-provider-count').textContent = `已配置 ${state.catalog.filter(provider => provider.configured).length} 家 · 实际可用性以请求为准`;
  const query = $('#provider-search').value.trim().toLocaleLowerCase();
  const nextCardsSignature = JSON.stringify([state.catalog, state.locked, query]);
  if (providerCardsSignature !== nextCardsSignature) {
    providerCardsSignature = nextCardsSignature;
    $('#provider-cards').innerHTML = renderProviderList(state.catalog, { query, locked: state.locked });
    if (!state.catalog.length) $('#provider-cards').innerHTML = `<div class="empty-state"><strong>模型供应商暂不可用</strong>${escape(state.detail || '请刷新状态重试。')}</div>`;
  }
  $('#provider-refresh').disabled = state.locked;
  renderProviderDetail(state);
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
    modelState = await window.codelead.connectProvider(provider.id, method.dataset.authType);
  } catch (error) { settingsError(error.message); }
  finally { providerConnecting = false; renderProviders(modelState); }
});
$('#provider-search').addEventListener('input', () => { if (modelState) renderProviders(modelState); });
$('#provider-refresh').addEventListener('click', async () => {
  try { modelState = await window.codelead.refreshProviders(); settingsError(); renderProviders(modelState); }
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
    modelState = await window.codelead.disconnectProvider(confirmButton.dataset.providerConfirm);
    settingsError();
    $('#provider-action-dialog').close();
    renderProviders(modelState);
  } catch (error) { settingsError(error.message); confirmButton.disabled = false; }
});
$('#provider-auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const prompt = modelState?.auth.prompt;
  const value = prompt?.type === 'select' ? $('#provider-auth-select').value : $('#provider-auth-value').value;
  try { modelState = await window.codelead.replyProviderAuth(value); renderProviders(modelState); }
  catch (error) { $('#provider-auth-inline-error').textContent = error.message; $('#provider-auth-inline-error').hidden = false; }
});
$('#provider-auth-value').addEventListener('input', () => {
  $('#provider-auth-inline-error').hidden = true; $('#provider-auth-inline-error').textContent = '';
});
$('#provider-dismiss-auth').addEventListener('click', async () => {
  try { modelState = await window.codelead.dismissProviderAuth(); renderProviders(modelState); }
  catch (error) { settingsError(error.message); }
});
$('#provider-open-auth').addEventListener('click', async event => {
  try { await window.codelead.openProviderAuth(event.currentTarget.dataset.provider); } catch { settingsError('未能打开浏览器，请检查系统默认浏览器设置。'); }
});
$('#provider-cancel-auth').addEventListener('click', async () => {
  $('#provider-auth-value').value = '';
  try { modelState = await window.codelead.cancelProviderAuth(); renderProviders(modelState); } catch (error) { settingsError(error.message); }
});
$('#default-model-select').addEventListener('change', async () => {
  if (!modelState) return;
  const value = $('#default-model-select').value, found = modelState.catalog.flatMap(p => p.configured ? p.models.map(m => ({ provider: p.id, model: m.id, levels: m.thinkingLevels })) : []).find(o => modelKey(o.provider, o.model) === value);
  if (!found) return;
  const levels = found.levels, currentLevel = modelState.settings.thinkingLevel;
  const thinkingLevel = levels.includes(currentLevel) ? currentLevel : levels.includes('medium') ? 'medium' : levels[0] ?? 'off';
  $('#default-model-select').disabled = true;
  try { modelState = await window.codelead.selectModel({ ...modelState.settings, provider: found.provider, model: found.model, thinkingLevel }); settingsError(); signature = ''; await refresh(); }
  catch (error) { settingsError(error.message); }
  finally { if (modelState) renderModelSelector(modelState); }
});
$('#default-thinking-select').addEventListener('change', async () => {
  if (!modelState?.settings.model) return;
  $('#default-thinking-select').disabled = true;
  try { modelState = await window.codelead.selectModel({ ...modelState.settings, thinkingLevel: $('#default-thinking-select').value }); settingsError(); signature = ''; await refresh(); }
  catch (error) { settingsError(error.message); }
  finally { if (modelState) renderModelSelector(modelState); }
});
$('#model-list').addEventListener('click', async event => {
  if (event.target.closest('#connect-first-provider')) { setModelPickerOpen(false); openSettings('providers'); return; }
  const option = event.target.closest('[data-provider]');
  if (!option || !modelState) return;
  const provider = modelState.catalog.find(p => p.id === option.dataset.provider);
  const model = provider?.models.find(m => m.id === option.dataset.model);
  if (!provider?.configured || !model) return;
  const levels = model.thinkingLevels, currentLevel = modelState.settings.thinkingLevel;
  const thinkingLevel = levels.includes(currentLevel) ? currentLevel : levels.includes('medium') ? 'medium' : levels[0] ?? 'off';
  try { modelState = await window.codelead.selectModel({ ...modelState.settings, provider: provider.id, model: model.id, thinkingLevel }); setModelPickerOpen(false); render(); }
  catch (error) { toast(error.message); }
});
$('#thinking-list').addEventListener('click', async event => {
  const option = event.target.closest('[data-thinking-level]');
  if (!option || !modelState) return;
  try { modelState = await window.codelead.selectModel({ ...modelState.settings, thinkingLevel: option.dataset.thinkingLevel }); $('#thinking-popover').hidden = true; $('#thinking-trigger').setAttribute('aria-expanded', 'false'); render(); }
  catch (error) { toast(error.message); }
});
$('#manage-providers').addEventListener('click', () => { setModelPickerOpen(false); openSettings('providers'); });
function setModelPickerOpen(open) {
  $('#model-popover').hidden = !open;
  $('#model-trigger').setAttribute('aria-expanded', String(open));
  if (open) $('#model-search').focus();
}
$('#model-trigger').addEventListener('click', () => setModelPickerOpen($('#model-popover').hidden));
$('#model-search').addEventListener('input', () => { if (modelState) renderModelSelector(modelState); });
$('#thinking-trigger').addEventListener('click', () => {
  const open = $('#thinking-popover').hidden;
  $('#thinking-popover').hidden = !open;
  $('#thinking-trigger').setAttribute('aria-expanded', String(open));
  if (open) $('#thinking-list button.selected')?.focus();
});
document.addEventListener('pointerdown', event => {
  if (!$('#model-popover').hidden && !event.target.closest('#model-picker')) setModelPickerOpen(false);
  if (!$('#thinking-popover').hidden && !event.target.closest('#thinking-picker')) { $('#thinking-popover').hidden = true; $('#thinking-trigger').setAttribute('aria-expanded', 'false'); }
});

/* ---------- 轮询刷新 ---------- */
async function refresh() {
  if (refreshing) { refreshAgain = true; return; }
  refreshing = true;
  try {
    const [projectList, agentState] = await Promise.all([window.codelead.getProjects(), window.codelead.getAgentState()]);
    projects = projectList;
    modelState = agentState;
    if (selected && !projects.some(p => p.id === selected)) {
      const removed = selected;
      selectProject(null);
      drafts.delete(removed);
    }
    if (!selected && projects.length) selectProject(projects[0].id);
    if (selected) {
      const requestedProject = selected;
      const requestedVersion = selectionVersion;
      const detail = await window.codelead.getProject(requestedProject);
      if (selected !== requestedProject || selectionVersion !== requestedVersion) { refreshAgain = true; return; }
      const nextSignature = JSON.stringify([projects, detail, modelState.settings, modelState.locked, modelState.catalog.length]);
      const events = await window.codelead.getEvents({ id: requestedProject, after: eventCursor });
      if (selected !== requestedProject || selectionVersion !== requestedVersion) { refreshAgain = true; return; }
      for (const event of events) {
        eventCursor = event.id;
        if (event.kind === 'message' && event.runId) {
          if (streamingRun !== event.runId) { streamingRun = event.runId; streamingText = ''; }
          streamingText += event.text;
        }
      }
      if (current?.busy && !detail.busy) { streamingText = ''; streamingRun = null; }
      current = detail;
      if (signature !== nextSignature) signature = nextSignature;
      renderProviders(agentState);
      render();
    } else {
      current = null;
      const nextSignature = JSON.stringify([projects, modelState.settings]);
      if (signature !== nextSignature) signature = nextSignature;
      renderProviders(agentState);
      render();
    }
    $('#app-error').hidden = true;
  } catch (error) {
    $('#app-error').textContent = error.message;
    $('#app-error').hidden = false;
  } finally {
    refreshing = false;
    if (refreshAgain) { refreshAgain = false; void refresh(); }
  }
}
$('#project-home').addEventListener('click', () => {
  if (!selected && projects.length) { selected = projects[0].id; rememberSelected(); void refresh(); }
  $('#message').focus();
});

// 静态控件与动态内容共用 Lucide 图标入口；保留模型菜单的尺寸类。
for (const placeholder of document.querySelectorAll('[data-icon]')) {
  const template = document.createElement('template');
  template.innerHTML = icon(placeholder.dataset.icon);
  const svg = template.content.firstElementChild;
  svg.classList.add(...placeholder.classList);
  placeholder.replaceWith(svg);
}
applyUiSettings(); render(); await refresh();
setInterval(() => { if (!document.hidden || busy()) void refresh(); }, 1400);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
window.addEventListener('focus', () => { void refresh(); });

// One top-layer hint serves static and dynamically rendered icon actions.
const actionHint = $('#action-tooltip');
let actionHintTimer;
function hideActionHint() { clearTimeout(actionHintTimer); actionHint.hidePopover(); }
function showActionHint(event) {
  const target = event.target.closest?.('.icon-button,.settings-button,.rail-entry');
  hideActionHint();
  if (!target || target.hasAttribute('data-no-hint')) return;
  const text = target.getAttribute('aria-label') || target.title;
  target.removeAttribute('title');
  if (!text) return;
  const show = () => {
    if (!target.isConnected) return;
    actionHint.textContent = text;
    actionHint.showPopover();
    const rect = target.getBoundingClientRect(), hint = actionHint.getBoundingClientRect();
    actionHint.style.left = Math.max(8,Math.min(rect.left,innerWidth-hint.width-8))+'px';
    actionHint.style.top = Math.max(8,rect.bottom+hint.height+14<innerHeight?rect.bottom+7:rect.top-hint.height-7)+'px';
  };
  if (event.type === 'focusin') show(); else actionHintTimer = setTimeout(show,350);
}
document.addEventListener('pointerover',showActionHint);
document.addEventListener('focusin',showActionHint);
document.addEventListener('pointerout',event=>{
  const target=event.target.closest?.('.icon-button,.settings-button,.rail-entry');
  if(target && !(event.relatedTarget instanceof Node && target.contains(event.relatedTarget))) hideActionHint();
});
document.addEventListener('focusout',hideActionHint);
document.addEventListener('pointerdown',hideActionHint,true);
document.addEventListener('keydown',event=>{if(event.key==='Escape')hideActionHint();},true);
document.addEventListener('scroll',hideActionHint,true);
window.addEventListener('resize',hideActionHint);
