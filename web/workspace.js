export function createGroupWorkspace({ $, escape, format, time, current, selected, refresh, openCard }) {
  const root = $('#workspace-chat');
  if (root?.dataset.workspace !== 'group') return null;
  let page = 'chat', target = null, returnFocus = null, requestSignature = '', project = null;
  let permission = null;
  const answers = new Map(), sending = new Set();
  const dialog = $('#task-request-dialog');
  const consent = $('#local-execution-dialog');
  const consentKey = 'goallead-local-execution-v1';
  const keyFor = (id, task) => `${id}/${task.id}/${task.pendingRequest?.requestId ?? `${task.pendingPlan?.planId}:${task.pendingPlan?.revision}`}`;
  const waiting = task => !!(task.pendingRequest || task.pendingPlan);
  const executing = task => !waiting(task) && ['starting', 'running', 'stopping'].includes(task.status);
  function state(task) {
    if (waiting(task)) return '等待你';
    if (executing(task)) return task.status === 'stopping' ? '停止中' : '运行中';
    if (task.status === 'failed') return '执行失败';
    if (task.status === 'interrupted') return '已中断';
    return ({ succeeded: 'Agent 已汇报', failed: '执行失败', cancelled: '已取消', interrupted: '已中断' })[task.latestRun?.status] ?? '尚未执行';
  }
  function setPage(value) {
    page = value;
    root.hidden = page !== 'chat'; $('#agent-area').hidden = page !== 'cards';
    root.dataset.taskListOpen = 'false';
    $('#toggle-workspace-tasks').setAttribute('aria-expanded', 'false');
    for (const name of ['chat', 'cards']) $('#nav-' + name).setAttribute('aria-current', name === page ? 'page' : 'false');
  }
  $('#nav-chat').addEventListener('click', () => setPage('chat'));
  $('#nav-cards').addEventListener('click', () => setPage('cards'));
  $('#toggle-workspace-tasks').addEventListener('click', () => {
    root.dataset.taskListOpen = 'true';
    $('#toggle-workspace-tasks').setAttribute('aria-expanded', 'true');
    $('#close-workspace-tasks').focus({ preventScroll: true });
  });
  $('#close-workspace-tasks').addEventListener('click', () => {
    root.dataset.taskListOpen = 'false';
    $('#toggle-workspace-tasks').setAttribute('aria-expanded', 'false');
    $('#toggle-workspace-tasks').focus({ preventScroll: true });
  });
  function confirmExecution() {
    try { if (localStorage.getItem(consentKey) === 'accepted') return Promise.resolve(true); } catch { /* Permission remains session-scoped when storage is unavailable. */ }
    if (consent.dataset.accepted === 'true') return Promise.resolve(true);
    if (permission) return permission;
    const focus = document.activeElement;
    permission = new Promise(resolve => {
      consent.onclose = () => {
        const accepted = consent.returnValue === 'accepted';
        if (accepted) {
          consent.dataset.accepted = 'true';
          try { localStorage.setItem(consentKey, 'accepted'); } catch { /* The current session still remembers consent. */ }
        }
        permission = null; resolve(accepted);
        if (focus?.isConnected) focus.focus({ preventScroll: true });
      };
      consent.returnValue = ''; consent.showModal();
    });
    return permission;
  }
  $('#accept-local-execution').addEventListener('click', () => consent.close('accepted'));
  $('#decline-local-execution').addEventListener('click', () => consent.close('declined'));
  function closeRequest() { dialog.close(); }
  $('#close-task-request').addEventListener('click', closeRequest);
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    target = null; requestSignature = '';
    if (returnFocus?.isConnected && returnFocus.getClientRects().length) returnFocus.focus({ preventScroll: true });
    else $('#nav-chat').focus({ preventScroll: true });
  });
  function taskEntry(task, attention = false) {
    const summary = task.pendingRequest?.prompt ?? task.pendingPlan?.summary ?? task.error ?? task.action;
    return `<button type="button" class="workspace-task ${attention ? 'attention' : ''}" data-task-id="${escape(task.id)}"><strong>${escape(task.title)}</strong><span class="workspace-state">${escape(state(task))}</span>${summary ? `<span class="workspace-summary">${escape(summary)}</span>` : ''}${attention ? '<span class="workspace-handle">去处理</span>' : ''}</button>`;
  }
  function visit(event) {
    const button = event.target.closest('[data-task-id]');
    const task = current()?.tasks?.find(item => item.id === button?.dataset.taskId);
    if (!task) return;
    if (waiting(task)) {
      target = { projectId: current().id, taskId: task.id }; returnFocus = button;
      requestSignature = ''; renderRequest(); dialog.showModal();
    } else { setPage('cards'); openCard(task.id); }
  }
  $('#workspace-tasks').addEventListener('click', visit);
  $('#workspace-messages').addEventListener('click', visit);
  function questionFields(question, index) {
    const inputId = `request-question-${index}`;
    return `<fieldset data-question-id="${escape(question.id)}"><legend>${escape(question.prompt)} <span class="request-required">${question.required ? '必答' : '可选'}</span></legend>${question.description ? `<p class="request-description">${escape(question.description)}</p>` : ''}${question.options.map(option => `<label class="request-option"><input type="radio" name="question-${index}" data-request-option value="${escape(option.id)}"><span>${escape(option.label)}${option.recommended ? ' <span class="request-recommended">推荐</span>' : ''}${option.description ? `<small>${escape(option.description)}</small>` : ''}</span></label>`).join('')}${question.options.length ? '<button class="request-clear" type="button" data-request-clear>清除选择</button>' : ''}<label class="request-answer-label" for="${inputId}">${question.options.length ? '自由填写或补充' : '你的回答'}</label><textarea id="${inputId}" data-question-text="${escape(question.id)}" maxlength="4000" rows="2" placeholder="${escape(question.placeholder ?? '')}"></textarea></fieldset>`;
  }
  function requestAnswer(request, saved) {
    if (request.kind !== 'questions') return saved;
    return { answers: request.questions.flatMap(question => {
      const answer = saved?.answers?.find(item => item.questionId === question.id);
      if (!answer?.optionId && !answer?.text?.trim()) return [];
      return [{ questionId: question.id, ...(answer.optionId ? { optionId: answer.optionId } : {}), ...(answer.text?.trim() ? { text: answer.text.trim() } : {}) }];
    }) };
  }
  function renderRequest() {
    if (!target) return;
    const detail = current();
    const task = detail?.id === target.projectId ? detail.tasks?.find(item => item.id === target.taskId) : null;
    if (!task || !waiting(task)) { if (dialog.open) closeRequest(); return; }
    const key = keyFor(detail.id, task);
    const signature = JSON.stringify([key, task.pendingRequest, task.pendingPlan]);
    const messages = (detail.conversation ?? []).filter(message => message.taskId === task.id);
    const requirement = messages.find(message => message.role === 'user');
    const recent = messages.filter(message => message !== requirement).slice(-3);
    updateList($('#request-context'), `<p class="request-task-source">${escape(task.title)}</p>${requirement ? `<section><h3>你的要求</h3><div class="text-block">${format(requirement.text)}</div></section>` : '<p class="workspace-none">暂无任务对话记录</p>'}${recent.length ? `<section><h3>最近消息</h3>${recent.map(message => `<article><span class="request-message-role">${({ user: '你', assistant: 'Agent', system: '系统' })[message.role]}</span><div class="text-block">${format(message.text)}</div></article>`).join('')}</section>` : ''}`);
    if (signature !== requestSignature) {
      const request = task.pendingRequest, plan = task.pendingPlan;
      let content, controls;
      if (request) {
        content = `<p class="request-prompt text-block">${escape(request.prompt)}</p>`;
        if (request.kind === 'input') content += '<label for="request-input">你的回答</label><textarea id="request-input" maxlength="4000" rows="4"></textarea>';
        else if (request.kind === 'questions') content += request.questions.map(questionFields).join('');
        else if (request.kind === 'choice') content += `<fieldset><legend>请选择一项，或自由填写</legend>${request.options.map(option => `<label class="request-option"><input type="radio" name="answer" data-request-option value="${escape(option.id)}"><span>${escape(option.label)}${option.description ? `<small>${escape(option.description)}</small>` : ''}</span></label>`).join('')}<button class="request-clear" type="button" data-request-clear>清除选择</button></fieldset><label for="request-input">自由填写或补充</label><textarea id="request-input" maxlength="4000" rows="3"></textarea>`;
        controls = request.kind === 'confirmation' ? '<button class="button" type="button" data-request-confirm="false">拒绝</button><button class="button primary" type="button" data-request-confirm="true">确认</button>' : '<button id="request-submit" class="button primary" type="submit">提交回答</button>';
      } else {
        content = `<h3>${escape(plan.summary)}</h3><p class="text-block">${format(plan.details)}</p><p class="workspace-summary">调整原因：${escape(plan.reason)}</p>`;
        controls = '<button class="button" type="button" data-plan-confirm="false">拒绝方案</button><button class="button primary" type="button" data-plan-confirm="true">确认方案</button>';
      }
      $('#request-content').innerHTML = `<div class="request-fields">${content}</div><div class="request-footer"><button class="button" type="button" data-request-later>稍后处理</button>${controls}</div>`;
      const saved = answers.get(key);
      const input = $('#request-content').querySelector('#request-input');
      if (input) input.value = saved?.text ?? '';
      for (const option of $('#request-content').querySelectorAll('[data-request-option]')) option.checked = saved?.optionId === option.value;
      for (const field of $('#request-content').querySelectorAll('[data-question-id]')) {
        const answer = saved?.answers?.find(item => item.questionId === field.dataset.questionId);
        field.querySelector('textarea').value = answer?.text ?? '';
        for (const option of field.querySelectorAll('[data-request-option]')) option.checked = answer?.optionId === option.value;
      }
      $('#request-error').textContent = ''; $('#request-error').hidden = true;
      requestSignature = signature;
    }
    const busy = sending.has(key);
    for (const control of $('#request-content').querySelectorAll('button, input, textarea')) control.disabled = busy && !control.hasAttribute('data-request-later');
    const submit = $('#request-content').querySelector('#request-submit');
    const request = task.pendingRequest, answer = answers.get(key);
    for (const clear of $('#request-content').querySelectorAll('[data-request-clear]')) {
      const field = clear.closest('[data-question-id]');
      clear.disabled = busy || !(field ? answer?.answers?.find(item => item.questionId === field.dataset.questionId)?.optionId : answer?.optionId);
    }
    if (submit) submit.disabled = busy || (request.kind === 'questions'
      ? request.questions.some(question => question.required && !answer?.answers?.some(item => item.questionId === question.id && (item.optionId || item.text?.trim())))
      : !answer?.text?.trim() && !answer?.optionId);
  }
  $('#request-content').addEventListener('input', event => {
    const task = current()?.tasks?.find(item => item.id === target?.taskId);
    if (!task || !waiting(task)) return;
    const key = keyFor(current().id, task), saved = answers.get(key) ?? {};
    const field = event.target.closest('[data-question-id]');
    if (field) {
      const previous = saved.answers ?? [], questionId = field.dataset.questionId;
      const answer = { ...previous.find(item => item.questionId === questionId), questionId,
        ...(event.target.matches('textarea') ? { text: event.target.value } : { optionId: event.target.value }) };
      answers.set(key, { answers: [...previous.filter(item => item.questionId !== questionId), answer] });
    } else answers.set(key, { ...saved, ...(event.target.id === 'request-input' ? { text: event.target.value } : { optionId: event.target.value }) });
    renderRequest();
  });
  async function respond(answer, accepted) {
    const detail = current(), task = detail?.tasks?.find(item => item.id === target?.taskId);
    if (!task || !waiting(task)) return;
    const key = keyFor(detail.id, task);
    if (sending.has(key)) return;
    const focus = document.activeElement;
    sending.add(key); renderRequest();
    try {
      if (!await confirmExecution()) return;
      const latest = current(), latestTask = latest?.id === detail.id ? latest.tasks?.find(item => item.id === task.id) : null;
      if (!latestTask || !waiting(latestTask) || keyFor(detail.id, latestTask) !== key) return;
      if (task.pendingRequest) await window.goallead.respondToRequest({ id: detail.id, agentId: task.id, requestId: task.pendingRequest.requestId, answer });
      else await window.goallead.respondToPlan({ id: detail.id, agentId: task.id, planId: task.pendingPlan.planId, revision: task.pendingPlan.revision, accepted });
      answers.delete(key);
      const activeTask = current()?.id === detail.id ? current().tasks?.find(item => item.id === task.id) : null;
      if (target?.projectId === detail.id && target.taskId === task.id && activeTask && keyFor(detail.id, activeTask) === key && dialog.open) closeRequest();
      await refresh();
    } catch (error) {
      const activeTask = current()?.id === detail.id ? current().tasks?.find(item => item.id === task.id) : null;
      if (target?.projectId === detail.id && target.taskId === task.id && activeTask && keyFor(detail.id, activeTask) === key) { $('#request-error').textContent = error.message; $('#request-error').hidden = false; }
    } finally {
      sending.delete(key); renderRequest();
      const latest = current(), latestTask = latest?.id === detail.id ? latest.tasks?.find(item => item.id === task.id) : null;
      if (dialog.open && target?.projectId === detail.id && target.taskId === task.id && latestTask && waiting(latestTask)
        && keyFor(detail.id, latestTask) === key && focus?.isConnected && !focus.disabled) focus.focus({ preventScroll: true });
    }
  }
  $('#request-content').addEventListener('click', event => {
    const later = event.target.closest('[data-request-later]');
    if (later && !later.disabled) { closeRequest(); return; }
    const clear = event.target.closest('[data-request-clear]');
    if (clear && !clear.disabled) {
      const task = current()?.tasks?.find(item => item.id === target?.taskId);
      if (!task?.pendingRequest) return;
      const saved = answers.get(keyFor(current().id, task)), field = clear.closest('[data-question-id]');
      const answer = field ? saved?.answers?.find(item => item.questionId === field.dataset.questionId) : saved;
      if (!answer) return;
      delete answer.optionId;
      const group = field ?? $('#request-content');
      for (const option of group.querySelectorAll('[data-request-option]')) option.checked = false;
      renderRequest(); group.querySelector('textarea')?.focus({ preventScroll: true });
      return;
    }
    const button = event.target.closest('[data-request-confirm], [data-plan-confirm]');
    if (!button || button.disabled) return;
    if (button.dataset.requestConfirm !== undefined) void respond({ confirmed: button.dataset.requestConfirm === 'true' });
    else void respond(undefined, button.dataset.planConfirm === 'true');
  });
  $('#request-form').addEventListener('submit', event => {
    event.preventDefault();
    const task = current()?.tasks?.find(item => item.id === target?.taskId);
    const answer = task?.pendingRequest && requestAnswer(task.pendingRequest, answers.get(keyFor(current().id, task)));
    if (answer && !$('#request-submit')?.disabled) void respond(answer);
  });
  function updateList(node, html) {
    if (node.innerHTML === html) return;
    const focused = node.contains(document.activeElement) ? document.activeElement.closest('[data-task-id]') : null;
    const taskId = focused?.dataset.taskId, messageId = focused?.dataset.messageId;
    node.innerHTML = html;
    if (taskId) [...node.querySelectorAll('[data-task-id]')].find(button => messageId ? button.dataset.messageId === messageId : button.dataset.taskId === taskId)?.focus({ preventScroll: true });
  }
  function render() {
    const detail = current();
    if (project !== selected()) {
      project = selected(); $('#workspace-messages').innerHTML = '';
      if (dialog.open) closeRequest();
    }
    const messages = $('#workspace-messages'), nearBottom = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 60;
    const html = detail?.conversation?.map(message => `<article class="workspace-message ${escape(message.role)}"><div class="workspace-message-source"><button type="button" data-message-id="${escape(message.id)}" data-task-id="${escape(message.taskId)}">${escape(message.taskTitle)}</button><span>${({ user: '你', assistant: 'Agent', system: '系统' })[message.role]}</span><time>${time(message.at)}</time></div><div class="workspace-bubble text-block">${format(message.text)}</div></article>`).join('') || `<div class="workspace-empty"><strong>${detail ? '你想完成什么？' : selected() ? '正在读取项目…' : '尚未选择项目'}</strong><p>${detail ? '发送一条新任务，沟通记录会汇总在这里。' : '从上方选择或添加本机项目。'}</p></div>`;
    const scroll = messages.scrollTop;
    updateList(messages, html);
    messages.scrollTop = nearBottom ? messages.scrollHeight : scroll;
    const tasks = detail?.tasks ?? [], pending = tasks.filter(waiting);
    $('#toggle-workspace-tasks').textContent = pending.length ? `待办与任务 · ${pending.length} 项待处理` : '待办与任务';
    $('#workspace-pending-count').textContent = String(pending.length);
    updateList($('#workspace-pending'), pending.map(task => taskEntry(task, true)).join('') || '<p class="workspace-none">暂无待处理请求</p>');
    const running = tasks.filter(executing), recent = tasks.filter(task => !executing(task) && !waiting(task)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    updateList($('#workspace-running'), running.map(task => taskEntry(task)).join('') || '<p class="workspace-none">暂无正在执行的任务</p>');
    updateList($('#workspace-recent'), recent.map(task => taskEntry(task)).join('') || '<p class="workspace-none">暂无历史任务</p>');
    renderRequest();
  }
  setPage('chat');
  return { render, isChat: () => page === 'chat', confirmExecution };
}
