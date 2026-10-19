import { DEFAULT_UI_SETTINGS, initSettingsChoices, loadUiSettings, saveUiSettings, shouldSendOnKeydown, showSettingsPage } from '/settings.js';
import { renderProviderDisconnectDialog, renderProviderList, renderProviderMethods } from '/provider-list.js';
const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const format = text => escape(text).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/`([^`]+)`/g, '<code>$1</code>');
let modelState = null;
let providerPromptSignature = '';
let providerCardsSignature = '';
let providerAction = null;
let providerDetailId = null;
let providerAuthObserved = false;
let providerConnecting = false;
let providerMethodsSignature = '';
let modelListSignature = '';
let thinkingListSignature = '';
let settingsReturnFocus = null;
let projects = [];
let project = null;
let uiSettings = loadUiSettings(localStorage);
let selected = uiSettings.restoreLastProject ? localStorage.getItem('codelead-project') : null;
let intent = uiSettings.defaultIntent;
let view = 'workspace';
let eventCursor = 0;
let events = [];
let signature = '';
let refreshing = false;
let submitting = false;
let graphCounter = 0;
let projectChoice = null;
const statuses = { proposed: '待批准', coding: '编码中', reviewing: '审查中', needs_review: '待人工验收', accepted: '已验收', failed: '执行失败', interrupted: '执行中断', cancelled: '已停止' };

function toast(text) { $('#toast').textContent = text; $('#toast').hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { $('#toast').hidden = true; }, 6500); }
function busy() { return !!project?.runs.some(run => run.status === 'running'); }
function time(at) { return new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }); }
function sourceLinks(evidence) {
  return `<div class="evidence-list">${evidence.map(item => `<button class="source-link ${item.verification === 'verified' ? '' : 'unverified'}" data-source="${escape(item.path)}" data-start="${item.startLine}" data-end="${item.endLine}" title="${escape(item.reason + ' · ' + item.claim)}">${item.verification === 'verified' ? '↗' : '?'} ${escape(item.path.startsWith('document:') ? project?.documents.find(d => `document:${d.id}` === item.path)?.name || '文档' : item.path.startsWith('conversation:') ? '用户对话' : item.path)}:${item.startLine}${item.endLine !== item.startLine ? `–${item.endLine}` : ''}</button>`).join('')}</div>`;
}
function graph(diagram, full = false) {
  if (!diagram?.nodes.length) return '';
  const nodes = diagram.nodes;
  const arrow = `graph-arrow-${++graphCounter}`;
  const pos = new Map(nodes.map((node, i) => [node.id, { x: 22 + (i % 2) * 220, y: 25 + Math.floor(i / 2) * 95 }]));
  const height = Math.ceil(nodes.length / 2) * 95 + 20;
  const visual = `<svg class="diagram" viewBox="0 0 450 ${height}" role="img" aria-label="业务关系与改动影响图"><defs><marker id="${arrow}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="arrowhead" d="M 0 0 L 10 5 L 0 10 z"/></marker></defs>${diagram.edges.map(edge => {
    const from = pos.get(edge.from), to = pos.get(edge.to);
    if (!from || !to) return '';
    let path;
    if (edge.from === edge.to) {
      path = `M${from.x + 45},${from.y} V${from.y - 13} H${from.x + 135} V${from.y}`;
    } else if (from.y === to.y) {
      const start = from.x < to.x ? from.x + 180 : from.x;
      const end = from.x < to.x ? to.x : to.x + 180;
      path = `M${start},${from.y + 24} H${end}`;
    } else if (to.y === from.y + 95) {
      const middle = from.y + 72;
      path = `M${from.x + 90},${from.y + 49} V${middle} H${to.x + 90} V${to.y}`;
    } else {
      const left = from.x < 200;
      const outside = left ? 10 : 438;
      const start = left ? from.x : from.x + 180;
      const above = to.y - 14;
      path = `M${start},${from.y + 24} H${outside} V${above} H${to.x + 90} V${to.y}`;
    }
    return `<path d="${path}" marker-end="url(#${arrow})"><title>${escape(edge.label)}</title></path>`;
  }).join('')}${nodes.map(node => {
    const p = pos.get(node.id);
    return `<g><title>${escape(node.label)}</title><rect x="${p.x}" y="${p.y}" width="180" height="49" rx="7"/><text x="${p.x + 90}" y="${p.y + 29}" text-anchor="middle">${escape(node.label.slice(0, 15))}</text></g>`;
  }).join('')}</svg>`;
  const labels = new Map(nodes.map(node => [node.id, node.label]));
  const relations = `<ol class="graph-relations">${diagram.edges.filter(edge => labels.has(edge.from) && labels.has(edge.to)).map(edge => `<li><div><strong>${escape(labels.get(edge.from))}</strong><b>→</b><strong>${escape(labels.get(edge.to))}</strong></div><small>${escape(edge.label || '关联')}</small></li>`).join('')}</ol>`;
  return full ? visual + relations : `<details><summary>查看业务与影响图 · ${nodes.length} 个节点</summary><button class="text-button graph-expand" data-graph="${escape(JSON.stringify(diagram))}">放大查看 ↗</button>${visual}</details>`;
}
function renderSidebar() {
  $('#projects').innerHTML = projects.map(p => `<button class="project-button ${p.id === selected ? 'selected' : ''}" data-project="${p.id}"><span>${escape(p.name.slice(0, 1).toUpperCase())}</span><strong>${escape(p.name)}</strong></button>`).join('');
  $('#task-count').textContent = project?.tasks.length ?? 0;
  $('#memory-count').textContent = project?.memory.length ?? 0;
}
function renderConversation() {
  const container = $('#conversation');
  const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
  if (!project?.messages.length) {
    container.innerHTML = `<div class="welcome"><div class="welcome-icon">✳</div><h2>${project ? '开始讨论' : '添加项目'}</h2><p>${project ? '描述需求，或询问项目问题。' : '选择一个本地 Git 仓库。'}</p><div class="welcome-options"><button class="suggestion" data-prompt="我想实现一项新需求，请先帮我理解当前项目，并询问你需要明确的问题。" data-mode="plan"><span>✧</span> 我有一个需求，想先讨论清楚 <b>↗</b></button><button class="suggestion" data-prompt="请阅读代码库，解释项目的核心架构与业务流程，并列出代码证据。" data-mode="ask"><span>⌘</span> 帮我理解这个项目的架构与业务 <b>↗</b></button><button class="suggestion" data-upload="true"><span>↥</span> 我有一份 PRD，帮我拆解计划 <b>↗</b></button></div></div>`;
    return;
  }
  container.innerHTML = project.messages.map(message => `<article class="message ${message.role}"><span class="avatar">${message.role === 'assistant' ? '✳' : message.role === 'user' ? '你' : '!'}</span><div class="message-content"><div class="message-meta">${message.role === 'assistant' ? 'CodeLead' : message.role === 'user' ? '你' : '执行提示'}<time>${time(message.at)}</time></div><div class="text-block">${format(message.text)}</div>${message.result?.questions.length ? `<div class="questions">${message.result.questions.map((q, i) => `<div class="question"><p>${i + 1}. ${escape(q.question)}</p><small>建议：${escape(q.recommendation)}</small></div>`).join('')}</div>` : ''}${sourceLinks(message.evidence)}${graph(message.result?.diagram)}</div></article>`).join('');
  if (nearBottom || submitting) container.scrollTop = container.scrollHeight;
}
function renderPlan() {
  const task = project?.tasks.at(-1);
  if (!task) {
    $('#plan-preview').innerHTML = '<div class="context-empty">暂无计划</div>';
    return;
  }
  $('#plan-preview').innerHTML = `<div class="plan-mini"><span class="status-tag ${task.status}">${statuses[task.status]}</span><h3>${escape(task.title)}</h3>${task.plan.steps.slice(0, 5).map((step, i) => `<div class="step"><span>${i + 1}</span><strong>${escape(step.title)}</strong></div>`).join('')}<button class="button secondary" data-go-delivery="true">查看计划与验收 ↗</button></div>`;
}
function renderTasks() {
  $('#tasks').innerHTML = project?.tasks.length ? [...project.tasks].reverse().map(task => `<article class="panel task-card"><div class="task-heading"><div><h2>${escape(task.title)}</h2><small>${new Date(task.createdAt).toLocaleString('zh-CN')} · 计划 ${task.version.slice(0, 6)}${task.repairs ? ` · 已修复 ${task.repairs} 轮` : ''}</small></div><span class="status-tag ${task.status}">${statuses[task.status]}</span></div><div class="task-columns"><div><h3>执行范围与步骤</h3><div class="text-block">${escape(task.plan.goal)}</div><ul>${task.plan.scope.map(item => `<li>${escape(item)}</li>`).join('')}</ul>${task.plan.steps.map((step, i) => `<div class="step"><span>${i + 1}</span><div><strong>${escape(step.title)}</strong><div class="text-block">${escape(step.detail)}</div></div></div>`).join('')}</div><div><h3>验收条件</h3>${task.plan.acceptance.map(item => `<div class="review-check pending">○ ${escape(item)}</div>`).join('')}${task.plan.risks.length ? `<h3>待关注事项</h3><ul>${task.plan.risks.map(item => `<li>${escape(item)}</li>`).join('')}</ul>` : ''}</div></div>${task.review ? `<div class="review-result"><h3>只读审查结果</h3><div class="text-block">${format(task.review.message)}</div>${task.review.checks.map(check => `<div class="review-check ${check.status}">${check.status === 'pass' ? '✓' : check.status === 'fail' ? '×' : '○'} ${escape(check.criterion)}<small>${escape(check.evidence || '尚无验证证据')}</small></div>`).join('')}${task.review.findings.map(f => `<div class="finding"><strong>${escape(f.title)}</strong><br>${escape(f.detail)}<br>${escape(f.path)}:${f.line}</div>`).join('')}${graph(task.review.diagram)}</div>` : ''}${task.diff ? `<details><summary>查看当前仓库 diff（含未跟踪文件）</summary><pre class="diff">${escape(task.diff)}</pre></details>` : ''}${task.error ? `<div class="finding">${escape(task.error)}</div>` : ''}<div class="task-actions"><p>${task.status === 'proposed' ? '批准后 Agent 将按计划修改仓库；终端命令以当前用户权限运行，并逐条询问授权。<br>仓库有变化时需要重新生成计划。' : task.status === 'needs_review' ? '审查结果为模型判断。请结合执行记录与实际运行，确认待验证项。' : task.status === 'accepted' ? '你已人工确认本次交付。' : '执行与检查过程可在下方记录中核对。'}</p>${task.status === 'proposed' ? `<button class="button primary" data-execute="${task.id}" data-version="${task.version}" ${busy() ? 'disabled' : ''}>批准并执行 ↗</button>` : task.status === 'needs_review' ? `<button class="button primary" data-accept="${task.id}" ${busy() ? 'disabled' : ''}>人工确认验收 ✓</button>` : ''}</div></article>`).join('') : '<div class="empty-state"><strong>还没有执行计划</strong>在需求工作台讨论目标与边界，形成计划后会出现在这里。</div>';
}
function renderMemory() {
  $('#memories').innerHTML = project?.memory.length ? [...project.memory].reverse().map(memory => `<article class="panel memory-card"><span class="status-tag ${memory.status === 'stale' ? 'interrupted' : ''}">${{ candidate: '待确认', confirmed: '已确认', stale: '来源版本待核验' }[memory.status]}</span><p>${escape(memory.claim)}</p>${sourceLinks(memory.evidence)}<div class="memory-footer"><small>来源快照 ${memory.snapshot.slice(0, 8)}</small>${memory.status === 'candidate' ? `<button class="button secondary" data-confirm-memory="${memory.id}" ${busy() ? 'disabled' : ''}>确认记忆</button>` : ''}</div></article>`).join('') : '<div class="empty-state"><strong>理解项目，从证据开始</strong>确认后的业务结论保存在这里。</div>';
}
function renderEvents() {
  $('#events').innerHTML = events.length ? events.slice(-180).reverse().map(event => `<div class="event ${event.kind}"><span>${time(event.at)}<br>${{ status: '会话', message: '回复', command: '命令', change: '改动', error: '错误' }[event.kind]}${event.exitCode !== null ? ` · ${event.exitCode}` : ''}</span><code>${escape(event.text.slice(0, 7000))}</code></div>`).join('') : '<div class="event-empty">尚未运行任务。执行命令、退出结果和改动记录会保存在这里。</div>';
}
function render() {
  renderSidebar();
  $('#project-name').textContent = project?.name ?? '尚未选择项目';
  $('#project-strip').hidden = !project;
  $('#project-strip').innerHTML = project ? `<code title="${escape(project.path)}">${escape(project.path)}</code>` : '';
  $('#document-count').textContent = project?.documents.length ?? 0;
  $('#documents').innerHTML = project?.documents.length ? project.documents.map(doc => `<div class="document"><span>▤</span><div>${escape(doc.name)}<small>${doc.text.length.toLocaleString()} 字符 · 已提取文字</small></div><button class="text-button" data-source="document:${doc.id}" data-start="1" data-end="100">查看</button></div>`).join('') : '<div class="context-empty">暂无资料</div>';
  $('#running').hidden = !busy();
  const run = project?.runs.findLast(r => r.status === 'running');
  $('#running-label').textContent = run ? { analysis: '正在阅读项目并分析…', coding: 'Agent 正在执行已批准计划…', review: '正在审查实际改动与验收结果…' }[run.phase] : '';
  $('#send').disabled = !project || busy() || submitting || !modelState?.available || modelState?.auth.state === 'running';
  $('#upload').disabled = !project || busy();
  $('#message').disabled = busy();
  renderConversation(); renderPlan(); renderTasks(); renderMemory();
}
function changeView(next) {
  view = next;
  for (const name of ['workspace', 'delivery', 'knowledge']) $(`#${name}-view`).hidden = name !== view;
  document.querySelectorAll('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  const labels = { workspace: '需求工作台', delivery: '交付与审查', knowledge: '项目知识' };
  $('#view-title').textContent = labels[view];
  $('#upload').hidden = view !== 'workspace';
}
function syncIntent() {
  document.querySelectorAll('[data-intent]').forEach(button => button.classList.toggle('selected', button.dataset.intent === intent));
}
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
  try {
    // 偏好修改只提交一个存储键；最近项目由项目刷新逻辑单独保存。
    saved = saveUiSettings(localStorage, next);
  } catch (error) {
    uiSettingsError(`保存界面设置失败：${error.message}`);
    syncUiSettingsControls();
    return;
  }
  // 仅写入成功后才更新内存与界面。默认对话意图只在启动时读取。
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
  providerAction = null;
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
function modelKey(provider, model) { return `${provider}/${model}`; }
function renderModelSelector(state) {
  const query = $('#model-search').value.trim().toLocaleLowerCase();
  const selectedProvider = state.catalog.find(provider => provider.id === state.settings.provider && provider.configured);
  const selectedModel = selectedProvider?.models.find(model => model.id === state.settings.model);
  $('#model-trigger-label').textContent = selectedModel ? selectedModel.name : '选择模型';
  $('#model-trigger').title = selectedModel ? `${selectedProvider.name} · ${selectedModel.id}` : '选择一个已连接的模型';
  $('#model-trigger').disabled = state.locked;
  const groups = state.catalog.filter(provider => provider.configured).map(provider => ({
    provider,
    models: provider.models.filter(model => `${provider.name} ${model.name} ${model.id}`.toLocaleLowerCase().includes(query)),
  })).filter(group => group.models.length);
  const current = modelKey(state.settings.provider, state.settings.model);
  const nextListSignature = JSON.stringify([groups, current, state.locked, query]);
  if (modelListSignature !== nextListSignature) {
    modelListSignature = nextListSignature;
    $('#model-list').innerHTML = groups.length ? groups.map(({ provider, models }) => `<section class="model-group"><h3>${escape(provider.name)}</h3>${models.map(model => {
      const selected = modelKey(provider.id, model.id) === current;
      return `<button class="model-option ${selected ? 'selected' : ''}" type="button" role="option" aria-selected="${selected}" title="${escape(model.id)}" data-provider="${escape(provider.id)}" data-model="${escape(model.id)}" ${state.locked ? 'disabled' : ''}><span class="model-option-name">${escape(model.name)}</span><span class="model-check">${selected ? '✓' : ''}</span></button>`;
    }).join('')}</section>`).join('') : `<div class="model-empty">${query ? '没有匹配的模型' : '还没有已连接的模型'}${!query ? '<button type="button" id="connect-first-provider">连接供应商 ↗</button>' : ''}</div>`;
  }
  renderThinkingSelector(state, selectedModel);
}
const thinkingLabels = { off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
function renderThinkingSelector(state, model) {
  const levels = model?.thinkingLevels ?? [];
  const current = levels.includes(state.settings.thinkingLevel) ? state.settings.thinkingLevel : levels.includes('medium') ? 'medium' : levels[0] ?? 'off';
  $('#thinking-trigger-value').textContent = thinkingLabels[current];
  $('#thinking-trigger').disabled = state.locked || !model || levels.length <= 1;
  $('#thinking-trigger').title = !model ? '先选择模型' : levels.length <= 1 ? '当前模型不支持调整思考等级' : `思考等级：${thinkingLabels[current]}`;
  const nextThinkingSignature = JSON.stringify([levels, current, state.locked]);
  if (thinkingListSignature !== nextThinkingSignature) {
    thinkingListSignature = nextThinkingSignature;
    $('#thinking-list').innerHTML = levels.map(level => `<button class="thinking-option ${level === current ? 'selected' : ''}" type="button" role="option" aria-selected="${level === current}" data-thinking-level="${level}" ${state.locked ? 'disabled' : ''}><span>${thinkingLabels[level]}</span><span>${level === current ? '✓' : ''}</span></button>`).join('');
  }
}
function renderProviderAuth(state) {
  const auth = state.auth;
  // 完成/取消只更新供应商行的最终状态，不为一次性结果常驻面板。
  // 保留认证中的输入、网页授权，以及确实需要处理的失败信息。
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
  settingsError();
  renderProviders(modelState);
  try {
    modelState = await window.codelead.connectProvider(provider.id, method.dataset.authType);
  } catch (error) { settingsError(error.message); }
  finally { providerConnecting = false; renderProviders(modelState); }
});
$('#provider-search').addEventListener('input', () => { if (modelState) renderProviders(modelState); });
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    const [status, agentState] = await Promise.all([window.codelead.getStatus(), window.codelead.getAgentState()]); projects = status.projects; modelState = agentState; renderProviders(agentState);
    $('#app-error').hidden = true;
    if (!selected || !projects.some(p => p.id === selected)) selected = projects[0]?.id ?? null;
    if (selected) {
      const requested = selected;
      const next = await window.codelead.getProject(requested);
      if (requested !== selected) return;
      project = next;
      const added = await window.codelead.getEvents(requested, eventCursor);
      if (requested !== selected) return;
      if (added.length) { events.push(...added); eventCursor = added.at(-1).id; renderEvents(); }
      if (uiSettings.restoreLastProject) localStorage.setItem('codelead-project', selected);
    } else project = null;
    const nextSignature = JSON.stringify([project, projects, agentState.available, agentState.settings, agentState.auth.state, agentState.authProvider]);
    if (signature !== nextSignature) { signature = nextSignature; render(); }
  } catch (error) { $('#app-error').textContent = `连接失败：${error.message}`; $('#app-error').hidden = false; }
  finally { refreshing = false; }
}

$('#add-project').addEventListener('click', () => { projectChoice = null; $('#repo-choice').textContent = '尚未选择目录'; $('#project-form').querySelector('[type="submit"]').disabled = true; $('#project-dialog').showModal(); });
$('#close-project').addEventListener('click', () => $('#project-dialog').close());
$('#close-source').addEventListener('click', () => $('#source-dialog').close());
$('#close-graph').addEventListener('click', () => $('#graph-dialog').close());
$('#choose-repo').addEventListener('click', async event => {
  const button = event.currentTarget; button.disabled = true;
  try {
    projectChoice = await window.codelead.chooseProject();
    if (projectChoice) {
      $('#repo-choice').textContent = projectChoice.path;
      $('#project-form').querySelector('[type="submit"]').disabled = false;
    }
  } catch (error) { toast(error.message); }
  finally { button.disabled = false; }
});
$('#project-form').addEventListener('submit', async event => {
  event.preventDefault(); const button = event.submitter; button.disabled = true;
  try {
    if (!projectChoice) throw new Error('请先选择仓库目录。');
    const result = await window.codelead.addProject({ selectionId: projectChoice.selectionId, name: $('#repo-name').value.trim() });
    projectChoice = null; selected = result.id; eventCursor = 0; events = []; signature = ''; $('#project-dialog').close(); $('#project-form').reset(); renderEvents(); await refresh(); toast('项目已添加。');
  } catch (error) { toast(error.message); }
  finally { button.disabled = !projectChoice; }
});
document.addEventListener('click', async event => {
  const button = event.target.closest('button'); if (!button) return;
  if (button.dataset.view) changeView(button.dataset.view);
  if (button.dataset.project) { selected = button.dataset.project; project = null; eventCursor = 0; events = []; signature = ''; renderEvents(); await refresh(); }
  if (button.dataset.intent) { intent = button.dataset.intent; document.querySelectorAll('[data-intent]').forEach(b => b.classList.toggle('selected', b.dataset.intent === intent)); }
  if (button.dataset.goDelivery) changeView('delivery');
  if (button.dataset.graph) {
    $('#graph-content').innerHTML = graph(JSON.parse(button.dataset.graph), true);
    $('#graph-dialog').showModal();
  }
  if (button.dataset.prompt) {
    if (!project) { $('#project-dialog').showModal(); return; }
    $('#message').value = button.dataset.prompt; intent = button.dataset.mode;
    document.querySelectorAll('[data-intent]').forEach(b => b.classList.toggle('selected', b.dataset.intent === intent)); $('#message').focus();
  }
  if (button.dataset.upload) {
    if (!project) { $('#project-dialog').showModal(); return; }
    button.disabled = true;
    try {
      const imported = await window.codelead.importDocument(selected);
      if (imported) { await refresh(); toast('文档已导入。'); }
    } catch (error) { toast(error.message); }
    finally { button.disabled = false; }
  }
  if (button.dataset.source) {
    try { const lines = await window.codelead.getSource({ id: selected, path: button.dataset.source, start: Number(button.dataset.start), end: Number(button.dataset.end) });
      $('#source-title').textContent = button.dataset.source; $('#source-content').textContent = lines.map(line => `${String(line.number).padStart(4)}  ${line.text}`).join('\n'); $('#source-dialog').showModal();
    } catch (error) { toast(error.message); }
  }
  if (button.dataset.execute) {
    if (!confirm('批准该计划并允许 Agent 修改所选仓库？文件操作限制在仓库内；终端命令以当前用户权限运行，每条命令会单独询问授权。计划内最多自动修复两轮。')) return;
    button.disabled = true;
    try { await window.codelead.executeTask({ id: selected, task: button.dataset.execute, version: button.dataset.version }); await refresh(); }
    catch (error) { toast(error.message); button.disabled = false; }
  }
  if (button.dataset.accept) {
    if (!confirm('确认你已检查实际改动和待验证项，并人工验收本次交付？')) return;
    try { await window.codelead.acceptTask({ id: selected, task: button.dataset.accept }); await refresh(); }
    catch (error) { toast(error.message); }
  }
  if (button.dataset.confirmMemory) {
    try { await window.codelead.confirmMemory({ id: selected, memoryId: button.dataset.confirmMemory }); await refresh(); }
    catch (error) { toast(error.message); }
  }
});
$('#chat-form').addEventListener('submit', async event => {
  event.preventDefault(); const text = $('#message').value.trim(); if (!text || !project || submitting || busy()) return;
  submitting = true; $('#send').disabled = true;
  try { await window.codelead.analyze({ id: selected, text, intent }); $('#message').value = ''; await refresh(); }
  catch (error) { toast(error.message); }
  finally { submitting = false; $('#send').disabled = !project || busy() || !modelState?.available || modelState?.auth.state === 'running'; }
});
$('#message').addEventListener('keydown', event => { if (shouldSendOnKeydown(event, uiSettings.sendShortcut)) { event.preventDefault(); $('#chat-form').requestSubmit(); } });
$('#cancel').addEventListener('click', async () => {
  $('#cancel').disabled = true;
  try { await window.codelead.cancelRun(selected); toast('正在停止执行，已有改动会保留。'); await refresh(); }
  catch (error) { toast(error.message); } finally { $('#cancel').disabled = false; }
});
$('#provider-refresh').addEventListener('click', async () => {
  const button = $('#provider-refresh'); button.disabled = true; settingsError();
  try { modelState = await window.codelead.refreshProviders(); signature = ''; await refresh(); }
  catch (error) { settingsError(error.message); } finally { button.disabled = !!modelState?.locked; }
});
const providerDialog = $('#provider-action-dialog');
let providerDialogReturnId = '';
let providerDialogRestoreFocus = true;
function openProviderAction(provider, mode) {
  if (providerDialog.open || modelState?.locked) return;
  providerAction = { provider: provider.id, mode };
  providerDialogReturnId = provider.id;
  providerDialogRestoreFocus = true;
  $('#provider-action-content').innerHTML = renderProviderDisconnectDialog(provider);
  providerDialog.showModal();
  providerDialog.querySelector('.provider-modal-secondary')?.focus();
}
function closeProviderAction(restoreFocus = true) {
  providerDialogRestoreFocus = restoreFocus;
  if (providerDialog.open) providerDialog.close();
}
providerDialog.addEventListener('keydown', event => {
  if (event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  closeProviderAction();
});
providerDialog.addEventListener('cancel', event => {
  event.preventDefault();
  event.stopPropagation();
  closeProviderAction();
});
providerDialog.addEventListener('close', () => {
  const restore = providerDialogRestoreFocus;
  const id = providerDialogReturnId;
  providerAction = null;
  providerDialogReturnId = '';
  providerDialogRestoreFocus = true;
  $('#provider-action-content').replaceChildren();
  if (restore && $('#settings-dialog').open) {
    const button = [...$('#provider-cards').querySelectorAll('[data-provider-action]')]
      .find(item => item.dataset.providerId === id);
    (button ?? $('#provider-search')).focus();
  }
});
providerDialog.addEventListener('click', event => {
  if (event.target === providerDialog) {
    const rect = providerDialog.getBoundingClientRect();
    if (event.clientX < rect.left || event.clientX > rect.right ||
      event.clientY < rect.top || event.clientY > rect.bottom) closeProviderAction();
  }
});
$('#provider-cards').addEventListener('click', event => {
  const button = event.target.closest('[data-provider-action]');
  if (!button) return;
  const provider = modelState?.catalog.find(item => item.id === button.dataset.providerId);
  const mode = button.dataset.providerAction;
  if (!provider || modelState.locked || provider.configured !== (mode === 'disconnect')) return;
  if (mode === 'connect') {
    providerDetailId = provider.id;
    providerAuthObserved = false;
    renderProviders(modelState);
    $('#provider-detail-title').focus();
  } else openProviderAction(provider, mode);
});
providerDialog.addEventListener('click', async event => {
  if (event.target.closest('[data-provider-cancel]')) {
    closeProviderAction();
    return;
  }
  const confirm = event.target.closest('[data-provider-confirm]');
  if (!confirm) return;
  const providerId = confirm.dataset.providerConfirm;
  const provider = modelState?.catalog.find(item => item.id === providerId);
  if (!provider?.configured || providerAction?.provider !== providerId
    || providerAction.mode !== 'disconnect' || modelState.locked) return;
  confirm.disabled = true;
  closeProviderAction(false);
  settingsError();
  try {
    modelState = await window.codelead.disconnectProvider(providerId);
    renderProviders(modelState);
    signature = '';
    await refresh();
  } catch (error) { settingsError(error.message); }
});function setModelPickerOpen(open) {
  $('#model-popover').hidden = !open;
  $('#model-trigger').setAttribute('aria-expanded', String(open));
  if (open) { $('#model-search').value = ''; if (modelState) renderModelSelector(modelState); $('#model-search').focus(); }
}
$('#model-trigger').addEventListener('click', () => setModelPickerOpen($('#model-popover').hidden));
$('#model-search').addEventListener('input', () => { if (modelState) renderModelSelector(modelState); });
$('#model-list').addEventListener('click', async event => {
  const option = event.target.closest('[data-provider][data-model]');
  if (!option) {
    if (event.target.closest('#connect-first-provider')) openSettings('providers');
    return;
  }
  const provider = option.dataset.provider;
  const model = option.dataset.model;
  $('#model-trigger').disabled = true;
  try {
    const selected = modelState.catalog.find(item => item.id === provider)?.models.find(item => item.id === model);
    const supported = selected?.thinkingLevels ?? [];
    const thinkingLevel = supported.includes(modelState.settings.thinkingLevel) ? modelState.settings.thinkingLevel : supported.includes('medium') ? 'medium' : supported[0] ?? 'off';
    modelState = await window.codelead.selectModel({ ...modelState.settings, provider: provider || '', model: model || '', thinkingLevel });
    setModelPickerOpen(false); signature = ''; await refresh();
  } catch (error) { toast(error.message); if (modelState) renderProviders(modelState); }
  finally { $('#model-trigger').disabled = !!modelState?.locked; }
});
$('#thinking-trigger').addEventListener('click', () => {
  const open = $('#thinking-popover').hidden;
  $('#thinking-popover').hidden = !open;
  $('#thinking-trigger').setAttribute('aria-expanded', String(open));
});
$('#thinking-list').addEventListener('click', async event => {
  const option = event.target.closest('[data-thinking-level]');
  if (!option || !modelState) return;
  $('#thinking-trigger').disabled = true;
  try {
    modelState = await window.codelead.selectModel({ ...modelState.settings, thinkingLevel: option.dataset.thinkingLevel });
    $('#thinking-popover').hidden = true; $('#thinking-trigger').setAttribute('aria-expanded', 'false');
    await refresh();
    $('#thinking-trigger').focus();
  } catch (error) { toast(error.message); }
  finally { if (modelState) renderModelSelector(modelState); }
});
$('#manage-providers').addEventListener('click', () => openSettings('providers'));
document.addEventListener('click', event => {
  if (!$('#model-picker').contains(event.target)) setModelPickerOpen(false);
  if (!$('#thinking-picker').contains(event.target)) { $('#thinking-popover').hidden = true; $('#thinking-trigger').setAttribute('aria-expanded', 'false'); }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('#model-popover').hidden) setModelPickerOpen(false);
  if (event.key === 'Escape' && !$('#thinking-popover').hidden) { $('#thinking-popover').hidden = true; $('#thinking-trigger').setAttribute('aria-expanded', 'false'); }
});
$('#provider-auth-form').addEventListener('submit', async event => {
  event.preventDefault();
  const prompt = modelState?.auth.state === 'running' ? modelState.auth.prompt : null;
  if (!prompt) return;
  const field = prompt.type === 'select' ? $('#provider-auth-select') : $('#provider-auth-value');
  const value = field.value;
  const error = $('#provider-auth-inline-error');
  if (prompt.type !== 'select' && !value.trim()) {
    error.textContent = prompt.type === 'secret' ? '请先填写 API Key，不能为空或只有空格。' : '请先填写认证信息。';
    error.hidden = false; field.focus();
    return;
  }
  error.hidden = true; error.textContent = ''; settingsError();
  const button = event.submitter ?? $('#provider-auth-form [type="submit"]'); button.disabled = true;
  try {
    modelState = await window.codelead.replyProviderAuth(value);
    $('#provider-auth-value').value = '';
    renderProviders(modelState);
  } catch (failure) { error.textContent = failure.message; error.hidden = false; field.focus(); }
  finally { button.disabled = false; }
});
$('#provider-auth-value').addEventListener('input', () => {
  $('#provider-auth-inline-error').hidden = true; $('#provider-auth-inline-error').textContent = '';
});
$('#provider-dismiss-auth').addEventListener('click', async () => {
  try { modelState = await window.codelead.dismissProviderAuth(); renderProviders(modelState); }
  catch (error) { settingsError(error.message); }
});
$('#provider-open-auth').addEventListener('click', async event => {
  try { await window.codelead.openProviderAuth(event.currentTarget.dataset.provider); } catch (error) { settingsError(error.message); }
});
$('#provider-cancel-auth').addEventListener('click', async () => {
  $('#provider-auth-value').value = '';
  try { modelState = await window.codelead.cancelProviderAuth(); renderProviders(modelState); } catch (error) { settingsError(error.message); }
});
applyUiSettings(); syncIntent(); render(); renderEvents(); await refresh();
setInterval(() => { if (!document.hidden || busy()) void refresh(); }, 1400);
document.addEventListener('visibilitychange', () => { if (!document.hidden) void refresh(); });
