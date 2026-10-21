import { DEFAULT_UI_SETTINGS, initSettingsChoices, loadUiSettings, saveUiSettings, shouldSendOnKeydown, showSettingsPage } from '/settings.js';
import { renderProviderDisconnectDialog, renderProviderList, renderProviderMethods } from '/provider-list.js';
import { projectMarks } from '/project-mark.js';
import { icon } from '/icons.js';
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
let projectListSignature='';
const statuses = { proposed: '待批准', coding: '编码中', reviewing: '审查中', needs_review: '待人工验收', accepted: '已验收', failed: '执行失败', interrupted: '执行中断', cancelled: '已停止' };

function toast(text) { $('#toast').textContent = text; $('#toast').hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { $('#toast').hidden = true; }, 6500); }
function busy() { return !!project?.runs.some(run => run.status === 'running'); }
function time(at) { return new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }); }
function sourceLinks(evidence) {
  return `<div class="evidence-list">${evidence.map(item => `<button class="source-link ${item.verification === 'verified' ? '' : 'unverified'}" data-source="${escape(item.path)}" data-start="${item.startLine}" data-end="${item.endLine}" title="${escape(item.reason + ' · ' + item.claim)}">${item.verification === 'verified' ? icon('arrowUpRight') : '?'} ${escape(item.path.startsWith('document:') ? project?.documents.find(d => `document:${d.id}` === item.path)?.name || '文档' : item.path.startsWith('conversation:') ? '用户对话' : item.path)}:${item.startLine}${item.endLine !== item.startLine ? `–${item.endLine}` : ''}</button>`).join('')}</div>`;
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
  return full ? visual + relations : `<details><summary>查看业务与影响图 · ${nodes.length} 个节点</summary><button class="text-button graph-expand" data-graph="${escape(JSON.stringify(diagram))}">放大查看 ${icon('arrowUpRight')}</button>${visual}</details>`;
}
function renderSidebar() {
  const token=JSON.stringify([projects.map(({id,name})=>({id,name})),selected]);
  if(projectListSignature!==token){
  projectListSignature=token;
  const marks=projectMarks(projects.map(p=>p.name));
  $('#projects').innerHTML = projects.map((p,i) => `<button class="project-button ${p.id === selected ? 'selected' : ''}" data-project="${p.id}" title="${escape(p.name)}" aria-label="${escape(p.name)}"><span class="project-mark ${[...marks[i]].length > 2 ? 'project-mark-long' : ''}" aria-hidden="true">${escape(marks[i])}</span><strong>${escape(p.name)}</strong></button>`).join('');
  }
  $('#task-count').textContent = project?.tasks.length ?? 0;
  $('#memory-count').textContent = project?.memory.length ?? 0;
}
function renderConversation() {
  const container = $('#conversation');
  const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
  if (!project?.messages.length) {
    container.innerHTML = `<div class="welcome"><h2>${project ? (project.session ? '暂无对话' : '暂无会话') : '请先添加项目'}</h2><p>${project ? (project.session ? '在下方输入框描述需求或提问。' : '点击左侧「＋ 新会话」开始。') : '通过左侧＋添加本地 Git 仓库。'}</p></div>`;
    return;
  }
  container.innerHTML = project.messages.map(message => `<article class="message ${message.role}"><span class="avatar">${message.role === 'assistant' ? icon('spark') : message.role === 'user' ? '你' : '!'}</span><div class="message-content"><div class="message-meta">${message.role === 'assistant' ? 'CodeLead' : message.role === 'user' ? '你' : '执行提示'}<time>${time(message.at)}</time></div><div class="text-block">${format(message.text)}</div>${message.result?.questions.length ? `<div class="questions">${message.result.questions.map((q, i) => `<div class="question"><p>${i + 1}. ${escape(q.question)}</p><small>建议：${escape(q.recommendation)}</small></div>`).join('')}</div>` : ''}${sourceLinks(message.evidence)}${graph(message.result?.diagram)}</div></article>`).join('');
  if (nearBottom || submitting) container.scrollTop = container.scrollHeight;
}
function renderPlan() {
  const task = project?.tasks.at(-1);
  if (!task) {
    $('#plan-preview').innerHTML = '<div class="context-empty">暂无计划</div>';
    return;
  }
  $('#plan-preview').innerHTML = `<div class="plan-mini"><span class="status-tag ${task.status}">${statuses[task.status]}</span><h3>${escape(task.title)}</h3>${task.plan.steps.slice(0, 5).map((step, i) => `<div class="step"><span>${i + 1}</span><strong>${escape(step.title)}</strong></div>`).join('')}<button class="button secondary" data-go-delivery="true">查看计划与验收 ${icon('arrowUpRight')}</button></div>`;
}
function renderTasks() {
  $('#tasks').innerHTML = project?.tasks.length ? [...project.tasks].reverse().map(task => `<article class="panel task-card"><div class="task-heading"><div><h2>${escape(task.title)}</h2><small>${new Date(task.createdAt).toLocaleString('zh-CN')} · 计划 ${task.version.slice(0, 6)}${task.repairs ? ` · 已修复 ${task.repairs} 轮` : ''}</small></div><span class="status-tag ${task.status}">${statuses[task.status]}</span></div><div class="task-columns"><div><h3>执行范围与步骤</h3><div class="text-block">${escape(task.plan.goal)}</div><ul>${task.plan.scope.map(item => `<li>${escape(item)}</li>`).join('')}</ul>${task.plan.steps.map((step, i) => `<div class="step"><span>${i + 1}</span><div><strong>${escape(step.title)}</strong><div class="text-block">${escape(step.detail)}</div></div></div>`).join('')}</div><div><h3>验收条件</h3>${task.plan.acceptance.map(item => `<div class="review-check pending">○ ${escape(item)}</div>`).join('')}${task.plan.risks.length ? `<h3>待关注事项</h3><ul>${task.plan.risks.map(item => `<li>${escape(item)}</li>`).join('')}</ul>` : ''}</div></div>${task.review ? `<div class="review-result"><h3>只读审查结果</h3><div class="text-block">${format(task.review.message)}</div>${task.review.checks.map(check => `<div class="review-check ${check.status}">${check.status === 'pass' ? '✓' : check.status === 'fail' ? '×' : '○'} ${escape(check.criterion)}<small>${escape(check.evidence || '尚无验证证据')}</small></div>`).join('')}${task.review.findings.map(f => `<div class="finding"><strong>${escape(f.title)}</strong><br>${escape(f.detail)}<br>${escape(f.path)}:${f.line}</div>`).join('')}${graph(task.review.diagram)}</div>` : ''}${task.diff ? `<details><summary>查看当前仓库 diff（含未跟踪文件）</summary><pre class="diff">${escape(task.diff)}</pre></details>` : ''}${task.error ? `<div class="finding">${escape(task.error)}</div>` : ''}<div class="task-actions"><p>${task.status === 'proposed' ? '批准后 Agent 将按计划修改仓库；终端命令以当前用户权限运行，并逐条询问授权。<br>仓库有变化时需要重新生成计划。' : task.status === 'needs_review' ? '审查结果为模型判断。请结合执行记录与实际运行，确认待验证项。' : task.status === 'accepted' ? '你已人工确认本次交付。' : '执行与检查过程可在下方记录中核对。'}</p>${task.status === 'proposed' ? `<button class="button primary" data-execute="${task.id}" data-version="${task.version}" ${busy() ? 'disabled' : ''}>批准并执行 ${icon('arrowUpRight')}</button>` : task.status === 'needs_review' ? `<button class="button primary" data-accept="${task.id}" ${busy() ? 'disabled' : ''}>人工确认验收 ${icon('check')}</button>` : ''}</div></article>`).join('') : '<div class="empty-state"><strong>还没有执行计划</strong>在需求工作台讨论目标与边界，形成计划后会出现在这里。</div>';
}
function renderMemory() {
  $('#memories').innerHTML = project?.memory.length ? [...project.memory].reverse().map(memory => `<article class="panel memory-card"><span class="status-tag ${memory.status}">${{ candidate: '待确认', confirmed: '已确认', stale: '来源版本待核验' }[memory.status]}</span><p>${escape(memory.claim)}</p>${sourceLinks(memory.evidence)}<div class="memory-footer"><small>来源快照 ${memory.snapshot.slice(0, 8)}</small>${memory.status === 'candidate' ? `<button class="button secondary" data-confirm-memory="${memory.id}" ${busy() ? 'disabled' : ''}>确认记忆</button>` : ''}</div></article>`).join('') : '<div class="empty-state"><strong>理解项目，从证据开始</strong>确认后的业务结论保存在这里。</div>';
}
function renderEvents() {
  $('#events').innerHTML = events.length ? events.slice(-180).reverse().map(event => `<div class="event ${event.kind}"><span>${time(event.at)}<br>${{ status: '会话', message: '回复', command: '命令', change: '改动', error: '错误' }[event.kind]}${event.exitCode !== null ? ` · ${event.exitCode}` : ''}</span><code>${escape(event.text.slice(0, 7000))}</code></div>`).join('') : '<div class="event-empty">尚未运行任务。执行命令、退出结果和改动记录会保存在这里。</div>';
}
function sessionModelAvailable(){
  if(!project?.session||!modelState)return false;
  const {provider,model}=project.session.model;
  const supplier=modelState.catalog.find(p=>p.id===provider&&p.configured);
  return !!supplier?.models.some(m=>m.id===model);
}
function workspaceUnavailable(){
  return !project || workspaceInfoId!==project.workspace.id || !workspaceInfo?.ok;
}
function render() {
  renderSidebar();renderSessions();restoreSessionEditor();
  if(modelState)renderModelSelector(modelState);
  $('#session-name').textContent=project?.session?.title??'会话';
  $('#session-name').title=project?.session?.title??'';
  $('#project-name').textContent = project?.name ?? '尚未选择项目';
  $('#project-strip').hidden = !project;
  $('#project-strip').innerHTML = project ? `<code title="${escape(project.path)}">${escape(project.path)}</code>` : '';
  $('#document-count').textContent = project?.documents.length ?? 0;
  $('#documents').innerHTML = project?.documents.length ? project.documents.map(doc => `<div class="document"><span>${icon('doc')}</span><div>${escape(doc.name)}<small>${doc.text.length.toLocaleString()} 字符 · 已提取文字</small></div><button class="text-button" data-source="document:${doc.id}" data-start="1" data-end="100">查看</button></div>`).join('') : '<div class="context-empty">暂无资料</div>';
  $('#running').hidden = !busy();
  const anotherRun=!busy()&&projects.some(item=>item.busy);
  $('#other-session-running').hidden=!anotherRun;
  $('#other-session-running').textContent=anotherRun?'其他会话正在执行。可以继续编辑草稿，执行结束后即可发送。':'';
  const run = project?.runs.findLast(r => r.status === 'running');
  $('#running-label').textContent = run ? { analysis: '正在阅读项目并分析…', coding: 'Agent 正在执行已批准计划…', review: '正在审查实际改动与验收结果…' }[run.phase] : '';
  $('#send').disabled = !project?.session || !!project.session.archivedAt || workspaceUnavailable() || busy() || submitting || !sessionModelAvailable() || projects.some(p=>p.busy) || modelState?.auth.state === 'running';
  $('#upload').disabled = !project || busy();
  $('#message').disabled = !project?.session || !!project?.session?.archivedAt;
  renderConversation(); renderPlan(); renderTasks(); renderMemory();
}
function changeView(next) {
  view = next;
  for (const name of ['workspace', 'delivery', 'knowledge']) $(`#${name}-view`).hidden = name !== view;
  document.querySelectorAll('[data-view]').forEach(button => button.classList.toggle('active', button.dataset.view === view));
  $('#upload').hidden = view !== 'knowledge';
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
  $('#default-model-name').textContent=state.settings.model?`${state.settings.model} · ${thinkingLabels[state.settings.thinkingLevel]}`:'尚未选择';
  $('#use-session-model-default').disabled=state.locked||!project?.session||!sessionModelAvailable();
  const query = $('#model-search').value.trim().toLocaleLowerCase();
  const preference=project?.session?.model??state.settings;
  const provider=state.catalog.find(item=>item.id===preference.provider);
  const selectedModel=provider?.models.find(model=>model.id===preference.model);
  const usable=!!provider?.configured&&!!selectedModel;
  const original=selectedModel?.name??preference.model;
  $('#model-trigger-label').textContent=usable?original:preference.model?`不可用 · ${original}`:'选择模型';
  $('#model-trigger').title=usable?`${provider.name} · ${selectedModel.id}`:preference.model?`${preference.provider}/${preference.model} 当前不可用，请重新选择`:'选择一个已连接的模型';
  $('#model-trigger').disabled=state.locked||!project?.session;
  const groups = state.catalog.filter(provider => provider.configured).map(provider => ({
    provider,
    models: provider.models.filter(model => `${provider.name} ${model.name} ${model.id}`.toLocaleLowerCase().includes(query)),
  })).filter(group => group.models.length);
  const current = modelKey(preference.provider,preference.model);
  const nextListSignature = JSON.stringify([groups, current, state.locked, query]);
  if (modelListSignature !== nextListSignature) {
    modelListSignature = nextListSignature;
    $('#model-list').innerHTML = groups.length ? groups.map(({ provider, models }) => `<section class="model-group"><h3>${escape(provider.name)}</h3>${models.map(model => {
      const selected = modelKey(provider.id, model.id) === current;
      return `<button class="model-option ${selected ? 'selected' : ''}" type="button" role="option" aria-selected="${selected}" title="${escape(model.id)}" data-provider="${escape(provider.id)}" data-model="${escape(model.id)}" ${state.locked ? 'disabled' : ''}><span class="model-option-name">${escape(model.name)}</span><span class="model-check">${selected ? '✓' : ''}</span></button>`;
    }).join('')}</section>`).join('') : `<div class="model-empty">${query ? '没有匹配的模型' : '还没有已连接的模型'}${!query ? '<button type="button" id="connect-first-provider">连接供应商 ' + icon('arrowUpRight') + '</button>' : ''}</div>`;
  }
  renderThinkingSelector(state, selectedModel);
}
const thinkingLabels = { off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'XHigh', max: 'Max' };
function renderThinkingSelector(state, model) {
  const levels = model?.thinkingLevels ?? [];
  const requested=project?.session?.model.thinkingLevel??state.settings.thinkingLevel;
  const current = levels.includes(requested) ? requested : levels.includes('medium') ? 'medium' : levels[0] ?? 'off';
  $('#thinking-trigger-value').textContent = thinkingLabels[current];
  $('#thinking-trigger').disabled = state.locked || !project?.session || !model || levels.length <= 1;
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

/* Product Session navigation is separate from each Pi SDK Run. */
let selectedWorkspace=null;
let navigationRequest=0;
let selectedSession=null;
let renderedSessionId=null;
let workspaceInfo=null;
let workspaceInfoId=null;
let archivedView=false;
let openSessionMenu=null;
let renamingSession=null;
const draftCache=new Map();
const sessionEventCache=new Map();
let draftTimer=null;
let sessionListSignature='';
let workspaceMenuOpen=false;
let workspaceMenuSignature='';
const workspaceGitStates=new Map();
let refreshAgain=false;
const lastSessionByProject=new Map();
let restoringNavigation=true;
if(uiSettings.restoreLastProject){
  try{
    const saved=JSON.parse(localStorage.getItem('codelead-last-sessions')||'{}');
    if(saved&&typeof saved==='object'&&!Array.isArray(saved)){
      for(const [pid,sid] of Object.entries(saved)){
        if(/^[0-9a-f-]{36}$/i.test(pid)&&typeof sid==='string'&&/^[0-9a-f-]{36}$/i.test(sid))
          lastSessionByProject.set(pid,sid);
      }
    }
    const nav=JSON.parse(localStorage.getItem('codelead-last-navigation')||'null');
    if(nav&&nav.project===selected&&typeof nav.session==='string'){
      selectedSession=nav.session;lastSessionByProject.set(selected,nav.session);
    }
  }catch{ /* corrupt navigation hints must never block database-backed history */ }
}
function saveNavigation(){
  if(project?.session&&!project.session.archivedAt)lastSessionByProject.set(project.id,project.session.id);
  if(!uiSettings.restoreLastProject||!project?.session||project.session.archivedAt)return;
  // Navigation hints are best-effort and must not turn a successful business read into an error.
  try{
    localStorage.setItem('codelead-last-navigation',JSON.stringify({
      project:selected,workspace:project.workspace.id,session:project.session.id,
    }));
    localStorage.setItem('codelead-last-sessions',JSON.stringify(Object.fromEntries(lastSessionByProject)));
  }catch{ /* full browser storage does not change session data */ }
}
function draftFor(session){
  const cached=draftCache.get(session.id);
  return cached??{draft:session.draft,intent:session.intent,unsaved:false,revision:0};
}
function showDraftState(){
  const current=selectedSession?draftCache.get(selectedSession):null;
  $('#session-unsaved').hidden=!current?.unsaved;
  $('#session-unsaved').textContent=current?.error?'草稿未保存，点击重试：'+current.error:'草稿未保存 · 点击重试';
  renderSessions();
}
async function saveDraftFor(pid,sid){
  if(!pid||!sid)return;
  const cache=draftCache.get(sid);
  if(!cache?.unsaved)return;
  const value={draft:cache.draft,intent:cache.intent,revision:cache.revision};
  try{
    await window.codelead.saveSessionDraft({id:pid,sessionId:sid,draft:value.draft,intent:value.intent});
    const latest=draftCache.get(sid);
    if(latest && latest.revision===value.revision){latest.unsaved=false;latest.error=null;}
  }catch(error){
    const latest=draftCache.get(sid);
    if(latest){latest.unsaved=true;latest.error=error.message;}
    if(selectedSession===sid)$('#session-unsaved').textContent='草稿未保存，点击重试：'+error.message;
  }
  if(selectedSession===sid)showDraftState();
}
async function flushDraft(){
  if(draftTimer){clearTimeout(draftTimer);draftTimer=null;}
  if(selected&&selectedSession)await saveDraftFor(selected,selectedSession);
}
function queueDraft(){
  if(!project||!selectedSession)return;
  const cache=draftCache.get(selectedSession)??{revision:0};
  const updated={...cache,projectId:selected,draft:$('#message').value,intent,unsaved:true,revision:(cache.revision??0)+1};
  draftCache.set(selectedSession,updated);
  showDraftState();
  if(draftTimer)clearTimeout(draftTimer);
  const pid=selected,sid=selectedSession;
  draftTimer=setTimeout(()=>{draftTimer=null;void saveDraftFor(pid,sid);},480);
}
window.codelead.onBeforeClose(async () => {
  if(draftTimer){clearTimeout(draftTimer);draftTimer=null;}
  // Save every dirty owner, including a draft retained after a failed navigation save.
  await Promise.all([...draftCache].filter(([,draft])=>draft.unsaved)
    .map(([sid,draft])=>saveDraftFor(draft.projectId,sid)));
  return ![...draftCache.values()].some(draft=>draft.unsaved);
});
function restoreSessionEditor(){
  const session=project?.session;
  if(!session){$('#message').value='';return;}
  if(renderedSessionId===session.id)return;
  const restored=draftFor(session);
  renderedSessionId=session.id;
  $('#message').value=restored.draft;
  intent=restored.intent;
  document.querySelectorAll('[data-intent]').forEach(b=>b.classList.toggle('selected',b.dataset.intent===intent));
  showDraftState();
}
function gitLabel(){
  if(!project)return '';
  if(!workspaceInfo || workspaceInfoId!==project.workspace.id)return 'Git 状态待检测';
  if(!workspaceInfo.ok)return '不可访问 · '+workspaceInfo.error;
  const state=workspaceInfo;
  return (state.detached?'detached HEAD':state.branch)+' · '+state.head.slice(0,8)+' · '+state.changedFiles+' 个改动文件';
}
async function refreshGitStatus(force=false){
  if(!project)return;
  const id=project.id,workspaceId=project.workspace.id;
  try{
    const next=await window.codelead.workspaceStatus(id,workspaceId);
    if(selected===id && project?.workspace.id===workspaceId){
      workspaceInfo=next;workspaceInfoId=workspaceId;workspaceGitStates.set(workspaceId,next);
      renderGit();
    }
  }catch(error){
    if(selected===id && project?.workspace.id===workspaceId){
      workspaceInfo={ok:false,error:error.message};workspaceInfoId=workspaceId;renderGit();
    }
  }
}
function renderGit(){
  const label=gitLabel();
  $('#workspace-footer-name').textContent=project?.workspace.name??'暂无工作区';
  $('#workspace-footer-name').title=project?.workspace.path??'';
  $('#workspace-footer-git').textContent=label||'选择项目后查看状态';
  $('#workspace-footer-git').title=project?.workspace.path??'';
  $('#workspace-info').disabled=!project;
  $('#send').disabled=!project?.session || !!project.session.archivedAt || workspaceUnavailable() || busy() || submitting || !sessionModelAvailable() || projects.some(p=>p.busy) || modelState?.locked;
}
function renderWorkspaceMenu(){
  const menu=$('#workspace-menu');
  menu.hidden=!workspaceMenuOpen || !project;
  $('#workspace-trigger').setAttribute('aria-expanded',String(!menu.hidden));
  if(menu.hidden)return;
  const token=JSON.stringify([project.workspace.id,project.workspaces,[...workspaceGitStates]]);
  if(token===workspaceMenuSignature)return;
  workspaceMenuSignature=token;
  menu.innerHTML=project.workspaces.map(ws=>{
    const state=workspaceGitStates.get(ws.id),branch=state?.ok?(state.detached?'detached HEAD':state.branch):'状态未知';
    return `<button role="menuitemradio" aria-checked="${ws.id===project.workspace.id}" type="button" data-select-workspace="${ws.id}">${escape(ws.name)}${ws.id===project.workspace.id?' ✓':''}<small title="${escape(ws.path)}">${escape(branch)} · ${escape(ws.path)}</small></button>`;
  }).join('')
    +'<button id="workspace-add-existing" type="button" role="menuitem">'+icon('plus')+' 添加已有工作区</button>';
}
function renderSessions(){
  $('#session-project-title').textContent=project?.name??'选择项目';
  $('#session-project-title').title=project?.name??'';
  $('#workspace-label').textContent=project?.workspace.name??'选择工作区';
  $('#workspace-trigger').disabled=!project;
  $('#session-add').disabled=!project;
  $('#session-search').disabled=!project;
  const query=$('#session-search').value.trim().toLocaleLowerCase();
  const rows=(project?.sessions??[]).filter(s=>!!s.archivedAt===archivedView && s.title.toLocaleLowerCase().includes(query));
  const token=JSON.stringify({project:project?.id,ws:project?.workspace.id,rows:rows.map(({id,title,busy,lastRunStatus,lastVisitedAt})=>({id,title,busy,lastRunStatus,lastVisitedAt,unsaved:!!draftCache.get(id)?.unsaved})),query,archivedView,selectedSession,openSessionMenu,renamingSession});
  if(sessionListSignature!==token){
    // Preserve an in-progress rename while polling updates run metadata.
    if(renamingSession && $('#session-list [data-session-rename-input]'))return;
    const focused=document.activeElement;
    const focusKey=$('#session-list').contains(focused)?Object.entries(focused.dataset).find(([key])=>['sessionSelect','sessionMenu','sessionRename','sessionArchive','renameConfirm'].includes(key)):null;
    sessionListSignature=token;
    $('#session-list').innerHTML=rows.length?rows.map(row=>{
      const active=row.id===selectedSession;
      return `<div class="session-row ${active?'active':''}" role="listitem" data-session-row="${row.id}">
        ${renamingSession===row.id?`<input data-session-rename-input="${row.id}" aria-label="会话新名称" maxlength="120" value="${escape(row.title)}"><button type="button" data-rename-confirm="${row.id}">保存</button>`:
          `<button class="session-row-main" type="button" aria-current="${active?'page':'false'}" title="${escape(row.title)}" data-session-select="${row.id}"><strong>${escape(row.title)}</strong><small>${[row.busy?'正在运行':row.lastRunStatus==='failed'?'执行失败':row.lastRunStatus==='interrupted'?'执行中断':'',draftCache.get(row.id)?.unsaved?'草稿未保存':''].filter(Boolean).join(' · ')||'最近访问 '+new Date(row.lastVisitedAt).toLocaleDateString('zh-CN')}</small></button>
           <button class="session-row-menu" type="button" title="会话操作" aria-label="${escape(row.title)}的操作" aria-expanded="${openSessionMenu===row.id}" data-session-menu="${row.id}">${icon('dots')}</button>`}
        ${openSessionMenu===row.id?`<div class="session-row-actions"><button data-session-rename="${row.id}">重命名</button><button data-session-archive="${row.id}" data-archive-value="${!archivedView}">${archivedView?'恢复会话':'归档会话'}</button></div>`:''}
      </div>`;
    }).join(''):`<div class="session-empty">${query?'没有匹配会话':archivedView?'暂无归档会话':'当前工作区没有会话'}${!archivedView?'<br>点击「＋ 新会话」开始':''}</div>`;
    if(focusKey){
      const [key,value]=focusKey;
      [...$('#session-list').querySelectorAll('button')].find(button=>button.dataset[key]===value)?.focus({preventScroll:true});
    }
  }
  renderWorkspaceMenu();renderGit();
  $('#session-archive-toggle').setAttribute('aria-pressed',String(archivedView));
  $('#session-archive-toggle').textContent=archivedView?'返回当前会话':'查看归档会话';
}
async function navigateToSession(sid){
  if(!selected || selectedSession===sid)return;
  const pid=selected,request=++navigationRequest;
  await flushDraft();
  if(request!==navigationRequest||selected!==pid)return;
  selectedSession=sid;selectedWorkspace=null;renderedSessionId=null;
  events=sessionEventCache.get(sid)?.events??[];
  eventCursor=sessionEventCache.get(sid)?.cursor??0;
  project=null;signature='';sessionListSignature='';
  await refresh();
  if(selected===pid&&selectedSession===sid){
    try{await window.codelead.visitSession({id:pid,sessionId:sid});}catch(error){toast(error.message);}
    $(`#session-list [data-session-select="${sid}"]`)?.focus({preventScroll:true});
    void refreshGitStatus();
  }
}
async function navigateToWorkspace(workspaceId){
  if(!selected)return;
  const pid=selected,request=++navigationRequest;
  await flushDraft();
  if(request!==navigationRequest||selected!==pid)return;
  const rows=await window.codelead.listSessions(pid,workspaceId);
  if(request!==navigationRequest||selected!==pid)return;
  const active=rows.find(row=>!row.archivedAt)??null;
  archivedView=false;
  if(active){await navigateToSession(active.id);return;}
  selectedWorkspace=workspaceId;selectedSession=null;renderedSessionId=null;
  project=null;events=[];eventCursor=0;signature='';sessionListSignature='';
  await refresh();
}
function closeWorkspaceMenu(){
  workspaceMenuOpen=false;$('#workspace-menu').hidden=true;
  $('#workspace-trigger').setAttribute('aria-expanded','false');
}
$('#workspace-trigger').addEventListener('click',async()=>{
  if(workspaceMenuOpen){closeWorkspaceMenu();return;}
  if(!project)return;
  const pid=project.id,workspaces=project.workspaces;
  $('#workspace-trigger').disabled=true;
  try{
    const entries=await Promise.all(workspaces.map(async ws=>[ws.id,await window.codelead.workspaceStatus(pid,ws.id)]));
    if(!project||project.id!==pid)return;
    for(const [id,state] of entries)workspaceGitStates.set(id,state);
    workspaceMenuOpen=true;renderWorkspaceMenu();
    $('#workspace-menu [data-select-workspace]')?.focus();
  }catch(error){toast(error.message);}finally{$('#workspace-trigger').disabled=!project;}
});
$('#workspace-menu').addEventListener('click',async event=>{
  const button=event.target.closest('button');
  if(!button)return;
  closeWorkspaceMenu();
  if(button.id==='workspace-add-existing'){
    try{
      const choice=await window.codelead.chooseWorkspace();
      if(!choice)return;
      const ws=await window.codelead.addWorkspace({id:selected,selectionId:choice.selectionId,name:''});
      await navigateToWorkspace(ws.id);
    }catch(error){toast(error.message);}
    return;
  }
  if(button.dataset.selectWorkspace){
    try{await navigateToWorkspace(button.dataset.selectWorkspace);}catch(error){toast(error.message);}
  }
});
$('#workspace-menu').addEventListener('keydown',event=>{
  const items=[...$('#workspace-menu').querySelectorAll('button')],idx=items.indexOf(document.activeElement);
  if(event.key==='Escape'){event.preventDefault();closeWorkspaceMenu();$('#workspace-trigger').focus();}
  else if(event.key==='ArrowDown'||event.key==='ArrowUp'){event.preventDefault();items[(idx+(event.key==='ArrowDown'?1:-1)+items.length)%items.length]?.focus();}
});
document.addEventListener('click',event=>{if(workspaceMenuOpen&&!event.target.closest('.workspace-anchor'))closeWorkspaceMenu();});
document.addEventListener('keydown',event=>{if(workspaceMenuOpen&&event.key==='Escape'){closeWorkspaceMenu();$('#workspace-trigger').focus();}});
$('#session-add').addEventListener('click',async()=>{
  if(!selected||!project)return;
  const pid=selected,wid=project.workspace.id,request=++navigationRequest;
  archivedView=false;
  try{
    await flushDraft();
    if(request!==navigationRequest||selected!==pid)return;
    const next=await window.codelead.newSession({id:pid,workspaceId:wid,intent:uiSettings.defaultIntent});
    if(request===navigationRequest&&selected===pid)await navigateToSession(next.id);
  }catch(error){toast(error.message);}
});
$('#session-search').addEventListener('input',()=>{sessionListSignature='';renderSessions();});
$('#session-archive-toggle').addEventListener('click',()=>{
  archivedView=!archivedView;openSessionMenu=null;sessionListSignature='';renderSessions();
});
$('#session-unsaved').addEventListener('click',()=>{void saveDraftFor(selected,selectedSession);});
$('#session-list').addEventListener('click',async event=>{
  const button=event.target.closest('button');if(!button)return;
  const sid=button.dataset.sessionSelect;
  if(sid){try{await navigateToSession(sid);}catch(error){toast(error.message);}return;}
  if(button.dataset.sessionMenu){openSessionMenu=openSessionMenu===button.dataset.sessionMenu?null:button.dataset.sessionMenu;sessionListSignature='';renderSessions();
    (openSessionMenu?$('#session-list [data-session-rename]'):$(`#session-list [data-session-menu="${button.dataset.sessionMenu}"]`))?.focus();return;}
  if(button.dataset.sessionRename){renamingSession=button.dataset.sessionRename;openSessionMenu=null;sessionListSignature='';renderSessions();$('#session-list [data-session-rename-input]')?.focus();return;}
  if(button.dataset.renameConfirm){
    const input=$('#session-list [data-session-rename-input]'),name=input?.value.trim();
    if(!name){toast('会话名称不能为空。');input?.focus();return;}
    try{await window.codelead.renameSession({id:selected,sessionId:button.dataset.renameConfirm,title:name});renamingSession=null;await refresh();$(`#session-list [data-session-menu="${button.dataset.renameConfirm}"]`)?.focus();}
    catch(error){toast(error.message);}
  }
  if(button.dataset.sessionArchive){
    try{
      await flushDraft();
      if(draftCache.get(button.dataset.sessionArchive)?.unsaved)throw new Error('草稿尚未保存，暂不能归档。');
      const id=button.dataset.sessionArchive,archived=button.dataset.archiveValue==='true';
      await window.codelead.archiveSession({id:selected,sessionId:id,archived});openSessionMenu=null;
      if(id===selectedSession&&archived){
        const rows=await window.codelead.listSessions(selected,project.workspace.id);
        const active=rows.find(row=>!row.archivedAt);
        if(active)await navigateToSession(active.id);
        else {selectedWorkspace=project.workspace.id;selectedSession=null;renderedSessionId=null;events=[];eventCursor=0;}
      }
      sessionListSignature='';await refresh();
    }catch(error){toast(error.message);}
  }
});
$('#session-list').addEventListener('keydown',event=>{
  if(event.key==='Escape'){const owner=openSessionMenu??renamingSession;openSessionMenu=null;renamingSession=null;sessionListSignature='';renderSessions();if(owner)$(`#session-list [data-session-menu="${owner}"]`)?.focus();return;}
  if(event.key==='Enter'&&event.target.dataset.sessionRenameInput){event.preventDefault();const btn=$('#session-list [data-rename-confirm]');btn?.click();return;}
  if(!['ArrowUp','ArrowDown'].includes(event.key))return;
  const buttons=[...$('#session-list').querySelectorAll('[data-session-select]')];
  const index=buttons.indexOf(document.activeElement);
  if(index<0)return;
  event.preventDefault();buttons[(index+(event.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length]?.focus();
});
$('#workspace-info').addEventListener('click',()=>{
  if(!project)return;
  $('#workspace-name-input').value=project.workspace.name;
  $('#workspace-name-error').hidden=true;
  const s=workspaceInfo;
  $('#workspace-info-content').innerHTML=
    [ ['工作区',project.workspace.name],['仓库路径',project.workspace.path],['分支',s?.ok?(s.detached?'detached HEAD':s.branch):'不可用'],
      ['HEAD',s?.ok?s.head:'—'],['改动文件',s?.ok?String(s.changedFiles):'—'],['修改 / 删除 / 重命名 / 未跟踪',s?.ok?`${s.modified} / ${s.deleted} / ${s.renamed} / ${s.untracked}`:'—'],
      ['检查时间',s?.ok?s.checkedAt:'—'],['状态',s?.ok?'已读取':s?.error??'尚未读取'] ]
    .map(([label,value])=>`<div><strong>${escape(label)}</strong>${escape(value)}</div>`).join('');
  $('#workspace-info-dialog').showModal();
});
$('#workspace-info-close').addEventListener('click',()=>$('#workspace-info-dialog').close());
$('#workspace-name-form').addEventListener('submit',async event=>{
  event.preventDefault();if(!project)return;
  const pid=selected,wid=project.workspace.id,button=event.submitter;
  if(button)button.disabled=true;
  try{
    await window.codelead.renameWorkspace({id:pid,workspaceId:wid,name:$('#workspace-name-input').value.trim()});
    $('#workspace-info-dialog').close();signature='';await refresh();
  }catch(error){$('#workspace-name-error').textContent=error.message;$('#workspace-name-error').hidden=false;}
  finally{if(button)button.disabled=false;}
});
$('#use-session-model-default').addEventListener('click',async()=>{
  if(!project?.session||!modelState)return;
  const model={...project.session.model};$('#use-session-model-default').disabled=true;
  try{modelState=await window.codelead.selectModel({...modelState.settings,...model});settingsError();signature='';await refresh();}
  catch(error){settingsError(error.message);}
  finally{if(modelState)renderModelSelector(modelState);}
});
$('#message').addEventListener('input',queueDraft);
$('#session-list').addEventListener('focusout',()=>{});

async function refresh() {
  if(refreshing){refreshAgain=true;return;}
  refreshing=true;
  try{
    const [status,agentState]=await Promise.all([window.codelead.getStatus(),window.codelead.getAgentState()]);
    projects=status.projects;modelState=agentState;renderProviders(agentState);
    $('#app-error').hidden=true;
    if(!selected||!projects.some(p=>p.id===selected)){selected=projects[0]?.id??null;selectedSession=lastSessionByProject.get(selected)??null;}
    if(selected){
      const requested=selected,requestedSession=selectedSession,requestedWorkspace=selectedWorkspace;
      let next;
      try{next=!requestedSession&&requestedWorkspace
        ?await window.codelead.getWorkspace(requested,requestedWorkspace)
        :await window.codelead.getProject(requested,requestedSession??undefined);}
      catch(error){if(!requestedSession)throw error;next=await window.codelead.getProject(requested);}
      if(restoringNavigation && next.session?.archivedAt){
        const workspaces=await window.codelead.listWorkspaces(requested);
        let active=null;
        for(const ws of workspaces){active=(await window.codelead.listSessions(requested,ws.id)).find(row=>!row.archivedAt);if(active)break;}
        next=active?await window.codelead.getProject(requested,active.id)
          :await window.codelead.getWorkspace(requested,next.workspace.id);
      }
      if(requested!==selected||selectedSession!==requestedSession||selectedWorkspace!==requestedWorkspace)return;
      restoringNavigation=false;
      if(!requestedSession&&!requestedWorkspace&&next.session?.archivedAt)
        next=await window.codelead.getWorkspace(requested,next.workspace.id);
      selectedSession=next.session?.id??null;selectedWorkspace=next.workspace.id;project=next;
      const sid=selectedSession;
      const cached=sessionEventCache.get(sid)??{cursor:0,events:[]};
      const added=sid?await window.codelead.getEvents(requested,cached.cursor,sid):[];
      const current=sessionEventCache.get(sid)??cached;
      if(added.length){
        const latest=added.filter(e=>e.id>current.cursor);
        current.events.push(...latest);
        current.cursor=Math.max(current.cursor,...latest.map(e=>e.id));
      }
      sessionEventCache.set(sid,current);
      if(requested!==selected||sid!==selectedSession)return;
      events=current.events;eventCursor=current.cursor;renderEvents();
      if(uiSettings.restoreLastProject)localStorage.setItem('codelead-project',selected);
      saveNavigation();
      if(workspaceInfoId!==next.workspace.id)void refreshGitStatus();
    }else{project=null;selectedSession=null;selectedWorkspace=null;}
    const fingerprint=JSON.stringify([project,projects,agentState.catalog,agentState.auth.state,agentState.authProvider,archivedView]);
    if(signature!==fingerprint){signature=fingerprint;render();}
  }catch(error){$('#app-error').textContent='加载失败：'+error.message;$('#app-error').hidden=false;}
  finally{refreshing=false;if(refreshAgain){refreshAgain=false;queueMicrotask(()=>void refresh());}}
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
    const result = await window.codelead.addProject({ selectionId: projectChoice.selectionId, name: $('#repo-name').value.trim(),intent:uiSettings.defaultIntent });
    projectChoice = null; selected = result.id; selectedSession=null;renderedSessionId=null;workspaceInfoId=null;sessionListSignature='';eventCursor = 0; events = []; signature = ''; $('#project-dialog').close(); $('#project-form').reset(); renderEvents(); await refresh(); toast('项目已添加。');
  } catch (error) { toast(error.message); }
  finally { button.disabled = !projectChoice; }
});
document.addEventListener('click', async event => {
  const button = event.target.closest('button'); if (!button) return;
  if (button.dataset.view) changeView(button.dataset.view);
  if(button.dataset.project){const request=++navigationRequest;await flushDraft();if(request!==navigationRequest)return;selected=button.dataset.project;selectedSession=lastSessionByProject.get(selected)??null;selectedWorkspace=null;restoringNavigation=true;project=null;renderedSessionId=null;workspaceInfo=null;workspaceInfoId=null;signature='';sessionListSignature='';events=[];eventCursor=0;renderEvents();await refresh();}
  if (button.dataset.intent) { intent = button.dataset.intent; document.querySelectorAll('[data-intent]').forEach(b => b.classList.toggle('selected', b.dataset.intent === intent));queueDraft(); }
  if (button.dataset.goDelivery) changeView('delivery');
  if (button.dataset.graph) {
    $('#graph-content').innerHTML = graph(JSON.parse(button.dataset.graph), true);
    $('#graph-dialog').showModal();
  }
  if (button.dataset.prompt) {
    if (!project) { $('#project-dialog').showModal(); return; }
    $('#message').value = button.dataset.prompt; intent = button.dataset.mode;
    document.querySelectorAll('[data-intent]').forEach(b => b.classList.toggle('selected', b.dataset.intent === intent));queueDraft(); $('#message').focus();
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
    try { const lines = await window.codelead.getSource({ id: selected, sessionId:selectedSession??undefined,path: button.dataset.source, start: Number(button.dataset.start), end: Number(button.dataset.end) });
      $('#source-title').textContent = button.dataset.source; $('#source-content').textContent = lines.map(line => `${String(line.number).padStart(4)}  ${line.text}`).join('\n'); $('#source-dialog').showModal();
    } catch (error) { toast(error.message); }
  }
  if (button.dataset.execute) {
    if (!confirm('批准该计划并允许 Agent 修改所选仓库？文件操作限制在仓库内；终端命令以当前用户权限运行，每条命令会单独询问授权。计划内最多自动修复两轮。')) return;
    button.disabled = true;
    try { await window.codelead.executeTask({ id: selected,sessionId:selectedSession,task: button.dataset.execute, version: button.dataset.version }); await refresh(); }
    catch (error) { toast(error.message); button.disabled = false; }
  }
  if (button.dataset.accept) {
    if (!confirm('确认你已检查实际改动和待验证项，并人工验收本次交付？')) return;
    try { await window.codelead.acceptTask({ id: selected,sessionId:selectedSession,task: button.dataset.accept }); await refresh(); }
    catch (error) { toast(error.message); }
  }
  if (button.dataset.confirmMemory) {
    try { await window.codelead.confirmMemory({ id: selected,sessionId:selectedSession,memoryId: button.dataset.confirmMemory }); await refresh(); }
    catch (error) { toast(error.message); }
  }
});
$('#chat-form').addEventListener('submit', async event => {
  event.preventDefault(); const text = $('#message').value.trim();
  if(!text||!project?.session||submitting||busy()||project.session.archivedAt||projects.some(p=>p.busy))return;
  submitting = true; $('#send').disabled = true;
  try {const pid=selected,sid=selectedSession,revision=draftCache.get(selectedSession)?.revision;await window.codelead.analyze({id:pid,sessionId:sid,text,intent});if(selected===pid&&selectedSession===sid&&revision===draftCache.get(sid)?.revision){$('#message').value='';queueDraft();}await refresh();}
  catch (error) { toast(error.message); }
  finally { submitting = false; $('#send').disabled = !project || busy() || projects.some(p=>p.busy) || !sessionModelAvailable(); }
});
$('#message').addEventListener('keydown', event => { if (shouldSendOnKeydown(event, uiSettings.sendShortcut)) { event.preventDefault(); $('#chat-form').requestSubmit(); } });
$('#cancel').addEventListener('click', async () => {
  $('#cancel').disabled = true;
  try {const run=project?.runs.findLast(r=>r.status==='running');await window.codelead.cancelRun(selected,selectedSession,run?.id);toast('正在停止当前会话的执行。');await refresh();}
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
    const chosenModel = modelState.catalog.find(item => item.id === provider)?.models.find(item => item.id === model);
    const supported = chosenModel?.thinkingLevels ?? [];
    const preference=project?.session?.model??modelState.settings;
    const thinkingLevel=supported.includes(preference.thinkingLevel)?preference.thinkingLevel:supported.includes('medium')?'medium':supported[0]??'off';
    if(!project || !selectedSession)throw new Error('请先打开会话。');
    await window.codelead.setSessionModel({id:selected,sessionId:selectedSession,model:{provider,model,thinkingLevel}});
    setModelPickerOpen(false);signature='';await refresh();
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
    if(!project||!selectedSession)throw new Error('请先打开会话。');
    await window.codelead.setSessionModel({id:selected,sessionId:selectedSession,model:{...project.session.model,thinkingLevel:option.dataset.thinkingLevel}});
    await refresh();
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
applyUiSettings(); syncIntent(); changeView(view); render(); renderEvents(); await refresh();
setInterval(() => { if (!document.hidden || busy()) void refresh(); }, 1400);
document.addEventListener('visibilitychange', () => { if (!document.hidden) {void refresh();void refreshGitStatus();} });
window.addEventListener('focus',()=>{void refresh();void refreshGitStatus();});
