import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readWebSource } from './web-source.ts';

const source = await readWebSource(new URL('../web/app.js', import.meta.url));
const handlers = source.slice(0, source.indexOf('/* ---------- 设置 ---------- */')).replace(/^import .*;\n/gm, '');
const refreshSource = source.slice(source.indexOf('async function refresh()'), source.indexOf("$('#project-home').addEventListener"));
const projectId = '11111111-1111-4111-8111-111111111111';
const secondProjectId = '22222222-2222-4222-8222-222222222222';
const a = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', b = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const c = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const selection = { provider: 'fixture', model: 'model', thinkingLevel: 'medium' };
const tick = () => new Promise(resolve => setImmediate(resolve));

async function renderer() {
  const nodes = new Map();
  const document = { activeElement: null, body: null, querySelector: selector => selector === 'dialog[open]' ? null : node(selector), addEventListener() {}, createElement: () => node(null) };
  function node(selector) {
    if (selector && nodes.has(selector)) return nodes.get(selector);
    const value = { id: selector?.slice(1), value: '', innerHTML: '', textContent: '', hidden: selector?.endsWith('-popover'),
      dataset: {}, children: [], attributes: {}, disabled: false, isConnected: true, classes: new Set(), events: {}, scrollTop: 0, scrollHeight: 100, clientHeight: 100,
      classList: { toggle(name, active) { active ? value.classes.add(name) : value.classes.delete(name); } },
      setAttribute(name, text) { this.attributes[name] = text; },
      addEventListener(name, handler) { this.events[name] = handler; },
      getClientRects() { return this.hidden ? [] : [{}]; },
      focus() { if (this.isConnected && !this.disabled && this.getClientRects().length) document.activeElement = this; }, contains(target) { return this === target; },
      closest() { return null; },
      querySelector(selector) {
        if (selector === '.agent-execution') return this.execution ??= { open: false };
        if (selector === '[data-agent-chat]') return this.chat ??= {
          open: false,
          contains: () => false,
          closest: query => query === '[data-agent-id]' ? this : null,
          querySelector: query => {
            if (query === '[data-agent-chat-input]') return this.chatInput ??= node(`#chat-input-${this.dataset.agentId}`);
            if (query === '.agent-chat-messages') return this.chatMessages ??= node(null);
            if (query === 'button[type="submit"]') return this.chatSubmit ??= node(null);
            if (query === '[data-agent-chat-error]') return this.chatError ??= node(null);
            return null;
          },
        };
        return null;
      }, matches() { return false; }, hidePopover() {},
      showModal() { this.open = true; }, close() { this.open = false; this.events.close?.(); },
      append(child) { this.children.push(child); child.remove = () => { this.children = this.children.filter(item => item !== child); }; },
    };
    if (selector) nodes.set(selector, value);
    return value;
  }
  document.body = node('body');
  const agents = [a, b].map((id, i) => ({ id, projectId, title: `Agent ${i + 1}`, status: 'idle', pid: 100 + i, model: { ...selection }, action: '等待消息', error: null, exitReason: null, lastRunId: null }));
  agents.push({ id: c, projectId: secondProjectId, title: 'Project B Agent', status: 'idle', pid: 200, model: { ...selection }, action: '等待消息', error: null, exitReason: null, lastRunId: null });
  const projectList = [
    { id: projectId, name: 'Fixture A', path: '/fixture/a', busy: false },
    { id: secondProjectId, name: 'Fixture B', path: '/fixture/b', busy: false },
  ];
  const messages = new Map([[a, [{ role: 'assistant', text: 'A 的独立记录', at: '2026-10-25T00:00:00Z' }]], [b, [{ role: 'assistant', text: 'B 的独立记录', at: '2026-10-25T00:00:00Z' }]]]);
  const calls = [];
  const api = {
    getProjects: async () => projectList.map(project => ({ ...project, busy: agents.some(agent => agent.projectId === project.id && agent.status === 'running') })),
    getProject: async id => { const project = projectList.find(item => item.id === id); const projectAgents = agents.filter(agent => agent.projectId === id); return { ...project, busy: projectAgents.some(agent => agent.status === 'running'), agents: projectAgents.map(agent => ({ ...agent })), messages: [], taskGroups: [] }; },
    getAgentDetail: async ({ agentId }) => ({ agent: { ...agents.find(agent => agent.id === agentId) }, messages: messages.get(agentId) ?? [], runs: [] }),
    getAgentState: async () => ({ settings: { version: 3, agent: selection }, catalog: [{ id: 'fixture', configured: true, models: [{ id: 'model' }] }], auth: { state: 'idle' } }),
    getEvents: async () => [],
    createAgent: async ({ id, title }) => { const agent = { ...agents[0], id: 'new-agent', projectId: id, title, status: 'exited', pid: null }; agents.push(agent); calls.push(['create', { id, title }]); return agent; },
    sendAgentMessage: async input => { calls.push(['send', input]); return { runId: 'run' }; },
    cancelAgentRun: async input => { calls.push(['cancel', input]); },
  };
  const frameControl = { defer: false };
  const animationFrames = [];
  const context = vm.createContext({ document, animationFrames, frameControl, window: { goallead: api, addEventListener() {} }, localStorage: {}, loadUiSettings: () => ({ restoreLastProject: false }),
    icon: () => '', requestAnimationFrame: callback => { if (frameControl.defer) animationFrames.push(callback); else callback(); }, setTimeout: () => 0, clearTimeout() {},
    renderProviders() {}, renderModelSelector() {}, thinkingLabels: { medium: 'Medium' },
  });
  vm.runInContext(`${handlers}\n${refreshSource}\nglobalThis.ui = {
    refresh, selectProject: id => selectProject(id), switchProject: id => selectProject(id), project: () => selected,
    type(text) { $('#message').value = text; $('#message').events.input(); },
    send() { return $('#chat-form').events.submit({ preventDefault() {} }); },
    cardHistory(id) {
      const card = [...$('#agent-grid').children].find(item => item.dataset.agentId === id);
      const button = card.querySelector('[data-agent-action="history"]') ?? { dataset: { agentAction: 'history' }, closest: () => card };
      return $('#agent-grid').events.click({ target: { closest: () => button } });
    },
    openChat(id) { return openAgentConversation(selected, id); },
    openComposer() { $('#toggle-messages').events.click(); },
    cardTitle(id) {
      const card = $('#agent-grid').children.find(item => item.dataset.agentId === id);
      const title = { dataset: { agentAction: 'message' }, closest: () => card };
      return $('#agent-grid').events.click({ target: { closest: () => title } });
    },
    chatMessages(id) { return agentChatDetails.get(agentConversationKey(selected, id))?.messages ?? []; },
    chatDraft(id) { return drafts.get(agentConversationKey(selected, id))?.text ?? ''; },
    conversation(id) { return agentConversation(current.agents.find(agent => agent.id === id)); },
    typeChat(id, text) {
      const card = $('#agent-grid').children.find(item => item.dataset.agentId === id);
      const input = card?.querySelector('[data-agent-chat]')?.querySelector('[data-agent-chat-input]');
      if (input) input.value = text;
      setAgentConversationDraft(selected, id, text);
    },
    sendChat(id, input = null) { return submitAgentConversation(selected, id, input?.value ?? drafts.get(agentConversationKey(selected, id))?.text ?? '', input); },
    toggleChat(id, open) { return handleAgentConversationToggle(selected + '/' + id + '/conversation', open, selected, id); },
    historyDetailId: () => agentDetail?.agent.id ?? null,
    clearSubmittedDraft(project, agent, submitted) { return clearSubmittedAgentDraft(project, agent, submitted); },
    deferAnimationFrames() { frameControl.defer = true; },
    pendingAnimationFrames() { return animationFrames.length; },
    attachChatInput(id, input) {
      const card = { dataset: { agentId: id }, querySelector: selector => selector === '[data-agent-chat-input]' ? input : null };
      $('#agent-grid').children.unshift(card);
    },
    focus(element) { document.activeElement = element; },
    activeElement: () => document.activeElement,
    node: selector => $(selector), input: () => $('#message').value,
  };`, context);
  await context.ui.refresh();
  const selectProject = async id => { context.ui.selectProject(id); await tick(); await context.ui.refresh(); };
  return { ...context.ui, selectProject, api, agents, calls, messages, projectList };
}

test('卡片消息隔离，轮询保留未变化卡片 DOM', async () => {
  const ui = await renderer();
  const firstCard = ui.node('#agent-grid').children[0];
  await ui.refresh(); assert.equal(ui.node('#agent-grid').children[0], firstCard);
  await ui.cardHistory(b);
  assert.match(ui.node('#agent-messages').innerHTML, /B 的独立记录/);
  assert.doesNotMatch(ui.node('#agent-messages').innerHTML, /A 的独立记录/);
});

test('一个目标运行时仍可创建新目标；卡片停止只指向自己的身份', async () => {
  const ui = await renderer(); ui.agents[0].status = 'running'; await ui.refresh();
  ui.type('给 B'); await ui.send();
  assert.equal(ui.calls.at(-1)[1].agentId, 'new-agent');
  const card = ui.node('#agent-grid').children.find(item => item.dataset.agentId === a);
  const stop = { dataset: { agentAction: 'cancel' }, closest: () => card };
  await ui.node('#agent-grid').events.click({ target: { closest: () => stop } });
  assert.equal(ui.calls.at(-1)[0], 'cancel'); assert.equal(ui.calls.at(-1)[1].agentId, a);
});

test('迟到的发送确认不能清空另一项目草稿', async () => {
  const ui = await renderer(), pending = Promise.withResolvers();
  ui.api.sendAgentMessage = () => pending.promise;
  ui.type('A 已发'); const sending = ui.send();
  await ui.selectProject(secondProjectId); ui.type('B 新内容'); pending.resolve({ runId: 'run-a' }); await sending;
  assert.equal(ui.input(), 'B 新内容'); await ui.selectProject(projectId); assert.equal(ui.input(), '');
});

test('BUG-0011：记录目标 A→B 后，旧 A 响应不得覆盖当前 B 消息', async () => {
  const ui = await renderer();
  await ui.cardHistory(a);
  const pendingA = Promise.withResolvers(), pendingB = Promise.withResolvers(), requestedB = Promise.withResolvers();
  ui.api.getAgentDetail = ({ agentId }) => {
    if (agentId === a) return pendingA.promise;
    requestedB.resolve();
    return pendingB.promise;
  };
  const loadingA = ui.refresh();
  await tick();
  const openingB = ui.cardHistory(b);
  pendingA.resolve({ agent: ui.agents[0], messages: [{ role: 'assistant', text: '过时记录', at: '2026-10-25T00:00:00Z' }], runs: [] });
  await loadingA;
  await requestedB.promise;
  assert.doesNotMatch(ui.node('#agent-messages').innerHTML, /过时记录/);
  assert.equal(ui.historyDetailId(), null);
  assert.match(ui.node('#message-history-title').textContent, /Agent 2/);
  assert.equal(ui.node('#agent-messages').innerHTML, '<div class="agent-message-empty">暂无对话</div>');
  pendingB.resolve({ agent: ui.agents[1], messages: ui.messages.get(b), runs: [] });
  await openingB;
  await tick();
  assert.match(ui.node('#agent-messages').innerHTML, /B 的独立记录/);
  assert.equal(ui.historyDetailId(), b);
});

test('BUG-0009：快速项目往返后详情未恢复，已创建目标仍发送首条要求', async () => {
  const ui = await renderer(), creating = Promise.withResolvers(), loading = Promise.withResolvers();
  ui.api.createAgent = async () => creating.promise;
  ui.api.getProject = () => loading.promise;
  ui.type('快速往返时创建目标');
  const sending = ui.send(); await tick();
  const refreshing = ui.refresh(); await tick();
  ui.switchProject(secondProjectId); ui.switchProject(projectId);
  creating.resolve({ ...ui.agents[0], id: 'created-before-project-detail' });
  await sending;
  assert.equal(ui.calls.filter(call => call[0] === 'send').length, 1);
  assert.equal(ui.calls.find(call => call[0] === 'send')[1].agentId, 'created-before-project-detail');
  loading.resolve({ ...ui.projectList[0], agents: ui.agents.filter(agent => agent.projectId === projectId), messages: [], taskGroups: [], busy: false });
  await refreshing;
});

test('BUG-0016：创建或首发等待中编辑的新目标，成功后必须建立独立身份', async () => {
  for (const delayedStage of ['create', 'send']) {
    const ui = await renderer(), pending = Promise.withResolvers();
    let createCount = 0;
    ui.api.createAgent = async ({ id, title }) => {
      const created = { ...ui.agents[0], id: `goal-${++createCount}`, projectId: id, title };
      ui.agents.push(created);
      if (delayedStage === 'create' && createCount === 1) await pending.promise;
      return created;
    };
    ui.api.sendAgentMessage = async input => {
      ui.calls.push(['send', input]);
      if (delayedStage === 'send' && input.agentId === 'goal-1') await pending.promise;
      return { runId: `run-${input.agentId}` };
    };
    ui.type('第一个独立目标'); const sending = ui.send(); await tick();
    ui.type('第二个独立目标');
    pending.resolve(); await sending;
    assert.equal(ui.input(), '第二个独立目标');
    await ui.send();
    assert.equal(createCount, 2, delayedStage);
    assert.deepEqual(ui.calls.filter(call => call[0] === 'send').map(([, input]) => [input.agentId, input.text]), [
      ['goal-1', '第一个独立目标'], ['goal-2', '第二个独立目标'],
    ], delayedStage);
  }
});

test('首次发送失败后重试沿用已创建 Agent，保留草稿', async () => {
  const ui = await renderer(); ui.type('创建并发送');
  ui.api.sendAgentMessage = async () => { throw new Error('暂时失败'); };
  await ui.send(); assert.equal(ui.input(), '创建并发送');
  ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); return { runId: 'retry' }; };
  await ui.send();
  assert.equal(ui.calls.filter(call => call[0] === 'create').length, 1);
  assert.equal(ui.calls.at(-1)[1].agentId, 'new-agent'); assert.equal(ui.input(), '');
});

for (const stage of ['首发', '失败重试']) {
  for (const outcome of ['成功', '失败']) {
    test(`BUG-0017：${stage}等待时阻止同身份卡片提交，${outcome}后释放且不阻塞其他任务`, async () => {
      const ui = await renderer(), pending = Promise.withResolvers();
      if (stage === '失败重试') {
        ui.type('保留身份供重试');
        ui.api.sendAgentMessage = async () => { throw new Error('首次受控失败'); };
        await ui.send();
      }
      ui.api.sendAgentMessage = input => {
        ui.calls.push(['send', input]);
        return input.agentId === 'new-agent' ? pending.promise : Promise.resolve({ runId: `run-${input.agentId}` });
      };
      ui.type(`${stage}提交内容`);
      const sending = ui.send(); await tick();
      await ui.cardTitle('new-agent');
      ui.typeChat('new-agent', '同一目标的补充要求');
      const duplicate = ui.sendChat('new-agent'); await tick();
      try {
        assert.equal(ui.calls.filter(call => call[0] === 'send' && call[1].agentId === 'new-agent').length, 1, '实际提交守卫必须拒绝第二次 IPC');
        assert.match(ui.conversation('new-agent'), /type="submit" disabled>发送中…<\/button>/);
        const card = ui.node('#agent-grid').children.find(item => item.dataset.agentId === 'new-agent');
        const submit = card.querySelector('[data-agent-chat]').querySelector('button[type="submit"]');
        assert.equal(submit.disabled, true);
        assert.equal(submit.textContent, '发送中…');
        assert.equal(ui.node('#send').disabled, true);
        ui.typeChat(a, '无关任务可继续'); await ui.sendChat(a);
        await ui.selectProject(secondProjectId);
        ui.type('B 独立的新目标草稿');
        assert.equal(ui.node('#send').disabled, false, 'A 的 pending 不锁住 B 的新目标入口');
        ui.typeChat(c, '其他项目的任务可继续'); await ui.sendChat(c);
        await ui.selectProject(projectId);
        assert.equal(ui.input(), `${stage}提交内容`);
        assert.match(ui.conversation('new-agent'), /type="submit" disabled>发送中…<\/button>/);
      } finally {
        if (outcome === '成功') pending.resolve({ runId: 'first-run' });
        else pending.reject(new Error('发送确认失败'));
        await Promise.all([sending, duplicate]);
      }
      assert.match(ui.conversation('new-agent'), /type="submit" >发送<\/button>/, '成功与失败均释放卡片 pending');
      const card = ui.node('#agent-grid').children.find(item => item.dataset.agentId === 'new-agent');
      assert.equal(card.querySelector('[data-agent-chat]').querySelector('button[type="submit"]').disabled, false);
      assert.equal(ui.chatDraft('new-agent'), '同一目标的补充要求');
      ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); return { runId: 'after-pending' }; };
      if (outcome === '失败') {
        assert.equal(ui.input(), `${stage}提交内容`);
        assert.equal(ui.node('#send').disabled, false, '失败后底部可重试');
        await ui.send();
        assert.equal(ui.input(), '');
      } else {
        assert.equal(ui.input(), '');
      }
      await ui.sendChat('new-agent');
      assert.equal(ui.chatDraft('new-agent'), '');
      assert.equal(ui.calls.filter(call => call[0] === 'create').length, 1, '失败重试必须复用身份');
      assert.ok(ui.calls.some(call => call[0] === 'send' && call[1].agentId === a));
      assert.ok(ui.calls.some(call => call[0] === 'send' && call[1].agentId === c));
      await ui.selectProject(secondProjectId);
      assert.equal(ui.input(), 'B 独立的新目标草稿');
    });
  }
}

for (const outcome of ['成功', '失败']) {
  test(`BUG-0017：卡片重试等待时底部拒绝同身份并发，卡片${outcome}后底部仍可复用身份`, async () => {
    const ui = await renderer(), pending = Promise.withResolvers();
    ui.type('首发失败后留下的重试草稿');
    ui.api.sendAgentMessage = async () => { throw new Error('首发失败'); };
    await ui.send();
    ui.api.sendAgentMessage = input => { ui.calls.push(['send', input]); return pending.promise; };
    ui.typeChat('new-agent', '从卡片重试');
    const sending = ui.sendChat('new-agent'); await tick();
    const disabledDuringCardSend = ui.node('#send').disabled;
    // 直接提交也必须守卫同一身份，不能只依赖按钮的 disabled 状态。
    ui.node('#send').disabled = false;
    const duplicate = ui.send(); await tick();
    try {
      assert.equal(ui.calls.filter(call => call[0] === 'send').length, 1, '底部实际提交不得与卡片争用身份');
      assert.equal(disabledDuringCardSend, true, '底部失败草稿绑定的身份等待中时禁用发送');
      assert.match(ui.conversation('new-agent'), /type="submit" disabled>发送中…<\/button>/);
    } finally {
      if (outcome === '成功') pending.resolve({ runId: 'card-retry' });
      else pending.reject(new Error('卡片受控失败'));
      await Promise.all([sending, duplicate]);
    }
    assert.equal(ui.input(), '首发失败后留下的重试草稿');
    assert.equal(ui.node('#send').disabled, false);
    ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); return { runId: 'composer-retry' }; };
    await ui.send();
    assert.equal(ui.calls.filter(call => call[0] === 'create').length, 1);
    assert.equal(ui.calls.at(-1)[1].agentId, 'new-agent');
    assert.equal(ui.input(), '');
  });
}

test('BUG-0057：项目往返期间创建响应迟到，编辑后重试复用原 Agent 且不覆盖 B 的目标草稿', async () => {
  const ui = await renderer(), creating = Promise.withResolvers();
  let createCalls = 0, failFirstSend = true;
  ui.api.createAgent = async input => { createCalls++; ui.calls.push(['create', input]); return creating.promise; };
  ui.api.sendAgentMessage = async input => {
    ui.calls.push(['send', input]);
    if (failFirstSend) throw new Error('首次发送失败');
    return { runId: 'retry-run' };
  };

  ui.type('A 的首次草稿');
  const firstSend = ui.send(); await tick();
  await ui.selectProject(secondProjectId); ui.type('B 的新草稿');
  await ui.selectProject(projectId);
  const created = { id: 'created-for-a', projectId, title: 'A 的首次草稿', status: 'exited', pid: null, model: { ...selection }, action: '尚未启动', error: null, exitReason: null, lastRunId: null };
  ui.agents.push(created); creating.resolve(created);
  await firstSend;

  assert.equal(ui.project(), projectId); assert.equal(ui.input(), 'A 的首次草稿');
  await ui.refresh();
  assert.equal(ui.input(), 'A 的首次草稿');
  ui.type('A 编辑后的草稿'); failFirstSend = false;
  await ui.send();
  assert.equal(createCalls, 1);
  assert.deepEqual(ui.calls.filter(call => call[0] === 'send').map(([, input]) => [input.agentId, input.text]), [
    ['created-for-a', 'A 的首次草稿'], ['created-for-a', 'A 编辑后的草稿'],
  ]);
  assert.equal(ui.input(), '');

  await ui.selectProject(secondProjectId);
  assert.equal(ui.input(), 'B 的新草稿');
});

test('BUG-0057：创建等待期间展开任务，迟到结果不改变新目标草稿', async () => {
  const ui = await renderer(), creating = Promise.withResolvers();
  let createCalls = 0;
  ui.api.createAgent = async input => { createCalls++; ui.calls.push(['create', input]); return creating.promise; };
  ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); throw new Error('发送失败'); };

  ui.type('新目标草稿'); const sending = ui.send(); await tick();
  await ui.openChat(a);
  const created = { id: 'late-created', projectId, title: '新目标草稿', status: 'exited', pid: null, model: { ...selection }, action: '尚未启动', error: null, exitReason: null, lastRunId: null };
  ui.agents.push(created); creating.resolve(created); await sending;
  assert.equal(ui.project(), projectId);
  assert.equal(ui.input(), '新目标草稿');
  await ui.send();
  assert.equal(createCalls, 1); assert.equal(ui.calls.filter(call => call[0] === 'send').at(-1)[1].agentId, 'late-created');
});

test('BUG-0059：切换消息目标及首次打开时定位到最新记录', async () => {
  const ui = await renderer(), box = ui.node('#agent-messages');
  box.scrollHeight = 600; box.clientHeight = 200; box.scrollTop = 0;
  await ui.cardHistory(a);
  assert.equal(box.scrollTop, 600);

  box.scrollHeight = 700; box.scrollTop = 35;
  await ui.cardHistory(b);
  assert.equal(box.scrollTop, 700);
});

test('BUG-0059：轮询不抢走旧消息位置，靠近底部时增量仍自动跟随', async () => {
  const ui = await renderer(), box = ui.node('#agent-messages');
  box.scrollHeight = 600; box.clientHeight = 200; box.scrollTop = 400;
  await ui.cardHistory(a); assert.equal(box.scrollTop, 600);

  box.scrollTop = 35; box.scrollHeight = 800; ui.agents[0].status = 'running';
  ui.messages.set(a, [
    { role: 'assistant', text: '旧回复', at: '2026-10-25T00:00:00Z' },
    { role: 'assistant', text: '正在生成的新内容', at: '2026-10-25T00:00:01Z' },
  ]);
  await ui.refresh(); assert.equal(box.scrollTop, 35, '运行中有增量也保留旧消息位置');
  await ui.refresh(); assert.equal(box.scrollTop, 35, '无变化轮询不滚动');

  ui.agents[0].status = 'idle'; box.scrollHeight = 850;
  ui.messages.set(a, [...ui.messages.get(a), { role: 'assistant', text: '空闲后追加', at: '2026-10-25T00:00:02Z' }]);
  await ui.refresh(); assert.equal(box.scrollTop, 35, '空闲时旧位置仍由用户控制');

  box.scrollTop = 650; box.scrollHeight = 900;
  ui.messages.set(a, [...ui.messages.get(a), { role: 'assistant', text: '用户正在跟随的最新回复', at: '2026-10-25T00:00:03Z' }]);
  await ui.refresh(); assert.equal(box.scrollTop, 900, '用户回到底部后继续自动跟随增量');
});

test('BUG-0067：隐藏时已加载的记录从卡片打开后置底，之后上翻由用户控制', async () => {
  const ui = await renderer(), box = ui.node('#agent-messages'), dialog = ui.node('#message-history');
  let top = 0;
  Object.defineProperties(box, {
    scrollHeight: { get: () => dialog.open ? 900 : 0 },
    clientHeight: { get: () => dialog.open ? 300 : 0 },
    scrollTop: { get: () => top, set: value => { top = dialog.open ? Math.max(0, Math.min(value, 600)) : 0; } },
  });
  await ui.cardHistory(a);
  assert.equal(box.scrollTop, 600, '同目标的卡片入口首次打开应显示最新记录');
  box.scrollTop = 35;
  await ui.refresh();
  assert.equal(box.scrollTop, 35, '打开后上翻不被轮询覆盖');
  const pending = Promise.withResolvers(), original = ui.api.getAgentDetail;
  let held = false;
  ui.api.getAgentDetail = input => {
    if (input.agentId === b && !held) { held = true; return pending.promise; }
    return original(input);
  };
  const opening = ui.cardHistory(b);
  await tick();
  box.scrollTop = 0;
  pending.resolve(await original({ agentId: b }));
  await opening; await tick(); await tick();
  assert.equal(box.scrollTop, 600, '切换记录目标后显示最新记录');
  assert.match(box.innerHTML, /B 的独立记录/);
});

test('BUG-0068：记录打开期间卡片重建，关闭后聚焦当前记录按钮', async () => {
  const ui = await renderer();
  await ui.openChat(a);
  const card = ui.node('#agent-grid').children.find(item => item.dataset.agentId === a);
  const previous = ui.node('#previous-history-button'), replacement = ui.node('#replacement-history-button');
  for (const button of [previous, replacement]) {
    button.dataset.agentAction = 'history';
    button.closest = () => card;
  }
  card.querySelector = selector => selector === '[data-agent-action="history"]' ? previous : null;
  // CSS hides the shared bubble while a card conversation is expanded.
  ui.node('#toggle-messages').getClientRects = () => [];
  await ui.cardHistory(a);
  ui.agents[0].action = '记录窗口打开时更新状态';
  await ui.refresh();
  previous.isConnected = false;
  card.querySelector = selector => selector === '[data-agent-action="history"]' ? replacement : null;
  ui.focus(ui.node('body'));
  ui.node('#close-message-history').events.click();
  assert.equal(ui.activeElement(), replacement);
  assert.equal(ui.node('#message-dock').classes.has('open'), false);
});

test('BUG-0068：原记录入口不可用时回退到可见设置入口', async () => {
  for (const unavailable of ['disabled', 'hidden', 'project-changed']) {
    const ui = await renderer();
    const card = ui.node('#agent-grid').children.find(item => item.dataset.agentId === a);
    const button = ui.node('#card-history-button');
    button.dataset.agentAction = 'history'; button.closest = () => card;
    card.querySelector = selector => selector === '[data-agent-action="history"]' ? button : null;
    await ui.cardHistory(a);
    if (unavailable === 'project-changed') {
      button.isConnected = false;
      await ui.selectProject(secondProjectId);
    } else button[unavailable] = true;
    ui.node('#toggle-messages').getClientRects = () => [];
    ui.focus(ui.node('body'));
    ui.node('#close-message-history').events.click();
    assert.equal(ui.activeElement(), ui.node('#open-settings'), unavailable);
  }
});

test('BUG-0068：卡片记录正常关闭仍返回原入口并保留新目标草稿', async () => {
  const ui = await renderer();
  ui.node('#toggle-messages').events.click();
  ui.type('关闭记录后继续编辑的草稿');
  await ui.cardHistory(a);
  ui.node('#close-message-history').events.click();
  assert.equal(ui.input(), '关闭记录后继续编辑的草稿');
  assert.equal(ui.node('#message-dock').classes.has('open'), true);
});

test('每张 Agent 卡片呈现自己的可展开对话区和独立发送入口', async () => {
  const ui = await renderer();
  const cards = ui.node('#agent-grid').children;
  assert.equal(cards.length, 2);
  for (const [index, agentId] of [a, b].entries()) {
    assert.match(cards[index].innerHTML, new RegExp(`data-agent-chat="${agentId}"`));
    assert.match(cards[index].innerHTML, new RegExp(`data-agent-chat-form="${agentId}"`));
    assert.match(cards[index].innerHTML, /补充要求或继续任务/);
  }
});

test('目标卡片主区域只展示任务信息，模型与进程操作位于执行详情', async () => {
  const ui = await renderer();
  const html = ui.node('#agent-grid').children.map(card => card.innerHTML).join('');
  const details = html.indexOf('<summary>执行详情</summary>');
  assert.ok(details >= 0);
  const primary = html.slice(0, details);
  assert.doesNotMatch(primary, /fixture|PID|启动进程|退出进程/);
  assert.match(html.slice(details), /model/);
  assert.match(html.slice(details), /PID/);
  assert.match(html.slice(details), /退出进程/);
});

test('底部输入始终创建新目标，卡片标题只展开对应任务对话', async () => {
  const ui = await renderer();
  ui.type('新的独立目标');
  await ui.cardTitle(a);
  assert.equal(ui.input(), '新的独立目标');
  await ui.node('#agent-grid').events.toggle({ target: { closest: selector => selector === '[data-agent-chat]' ? ui.node('#agent-grid').children.find(item => item.dataset.agentId === a).querySelector('[data-agent-chat]') : null } });
  await tick();
  assert.match(ui.conversation(a), /data-agent-chat="[^"]+" open/);
  await ui.send();
  assert.equal(ui.calls.filter(call => call[0] === 'create').length, 1);
  assert.equal(ui.calls.filter(call => call[0] === 'send').at(-1)[1].agentId, 'new-agent');
});

test('BUG-0014：标题展开后尚未派发 toggle，刷新仍保留对话展开', async () => {
  const ui = await renderer();
  await ui.cardTitle(a);
  await ui.refresh();
  const chat = ui.node('#agent-grid').children.find(card => card.dataset.agentId === a).querySelector('[data-agent-chat]');
  assert.equal(chat.open, true);
  assert.match(ui.conversation(a), /data-agent-chat="[^"]+" open/);
  await ui.cardTitle(a);
  await ui.refresh();
  assert.equal(chat.open, false);
  assert.doesNotMatch(ui.conversation(a), /data-agent-chat="[^"]+" open/);
});

test('卡片发送按钮只在有实际内容时可用，运行中仍允许停止', async () => {
  const ui = await renderer();
  assert.match(ui.conversation(a), /<button class="button primary" type="submit" disabled>发送<\/button>/);
  ui.typeChat(a, '   ');
  assert.match(ui.conversation(a), /<button class="button primary" type="submit" disabled>发送<\/button>/);
  ui.typeChat(a, '有内容');
  assert.match(ui.conversation(a), /<button class="button primary" type="submit" >发送<\/button>/);
  ui.typeChat(a, ''); ui.agents[0].status = 'running'; await ui.refresh();
  assert.match(ui.conversation(a), /<button class="button primary" type="submit" >停止<\/button>/);
});

test('Agent 对话按卡片隔离消息和草稿，失败后可编辑并重试同一身份', async () => {
  const ui = await renderer();
  await ui.openChat(a);
  await ui.openChat(b);
  assert.match(ui.chatMessages(a).map(message => message.text).join(' '), /A 的独立记录/);
  assert.match(ui.chatMessages(b).map(message => message.text).join(' '), /B 的独立记录/);
  ui.typeChat(a, 'A 首次内容'); ui.typeChat(b, 'B 独立内容');
  ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); throw new Error('受控失败'); };
  await ui.sendChat(a);
  assert.equal(ui.chatDraft(a), 'A 首次内容');
  ui.typeChat(a, 'A 编辑后重试');
  ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); return { runId: 'a-retry' }; };
  await ui.sendChat(a);
  assert.equal(ui.chatDraft(a), '');
  assert.equal(ui.chatDraft(b), 'B 独立内容');
  assert.deepEqual(ui.calls.filter(call => call[0] === 'send').map(([, input]) => [input.agentId, input.text]), [
    [a, 'A 首次内容'], [a, 'A 编辑后重试'],
  ]);
});

test('BUG-0078：成功重读清除旧加载错误但保留发送错误', async () => {
  const ui = await renderer(), original = ui.api.getAgentDetail;
  ui.api.getAgentDetail = async () => { throw new Error('合成读取失败'); };
  await ui.openChat(a);
  assert.match(ui.conversation(a), /合成读取失败/);

  ui.api.getAgentDetail = original;
  await ui.openChat(a);
  assert.match(ui.chatMessages(a).map(message => message.text).join(' '), /A 的独立记录/);
  assert.doesNotMatch(ui.conversation(a), /合成读取失败/);

  ui.api.sendAgentMessage = async () => { throw new Error('合成发送失败'); };
  ui.typeChat(a, '发送后保留错误');
  await ui.sendChat(a);
  assert.match(ui.conversation(a), /合成发送失败/);
  await ui.openChat(a);
  assert.match(ui.conversation(a), /合成发送失败/);
});

test('展开卡片对话的项目状态随项目切换恢复', async () => {
  const ui = await renderer();
  await ui.openChat(a);
  assert.equal(ui.node('body').classes.has('agent-chat-open'), true);
  await ui.selectProject(secondProjectId);
  assert.equal(ui.node('body').classes.has('agent-chat-open'), false);
  await ui.openChat(c);
  assert.equal(ui.node('body').classes.has('agent-chat-open'), true);
});

test('卡片对话展开时仍可主动打开新目标消息框', async () => {
  const ui = await renderer();
  await ui.openChat(a);
  ui.node('#toggle-messages').events.click();
  assert.equal(ui.node('body').classes.has('agent-chat-open'), true);
  assert.equal(ui.node('#message-dock').classes.has('open'), true);
  assert.equal(ui.node('#chat-form').inert, false);
});

test('卡片发送成功后只清空原草稿，不碰期间输入的另一个 Agent 内容', async () => {
  const ui = await renderer(), sending = Promise.withResolvers();
  ui.api.sendAgentMessage = input => { ui.calls.push(['send', input]); return sending.promise; };
  ui.typeChat(a, 'A 正在发送');
  const pending = ui.sendChat(a); await tick();
  ui.typeChat(a, 'A 后来编辑'); ui.typeChat(b, 'B 新草稿');
  sending.resolve({ runId: 'a-run' }); await pending;
  assert.equal(ui.chatDraft(a), 'A 后来编辑');
  assert.equal(ui.chatDraft(b), 'B 新草稿');
});

test('卡片成功发送后清空仍显示原内容的输入框', async () => {
  const ui = await renderer(), input = { value: 'A 成功发送后清理' };
  ui.typeChat(a, input.value); ui.focus(input); ui.attachChatInput(a, input);
  await ui.sendChat(a, input);
  assert.equal(ui.chatDraft(a), '');
  assert.equal(input.value, '');
});

test('BUG-0060：已展开卡片收到被动 toggle 时保留新目标消息框、草稿和焦点', async () => {
  const ui = await renderer();
  await ui.openChat(a);
  ui.node('#toggle-messages').events.click();
  ui.type('新目标仍在编辑');
  const input = ui.node('#message');
  input.focus();
  assert.equal(ui.node('#message-dock').classes.has('open'), true);
  ui.toggleChat(a, true);
  assert.equal(ui.node('#message-dock').classes.has('open'), true);
  assert.equal(ui.node('#message').value, '新目标仍在编辑');
  assert.equal(ui.input(), '新目标仍在编辑');
  ui.toggleChat(a, false);
  assert.equal(ui.node('body').classes.has('agent-chat-open'), false);
  assert.equal(ui.chatDraft(a), '');
});

test('BUG-0006：动画帧延迟时展开卡片对话仍立即聚焦输入框', async () => {
  const ui = await renderer();
  const card = ui.node('#agent-grid').children.find(item => item.dataset.agentId === a);
  const input = ui.node('#card-focus-input');
  card.querySelector = selector => selector === '[data-agent-chat-input]' ? input : null;
  ui.deferAnimationFrames();
  ui.toggleChat(a, true);
  assert.equal(ui.activeElement(), input);
  assert.equal(ui.pendingAnimationFrames(), 0);
});

test('BUG-0063：新建目标发送成功前离开并返回，只清理未编辑的已发送草稿', async () => {
  const ui = await renderer(), pending = Promise.withResolvers();
  ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); return pending.promise; };
  ui.type('A 已发内容');
  const sending = ui.send(); await tick();
  await ui.selectProject(secondProjectId); ui.type('B 保留内容'); await ui.selectProject(projectId);
  pending.resolve({ runId: 'late-success-a' }); await sending;
  assert.equal(ui.input(), '');
  await ui.selectProject(secondProjectId); assert.equal(ui.input(), 'B 保留内容');

  const later = Promise.withResolvers();
  ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); return later.promise; };
  ui.type('第二条提交内容'); const secondSend = ui.send(); await tick();
  await ui.selectProject(secondProjectId); await ui.selectProject(projectId); ui.type('后来编辑的内容');
  later.resolve({ runId: 'late-success-a-2' }); await secondSend;
  assert.equal(ui.input(), '后来编辑的内容');
});

test('BUG-0063：新建目标跨项目往返后迟到成功不留下可重复首发的草稿', async () => {
  const ui = await renderer(), creating = Promise.withResolvers(); let createCalls = 0;
  ui.api.createAgent = async input => { createCalls++; return creating.promise; };
  ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); return { runId: 'late-success-new' }; };
  ui.type('A 首发内容'); const sending = ui.send(); await tick();
  await ui.selectProject(secondProjectId); await ui.selectProject(projectId);
  const created = { ...ui.agents[0], id: 'created-for-late-success' };
  ui.agents.push(created); creating.resolve(created); await sending;
  assert.equal(ui.input(), '');
  assert.equal(createCalls, 1);
  assert.equal(ui.calls.filter(call => call[0] === 'send').length, 1);
  await ui.send();
  assert.equal(createCalls, 1, '成功发送后再次提交空输入不创建第二个 Agent');
});

test('BUG-0061：迟到的成功响应清理重绘后仍连接的输入', async () => {
  const ui = await renderer(), pending = Promise.withResolvers();
  const previousInput = { value: '提交后不应留下' }, currentInput = { value: '提交后不应留下' };
  ui.typeChat(a, previousInput.value); ui.attachChatInput(a, previousInput);
  ui.api.sendAgentMessage = async input => { ui.calls.push(['send', input]); return pending.promise; };
  const sending = ui.sendChat(a, previousInput); await tick();
  ui.attachChatInput(a, currentInput);
  pending.resolve({ runId: 'late-success' }); await sending;
  assert.equal(ui.chatDraft(a), '');
  assert.equal(currentInput.value, '');
});

test('卡片对话的迟到详情在项目切换后不覆盖其他项目', async () => {
  const ui = await renderer(), pending = Promise.withResolvers();
  ui.api.getAgentDetail = input => input.agentId === a ? pending.promise : Promise.resolve({ agent: ui.agents[2], messages: [], runs: [] });
  const loading = ui.openChat(a);
  await ui.selectProject(secondProjectId);
  pending.resolve({ agent: ui.agents[0], messages: [{ role: 'assistant', text: '迟到的 A', at: '2026-10-25T00:00:00Z' }], runs: [] });
  await loading;
  assert.equal(ui.chatMessages(a).length, 0);
  await ui.openChat(c);
  assert.equal(ui.chatMessages(c).length, 0);
});
