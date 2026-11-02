import { icon } from '/icons.js';
import { shouldSendOnKeydown } from '/settings.js';
import { createModelSettings } from '/model-settings.js';
import { createTaskDetail } from '/task-detail.js';

const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch]);
const format = value => escape(value);
const time = at => at ? new Date(at).toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
const short = number => new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(number ?? 0);
const statusName = { idle:'尚未开始', running:'运行中', waiting:'等待你', paused:'已暂停', succeeded:'已完成', failed:'失败', cancelled:'已取消', interrupted:'已中断' };
let data = null, selected = '', page = 'home', refreshing = false, again = false, usageFilter = {}, usageVersion = 0;
let definitionId = null, pendingNew = false, currentUsage = null, usagePending = false, usageError = '', homeUsage = null, homeUsageVersion = 0, createUncertain = false;
const notice = value => {
  const node = $('#toast'); node.textContent = value; node.hidden = false;
  clearTimeout(notice.timer); notice.timer = setTimeout(() => { node.hidden = true; }, 4500);
};
const showError = value => { $('#app-error').textContent = value; $('#app-error').hidden = !value; };
const model = createModelSettings({ $, escape, toast: notice, refresh: () => refresh(), changed: () => render() });
const confirmExecution = (() => {
  let awaiting = null, sessionAccepted = false;
  const dialog = $('#local-execution-dialog');
  $('#accept-local-execution').addEventListener('click', () => dialog.close('accepted'));
  $('#decline-local-execution').addEventListener('click', () => dialog.close('declined'));
  return () => {
    if (sessionAccepted) return Promise.resolve(true);
    try { if (localStorage.getItem('goallead-local-execution-v1') === 'accepted') return Promise.resolve(true); } catch {}
    if (awaiting) return awaiting;
    const focus = document.activeElement;
    awaiting = new Promise(resolve => {
      dialog.returnValue = '';
      dialog.addEventListener('close', function onClose() {
        dialog.removeEventListener('close', onClose);
        const accepted = dialog.returnValue === 'accepted';
        if (accepted) {
          sessionAccepted = true;
          try { localStorage.setItem('goallead-local-execution-v1', 'accepted'); } catch {}
        }
        awaiting = null; resolve(accepted);
        if (focus?.isConnected) focus.focus({ preventScroll: true });
      });
      dialog.showModal();
    });
    return awaiting;
  };
})();
const detail = createTaskDetail({ $, escape, format, time, snapshot: () => data, refresh: () => refresh(), confirmExecution,
  preferences: () => model.preferences(), toast: notice });
const filtered = () => (data?.tasks ?? []).filter(task => !selected || task.projectId === selected);
const projectName = id => data?.projects.find(project => project.id === id)?.name ?? '已删除项目';
const agentName = id => data?.agents.find(agent => agent.id === id)?.name ?? 'Agent';
function writeIfChanged(node, html) {
  if (node.innerHTML !== html) node.innerHTML = html;
}
function taskCard(task, type = '') {
  const pending = task.pending?.[0];
  const summary = pending?.request?.prompt ?? pending?.plan?.summary ?? task.error ?? task.action ?? '尚未执行';
  return `<button type="button" class="work-row ${type}" data-task-id="${escape(task.id)}"><span class="work-main"><strong>${escape(task.title)}</strong><small>${escape(projectName(task.projectId))} · ${escape(pending?.agentName ?? task.participants[0]?.name ?? '通用 Agent')}</small><span class="work-description">${escape(summary)}</span></span><span class="status-tag ${escape(task.status)}">${escape(statusName[task.status] ?? task.status)}</span></button>`;
}
function empty(text) { return `<p class="empty-note">${escape(text)}</p>`; }
function renderHome() {
  const tasks = filtered(), pending = tasks.filter(task => task.pending.length), running = tasks.filter(task => task.status === 'running');
  $('#home-summary').textContent = `${pending.length} 项需要你处理 · ${running.length} 项运行中`;
  $('#pending-count').textContent = String(pending.length);
  writeIfChanged($('#home-pending'), pending.map(task => taskCard(task, 'attention')).join('') || empty('暂无需要处理的事项'));
  writeIfChanged($('#home-running'), running.map(task => taskCard(task)).join('') || empty('目前没有执行中的任务'));
  const results = tasks.filter(task => task.latestRun?.status === 'succeeded').sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);
  writeIfChanged($('#home-results'), results.map(task => taskCard(task)).join('') || empty('暂无已完成的任务'));
  writeIfChanged($('#home-agents'), (data?.agents ?? []).filter(agent => !agent.archived).map(agent => {
    const count = tasks.filter(task => task.participants.some(p => p.definitionId === agent.id)).length;
    return `<button class="agent-row" type="button" data-page="agents"><strong>${escape(agent.name)}</strong><small>${escape(agent.role === 'general' ? '通用执行' : agent.role === 'manager' ? '按需协调' : '领域 Agent')} · ${count} 个相关任务</small></button>`;
  }).join('') || empty('尚无可用 Agent'));
  const totals = homeUsage?.totals;
  $('#home-usage').textContent = totals ? `${short(totals.totalTokens)} tokens · ${homeUsage.entries} 条记录` : '尚未采集';
}
function renderTasks() {
  const tasks = filtered().slice().sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  writeIfChanged($('#task-grid'), tasks.map(task => taskCard(task)).join('') || empty('没有任务。选择“新建任务”开始。'));
}
function renderAgents() {
  writeIfChanged($('#definition-list'), (data?.agents ?? []).map(agent =>
    `<article class="definition-card"><div><strong>${escape(agent.name)}</strong><span class="status-tag">${escape(agent.role)}${agent.archived ? ' · 已停用' : ''}</span><p class="muted small">${escape(agent.instructions || '无附加职责')}</p><small>${escape(agent.toolIds.join(' / ') || '无扩展工具')} · ${escape(agent.skillIds.join(' / ') || '无 skills')}</small></div><div class="definition-actions"><button class="button" data-definition-edit="${escape(agent.id)}">配置</button>${agent.builtin ? '' : `<button class="button" data-definition-archive="${escape(agent.id)}">${agent.archived ? '启用' : '停用'}</button>`}</div></article>`
  ).join('') || empty('暂无 Agent 配置'));
}
function renderUsage() {
  if (usageError) { $('#usage-content').textContent = '当前用量查询失败，请重试。'; return; }
  const usage = currentUsage;
  if (!usage) { $('#usage-content').textContent = '正在读取用量…'; return; }
  const totals = usage.totals;
  writeIfChanged($('#usage-content'), `<div class="usage-metrics">${[['总量',totals.totalTokens],['输入',totals.input],['输出',totals.output],['缓存读取',totals.cacheRead],['缓存写入',totals.cacheWrite]].map(([label,count]) => `<div class="metric"><small>${label}</small><strong>${short(count)}</strong></div>`).join('')}</div><p class="muted small">共 ${usage.entries} 条 SDK 记录；缺失数据不估算，费用不等同供应商账单。</p><section class="usage-detail"><h2>按任务</h2>${usage.byTask.map(item => `<div class="usage-row"><span>${item.available ? `<button data-task-id="${escape(item.taskId)}" class="text-button">${escape(item.title)}</button>` : `<span>${escape(item.title)}（已删除）</span>`}</span><strong>${short(item.totals.totalTokens)}</strong></div>`).join('') || empty('所选范围无用量记录')}</section><section class="usage-detail"><h2>按日期</h2>${usage.byDay.map(item => `<div class="usage-row"><span>${escape(item.date)}</span><strong>${short(item.totals.totalTokens)}</strong></div>`).join('') || empty('暂无记录')}</section><section class="usage-detail"><h2>按 Agent</h2>${usage.byAgent.map(item => `<div class="usage-row"><span>${escape(item.name)}</span><strong>${short(item.totals.totalTokens)}</strong></div>`).join('') || empty('暂无记录')}</section><section class="usage-detail"><h2>按模型</h2>${usage.byModel.map(item => `<div class="usage-row"><span>${escape(item.provider)}/${escape(item.model)}</span><strong>${short(item.totals.totalTokens)}</strong></div>`).join('') || empty('暂无记录')}</section>`);
}
function render() {
  if (!data) return;
  const projectOptions = '<option value="">全部项目</option>' + data.projects.map(project => `<option value="${escape(project.id)}">${escape(project.name)}</option>`).join('');
  if ($('#project-filter').dataset.signature !== projectOptions) { $('#project-filter').dataset.signature = projectOptions; $('#project-filter').innerHTML = projectOptions; }
  $('#project-filter').value = selected;
  $('#project-delete').hidden = !selected;
  if ($('#new-project').dataset.signature !== projectOptions) { $('#new-project').dataset.signature = projectOptions; $('#new-project').innerHTML = '<option value="">请选择项目</option>' + data.projects.map(p => `<option value="${escape(p.id)}">${escape(p.name)}</option>`).join(''); }
  if (!$('#new-task-dialog').open) $('#new-project').value = selected || data.projects[0]?.id || '';
  const list = '<option value="">全部任务</option>' + filtered().map(task => `<option value="${escape(task.id)}">${escape(task.title)}</option>`).join('');
  const byAgent = '<option value="">全部 Agent</option>' + data.agents.map(agent => `<option value="${escape(agent.id)}">${escape(agent.name)}</option>`).join('');
  if ($('#usage-task').dataset.signature !== list) { $('#usage-task').dataset.signature = list; $('#usage-task').innerHTML = list; }
  if ($('#usage-agent').dataset.signature !== byAgent) { $('#usage-agent').dataset.signature = byAgent; $('#usage-agent').innerHTML = byAgent; }
  $('#usage-task').value = usageFilter.taskId ?? '';
  $('#usage-agent').value = usageFilter.definitionId ?? '';
  $('#toggle-messages').disabled = !data.projects.length || pendingNew;
  renderHome(); renderTasks(); renderAgents(); if (page === 'usage') renderUsage();
  detail.render();
}
function navigate(to) {
  if (!['home','tasks','agents','usage'].includes(to)) return;
  page = to;
  for (const name of ['home','tasks','agents','usage']) $('#page-' + name).hidden = name !== to;
  for (const button of document.querySelectorAll('.rail [data-page]')) button.setAttribute('aria-current', button.dataset.page === to ? 'page' : 'false');
  $('#breadcrumb').textContent = ({ home:'首页',tasks:'任务',agents:'Agent 管理',usage:'用量' })[to];
  if (to === 'usage') void loadUsage();
  if (data) render();
}
async function loadHomeUsage() {
  const revision = ++homeUsageVersion, projectId = selected;
  try {
    const next = await window.goallead.getUsage(projectId ? { projectId } : {});
    if (revision !== homeUsageVersion || projectId !== selected) return;
    homeUsage = next;
    if (data) renderHome();
  } catch { if (revision === homeUsageVersion) { homeUsage = null; if (data) renderHome(); } }
}
async function loadUsage({ replace = false } = {}) {
  if (usagePending && !replace) return;
  const sequence = ++usageVersion;
  usagePending = true;
  if (replace) currentUsage = null;
  usageError = '';
  $('#usage-error').hidden = true;
  if (page === 'usage' && !currentUsage) renderUsage();
  try {
    const next = await window.goallead.getUsage({ ...usageFilter, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...(selected ? { projectId:selected } : {}) });
    if (sequence !== usageVersion) return;
    currentUsage = next; renderUsage(); renderHome();
  } catch (e) {
    if (sequence !== usageVersion) return;
    currentUsage = null; usageError = e.message;
    $('#usage-error').textContent = e.message; $('#usage-error').hidden = false;
    renderUsage();
  } finally { if (sequence === usageVersion) usagePending = false; }
}
async function refresh() {
  if (refreshing) { again = true; return; }
  refreshing = true;
  try {
    const next = await window.goallead.getWorkspace();
    data = next;
    if (selected && !data.projects.some(project => project.id === selected)) selected = '';
    showError(''); render(); await detail.refresh();
  } catch (e) { showError(e.message); }
  finally { refreshing = false; if (again) { again = false; void refresh(); } }
}
async function addProject() {
  try {
    const picked = await window.goallead.chooseProjectDirectory();
    if (!picked) return;
    const project = await window.goallead.addProject({ selectionId: picked.selectionId });
    await refresh(); selected = project.id; render(); void loadHomeUsage();
  } catch (e) { notice(e.message); }
}
function models() {
  return (model.state()?.catalog ?? []).filter(p => p.configured).flatMap(p => p.models.map(m => ({
    value: `${p.id}/${m.id}`, name: `${p.name} · ${m.name}`, levels: m.thinkingLevels ?? []
  })));
}
function editDefinition(id = null) {
  definitionId = id;
  const agent = data?.agents.find(a => a.id === id);
  $('#definition-name').value = agent?.name ?? '';
  $('#definition-role').value = agent?.role ?? 'specialist';
  $('#definition-role').disabled = !!agent?.builtin;
  $('#definition-instructions').value = agent?.instructions ?? '';
  const choices = models();
  const modelSelect = $('#definition-model');
  const savedModel = agent?.model ? `${agent.model.provider}/${agent.model.model}` : '';
  const missingModel = savedModel && !choices.some(entry => entry.value === savedModel)
    ? `<option value="${escape(savedModel)}">${escape(savedModel)} · 当前不可用（保留配置）</option>` : '';
  modelSelect.innerHTML = '<option value="">使用新任务默认模型</option>' + choices.map(entry => `<option value="${escape(entry.value)}">${escape(entry.name)}</option>`).join('') + missingModel;
  modelSelect.value = savedModel;
  const levelSelect = $('#definition-thinking');
  levelSelect.innerHTML = ['off','minimal','low','medium','high','xhigh','max'].map(level => `<option value="${level}">${level}</option>`).join('');
  levelSelect.value = agent?.model?.thinkingLevel ?? model.state()?.settings.agent.thinkingLevel ?? 'medium';
  for (const input of $('#definition-form').querySelectorAll('input[name="tool"]')) input.checked = agent?.toolIds.includes(input.value) ?? (input.value === 'repository');
  $('#definition-skills').innerHTML = (data?.skills ?? []).map(skill => `<label><input type="checkbox" name="skill" value="${escape(skill.id)}" ${agent?.skillIds.includes(skill.id) ? 'checked' : ''}> ${escape(skill.name)}<small>${escape(skill.description)}</small></label>`).join('');
  $('#definition-error').hidden = true; $('#definition-dialog').showModal(); $('#definition-name').focus();
}
function closeDialog(id) { const dialog = $('#' + id); if (dialog?.open) dialog.close(); }
document.addEventListener('click', event => {
  const close = event.target.closest('[data-close]'); if (close) { closeDialog(close.dataset.close); return; }
  const navigation = event.target.closest('[data-page]'); if (navigation) { navigate(navigation.dataset.page); return; }
  const task = event.target.closest('[data-task-id]'); if (task) { void detail.open(task.dataset.taskId, task); return; }
  const edit = event.target.closest('[data-definition-edit]'); if (edit) { editDefinition(edit.dataset.definitionEdit); return; }
  const archive = event.target.closest('[data-definition-archive]'); if (archive) {
    const agent = data?.agents.find(item => item.id === archive.dataset.definitionArchive);
    if (!agent) return;
    void window.goallead.archiveAgentDefinition({ id: agent.id, archived: !agent.archived }).then(refresh, e => notice(e.message));
  }
});
$('#project-filter').addEventListener('change', () => { selected = $('#project-filter').value; usageFilter = {}; currentUsage = null; usageError = ''; usageVersion++; usagePending = false; homeUsage = null; render(); void loadHomeUsage(); if (page === 'usage') void loadUsage({ replace: true }); });
$('#project-add').addEventListener('click', () => { void addProject(); });
$('#project-delete').addEventListener('click', async () => {
  if (!selected || !confirm('删除所选项目及其本地工作记录？此操作不可撤销，不会删除项目源代码。')) return;
  try { await window.goallead.deleteProject({ id: selected }); selected = ''; await refresh(); void loadHomeUsage(); }
  catch (e) { notice(e.message); }
});
$('#toggle-messages').addEventListener('click', () => {
  createUncertain = false; $('#send').disabled = false;
  $('#new-task-error').hidden = true; $('#new-task-dialog').showModal();
  $('#new-project').value = selected || data?.projects[0]?.id || ''; $('#message').focus();
});
$('#message').addEventListener('keydown', event => {
  if (shouldSendOnKeydown(event, model.preferences().sendShortcut)) { event.preventDefault(); $('#chat-form').requestSubmit(); }
});
$('#chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (pendingNew || createUncertain) return;
  const input = { projectId: $('#new-project').value, title: $('#message').value.trim() };
  if (!input.projectId || !input.title) { $('#new-task-error').textContent = '请选择项目并填写任务'; $('#new-task-error').hidden = false; return; }
  const independentModel = data?.agents.find(agent => agent.builtin && agent.role === 'general')?.model;
  if (!model.ready(independentModel ?? undefined)) { $('#new-task-error').textContent = '请先连接任务实际使用的 Agent 模型'; $('#new-task-error').hidden = false; return; }
  if (!await confirmExecution()) return;
  pendingNew = true; $('#send').disabled = true;
  let created = null;
  try {
    created = await window.goallead.createTask(input);
    // Never repeat creation after an ambiguous send result; preserve the created task for inspection.
    await window.goallead.sendTaskMessage({ taskId: created.id, text: input.title });
    $('#message').value = ''; $('#new-task-dialog').close(); await refresh(); await detail.open(created.id);
  } catch (e) {
    createUncertain = true;
    if (created) {
      $('#new-task-dialog').close(); await refresh(); await detail.open(created.id);
      notice(`任务已创建，但首次发送状态未确认：${e.message}。先检查该任务记录，再决定是否补发。`);
    } else {
      $('#new-task-error').textContent = `无法确认任务是否创建：${e.message}。请关闭并检查任务列表，再决定是否重新创建。`;
      $('#new-task-error').hidden = false;
      await refresh();
    }
  } finally { pendingNew = false; $('#send').disabled = createUncertain; render(); }
});
$('#new-definition').addEventListener('click', () => editDefinition());
$('#definition-form').addEventListener('submit', async event => {
  event.preventDefault();
  const modelValue = $('#definition-model').value;
  const selectedModel = models().find(m => m.value === modelValue);
  const savedModel = data?.agents.find(agent => agent.id === definitionId)?.model;
  const [provider, ...modelParts] = modelValue.split('/');
  const input = {
    ...(definitionId ? { id: definitionId } : {}),
    name: $('#definition-name').value.trim(), role: $('#definition-role').value,
    instructions: $('#definition-instructions').value,
    model: selectedModel ? { provider, model: modelParts.join('/'), thinkingLevel: $('#definition-thinking').value }
      : savedModel && modelValue === `${savedModel.provider}/${savedModel.model}` ? savedModel : null,
    toolIds: [...$('#definition-form').querySelectorAll('input[name="tool"]:checked')].map(n => n.value),
    skillIds: [...$('#definition-skills').querySelectorAll('input[name="skill"]:checked')].map(n => n.value),
  };
  $('#definition-save').disabled = true;
  try { await window.goallead.saveAgentDefinition(input); $('#definition-dialog').close(); await refresh(); }
  catch (e) { $('#definition-error').textContent = e.message; $('#definition-error').hidden = false; }
  finally { $('#definition-save').disabled = false; }
});
$('#usage-filter').addEventListener('submit', event => {
  event.preventDefault();
  const from = $('#usage-from').value, to = $('#usage-to').value;
  const nextDay = to ? new Date(to + 'T00:00:00') : null;
  if (nextDay) nextDay.setDate(nextDay.getDate() + 1);
  usageFilter = {
    ...($('#usage-task').value ? { taskId: $('#usage-task').value } : {}),
    ...($('#usage-agent').value ? { definitionId: $('#usage-agent').value } : {}),
    ...($('#usage-provider').value.trim() ? { provider: $('#usage-provider').value.trim() } : {}),
    ...($('#usage-model').value.trim() ? { model: $('#usage-model').value.trim() } : {}),
    ...(from ? { from: new Date(from + 'T00:00:00').toISOString() } : {}),
    ...(nextDay ? { to: nextDay.toISOString() } : {}),
  };
  void loadUsage({ replace: true });
});
for (const element of document.querySelectorAll('[data-icon]')) {
  const holder = document.createElement('template');
  holder.innerHTML = icon(element.dataset.icon);
  const svg = holder.content.firstElementChild;
  if (svg) { svg.classList.add(...element.classList); element.replaceWith(svg); }
}
// One tooltip surface for provider help and icon actions, preserving accessible focus semantics.
const tooltip = $('#action-tooltip');
let tooltipTimer;
function clearTooltip() { clearTimeout(tooltipTimer); if (tooltip.matches(':popover-open')) tooltip.hidePopover(); }
function showTooltip(event) {
  const control = event.target.closest?.('[title],[aria-label]');
  clearTooltip();
  if (!control || !control.closest('.settings-body,.rail,.topbar') || control.dataset.noHint === 'true') return;
  const message = control.getAttribute('aria-label') || control.getAttribute('title');
  if (!message) return;
  const show = () => {
    if (!control.isConnected) return;
    tooltip.textContent = message;
    tooltip.showPopover();
    const bounds = control.getBoundingClientRect(), size = tooltip.getBoundingClientRect();
    tooltip.style.left = Math.max(8, Math.min(bounds.left, innerWidth - size.width - 8)) + 'px';
    tooltip.style.top = Math.max(8, bounds.bottom + size.height + 12 < innerHeight ? bounds.bottom + 6 : bounds.top - size.height - 6) + 'px';
  };
  if (event.type === 'focusin') show();
  else tooltipTimer = setTimeout(show, 150);
}
document.addEventListener('focusin', showTooltip);
document.addEventListener('pointerover', showTooltip);
document.addEventListener('focusout', clearTooltip);
document.addEventListener('pointerout', event => {
  const control = event.target.closest?.('[title],[aria-label]');
  if (!control || !(event.relatedTarget instanceof Node && control.contains(event.relatedTarget))) clearTooltip();
});
document.addEventListener('pointerdown', clearTooltip, true);
document.addEventListener('scroll', clearTooltip, true);

navigate('home');
await Promise.allSettled([model.refresh(), refresh(), loadHomeUsage()]);
setInterval(() => { if (!document.hidden) { void refresh(); void loadHomeUsage(); if (page === 'usage') void loadUsage(); } }, 1500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { void refresh(); void model.refresh(); } });
window.addEventListener('focus', () => { void refresh(); void model.refresh(); });
