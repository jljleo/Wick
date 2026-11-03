export function createTaskDetail({ $, escape, format, time, snapshot, refresh, confirmExecution, preferences, toast }) {
  const dialog = $('#task-dialog'), drafts = new Map(), answers = new Map(), sending = new Set(), screenshots = new Map();
  let taskId = null, detail = null, version = 0, origin = null, target = '', definitionSignature = '';
  let readAttempt = 0, lastRead = null;
  const labels = { idle: '尚未执行', running: '运行中', waiting: '等待你', paused: '已暂停', succeeded: '执行完成', failed: '执行失败', cancelled: '已取消', interrupted: '已中断' };
  const participantLabels = { exited: '已退出', starting: '启动中', idle: '空闲', running: '运行中', stopping: '停止中', failed: '失败', interrupted: '已中断' };
  const key = () => `${taskId}/${target}`;
  const pendingKey = item => `${taskId}/${item.sessionId}/${item.request?.requestId ?? `${item.plan.planId}:${item.plan.revision}`}`;
  const active = task => task.participants.some(p => ['starting', 'running', 'stopping'].includes(p.status));
  const error = message => { $('#task-error').textContent = message; $('#task-error').hidden = !message; };
  function update(node, html, keepScroll = false) {
    if (node.innerHTML === html) return;
    const near = node.scrollHeight - node.scrollTop - node.clientHeight < 70, scroll = node.scrollTop;
    node.innerHTML = html;
    if (keepScroll) node.scrollTop = near ? node.scrollHeight : scroll;
  }
  const readError = $('#task-read-error'), readStatus = $('#task-read-status'), retry = $('#task-read-retry');
  function readFailed(message) {
    const status = lastRead ? `${message}，显示上次成功读取（${time(lastRead)}）的状态。` : message;
    if (!detail) {
      $('#task-title').textContent = '任务详情';
      $('#task-result').textContent = '暂无可显示的成果。';
      $('#task-events').textContent = '暂无可显示的工作记录。';
    }
    readError.hidden = false;
    if (readStatus.textContent !== status) readStatus.textContent = status;
    retry.removeAttribute('aria-disabled');
  }
  retry.addEventListener('click', async () => {
    if (retry.hasAttribute('aria-disabled')) return;
    retry.setAttribute('aria-disabled', 'true');
    await refresh();
  });
  async function load() {
    if (!taskId || !dialog.open) return;
    const id = taskId, attempt = ++readAttempt;
    try {
      const next = await window.goallead.getTask({ taskId: id });
      if (taskId !== id || attempt !== readAttempt || !dialog.open) return;
      detail = next;
      lastRead = new Date().toISOString();
      if (document.activeElement === retry) $('#task-title').focus();
      readError.hidden = true;
      retry.removeAttribute('aria-disabled');
      render();
    } catch {
      if (id === taskId && attempt === readAttempt && dialog.open) readFailed('暂时无法读取任务');
    }
  }
  const latestReply = () => detail?.messages.findLast(message => message.role === 'assistant');
  async function open(id, trigger = document.activeElement) {
    taskId = id; readAttempt++; detail = null; lastRead = null; readError.hidden = true; retry.removeAttribute('aria-disabled'); $('#task-export').disabled = true; target = ''; version++; origin = trigger; definitionSignature = '';
    delete dialog.dataset.hasPending;
    setPane('overview');
    $('#task-title').textContent = '正在读取任务…'; $('#task-messages').innerHTML = ''; $('#task-pending').innerHTML = '';
    $('#task-current').innerHTML = ''; $('#task-result').innerHTML = ''; $('#task-participant-list').innerHTML = '';
    for (const name of ['task-pending','task-screenshots','task-target']) delete $(`#${name}`).dataset.signature;
    for (const name of ['task-project','task-state','task-execution','task-participant-summary','task-participant-rest']) $(`#${name}`).textContent = '';
    $('#task-result').textContent = '正在读取成果…';
    $('#task-pause').hidden = true;
    $('#task-view-pending').hidden = true;
    $('#task-evidence-pending').hidden = true;
    $('#task-participant-more').hidden = true;
    for (const node of dialog.querySelectorAll('details')) node.open = false;
    for (const name of ['task-exit','task-delete','task-join','task-send','task-message','task-add-agent','task-target']) $(`#${name}`).disabled = true;
    $('#task-message').value = ''; $('#task-events').innerHTML = '<p class="muted">正在读取工作记录…</p>';
    $('#task-screenshots').innerHTML = ''; error('');
    if (!dialog.open) dialog.showModal();
    $('#task-title').setAttribute('tabindex', '-1'); $('#task-title').focus();
    await load();
  }
  dialog.addEventListener('close', () => {
    if (dialog.open) return;
    const replacement = taskId && [...document.querySelectorAll(`[data-task-id="${CSS.escape(taskId)}"]`)].find(button => button.getClientRects().length);
    version++; readAttempt++; taskId = null; detail = null;
    (origin?.isConnected && origin.getClientRects().length ? origin : replacement || $('#toggle-messages')).focus();
  });
  function setPane(pane) {
    dialog.dataset.pane = pane;
    for (const button of $('#task-detail-tabs').querySelectorAll('[data-task-pane]')) button.setAttribute('aria-pressed', String(button.dataset.taskPane === pane));
    $('#task-events-label').textContent = pane === 'overview' ? '最新进展' : '完整工作记录';
    render();
  }
  $('#task-detail-tabs').addEventListener('click', event => { const button = event.target.closest('[data-task-pane]'); if (button) setPane(button.dataset.taskPane); });
  $('#task-result').addEventListener('click', event => {
    const button = event.target.closest('[data-result-pane]');
    if (!button) return;
    const pane = button.dataset.resultPane;
    setPane(pane);
    const destination = pane === 'conversation'
      ? $('#task-messages').querySelector('.task-message[data-latest-reply]')
      : $(`#task-detail-tabs [data-task-pane="${pane}"]`);
    destination?.focus();
  });
  setPane('overview');
  for (const id of ['task-view-pending', 'task-evidence-pending']) {
    $(`#${id}`).addEventListener('click', () => {
      setPane('overview');
      $('#task-pending form')?.focus();
    });
  }
  function syncSend() {
    const task = detail?.task, blocked = !task || task.paused || active(task) || task.pending.length || snapshot()?.busy;
    $('#task-send').disabled = !!blocked || sending.has(key()) || !$('#task-message').value.trim();
    $('#task-send-hint').textContent = task?.pending.length ? '请先处理待办' : task?.paused ? '任务已暂停，可调整并继续' : task && active(task) ? '执行中，先暂停再调整要求' : snapshot()?.busy ? '另一项任务正在执行' : '';
  }
  function requestFields(request, inputKey) {
    const editor = (question, name) => `<div class="answer-group" data-question-id="${escape(question.id ?? '')}">${question.options.map((option, index) => `<label class="request-option-row"><input type="radio" name="${name}" value="${escape(option.id)}"><span class="request-option-number" aria-hidden="true">${index + 1}</span><span>${escape(option.label)}${option.recommended ? ' <span class="request-recommended">推荐</span>' : ''}${option.description ? `<small>${escape(option.description)}</small>` : ''}</span></label>`).join('')}<textarea rows="1" maxlength="4000" aria-label="${question.options.length ? '自行填写答案' : '你的回答'}" placeholder="${question.options.length ? '或自行填写答案' : escape(question.placeholder ?? '填写你的回答，也可以说明尚未确定')}"></textarea></div>`;
    if (request.kind === 'questions') return request.questions.map((question, index) => `<fieldset><legend>${escape(question.prompt)}${question.required ? ' <span class="muted small">待明确</span>' : ''}</legend>${question.description ? `<p class="muted small">${escape(question.description)}</p>` : ''}${editor(question, `${inputKey}-${index}`)}</fieldset>`).join('');
    if (request.kind === 'choice') return editor(request, inputKey);
    return request.kind === 'input' ? '<div class="answer-group"><textarea rows="2" maxlength="4000" aria-label="你的回答" placeholder="填写你的回答…"></textarea></div>' : '';
  }
  function renderPending(task) {
    const signature = JSON.stringify([task.id, task.pending]);
    const node = $('#task-pending');
    if (node.dataset.signature !== signature) {
      node.dataset.signature = signature;
      node.innerHTML = task.pending.length ? task.pending.map((item, index) => {
        const request = item.request, plan = item.plan, inputKey = `answer-${index}`;
        const controls = plan ? '<button type="button" class="button" data-plan="false">拒绝方案</button><button type="button" class="button primary" data-plan="true">确认方案</button>'
          : request.kind === 'confirmation' ? '<button type="button" class="button" data-confirm="false">拒绝</button><button type="button" class="button primary" data-confirm="true">确认</button>'
            : '<button class="button primary" type="submit" data-answer-submit>提交回答</button>';
        const kind = plan ? '方案确认' : request.kind === 'confirmation' ? '确认' : request.kind === 'choice' ? '选择' : '补充信息';
        return `<form class="pending-form" tabindex="-1" data-pending-key="${escape(pendingKey(item))}">
          <div class="pending-heading"><div class="pending-source">${escape(item.agentName)} · 需要你处理</div><span class="pending-kind">${kind}</span></div>
          ${request ? `<p class="request-prompt text-block">${escape(request.prompt)}</p>${requestFields(request, inputKey)}${request.kind === 'questions' ? '<p class="muted small">可以先回答一部分，或说明尚未确定。</p>' : ''}` : `<h4>${escape(plan.summary)}</h4><div class="text-block">${format(plan.details)}</div><p class="muted small">调整原因：${escape(plan.reason)} · 版本 ${plan.revision}</p>`}
          <p class="pending-error inline-error" role="alert" hidden></p>
          <div class="dialog-actions"><button type="button" class="button" data-later>稍后处理</button>${controls}</div>
        </form>`;
      }).join('') : '<p class="muted empty-note">暂无人工待办。</p>';
      for (const form of node.querySelectorAll('form')) restoreAnswers(form);
    }
    for (const form of node.querySelectorAll('form')) syncAnswer(form);
  }
  function restoreAnswers(form) {
    const saved = answers.get(form.dataset.pendingKey) ?? [];
    [...form.querySelectorAll('.answer-group')].forEach((group, index) => {
      const value = saved[index]; if (!value) return;
      group.querySelector('textarea').value = value.text ?? '';
      for (const radio of group.querySelectorAll('input')) radio.checked = radio.value === value.optionId;
    });
  }
  function readAnswers(form) {
    return [...form.querySelectorAll('.answer-group')].map(group => ({ questionId: group.dataset.questionId,
      ...(group.querySelector('input:checked') ? { optionId: group.querySelector('input:checked').value } : { text: group.querySelector('textarea').value }) }));
  }
  function syncAnswer(form) {
    const busy = sending.has(form.dataset.pendingKey);
    for (const control of form.querySelectorAll('button,input,textarea')) control.disabled = busy && !control.hasAttribute('data-later');
    const submit = form.querySelector('[data-answer-submit]');
    if (submit) submit.disabled = busy || !readAnswers(form).some(answer => answer.optionId || answer.text?.trim());
  }
  $('#task-pending').addEventListener('input', event => {
    const form = event.target.closest('form'), group = event.target.closest('.answer-group');
    if (!form || !group) return;
    if (event.target.matches('textarea')) for (const radio of group.querySelectorAll('input')) radio.checked = false;
    else group.querySelector('textarea').value = '';
    answers.set(form.dataset.pendingKey, readAnswers(form)); syncAnswer(form);
    form.querySelector('.pending-error').hidden = true;
  });
  async function respond(form, accepted, confirmation) {
    const task = detail?.task, id = taskId, formKey = form.dataset.pendingKey;
    const item = task?.pending.find(item => pendingKey(item) === formKey);
    if (!item || sending.has(formKey)) return;
    sending.add(formKey); syncAnswer(form);
    try {
      if (!await confirmExecution()) return;
      if (taskId !== id || !detail?.task.pending.some(entry => pendingKey(entry) === formKey)) return;
      if (item.plan) await window.goallead.respondToTaskPlan({ taskId: id, sessionId: item.sessionId, planId: item.plan.planId, revision: item.plan.revision, accepted });
      else {
        const values = readAnswers(form);
        const answer = item.request.kind === 'confirmation' ? { confirmed: confirmation }
          : item.request.kind === 'questions' ? { answers: values.filter(value => value.optionId || value.text?.trim()).map(value => value.optionId ? { questionId: value.questionId, optionId: value.optionId } : { questionId: value.questionId, text: value.text.trim() }) }
            : values[0]?.optionId ? { optionId: values[0].optionId } : { text: values[0]?.text?.trim() ?? '' };
        await window.goallead.respondToTaskRequest({ taskId: id, sessionId: item.sessionId, requestId: item.request.requestId, answer });
      }
      answers.delete(formKey); await refresh(); await load();
    } catch (e) {
      if (taskId === id && form.isConnected) { const node = form.querySelector('.pending-error'); node.textContent = e.message; node.hidden = false; }
    } finally { sending.delete(formKey); if (form.isConnected) syncAnswer(form); }
  }
  $('#task-pending').addEventListener('submit', event => { event.preventDefault(); void respond(event.target); });
  $('#task-pending').addEventListener('click', event => {
    const button = event.target.closest('button'), form = button?.closest('form'); if (!form) return;
    if (button.hasAttribute('data-later')) dialog.close();
    else if (button.hasAttribute('data-plan')) void respond(form, button.dataset.plan === 'true');
    else if (button.hasAttribute('data-confirm')) void respond(form, undefined, button.dataset.confirm === 'true');
  });
  function render() {
    if (!detail || !dialog.open) return;
    const task = detail.task;
    for (const name of ['task-exit','task-message','task-add-agent','task-target']) $(`#${name}`).disabled = false;
    $('#task-title').textContent = task.title;
    $('#task-project').textContent = snapshot()?.projects.find(p => p.id === task.projectId)?.name ?? '项目';
    $('#task-state').textContent = labels[task.status]; $('#task-state').className = `status-tag ${task.status}`;
    dialog.dataset.hasPending = String(task.pending.length > 0);
    $('#task-view-pending').hidden = !task.pending.length;
    $('#task-evidence-pending').hidden = !task.pending.length || dialog.dataset.pane !== 'evidence';
    $('#task-pause').hidden = !task.paused && !active(task);
    $('#task-pause').textContent = task.paused ? '调整并继续' : '暂停';
    $('#task-pause').disabled = sending.has(`${taskId}/pause`);
    const targets = JSON.stringify(task.participants.map(p => [p.sessionId, p.name]));
    if ($('#task-target').dataset.signature !== targets) {
      $('#task-target').dataset.signature = targets;
      $('#task-target').innerHTML = task.participants.map(p => `<option value="${escape(p.sessionId)}">${escape(p.name)}${p.sessionId === task.primarySessionId ? '（默认）' : ''}</option>`).join('');
    }
    if (!target || !task.participants.some(p => p.sessionId === target)) target = task.primarySessionId;
    $('#task-target').value = target;
    if (document.activeElement !== $('#task-message')) $('#task-message').value = drafts.get(key())?.text ?? '';
    const reply = latestReply();
    const messageHTML = detail.messages.map(message => `<article class="task-message ${escape(message.role)}"${message === reply ? ' data-latest-reply tabindex="-1"' : ''}><div class="message-source"><strong>${escape(message.role === 'user' ? message.senderName ?? '你' : message.agentName)}</strong><time>${time(message.at)}</time></div><div class="text-block">${format(message.text)}</div></article>`).join('');
    update($('#task-messages'), messageHTML || '<p class="muted empty-note">暂无任务消息</p>', true);
    const current = task.paused ? '已暂停，可调整并继续' : task.pending.length ? '等待你处理' : task.error ?? task.action ?? labels[task.status];
    const recent = (task.paused || task.pending.length) && task.action
      ? `<span class="muted small">最近动作：${escape(task.action)}</span>` : '';
    update($('#task-current'), `<strong>${escape(current)}</strong>${recent}<span class="muted small">${task.participants.length} 位参与者 · 最近更新 ${time(task.updatedAt)}</span>`);
    const replyAction = reply ? '<button type="button" class="text-button" data-result-pane="conversation">查看最新 Agent 回复</button>' : '';
    update($('#task-result'), `<p class="muted empty-note">暂无可确认的成果汇报。</p><div class="task-result-actions">${replyAction}<button type="button" class="text-button" data-result-pane="evidence">打开工作记录</button></div>`);
    update($('#task-participant-list'), task.participants.map(member => `<div class="participant-card"><div><strong>${escape(member.name)}</strong><span class="status-tag ${escape(member.status)}">${escape(participantLabels[member.status] ?? member.status)}</span></div><p>${escape(member.action)}</p></div>`).join(''));
    const summary = member => `<p><strong>${escape(member.name)}</strong> · ${escape(participantLabels[member.status] ?? member.status)} · ${escape(member.action)}</p>`;
    update($('#task-participant-summary'), task.participants.slice(0, 2).map(summary).join(''));
    update($('#task-participant-rest'), task.participants.slice(2).map(summary).join(''));
    $('#task-participant-more').hidden = task.participants.length <= 2;
    const events = detail.events.filter(event => event.kind !== 'message' && !event.usage);
    const visibleEvents = dialog.dataset.pane === 'overview' ? events.slice(-4) : events;
    update($('#task-events'), visibleEvents.map(event => `<article class="work-event ${escape(event.kind)}"><span class="event-dot" aria-hidden="true"></span><div class="event-body"><div class="event-meta"><span>${escape(task.participants.find(p => p.sessionId === event.agentId)?.name ?? 'Agent')}</span><time>${time(event.at)}</time></div><p>${escape(event.text)}</p>${event.interaction?.phase === 'answered' ? `<div class="text-block small">${escape(JSON.stringify(event.interaction.answer))}</div>` : ''}</div></article>`).join('') || '<p class="muted empty-note">暂无执行记录</p>');
    const shots = detail.events.flatMap(event => (event.browser?.screenshots ?? []).map(path => ({ event, path })));
    const shotHTML = shots.slice(-4).map(({ event, path }) => `<figure><button class="screenshot-load" data-shot-event="${event.id}" data-shot-session="${escape(event.agentId)}" data-shot-path="${escape(path)}"><span>查看静态截图 · ${time(event.at)}</span></button><figcaption>${escape(task.participants.find(p => p.sessionId === event.agentId)?.name ?? 'Agent')}</figcaption></figure>`).join('');
    if ($('#task-screenshots').dataset.signature !== shotHTML) { $('#task-screenshots').dataset.signature = shotHTML; $('#task-screenshots').innerHTML = shotHTML || '<p class="muted empty-note">尚无浏览器截图</p>'; }
    update($('#task-execution'), task.participants.map(p => `<div class="execution-row"><div><strong>${escape(p.name)}</strong><span>${escape(p.action)} · ${escape(p.role)} · ${escape(p.model.provider)} / ${escape(p.model.model)} · ${escape(p.model.thinkingLevel)}</span></div><span class="execution-state">${escape(participantLabels[p.status] ?? p.status)}</span></div>`).join(''));
    $('#task-delete').disabled = active(task); // Never-run sessions have no active process and may be deleted.
    $('#task-export').disabled = !latestReply();
    const definitions = snapshot()?.agents.filter(agent => !agent.archived && !task.participants.some(p => p.definitionId === agent.id)) ?? [];
    const nextSignature = JSON.stringify(definitions.map(agent => [agent.id, agent.name]));
    if (definitionSignature !== nextSignature) { definitionSignature = nextSignature; $('#task-add-agent').innerHTML = '<option value="">添加 Agent…</option>' + definitions.map(agent => `<option value="${escape(agent.id)}">${escape(agent.name)}</option>`).join(''); }
    $('#task-join').disabled = !$('#task-add-agent').value;
    renderPending(task); syncSend();
  }
  $('#task-target').addEventListener('change', () => { target = $('#task-target').value; $('#task-message').value = drafts.get(key())?.text ?? ''; syncSend(); });
  $('#task-message').addEventListener('input', () => { drafts.set(key(), { text: $('#task-message').value }); syncSend(); });
  $('#task-message').addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229 || event.key !== 'Enter' || event.shiftKey || event.altKey) return;
    if (event.metaKey || event.ctrlKey || preferences().sendShortcut === 'enter') { event.preventDefault(); $('#task-chat-form').requestSubmit(); }
  });
  $('#task-chat-form').addEventListener('submit', async event => {
    event.preventDefault(); if ($('#task-send').disabled) return;
    const id = taskId, sessionId = target, draftKey = key(), submitted = drafts.get(draftKey);
    if (!submitted?.text.trim()) return;
    sending.add(draftKey); syncSend(); error('');
    try {
      if (!await confirmExecution()) return;
      await window.goallead.sendTaskMessage({ taskId: id, sessionId, text: submitted.text.trim() });
      if (drafts.get(draftKey) === submitted) { drafts.delete(draftKey); if (id === taskId && sessionId === target) $('#task-message').value = ''; }
      await refresh(); await load();
    } catch (e) { if (id === taskId) error(e.message); else toast(e.message); }
    finally { sending.delete(draftKey); if (id === taskId) syncSend(); }
  });
  $('#task-add-agent').addEventListener('change', () => { $('#task-join').disabled = !$('#task-add-agent').value; });
  $('#task-join').addEventListener('click', async () => {
    const id = taskId, definitionId = $('#task-add-agent').value; if (!id || !definitionId) return;
    $('#task-join').disabled = true;
    try { await window.goallead.addTaskAgent({ taskId: id, definitionId }); await refresh(); await load(); }
    catch (e) { error(e.message); } finally { if (id === taskId) render(); }
  });
  $('#task-pause').addEventListener('click', async () => {
    const task = detail?.task;
    if (!task || (!task.paused && !active(task))) return;
    const id = taskId, opened = version; sending.add(`${id}/pause`); render(); error('');
    try {
      if (!task.paused) {
        await window.goallead.pauseTask({ taskId: id }); await refresh(); await load();
      }
      if (version !== opened || !dialog.open) return;
      $('#intervention-text').value = drafts.get(`${id}/intervene`)?.text ?? ''; $('#intervention-error').hidden = true;
      $('#intervention-dialog').dataset.taskId = id; $('#intervention-dialog').showModal(); $('#intervention-text').focus();
    } catch (e) { if (version === opened && dialog.open) error(e.message); }
    finally { sending.delete(`${id}/pause`); if (id === taskId) render(); }
  });
  $('#intervention-text').addEventListener('input', () => drafts.set(`${$('#intervention-dialog').dataset.taskId}/intervene`, { text: $('#intervention-text').value }));
  $('#intervention-form').addEventListener('submit', async event => {
    event.preventDefault(); const id = $('#intervention-dialog').dataset.taskId, text = $('#intervention-text').value.trim(); if (!text || $('#intervention-submit').disabled) return;
    $('#intervention-submit').disabled = true;
    try { if (!await confirmExecution()) return; await window.goallead.interveneTask({ taskId: id, text }); drafts.delete(`${id}/intervene`); $('#intervention-dialog').close(); await refresh(); await load(); }
    catch (e) { $('#intervention-error').textContent = e.message; $('#intervention-error').hidden = false; }
    finally { $('#intervention-submit').disabled = false; }
  });
  $('#task-exit').addEventListener('click', async () => { const id = taskId; if (!detail) return; try { await window.goallead.exitTask({ taskId: id }); await refresh(); await load(); } catch (e) { error(e.message); } });
  $('#task-delete').addEventListener('click', async () => {
    const id = taskId; if (!detail || !confirm('删除此任务的本地记录？项目源码保留，历史运行文件未删除；已发生的用量统计仍保留。此操作无法撤销。')) return;
    try { await window.goallead.deleteTask({ taskId: id }); for (const map of [drafts, answers]) for (const draftKey of map.keys()) if (draftKey.startsWith(`${id}/`)) map.delete(draftKey); dialog.close(); await refresh(); }
    catch (e) { error(e.message); }
  });
  $('#task-screenshots').addEventListener('click', async event => {
    const button = event.target.closest('[data-shot-event]'); if (!button || button.disabled) return;
    const id = taskId, cacheKey = `${id}/${button.dataset.shotSession}/${button.dataset.shotEvent}/${button.dataset.shotPath}`;
    button.disabled = true;
    try {
      const src = screenshots.get(cacheKey) ?? await window.goallead.getTaskScreenshot({ taskId: id, sessionId: button.dataset.shotSession, eventId: Number(button.dataset.shotEvent), path: button.dataset.shotPath });
      screenshots.set(cacheKey, src); if (id !== taskId || !button.isConnected) return;
      const img = document.createElement('img'); img.src = src; img.alt = '此任务实际浏览器静态截图'; button.replaceChildren(img);
    } catch (e) { if (button.isConnected) button.textContent = `截图读取失败：${e.message} · 点击重试`; }
    finally { if (button.isConnected) button.disabled = false; }
  });
  $('#task-export').addEventListener('click', () => {
    const reply = latestReply(); if (!reply) return;
    const blob = new Blob([`# ${detail.task.title}\n\nAgent：${reply.agentName}\n时间：${reply.at}\n\n${reply.text}\n`], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob), link = document.createElement('a'); link.href = url; link.download = `Agent回复-${detail.task.id}.md`; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  return { open, refresh: load, render, readToken: () => readAttempt, workspaceReadFailed(token) { if (dialog.open && token === readAttempt) readFailed('暂时无法更新工作区'); }, current: () => detail?.task ?? null };
}
