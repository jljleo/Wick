import { icon } from '/icons.js';
import { nextChoiceIndex, shouldSendOnKeydown } from '/settings.js';
import { createModelSettings } from '/model-settings.js';
import { createTaskDetail } from '/task-detail.js';

const $ = selector => document.querySelector(selector);
const escape = value => String(value ?? '').replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch]);
const format = value => escape(value);
const time = at => at ? new Date(at).toLocaleString('zh-CN', { month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit' }) : '';
const short = number => new Intl.NumberFormat('zh-CN', { notation: 'compact', maximumFractionDigits: 1 }).format(number ?? 0);
const statusName = { idle:'尚未开始', running:'运行中', waiting:'等待你', paused:'已暂停', succeeded:'已完成', failed:'失败', cancelled:'已取消', interrupted:'已中断' };
let data = null, selected = '', page = 'home', refreshing = null, again = false, workspaceVersion = 0, usageFilter = {}, usageVersion = 0;
let definitionId = null, pendingNew = false, currentUsage = null, usagePending = false, usageError = '', createUncertain = false;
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
function writeTaskCards(node, html) {
  if (node.dataset.signature === html) return;
  const focused = document.activeElement;
  const taskId = node.contains(focused) ? focused.dataset.taskId : undefined;
  node.dataset.signature = html;
  node.innerHTML = html;
  if (taskId) queueMicrotask(() => {
    if (document.activeElement !== document.body) return;
    const replacement = [...document.querySelectorAll(`[data-task-id="${CSS.escape(taskId)}"]`)]
      .find(card => card.getClientRects().length);
    (replacement ?? $('#main')).focus({ preventScroll: true });
  });
}
const sessionStatusName = { exited:'已退出', starting:'启动中', idle:'空闲', running:'运行中', stopping:'停止中', failed:'失败', interrupted:'已中断' };
function alertCard(task) {
  const failed = task.status === 'failed' || task.status === 'interrupted';
  const pending = task.pending[0];
  const summary = pending?.request?.prompt ?? pending?.plan?.summary ?? task.error ?? task.action;
  const action = failed ? '查看异常' : pending?.plan ? '确认方案'
    : pending?.request?.kind === 'confirmation' ? '确认请求' : '回答问题';
  return `<button type="button" class="alert-card ${failed ? 'error' : ''}" data-task-id="${escape(task.id)}">
    <span class="status-tag ${escape(task.status)}">${escape(failed ? '执行异常' : '待处理')}</span>
    <span class="alert-copy"><strong>${escape(task.title)}</strong><span>${escape(projectName(task.projectId))} · ${escape(summary)}</span></span>
    <span class="alert-action">${action} ${icon('arrowRight')}</span>
  </button>`;
}
function monitorCard(task) {
  const activeMembers = task.participants.filter(member => ['starting', 'running', 'stopping'].includes(member.status));
  const single = activeMembers.length === 1;
  const sessions = activeMembers.map(member => `<span class="session-line"><span class="session-state ${escape(member.status)}"></span><span><strong>${escape(member.name)}</strong>${single && member.action === task.action ? '' : `<small>${escape(member.action)}</small>`}</span>${single && member.status === task.status ? '' : `<span>${escape(sessionStatusName[member.status] ?? member.status)}</span>`}</span>`).join('');
  return `<button type="button" class="monitor-card" data-task-id="${escape(task.id)}">
    <span class="monitor-top"><span class="status-tag ${escape(task.status)}">${escape(statusName[task.status] ?? task.status)}</span><span class="work-meta">${escape(projectName(task.projectId))}</span></span>
    <strong class="monitor-title">${escape(task.title)}</strong>
    <span class="monitor-action">${escape(task.action)}</span>
    <span class="session-list">${sessions}</span>
    <span class="monitor-footer"><span>最近更新 ${time(task.updatedAt)}</span><span>查看任务 ${icon('arrowRight')}</span></span>
  </button>`;
}
function taskCard(task, history = false) {
  const pending = task.pending?.[0];
  const summary = pending?.request?.prompt ?? pending?.plan?.summary ?? task.error ?? task.action ?? '尚未执行';
  const agent = pending?.agentName ?? task.participants[0]?.name ?? '通用 Agent';
  const action = pending ? '处理' : task.status === 'running' ? '查看进度' : history ? '查看记录' : '查看';
  return `<button type="button" class="work-row" data-task-id="${escape(task.id)}">
    <span class="work-main">
      <span class="work-meta"><span>${escape(projectName(task.projectId))}</span><span aria-hidden="true">·</span><span>${escape(agent)}</span></span>
      <strong>${escape(task.title)}</strong>
      <span class="work-description">${escape(summary)}</span>
    </span>
    <span class="work-trailing">
      <span class="status-tag ${escape(task.status)}">${escape(statusName[task.status] ?? task.status)}</span>
      <span class="work-open">${action} ${icon('arrowRight')}</span>
    </span>
  </button>`;
}
function empty(text) { return `<p class="empty-note">${escape(text)}</p>`; }
function renderHome() {
  const tasks = filtered();
  const alerts = tasks.filter(task => task.pending.length || ['failed', 'interrupted'].includes(task.status))
    .sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  const running = tasks.filter(task => task.status === 'running').sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  const awaiting = alerts.filter(task => task.pending.length).length;
  $('#home-summary').textContent = `${awaiting} 项待处理 · ${alerts.length - awaiting} 项异常 · ${running.length} 项运行中`;
  writeTaskCards($('#home-alerts'), alerts.map(alertCard).join(''));
  writeTaskCards($('#home-running'), running.map(monitorCard).join('') || empty(alerts.length ? '没有其他正在执行的任务' : '当前没有活跃任务。新建任务后，这里会显示真实执行状态。'));
}
function renderTasks() {
  const tasks = filtered().slice().sort((a,b) => b.updatedAt.localeCompare(a.updatedAt));
  const active = tasks.filter(task => !['succeeded', 'cancelled'].includes(task.status));
  const history = tasks.filter(task => ['succeeded', 'cancelled'].includes(task.status));
  $('#active-task-count').textContent = `${active.length} 项`;
  $('#history-task-count').textContent = `${history.length} 项`;
  writeTaskCards($('#task-active'), active.map(task => taskCard(task)).join('') || empty('当前没有活跃任务'));
  writeTaskCards($('#task-history'), history.map(task => taskCard(task, true)).join('') || empty('暂无历史成果或记录'));
}
function renderAgents() {
  const roleLabels = { general: '通用 Agent', manager: 'Manager', specialist: '领域 Agent' };
  const toolLabels = { repository: '仓库', browser: '浏览器', delegate: '委派' };
  writeIfChanged($('#definition-list'), (data?.agents ?? []).map(agent => {
    const tools = agent.toolIds.map(id => toolLabels[id] ?? id);
    const configuredModel = agent.model ? `${agent.model.provider} / ${agent.model.model}` : '继承新任务默认模型';
    const role = roleLabels[agent.role] ?? agent.role;
    return `<article class="definition-card ${agent.archived ? 'archived' : ''}">
      <div class="definition-main">
        <div class="definition-title"><strong>${escape(agent.name)}</strong>${agent.name === role ? '' : `<span class="role-tag">${escape(role)}</span>`}${agent.archived ? '<span class="archive-tag">已停用</span>' : ''}</div>
        <p>${escape(agent.instructions || '未设置附加职责')}</p>
        <div class="definition-meta"><span>模型 · ${escape(configuredModel)}</span><span>工具 · ${escape(tools.join('、') || '无')}</span><span>Skills · ${agent.skillIds.length}</span></div>
      </div>
      <div class="definition-actions"><button class="button" data-definition-edit="${escape(agent.id)}">配置</button>${agent.builtin ? '' : `<button class="button" data-definition-archive="${escape(agent.id)}">${agent.archived ? '启用' : '停用'}</button>`}</div>
    </article>`;
  }).join('') || empty('暂无 Agent 配置'));
}
function renderUsage() {
  if (usageError) { $('#usage-content').textContent = '当前用量查询失败，请重试。'; return; }
  const usage = currentUsage;
  if (!usage) { $('#usage-content').textContent = '正在读取用量…'; return; }
  const totals = usage.totals;
  const metricHTML = [['总量（Tokens）',totals.totalTokens],['输入',totals.input],['输出',totals.output],['缓存读取',totals.cacheRead],['缓存写入',totals.cacheWrite]]
    .map(([label,count]) => `<div class="metric"><small>${label}</small><strong>${short(count)}</strong></div>`).join('');
  const group = (title, rows, fallback) => `<section class="usage-detail"><div class="usage-detail-heading"><h2>${title}</h2><span>Tokens</span></div>${rows || empty(fallback)}</section>`;
  const taskRows = usage.byTask.map(item => `<div class="usage-row"><span>${item.available ? `<button data-task-id="${escape(item.taskId)}" class="text-button">${escape(item.title)}</button>` : `<span>${escape(item.title)}（已删除）</span>`}</span><strong>${short(item.totals.totalTokens)}</strong></div>`).join('');
  const dayRows = usage.byDay.map(item => `<div class="usage-row"><span>${escape(item.date)}</span><strong>${short(item.totals.totalTokens)}</strong></div>`).join('');
  const agentRows = usage.byAgent.map(item => `<div class="usage-row"><span>${escape(item.name)}</span><strong>${short(item.totals.totalTokens)}</strong></div>`).join('');
  const modelRows = usage.byModel.map(item => `<div class="usage-row"><span>${escape(item.provider)}/${escape(item.model)}</span><strong>${short(item.totals.totalTokens)}</strong></div>`).join('');
  writeIfChanged($('#usage-content'), `<div class="usage-metrics">${metricHTML}</div><p class="usage-note">共 ${usage.entries} 条 SDK 记录；缺失数据不估算，费用不等同供应商账单。</p><div class="usage-breakdown">${group('按任务', taskRows, '所选范围无用量记录')}${group('按日期', dayRows, '暂无记录')}${group('按 Agent', agentRows, '暂无记录')}${group('按模型', modelRows, '暂无记录')}</div>`);
}
function projectOptions() {
  return [{ id: '', name: '全部项目', path: '跨项目活跃状态与任务档案' }, ...(data?.projects ?? [])];
}
function closeProjectMenu({ restoreFocus = false } = {}) {
  $('#project-menu').hidden = true;
  $('#project-trigger').setAttribute('aria-expanded', 'false');
  $('#project-trigger').removeAttribute('aria-activedescendant');
  if (restoreFocus) $('#project-trigger').focus();
}
function syncProjectPicker() {
  const options = projectOptions(), signature = JSON.stringify(options.map(project => [project.id, project.name, project.path, project.id === selected]));
  const current = options.find(project => project.id === selected);
  $('#project-trigger-value').textContent = current?.name ?? '全部项目';
  $('#project-trigger').title = current?.path ?? '全部项目';
  if ($('#project-menu').dataset.signature === signature) return;
  $('#project-menu').dataset.signature = signature;
  $('#project-menu').innerHTML = options.map((project, index) => `<button id="project-option-${index}" type="button" role="option" tabindex="-1" data-project-option="${escape(project.id)}" title="${escape(project.name)} · ${escape(project.path)}" aria-selected="${project.id === selected}"><span class="project-option-icon">${icon('folder')}</span><span class="project-option-copy"><strong>${escape(project.name)}</strong><small>${escape(project.path)}</small></span><span class="project-option-check">${project.id === selected ? icon('check') : ''}</span></button>`).join('');
}
function openProjectMenu(last = false) {
  syncProjectPicker();
  const options = [...$('#project-menu').querySelectorAll('[role=option]')];
  $('#project-menu').hidden = false;
  $('#project-trigger').setAttribute('aria-expanded', 'true');
  const selectedIndex = Math.max(0, options.findIndex(option => option.dataset.projectOption === selected));
  const option = options[last ? options.length - 1 : selectedIndex];
  option?.focus();
  if (option) $('#project-trigger').setAttribute('aria-activedescendant', option.id);
}
function syncNewTaskAvailability() {
  $('#send').disabled = pendingNew || createUncertain || !!data?.busy;
  $('#new-task-busy').hidden = !data?.busy;
}
function render() {
  if (!data) return;
  const projectOptions = '<option value="">全部项目</option>' + data.projects.map(project => `<option value="${escape(project.id)}">${escape(project.name)}</option>`).join('');
  if ($('#project-filter').dataset.signature !== projectOptions) { $('#project-filter').dataset.signature = projectOptions; $('#project-filter').innerHTML = projectOptions; }
  $('#project-filter').value = selected;
  syncProjectPicker();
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
  syncNewTaskAvailability();
  renderHome(); renderTasks(); renderAgents(); if (page === 'usage') renderUsage();
  detail.render();
}
function navigate(to) {
  if (!['home','tasks','agents','usage'].includes(to)) return;
  closeProjectMenu();
  page = to;
  for (const name of ['home','tasks','agents','usage']) $('#page-' + name).hidden = name !== to;
  for (const button of document.querySelectorAll('.rail [data-page]')) button.setAttribute('aria-current', button.dataset.page === to ? 'page' : 'false');
  if (to === 'usage') void loadUsage();
  if (data) render();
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
  if (refreshing) { again = true; return refreshing; }
  const sequence = ++workspaceVersion;
  const token = detail.readToken();
  refreshing = (async () => { try {
    const next = await window.goallead.getWorkspace();
    if (sequence !== workspaceVersion) return;
    data = next;
    if (selected && !data.projects.some(project => project.id === selected)) selected = '';
    showError(''); render(); await detail.refresh();
  } catch (e) { if (sequence === workspaceVersion) { showError(e.message); detail.workspaceReadFailed(token); } }
  finally { if (sequence === workspaceVersion) refreshing = null; } })();
  await refreshing;
  if (again) { again = false; await refresh(); }
}
async function addProject() {
  try {
    const picked = await window.goallead.chooseProjectDirectory();
    if (!picked) return;
    const project = await window.goallead.addProject({ selectionId: picked.selectionId });
    await refresh(); selected = project.id; render();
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
$('#project-trigger').addEventListener('click', () => $('#project-menu').hidden ? openProjectMenu() : closeProjectMenu());
$('#project-trigger').addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229 || !['ArrowDown', 'ArrowUp'].includes(event.key)) return;
  event.preventDefault(); openProjectMenu(event.key === 'ArrowUp');
});
$('#project-menu').addEventListener('keydown', event => {
  if (event.isComposing || event.keyCode === 229) return;
  const options = [...$('#project-menu').querySelectorAll('[role=option]')], current = options.indexOf(document.activeElement);
  if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeProjectMenu({ restoreFocus: true }); return; }
  if (event.key === 'Tab') { closeProjectMenu({ restoreFocus: true }); return; }
  if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) {
    event.preventDefault();
    const index = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1 : nextChoiceIndex(current, event.key, options.length);
    options[index]?.focus();
    if (options[index]) $('#project-trigger').setAttribute('aria-activedescendant', options[index].id);
  }
});
$('#project-menu').addEventListener('click', event => {
  const option = event.target.closest('[data-project-option]');
  if (!option) return;
  $('#project-filter').value = option.dataset.projectOption;
  $('#project-filter').dispatchEvent(new Event('change', { bubbles: true }));
  closeProjectMenu({ restoreFocus: true });
});
document.addEventListener('pointerdown', event => { if (!event.target.closest('#project-picker')) closeProjectMenu(); });
window.addEventListener('resize', () => closeProjectMenu());
$('#project-filter').addEventListener('change', () => { selected = $('#project-filter').value; usageFilter = {}; currentUsage = null; usageError = ''; usageVersion++; usagePending = false; render(); if (page === 'usage') void loadUsage({ replace: true }); });
$('#project-add').addEventListener('click', () => { void addProject(); });
$('#project-delete').addEventListener('click', async () => {
  if (!selected || !confirm('删除所选项目及其本地工作记录？此操作不可撤销，不会删除项目源代码。')) return;
  try { await window.goallead.deleteProject({ id: selected }); selected = ''; await refresh(); }
  catch (e) { notice(e.message); }
});
$('#toggle-messages').addEventListener('click', () => {
  createUncertain = false; syncNewTaskAvailability();
  const independentModel = data?.agents.find(agent => agent.builtin && agent.role === 'general')?.model;
  model.beginTask(independentModel ?? undefined);
  $('#new-task-error').hidden = true; $('#new-task-dialog').showModal();
  $('#new-project').value = selected || data?.projects[0]?.id || ''; $('#message').focus();
});
$('#message').addEventListener('keydown', event => {
  if (shouldSendOnKeydown(event, model.preferences().sendShortcut)) { event.preventDefault(); $('#chat-form').requestSubmit(); }
});
$('#chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (pendingNew || createUncertain || data?.busy) return;
  pendingNew = true; syncNewTaskAvailability();
  const input = { projectId: $('#new-project').value, title: $('#message').value.trim() };
  if (!input.projectId || !input.title) { pendingNew = false; $('#new-task-error').textContent = '请选择项目并填写任务'; $('#new-task-error').hidden = false; render(); return; }
  if (!model.ready(model.selection())) { pendingNew = false; $('#new-task-error').textContent = '请先连接任务实际使用的 Agent 模型'; $('#new-task-error').hidden = false; render(); return; }
  if (!await confirmExecution()) { pendingNew = false; render(); return; }
  if (refreshing) await refreshing;
  if (createUncertain || data?.busy || !$('#new-task-dialog').open) { pendingNew = false; render(); return; }
  let created = null;
  try {
    created = await window.goallead.createTask({ ...input, model: model.selection() });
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
  } finally { pendingNew = false; render(); }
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
await Promise.allSettled([model.refresh(), refresh()]);
setInterval(() => { if (!document.hidden) { void refresh(); if (page === 'usage') void loadUsage(); } }, 1500);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { void refresh(); void model.refresh(); } });
window.addEventListener('focus', () => { void refresh(); void model.refresh(); });
