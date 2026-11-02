import { DEFAULT_UI_SETTINGS, initSettingsChoices, loadUiSettings, saveUiSettings, shouldSendOnKeydown, showSettingsPage } from '/settings.js';
import { renderProviderDisconnectDialog, renderProviderList, renderProviderMethods } from '/provider-list.js';
import { createAgentConversations } from '/agent-conversations.js';
import { createGroupWorkspace } from '/workspace.js';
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
let modelSavePending = false;
let providerDetailId = null;
let providerAuthObserved = false;
let providerConnecting = false;
let providerAutoOpenedAuthUrl = '';
let settingsReturnFocus = null;
let historyReturnFocus = null;
let historyTarget = null;
let historyVersion = 0;

let projects = [];
let current = null; // ProjectDetail | null
let selected = null;
let selectionVersion = 0;
let eventCursor = 0;
let agentDetail = null;
const streams = new Map();
const pendingSends = new Set();
const pendingAgentSends = new Set();
const pendingActions = new Set();
const agentChatDetails = new Map();
const agentChatErrors = new Map();
const agentChatLoadErrors = new Set();
const openAgentChats = new Set();
const agentChatLoadVersions = new Map();
const loadingAgentChats = new Set();
const forceAgentChatLatest = new Set();
let refreshing = false;
let refreshAgain = false;
let submitting = false; // 当前目标是否等待发送确认
let messagesTargetKey = null;
let forceLatestForTarget = null;
let signature = '';
const drafts = new Map();

const {
  agentConversationMessages, agentConversation, renderAgentConversation,
  setAgentConversationDraft, handleAgentConversationToggle, clearSubmittedAgentDraft,
  loadAgentConversation, openAgentConversation, submitAgentConversation,
} = createAgentConversations({
  $, escape, format, time, draftKey, agentConversationKey,
  agentSendPending, agentBusy, agentCanSend, syncAgentChatDock, setMessagesOpen, refresh, render,
  confirmExecution: () => groupWorkspace?.confirmExecution() ?? Promise.resolve(true),
  drafts, streams, pendingSends, pendingAgentSends,
  agentChatDetails, agentChatErrors, agentChatLoadErrors, agentChatLoadVersions, loadingAgentChats, forceAgentChatLatest, openAgentChats,
  current: () => current, selected: () => selected, messagesOpen: () => messagesOpen,
});

let uiSettings = loadUiSettings(localStorage);
if (uiSettings.restoreLastProject) {
  const saved = localStorage.getItem('goallead-project');
  if (saved && /^[0-9a-f-]{36}$/i.test(saved)) selected = saved;
}

const groupWorkspace = createGroupWorkspace({ $, escape, format, time, current: () => current, selected: () => selected, refresh,
  openCard: id => {
    const card = [...$('#agent-grid').children].find(item => item.dataset.agentId === id);
    card?.scrollIntoView({ block: 'nearest' });
    card?.querySelector('.agent-name')?.focus({ preventScroll: true });
  },
});

function toast(text) { $('#toast').textContent = text; $('#toast').hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { $('#toast').hidden = true; }, 6500); }
function time(at) { return new Date(at).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }); }
function draftKey(project = selected, agent = null) { return `${project ?? ''}/${agent ?? 'new'}`; }
function agentConversationKey(project, agent) { return `${draftKey(project, agent)}/conversation`; }
function projectHasOpenAgentChat(project = selected) { return !!project && [...openAgentChats].some(key => key.startsWith(`${project}/`)); }
function syncAgentChatDock() { document.body.classList.toggle('agent-chat-open', projectHasOpenAgentChat()); }
function agentSendPending(project, agent) { const key = draftKey(project, agent); return pendingSends.has(key) || pendingAgentSends.has(key); }
function activeModel() { return modelState?.settings.agent; }
function forgetProjectDrafts(id) {
  const prefix = `${id}/`;
  for (const key of drafts.keys()) if (key.startsWith(prefix)) drafts.delete(key);
  for (const map of [agentChatDetails, agentChatErrors, agentChatLoadVersions]) for (const key of map.keys()) if (key.startsWith(prefix)) map.delete(key);
  for (const set of [agentChatLoadErrors, openAgentChats, loadingAgentChats, forceAgentChatLatest, pendingAgentSends]) for (const key of set) if (key.startsWith(prefix)) set.delete(key);
}
function modelReady() {
  if (!modelState) return false;
  const selection = activeModel();
  const provider = modelState.catalog.find(p => p.id === selection.provider);
  return !!provider?.configured && provider.models.some(m => m.id === selection.model);
}
/* ---------- 项目切换与下拉 ---------- */
function renderSwitcher() {
  $('#project-switcher-name').textContent = current?.name ?? '选择项目';
  $('#project-switcher').title = current?.path ?? '';
}
function renderProjectMenu() {
  const menu = $('#project-menu');
  menu.innerHTML = projects.map(p =>
    `<button type="button" role="menuitemradio" aria-checked="${p.id === selected}" data-project-select="${p.id}" title="${escape(p.name)}\n${escape(p.path)}"><span class="project-menu-name">${escape(p.name)}</span>${p.busy ? ' <small>处理中</small>' : ''}<small>${escape(p.path)}</small></button>`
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
      const choice = await window.goallead.chooseProjectDirectory();
      if (!choice) return;
      const added = await window.goallead.addProject({ selectionId: choice.selectionId });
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
      await window.goallead.deleteProject({ id: deletedId });
      if (selected === deletedId) selectProject(projects.find(p => p.id !== deletedId)?.id ?? null);
      forgetProjectDrafts(deletedId);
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
  try { selected ? localStorage.setItem('goallead-project', selected) : localStorage.removeItem('goallead-project'); } catch { /* 导航提示是尽力而为 */ }
}
function selectProject(id) {
  if (id === selected) return;
  queueDraft();
  selected = id;
  selectionVersion++;
  current = null; agentDetail = null; eventCursor = 0; streams.clear(); signature = '';
  historyTarget = null;
  if ($('#message-history').open) $('#message-history').close();
  rememberSelected();
  restoreDraft();
  render();
}

/* ---------- 底部消息入口：圆形按钮原位变成消息框 ---------- */
let messagesOpen = false;
function setMessagesOpen(open) {
  if (groupWorkspace?.isChat()) open = true;
  messagesOpen = open;
  $('#message-dock').classList.toggle('open', open);
  $('#chat-form').inert = !open;
  $('#chat-form').setAttribute('aria-hidden', String(!open));
  $('#toggle-messages').setAttribute('aria-label', open ? '收起消息框' : '创建目标');
  $('#toggle-messages').setAttribute('aria-expanded', String(open));
  if (open) requestAnimationFrame(() => {
    if (messagesOpen) ($('#message').disabled ? $('#model-trigger') : $('#message')).focus();
  });
  else {
    $('#model-popover').hidden = true;
    $('#model-trigger').setAttribute('aria-expanded', 'false');
    $('#thinking-popover').hidden = true;
    $('#thinking-trigger').setAttribute('aria-expanded', 'false');
    $('#toggle-messages').focus();
  }
}
$('#toggle-messages').addEventListener('click', () => setMessagesOpen(!messagesOpen));
document.addEventListener('pointerdown', event => {
  if (!messagesOpen || event.target.closest('#message-dock, #model-popover, #thinking-popover, dialog[open]')) return;
  setMessagesOpen(false);
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !messagesOpen || document.querySelector('dialog[open]')) return;
  event.preventDefault();
  if (!$('#model-popover').hidden) {
    $('#model-popover').hidden = true;
    $('#model-trigger').setAttribute('aria-expanded', 'false');
    $('#model-trigger').focus();
  } else if (!$('#thinking-popover').hidden) {
    $('#thinking-popover').hidden = true;
    $('#thinking-trigger').setAttribute('aria-expanded', 'false');
    $('#thinking-trigger').focus();
  } else setMessagesOpen(false);
});
function openMessageHistory(projectId, agentId, returnFocus) {
  const history = $('#message-history');
  historyReturnFocus = { element: returnFocus, projectId, agentId };
  historyTarget = { projectId, agentId };
  historyVersion++;
  agentDetail = null;
  history.showModal();
  forceLatestForTarget = draftKey(projectId, agentId);
  renderMessages();
}
$('#close-message-history').addEventListener('click', () => $('#message-history').close());
$('#message-history').addEventListener('close', () => {
  const origin = historyReturnFocus;
  historyReturnFocus = null;
  const trigger = origin?.agentId
    ? [...$('#agent-grid').children].find(card => card.dataset.projectId === origin.projectId && card.dataset.agentId === origin.agentId)?.querySelector('[data-agent-action="history"]')
    : origin?.element;
  const target = [trigger, $('#toggle-messages'), $('#open-settings')]
    .find(element => element?.isConnected && !element.disabled && element.getClientRects().length);
  target?.focus();
});

/* ---------- 卡片消息记录 ---------- */
function renderMessages() {
  const container = $('#agent-messages');
  const nearBottom = container.scrollHeight - container.scrollTop - container.clientHeight < 100;
  const agent = historyTarget && current?.id === historyTarget.projectId
    ? current.agents.find(item => item.id === historyTarget.agentId) : null;
  const selectedTargetKey = historyTarget ? draftKey(historyTarget.projectId, historyTarget.agentId) : null;
  if (messagesTargetKey !== selectedTargetKey) {
    messagesTargetKey = selectedTargetKey;
    forceLatestForTarget = selectedTargetKey;
  }
  const messages = agent && agentDetail?.agent.id === agent.id ? agentDetail.messages : [];
  $('#message-history-title').textContent = agent ? `${agent.title} · 消息记录` : '消息记录';
  const stream = streams.get(historyTarget?.agentId);
  const streamingText = stream && stream.runId === agent?.lastRunId ? stream.text : '';
  const items = messages.map(message =>
    `<article class="message ${message.role}"><div class="text-block">${format(message.text)}</div><div class="message-meta"><time>${time(message.at)}</time></div></article>`
  );
  if (agentBusy(agent)) {
    items.push(streamingText
      ? `<article class="message assistant streaming"><div class="text-block">${format(streamingText)}</div></article>`
      : '<article class="message assistant typing"><div class="text-block">等待任务回复</div></article>');
  }
  const html = items.join('') || '<div class="agent-message-empty">暂无对话</div>';
  if (container.innerHTML !== html) container.innerHTML = html;
  if (nearBottom || forceLatestForTarget === selectedTargetKey) {
    container.scrollTop = container.scrollHeight;
    if (forceLatestForTarget === selectedTargetKey && agentDetail?.agent.id === agent?.id) forceLatestForTarget = null;
  }
}

/* ---------- 目标卡片：状态来自后台执行身份 ---------- */
const statusLabels = { exited: '已退出', starting: '启动中', idle: '空闲', running: '运行中', stopping: '停止中', failed: '失败', interrupted: '已中断' };
const exitLabels = { manual: '手动退出', idle: '空闲自动退出', shutdown: '应用关闭', crash: '进程异常退出' };
function agentCard(agent) {
  const active = !!agent.pid || ['starting', 'running', 'idle', 'stopping'].includes(agent.status);
  const changing = pendingActions.has(agent.id) || ['starting', 'stopping'].includes(agent.status);
  const model = agent.model;
  return `<header class="agent-card-header"><button type="button" class="agent-name" data-agent-action="message" title="${escape(agent.title)}">${escape(agent.title)}</button><span class="agent-status" data-state="${escape(agent.status)}">${statusLabels[agent.status] ?? escape(agent.status)}</span></header>
    <p class="agent-action">${escape(agent.action || '尚未启动')}</p>
    ${agent.error ? `<p class="agent-error" role="status">${escape(agent.error)}</p>` : ''}
    <footer class="agent-card-footer"><button type="button" class="text-button" data-agent-action="history">消息记录</button>${agent.status === 'running' ? '<button type="button" class="text-button" data-agent-action="cancel">停止本次请求</button>' : ''}<button type="button" class="text-button danger-text" data-agent-action="delete" ${active || changing ? 'disabled title="请先停止请求并退出 Agent 进程"' : ''}>删除任务</button></footer>
    <details class="agent-execution"><summary>执行详情</summary><div class="agent-execution-content"><div class="agent-model" title="${escape(model.provider)} / ${escape(model.model)}">模型：${escape(model.model)} <span>· ${escape(thinkingLabels[model.thinkingLevel] ?? model.thinkingLevel)}</span></div>${agent.pid || agent.exitReason ? `<div class="agent-process">${agent.pid ? `<span>PID ${agent.pid}</span>` : `<span>${exitLabels[agent.exitReason]}</span>`}</div>` : ''}<button type="button" class="text-button" data-agent-action="${active ? 'exit' : 'start'}" ${changing ? 'disabled' : ''}>${active ? '退出进程' : '启动进程'}</button></div></details>
    ${agentConversation(agent)}`;
}
function agentBusy(agent) { return agent?.status === 'running' || agent?.status === 'stopping'; }
function agentCanSend(agent) {
  const selection = agent?.model;
  const provider = modelState?.catalog.find(item => item.id === selection?.provider);
  return !!provider?.configured && provider.models.some(item => item.id === selection.model) && modelState?.auth.state !== 'running';
}
function renderAgents() {
  const empty = $('#agent-empty'), grid = $('#agent-grid');
  const tasks = new Map((current?.tasks ?? []).map(task => [task.id, task]));
  const agents = [...(current?.agents ?? [])].sort((a, b) => Number(!!(tasks.get(b.id)?.pendingRequest || tasks.get(b.id)?.pendingPlan)) - Number(!!(tasks.get(a.id)?.pendingRequest || tasks.get(a.id)?.pendingPlan)));
  if (grid.dataset.projectId !== (current?.id ?? '')) { grid.innerHTML = ''; grid.dataset.projectId = current?.id ?? ''; }
  empty.hidden = !!agents.length;
  grid.hidden = !agents.length;
  if (!agents.length) {
    const html = current ? '<div><strong>你想完成什么？</strong><span>从下方输入一个目标开始。</span></div>' : '<div><strong>尚未选择项目</strong><span>从上方选择或添加本机项目。</span></div>';
    if (empty.innerHTML !== html) empty.innerHTML = html;
  }
  const known = new Map([...grid.children].map(card => [card.dataset.agentId, card]));
  for (const [index, agent] of agents.entries()) {
    let card = known.get(agent.id);
    if (!card) { card = document.createElement('article'); card.className = 'agent-card'; card.dataset.agentId = agent.id; grid.append(card); }
    if (groupWorkspace && grid.children[index] !== card) grid.moveBefore(card, grid.children[index] ?? null);
    known.delete(agent.id);
    card.dataset.projectId = current.id;
    card.classList.toggle('selected', openAgentChats.has(agentConversationKey(current.id, agent.id)));
    const cardSignature = JSON.stringify([agent, pendingActions.has(agent.id)]);
    if (card.dataset.signature === cardSignature) { renderAgentConversation(card, agent); continue; }
    const oldConversation = card.querySelector('[data-agent-chat]');
    const oldInput = oldConversation?.querySelector('[data-agent-chat-input]');
    const focusedConversationControl = oldConversation?.contains(document.activeElement)
      ? document.activeElement.matches('[data-agent-chat-input]') ? 'input'
        : document.activeElement.matches('summary') ? 'summary'
          : document.activeElement.matches('button[type="submit"]') ? 'submit' : null
      : null;
    const focusedInput = focusedConversationControl === 'input' ? document.activeElement : null;
    const oldMessages = oldConversation?.querySelector('.agent-chat-messages');
    const chatSnapshot = oldConversation ? {
      scrollTop: oldMessages?.scrollTop ?? 0,
      nearBottom: oldMessages ? oldMessages.scrollHeight - oldMessages.scrollTop - oldMessages.clientHeight < 100 : true,
      focus: focusedConversationControl,
      selection: focusedInput ? [focusedInput.selectionStart, focusedInput.selectionEnd, focusedInput.selectionDirection] : null,
    } : null;
    if (oldInput && drafts.get(agentConversationKey(current.id, agent.id))?.text !== oldInput.value) setAgentConversationDraft(current.id, agent.id, oldInput.value);
    const focusedAction = card.contains(document.activeElement) ? document.activeElement.dataset.agentAction : null;
    const executionFocused = card.querySelector('.agent-execution > summary') === document.activeElement;
    const executionOpen = card.querySelector('.agent-execution')?.open ?? false;
    card.innerHTML = agentCard(agent); card.dataset.signature = cardSignature;
    if (executionOpen) card.querySelector('.agent-execution').open = true;
    if (focusedAction) (card.querySelector(`[data-agent-action="${focusedAction}"]:not(:disabled)`) ?? card.querySelector('.agent-name'))?.focus({ preventScroll: true });
    else if (executionFocused) card.querySelector('.agent-execution > summary')?.focus({ preventScroll: true });
    renderAgentConversation(card, agent, chatSnapshot);
    if (chatSnapshot?.focus) {
      const selector = chatSnapshot.focus === 'input' ? '[data-agent-chat-input]' : chatSnapshot.focus === 'summary' ? '[data-agent-chat] > summary' : 'button[type="submit"]';
      const restoredFocus = card.querySelector(selector);
      restoredFocus?.focus({ preventScroll: true });
      if (chatSnapshot.selection && restoredFocus === card.querySelector('[data-agent-chat-input]')) {
        restoredFocus.setSelectionRange(...chatSnapshot.selection);
      }
    }
  }
  for (const card of known.values()) card.remove();
  syncAgentChatDock();
}
$('#agent-grid').addEventListener('toggle', event => {
  const conversation = event.target.closest('[data-agent-chat]');
  if (!conversation) return;
  const card = conversation.closest('[data-agent-id]');
  if (!card) return;
  handleAgentConversationToggle(agentConversationKey(card.dataset.projectId, card.dataset.agentId), conversation.open, card.dataset.projectId, card.dataset.agentId);
}, true);
$('#agent-grid').addEventListener('input', event => {
  const input = event.target.closest('[data-agent-chat-input]');
  const card = input?.closest('[data-agent-id]');
  if (!input || !card) return;
  setAgentConversationDraft(card.dataset.projectId, card.dataset.agentId, input.value);
  const agent = current?.agents.find(item => item.id === card.dataset.agentId);
  if (agent) renderAgentConversation(card, agent);
});
$('#agent-grid').addEventListener('keydown', event => {
  const input = event.target.closest('[data-agent-chat-input]');
  if (input && shouldSendOnKeydown(event, uiSettings.sendShortcut)) { event.preventDefault(); input.form.requestSubmit(); }
});
$('#agent-grid').addEventListener('submit', event => {
  const form = event.target.closest('[data-agent-chat-form]');
  const card = form?.closest('[data-agent-id]');
  if (!form || !card) return;
  event.preventDefault();
  const input = form.querySelector('[data-agent-chat-input]');
  void submitAgentConversation(card.dataset.projectId, card.dataset.agentId, input.value, input);
});
$('#agent-grid').addEventListener('click', async event => {
  const button = event.target.closest('[data-agent-action]');
  if (!button || button.disabled || !current) return;
  const id = button.closest('[data-agent-id]').dataset.agentId;
  const action = button.dataset.agentAction;
  if (action === 'message') {
    const conversation = button.closest('[data-agent-id]').querySelector('[data-agent-chat]');
    conversation.open = !conversation.open;
    handleAgentConversationToggle(agentConversationKey(current.id, id), conversation.open, current.id, id);
    if (conversation.open) conversation.querySelector('[data-agent-chat-input]')?.focus({ preventScroll: true });
    return;
  }
  if (action === 'history') {
    openMessageHistory(current.id, id, button); await refresh();
    return;
  }
  if (action === 'delete') {
    const agent = current.agents.find(item => item.id === id);
    if (!agent || !confirm(`删除任务「${agent.title}」及其聊天、执行轮次和事件记录？项目源码不会删除，操作无法撤销。`)) return;
    const projectId = current.id;
    const cardIndex = [...$('#agent-grid').children].findIndex(card => card.dataset.agentId === id);
    let deleted = false;
    pendingActions.add(id); render();
    try {
      await window.goallead.deleteAgent({ id: projectId, agentId: id });
      const newGoalDraft = drafts.get(draftKey(projectId));
      if (newGoalDraft?.agentId === id) delete newGoalDraft.agentId;
      const key = agentConversationKey(projectId, id);
      agentChatLoadVersions.set(key, (agentChatLoadVersions.get(key) ?? 0) + 1);
      for (const map of [drafts, agentChatDetails, agentChatErrors]) map.delete(key);
      for (const set of [openAgentChats, loadingAgentChats, agentChatLoadErrors, forceAgentChatLatest, pendingAgentSends]) set.delete(key);
      streams.delete(id);
      if (historyTarget?.projectId === projectId && historyTarget.agentId === id) {
        historyTarget = null; historyVersion++; agentDetail = null;
        if ($('#message-history').open) $('#message-history').close();
      }
      await refresh();
      deleted = true;
    } catch (error) { toast(error.message); }
    finally { pendingActions.delete(id); render(); }
    if (deleted && selected === projectId && !$('#agent-area').hidden && document.activeElement === document.body) {
      const cards = [...$('#agent-grid').children];
      (cards[Math.min(cardIndex, cards.length - 1)]?.querySelector('.agent-name') ?? $('#nav-cards')).focus({ preventScroll: true });
    }
    return;
  }
  const project = current.id;
  pendingActions.add(id); render();
  try {
    if (action === 'start') { if (!await (groupWorkspace?.confirmExecution() ?? true)) return; await window.goallead.startAgent({ id: project, agentId: id }); }
    else if (action === 'exit') await window.goallead.exitAgent({ id: project, agentId: id });
    else if (action === 'cancel') await window.goallead.cancelAgentRun({ id: project, agentId: id });
    await refresh();
  } catch (error) { toast(error.message); }
  finally { pendingActions.delete(id); render(); }
});

/* ---------- 渲染 ---------- */
function syncSendButton() {
  const ready = !!current && modelReady() && !modelState?.configurationLocked && modelState?.auth.state !== 'running';
  $('#send').disabled = !ready || submitting || !$('#message').value.trim();
}
function render() {
  renderSwitcher();
  renderMessages();
  renderAgents();
  groupWorkspace?.render();
  const retryAgentId = drafts.get(draftKey())?.agentId;
  submitting = agentSendPending(selected, null) || !!retryAgentId && agentSendPending(selected, retryAgentId);
  $('#message').disabled = !current;
  syncSendButton();
  $('#model-trigger').disabled = !modelState || modelState.locked || modelState.configurationLocked;
  if (modelState) renderModelSelector(modelState);
}

/* ---------- 对话发送 ---------- */
function queueDraft() {
  if (!selected) return;
  const text = $('#message').value;
  // 对象身份就是草稿版本；切换但未编辑时保留，编辑后让旧发送应答失效。
  const key = draftKey();
  const previous = drafts.get(key);
  if (previous?.text !== text) drafts.set(key, { text, ...(previous?.agentId ? { agentId: previous.agentId } : {}) });
}
$('#message').addEventListener('input', () => { queueDraft(); syncSendButton(); });
function restoreDraft() { $('#message').value = drafts.get(draftKey())?.text ?? ''; }

$('#chat-form').addEventListener('submit', async event => {
  event.preventDefault();
  const text = $('#message').value.trim();
  if (!current) return;
  if (!text || $('#send').disabled) return;
  const submittedProject = current.id;
  const submittedKey = draftKey();
  let key = submittedKey;
  let pendingAgentKey = null;
  queueDraft();
  const submittedDraft = drafts.get(key);
  pendingSends.add(key); render();
  try {
    if (!await (groupWorkspace?.confirmExecution() ?? true)) return;
    let created = null;
    let agentId = submittedDraft?.agentId ?? null;
    if (!agentId) {
      created = await window.goallead.createAgent({ id: submittedProject, title: text.split('\n')[0].slice(0, 80) });
      agentId = created.id;
      // Bind identity to this project's new-target draft even when another view is now selected.
      if (submittedDraft) submittedDraft.agentId = agentId;
      const latestDraft = drafts.get(submittedKey);
      if (latestDraft) latestDraft.agentId = agentId;
    }
    if (agentSendPending(submittedProject, agentId)) return;
    // Keep the new-goal draft locked while sharing the identity lock with its card.
    pendingAgentKey = draftKey(submittedProject, agentId);
    pendingSends.add(pendingAgentKey);
    if (created && current?.id === submittedProject && !current.agents.some(agent => agent.id === agentId)) {
      current.agents = [...(current.agents ?? []), created];
    }
    render();
    const result = await window.goallead.sendAgentMessage({ id: submittedProject, agentId, text });
    if (streams.get(agentId)?.runId !== result.runId) streams.set(agentId, { runId: result.runId, text: '' });
    if (drafts.get(key) === submittedDraft) {
      drafts.delete(key);
      if (selected === submittedProject && draftKey() === key && $('#message').value === submittedDraft.text) $('#message').value = '';
      if (selected === submittedProject && draftKey() === key && messagesOpen) setMessagesOpen(false);
    } else {
      const latestDraft = drafts.get(key);
      if (latestDraft?.agentId === agentId) delete latestDraft.agentId;
    }
    await refresh();
  } catch (error) { toast(error.message); }
  finally { pendingSends.delete(key); if (pendingAgentKey) pendingSends.delete(pendingAgentKey); render(); }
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
    settingsModelError(); signature = ''; await refresh();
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
    settingsModelError(); signature = ''; await refresh();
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

/* ---------- 轮询刷新 ---------- */
async function refresh() {
  if (refreshing) { refreshAgain = true; return; }
  refreshing = true;
  const modelStateAtStart = modelState;
  try {
    const [projectList, agentState] = await Promise.all([window.goallead.getProjects(), window.goallead.getAgentState()]);
    projects = projectList;
    // IPC 快照按对象替换；保留等待期间已确认的更新，再补一次新读取。
    if (modelState === modelStateAtStart) modelState = agentState;
    else refreshAgain = true;
    if (selected && !projects.some(p => p.id === selected)) {
      const removed = selected; selectProject(null); forgetProjectDrafts(removed);
    }
    if (!selected && projects.length) selectProject(projects[0].id);
    if (selected) {
      const project = selected, version = selectionVersion, historyAtStart = historyTarget ? { ...historyTarget, version: historyVersion } : null;
      const detail = await window.goallead.getProject(project);
      if (selected !== project || selectionVersion !== version) { refreshAgain = true; return; }
      const [records, events] = await Promise.all([
        historyAtStart?.projectId === project && detail.agents?.some(agent => agent.id === historyAtStart.agentId) ? window.goallead.getAgentDetail({ id: project, agentId: historyAtStart.agentId }) : null,
        window.goallead.getEvents({ id: project, after: eventCursor }),
      ]);
      if (selected !== project || selectionVersion !== version) { refreshAgain = true; return; }
      for (const event of events) {
        eventCursor = Math.max(eventCursor, event.id);
        if (event.kind === 'message' && event.runId && event.agentId) {
          let stream = streams.get(event.agentId);
          if (stream?.runId !== event.runId) { stream = { runId: event.runId, text: '' }; streams.set(event.agentId, stream); }
          stream.text += event.text;
        }
      }
      current = detail;
      if (historyAtStart && historyVersion === historyAtStart.version && historyTarget?.projectId === historyAtStart.projectId && historyTarget?.agentId === historyAtStart.agentId) agentDetail = records;
    } else { current = null; agentDetail = null; }
    renderProviders(modelState); render();
    if (current) for (const key of openAgentChats) {
      const [projectId, agentId] = key.split('/');
      if (projectId === current.id && current.agents.some(agent => agent.id === agentId)) void loadAgentConversation(projectId, agentId);
    }
    $('#app-error').hidden = true;
  } catch (error) { $('#app-error').textContent = error.message; $('#app-error').hidden = false; }
  finally { refreshing = false; if (refreshAgain) { refreshAgain = false; void refresh(); } }
}
$('#project-home').addEventListener('click', () => {
  if (!selected && projects.length) { selectProject(projects[0].id); void refresh(); }
  $('#project-switcher').click();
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
setInterval(() => { if (!document.hidden) void refresh(); }, 1400);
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
