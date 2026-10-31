export function createAgentConversations(context) {
  const {
    $, escape, format, time, draftKey, agentConversationKey,
    agentSendPending, agentBusy, agentCanSend, syncAgentChatDock, setMessagesOpen, refresh, render,
    drafts, streams, pendingSends, pendingAgentSends, confirmExecution,
    agentChatDetails, agentChatErrors, agentChatLoadErrors, agentChatLoadVersions, loadingAgentChats, forceAgentChatLatest, openAgentChats,
    current: getCurrent, selected: getSelected, messagesOpen: getMessagesOpen,
  } = context;

  function agentConversationMessages(projectId, agent) {
    const key = agentConversationKey(projectId, agent.id);
    const detail = agentChatDetails.get(key);
    const messages = detail?.agent.id === agent.id ? detail.messages : [];
    const stream = streams.get(agent.id);
    const streamingText = stream?.runId === agent.lastRunId ? stream.text : '';
    const items = messages.map(message =>
      `<article class="message ${message.role}"><div class="text-block">${format(message.text)}</div><div class="message-meta"><time>${time(message.at)}</time></div></article>`
    );
    if (agentBusy(agent)) {
      items.push(streamingText
        ? `<article class="message assistant streaming"><div class="text-block">${format(streamingText)}</div></article>`
        : '<article class="message assistant typing"><div class="text-block">等待任务回复</div></article>');
    }
    return items.join('') || '<div class="agent-message-empty">暂无对话</div>';
  }

  function agentConversation(agent) {
    const current = getCurrent();
    const projectId = current?.id ?? '';
    const key = agentConversationKey(projectId, agent.id);
    const busy = agentBusy(agent);
    const pending = agentSendPending(projectId, agent.id);
    const label = busy ? agent.status === 'stopping' ? '停止中…' : '停止' : pending ? '发送中…' : '发送';
    const draft = drafts.get(key)?.text ?? '';
    const disabled = pending || (!busy && (!agentCanSend(agent) || !draft.trim()));
    const error = agentChatErrors.get(key) ?? '';
    return `<details class="agent-conversation" data-agent-chat="${escape(agent.id)}" ${openAgentChats.has(key) ? 'open' : ''}>
        <summary>对话</summary>
        <div class="agent-chat-panel">
          <div class="agent-chat-messages" data-agent-chat-messages="${escape(agent.id)}" role="log" aria-live="polite" aria-label="${escape(agent.title)} 对话消息">${agentConversationMessages(projectId, agent)}</div>
          <p class="agent-chat-error" data-agent-chat-error role="alert" ${error ? '' : 'hidden'}>${escape(error)}</p>
          <form class="agent-chat-form" data-agent-chat-form="${escape(agent.id)}">
            <textarea name="message" data-agent-chat-input="${escape(agent.id)}" rows="2" maxlength="20000" placeholder="补充要求或继续任务…" aria-label="继续任务：${escape(agent.title)}"></textarea>
            <button class="button primary" type="submit" ${disabled ? 'disabled' : ''}>${escape(label)}</button>
          </form>
        </div>
      </details>`;
  }

  function renderAgentConversation(card, agent, snapshot = null) {
    const conversation = card.querySelector('[data-agent-chat]');
    if (!conversation) return;
    const projectId = card.dataset.projectId;
    const key = agentConversationKey(projectId, agent.id);
    conversation.open = openAgentChats.has(key);
    const box = conversation.querySelector('.agent-chat-messages');
    const input = conversation.querySelector('[data-agent-chat-input]');
    const submit = conversation.querySelector('button[type="submit"]');
    const error = conversation.querySelector('[data-agent-chat-error]');
    if (!box || !input || !submit || !error) return;
    const nearBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 100;
    const html = agentConversationMessages(projectId, agent);
    if (box.innerHTML !== html) box.innerHTML = html;
    const forceLatest = forceAgentChatLatest.has(key) && !loadingAgentChats.has(key);
    if (forceLatest || nearBottom || snapshot?.nearBottom) box.scrollTop = box.scrollHeight;
    else if (snapshot) box.scrollTop = snapshot.scrollTop;
    if (forceLatest) forceAgentChatLatest.delete(key);
    const draft = drafts.get(key)?.text ?? '';
    if (document.activeElement !== input && input.value !== draft) input.value = draft;
    const busy = agentBusy(agent), pending = agentSendPending(projectId, agent.id);
    submit.textContent = busy ? agent.status === 'stopping' ? '停止中…' : '停止' : pending ? '发送中…' : '发送';
    submit.disabled = pending || (!busy && (!agentCanSend(agent) || !draft.trim()));
    error.textContent = agentChatErrors.get(key) ?? '';
    error.hidden = !error.textContent;
  }

  function setAgentConversationDraft(projectId, agentId, text) {
    const key = agentConversationKey(projectId, agentId);
    const previous = drafts.get(key);
    if (previous?.text !== text) drafts.set(key, { text, ...(previous?.agentId ? { agentId: previous.agentId } : {}) });
    agentChatErrors.delete(key);
    agentChatLoadErrors.delete(key);
  }

  function handleAgentConversationToggle(key, open, projectId, agentId) {
    if (open) {
      if (openAgentChats.has(key)) return;
      void openAgentConversation(projectId, agentId);
      [...$('#agent-grid').children].find(card => card.dataset.agentId === agentId)?.querySelector('[data-agent-chat-input]')?.focus({ preventScroll: true });
      return;
    }
    if (!openAgentChats.has(key)) return;
    openAgentChats.delete(key);
    loadingAgentChats.delete(key);
    agentChatLoadVersions.set(key, (agentChatLoadVersions.get(key) ?? 0) + 1);
    syncAgentChatDock();
  }

  function clearSubmittedAgentDraft(projectId, agentId, submittedDraft) {
    const key = agentConversationKey(projectId, agentId);
    if (drafts.get(key) !== submittedDraft) return false;
    drafts.delete(key);
    const card = [...$('#agent-grid').children].find(item => item.dataset.agentId === agentId);
    const currentInput = card?.querySelector('[data-agent-chat-input]');
    if (currentInput?.value === submittedDraft.text) currentInput.value = '';
    return true;
  }

  async function loadAgentConversation(projectId, agentId) {
    const key = agentConversationKey(projectId, agentId);
    if (loadingAgentChats.has(key)) return;
    const version = (agentChatLoadVersions.get(key) ?? 0) + 1;
    agentChatLoadVersions.set(key, version);
    loadingAgentChats.add(key);
    try {
      const detail = await window.goallead.getAgentDetail({ id: projectId, agentId });
      const current = getCurrent();
      if (agentChatLoadVersions.get(key) !== version || !openAgentChats.has(key) || getSelected() !== projectId || current?.id !== projectId) return;
      loadingAgentChats.delete(key);
      if (agentChatLoadErrors.delete(key)) agentChatErrors.delete(key);
      agentChatDetails.set(key, detail);
      const agent = current.agents.find(item => item.id === agentId);
      const card = [...$('#agent-grid').children].find(item => item.dataset.agentId === agentId);
      if (agent && card) renderAgentConversation(card, agent);
    } catch (error) {
      if (agentChatLoadVersions.get(key) !== version || !openAgentChats.has(key)) return;
      loadingAgentChats.delete(key);
      agentChatErrors.set(key, error.message);
      agentChatLoadErrors.add(key);
      const current = getCurrent();
      const agent = current?.id === projectId ? current.agents.find(item => item.id === agentId) : null;
      const card = [...$('#agent-grid').children].find(item => item.dataset.agentId === agentId);
      if (agent && card) renderAgentConversation(card, agent);
    } finally {
      if (agentChatLoadVersions.get(key) === version) loadingAgentChats.delete(key);
    }
  }

  function openAgentConversation(projectId, agentId) {
    const key = agentConversationKey(projectId, agentId);
    if (!openAgentChats.has(key)) forceAgentChatLatest.add(key);
    openAgentChats.add(key);
    if (getMessagesOpen()) setMessagesOpen(false);
    syncAgentChatDock();
    return loadAgentConversation(projectId, agentId);
  }

  async function submitAgentConversation(projectId, agentId, text, input = null) {
    const current = getCurrent();
    if (current?.id !== projectId) return;
    const agent = current.agents.find(item => item.id === agentId);
    if (!agent) return;
    if (agentBusy(agent)) {
      if (agent.status === 'running') {
        try { await window.goallead.cancelAgentRun({ id: projectId, agentId }); }
        catch (error) { const key = agentConversationKey(projectId, agentId); agentChatLoadErrors.delete(key); agentChatErrors.set(key, error.message); render(); }
      }
      return;
    }
    const key = agentConversationKey(projectId, agentId);
    const sendKey = draftKey(projectId, agentId);
    if (!text.trim() || agentSendPending(projectId, agentId) || !agentCanSend(agent)) return;
    setAgentConversationDraft(projectId, agentId, text);
    const submittedDraft = drafts.get(key);
    pendingAgentSends.add(sendKey); render();
    try {
      if (!await confirmExecution()) return;
      const result = await window.goallead.sendAgentMessage({ id: projectId, agentId, text: text.trim() });
      if (streams.get(agentId)?.runId !== result.runId) streams.set(agentId, { runId: result.runId, text: '' });
      clearSubmittedAgentDraft(projectId, agentId, submittedDraft);
      agentChatErrors.delete(key);
      await refresh();
    } catch (error) {
      agentChatLoadErrors.delete(key);
      agentChatErrors.set(key, error.message);
    } finally {
      pendingAgentSends.delete(sendKey);
      render();
    }
  }

  return {
    agentConversationMessages, agentConversation, renderAgentConversation,
    setAgentConversationDraft, handleAgentConversationToggle, clearSubmittedAgentDraft,
    loadAgentConversation, openAgentConversation, submitAgentConversation,
  };
}
