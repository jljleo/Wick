import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readWebSource } from './web-source.ts';
import { readFile } from 'node:fs/promises';

test('目标工作区只保留新目标入口，执行信息收进卡片详情', async () => {
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  for (const obsolete of ['Agent 工作台', '还没有 Agent', '发送给', '新建 Agent', 'id="new-agent"', 'id="agent-target-picker"', 'id="open-message-history"', 'id="close-composer"']) {
    assert.ok(!html.includes(obsolete), `主界面仍包含 ${obsolete}`);
  }
  assert.match(html, /<h1>群聊<\/h1>/);
  assert.match(html, /<h1>任务卡片<\/h1>/);
  const app = await readFile(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.match(app, /你想完成什么/);
});

test('BUG-0015：卡片对话展开状态不能隐藏唯一的新目标入口', async () => {
  const css = await readFile(new URL('../web/style.css', import.meta.url), 'utf8');
  assert.equal(/body\.agent-chat-open[^{}]*#message-dock[^{}]*\{[^}]*display:\s*none/.test(css), false);
});

const source = await readWebSource(new URL('../web/app.js', import.meta.url));
// Execute the production project/chat handlers and refresh loop. DOM and IPC are
// controlled here; the same interactions are also checked in real Electron.
const handlers = source.slice(0, source.indexOf('/* ---------- 设置 ---------- */')).replace(/^import .*;\n/gm, '');
const refresh = source.slice(source.indexOf('async function refresh()'), source.indexOf("$('#project-home').addEventListener"));
const projectHome = source.slice(source.indexOf("$('#project-home').addEventListener"), source.indexOf('// 静态控件'));
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

async function renderer(send = async () => ({ runId: 'run' })) {
  const nodes = new Map();
  const projectNames = [];
  const providerStates = [];
  const documentEvents = {};
  const windowEvents = {};
  let agentState = { settings: { version: 3, agent: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 }, catalog: [{ id: 'fixture', configured: true, models: [{ id: 'model' }] }], auth: { state: 'idle' } };
  const document = { body: null, activeElement: null,
    querySelector(selector) { if (selector === 'dialog[open]') return [...nodes.values()].find(node => node.open) ?? null; if (!nodes.has(selector)) nodes.set(selector, makeNode(selector)); return nodes.get(selector); },
    createElement: () => makeNode(null), addEventListener(type, handler) { documentEvents[type] = handler; },
  };
  function makeNode(selector) {
    let html = '';
    const value = {
      id: selector?.slice(1), value: '', textContent: '', disabled: false, dataset: {}, children: [], buttons: [], isConnected: true,
      scrollHeight: 100, scrollTop: 0, clientHeight: 100, events: {}, attributes: {}, classes: new Set(), hidden: selector?.endsWith('-popover'), inert: false,
      classList: { toggle(name, enabled) { enabled ? value.classes.add(name) : value.classes.delete(name); } },
      setAttribute(name, text) { this.attributes[name] = text; }, hidePopover() {}, matches: () => false, querySelectorAll: () => [],
      focus() { document.activeElement = this; }, addEventListener(type, handler) { this.events[type] = handler; },
      showModal() { this.open = true; }, close() { this.open = false; this.events.close?.(); },
      contains(item) { return item === this || item === this.executionSummary || this.buttons.includes(item) || this.children.some(child => child.contains(item)); },
      querySelector(query) {
        if (query === '.agent-name') return this.buttons.find(button => button.dataset.agentAction === 'message');
        if (query === '.agent-execution') return this.execution ?? null;
        if (query === '.agent-execution > summary') return this.executionSummary ?? null;
        const action = query.match(/data-agent-action="([^"]+)"/)?.[1];
        return this.buttons.find(button => button.dataset.agentAction === action && (!query.includes(':not(:disabled)') || !button.disabled)) ?? null;
      },
      append(child) { this.children.push(child); child.remove = () => { if (child.contains(document.activeElement)) document.activeElement = document.body; child.isConnected = false; this.children = this.children.filter(item => item !== child); }; },
    };
    Object.defineProperty(value, 'innerHTML', { get: () => html, set(text) {
      if (value.contains(document.activeElement)) document.activeElement = document.body;
      for (const button of value.buttons) button.isConnected = false;
      if (value.executionSummary) value.executionSummary.isConnected = false;
      for (const child of value.children) child.isConnected = false;
      html = text; value.children = [];
      value.execution = text.includes('<details class="agent-execution"') ? { open: false } : null;
      value.executionSummary = value.execution ? makeNode(null) : null;
      value.buttons = [...text.matchAll(/<button\b([^>]*data-agent-action="([^"]+)"[^>]*)>/g)].map(match => ({
        dataset: { agentAction: match[2] }, disabled: /\bdisabled\b/.test(match[1]), isConnected: true, focus() { document.activeElement = this; },
      }));
    } });
    return value;
  }
  document.body = makeNode('body');
  const projects = [{ id: A, name: 'A', path: '/fixture/a', busy: false }, { id: B, name: 'B', path: '/fixture/b', busy: false }];
  const model = { provider: 'fixture', model: 'model', thinkingLevel: 'medium' };
  const agentLists = new Map();
  const forProject = id => {
    if (!agentLists.has(id)) agentLists.set(id, [{ id: `agent-${id}`, title: `${id === A ? 'A' : 'B'} Agent`, projectId: id, model, status: 'idle', pid: 123, action: '等待消息', error: null, exitReason: null, lastRunId: null }]);
    return agentLists.get(id);
  };
  const api = {
    getProjects: async () => projects,
    getProject: async id => ({ ...projects.find(p => p.id === id), messages: [], taskGroups: [], agents: forProject(id).map(agent => ({ ...agent })) }),
    getAgentDetail: async ({ id, agentId }) => ({ agent: { ...forProject(id).find(agent => agent.id === agentId) }, messages: [], runs: [] }),
    getEvents: async () => [],
    getAgentState: async () => agentState,
    sendAgentMessage: send,
    createAgent: async ({ id, title }) => { const created = { ...forProject(id)[0], id: `new-${id}-${forProject(id).length}`, title, status: 'exited', pid: null }; forProject(id).push(created); return created; },
    chooseProjectDirectory: async () => ({ selectionId: 'chosen' }),
    addProject: async () => { const added = { id: 'new-project', name: 'New', path: '/fixture/new', busy: false }; projects.push(added); return added; },
    deleteProject: async ({ id }) => { projects.splice(projects.findIndex(p => p.id === id), 1); },
  };
  const switcher = document.querySelector('#project-switcher-name');
  Object.defineProperty(switcher, 'textContent', { set(value) { projectNames.push(value); } });
  const context = vm.createContext({ document, documentEvents, windowEvents, window: { goallead: api, addEventListener(type, handler) { windowEvents[type] = handler; } },
    localStorage: {}, loadUiSettings: () => ({ restoreLastProject: false }),
    icon: () => '', requestAnimationFrame: fn => fn(), setTimeout: () => 0, clearTimeout() {},
    renderProviders(state) { providerStates.push(state); }, renderModelSelector() {}, thinkingLabels: { medium: 'Medium' }, confirm: () => true,
  });
  vm.runInContext(`${handlers}\n${refresh}\n${projectHome}\nglobalThis.controls = {
    refresh, selected: () => selected,
    type(text) { const box = $('#message'); box.focus(); box.value = text; box.events.input(); },
    async select(id) { document.activeElement = $('#project-switcher');
      await $('#project-menu').events.click({ target: { closest: () => ({ dataset: { projectSelect: id } }) } }); },
    send() { return $('#chat-form').events.submit({ preventDefault() {} }); },
    add() { return $('#project-menu').events.click({ target: { closest: () => ({ dataset: { projectAdd: true } }) } }); },
    remove() { return $('#project-menu').events.click({ target: { closest: () => ({ dataset: { projectDelete: true } }) } }); },
    input: () => $('#message').value,
    cardHtml: () => [...$('#agent-grid').children].map(card => card.innerHTML).join(''),
    cards: () => [...$('#agent-grid').children],
    openComposer() { $('#toggle-messages').events.click(); },
    closeComposer() { controls.outsidePointer(); },
    outsidePointer(target = { closest: selector => selector === '#agent-area' ? {} : null }) { documentEvents.pointerdown({ target }); },
    clickCardTitle(id) {
      const card = $('#agent-grid').children.find(item => item.dataset.agentId === id);
      const button = card.querySelector('[data-agent-action="message"]');
      button.closest = () => card;
      return $('#agent-grid').events.click({ target: { closest: () => button } });
    },
    chatOpen(id) { return openAgentChats.has(selected + '/' + id + '/conversation'); },
    home() { $('#project-home').events.click(); },
    resize() { windowEvents.resize?.(); },
    escape() { documentEvents.keydown({ key: 'Escape', preventDefault() {} }); },
    node: selector => $(selector),
    focused: () => document.activeElement?.id,
  };`, context);
  await context.controls.refresh();
  return { ...context.controls, bridge: api, projectNames, setAgentState: state => { agentState = state; }, providerStates: () => providerStates, agents: forProject, document };
}

test('BUG-0042：菜单焦点下切换恢复各项目草稿，轮询不覆盖正在输入的内容', async () => {
  const ui = await renderer();
  ui.type('A 的草稿'); await ui.select(B);
  assert.equal(ui.input(), '');
  ui.type('B 的草稿'); await ui.refresh(); assert.equal(ui.input(), 'B 的草稿');
  await ui.select(A); assert.equal(ui.input(), 'A 的草稿');
  await ui.select(B); assert.equal(ui.input(), 'B 的草稿');
});

test('BUG-0013：消息框展开后气泡仍可点击收起，保留草稿与焦点', async () => {
  const ui = await renderer();
  ui.type('尚未发送的草稿'); ui.openComposer();
  assert.equal(ui.node('#message-dock').classes.has('open'), true);
  assert.equal(ui.node('#toggle-messages').hidden, false);
  assert.equal(ui.node('#toggle-messages').attributes['aria-label'], '收起消息框');
  assert.equal(ui.node('#chat-form').inert, false);
  ui.openComposer();
  assert.equal(ui.node('#message-dock').classes.has('open'), false);
  assert.equal(ui.node('#toggle-messages').hidden, false);
  assert.equal(ui.node('#chat-form').inert, true);
  assert.equal(ui.node('#chat-form').attributes['aria-hidden'], 'true');
  assert.equal(ui.input(), '尚未发送的草稿');
  assert.equal(ui.focused(), 'toggle-messages');
});

test('空消息与纯空白消息禁用发送，输入实际内容后立即可用', async () => {
  const ui = await renderer();
  assert.equal(ui.node('#send').disabled, true);
  ui.type('   \n  '); assert.equal(ui.node('#send').disabled, true);
  ui.type('实际内容'); assert.equal(ui.node('#send').disabled, false);
  ui.type(''); assert.equal(ui.node('#send').disabled, true);
});

test('Escape 先收起模型菜单，再将消息框缩回圆形', async () => {
  const ui = await renderer(); ui.openComposer();
  ui.node('#model-popover').hidden = false;
  ui.escape();
  assert.equal(ui.node('#model-popover').hidden, true);
  assert.equal(ui.node('#message-dock').classes.has('open'), true);
  ui.node('#thinking-popover').hidden = false;
  ui.escape();
  assert.equal(ui.node('#thinking-popover').hidden, true);
  assert.equal(ui.node('#message-dock').classes.has('open'), true);
  ui.escape();
  assert.equal(ui.node('#toggle-messages').hidden, false);
  assert.equal(ui.node('#message-dock').classes.has('open'), false);
});

test('BUG-0004：项目图标打开项目菜单而不是消息框', async () => {
  const ui = await renderer();
  let projectMenuClicks = 0;
  ui.node('#project-switcher').click = () => { projectMenuClicks++; };
  ui.home();
  assert.equal(projectMenuClicks, 1);
  assert.equal(ui.node('#message-dock').classes.has('open'), false);
});

test('没有项目时打开消息框，焦点落在模型设置，外部点击可收起', async () => {
  const ui = await renderer(); ui.bridge.getProjects = async () => [];
  await ui.refresh(); ui.openComposer();
  assert.equal(ui.node('#message').disabled, true);
  assert.equal(ui.focused(), 'model-trigger');
  ui.closeComposer(); assert.equal(ui.focused(), 'toggle-messages');
});

test('外部空白收起消息框，但消息框、模型弹层和模态框内部点击不会误收起', async () => {
  const ui = await renderer(); ui.openComposer(); ui.type('保留这份新目标草稿');
  for (const selector of ['#message-dock', '#model-popover', '#thinking-popover', 'dialog[open]']) {
    const inside = {};
    ui.outsidePointer({ closest: query => query.split(', ').includes(selector) ? inside : null });
    assert.equal(ui.node('#message-dock').classes.has('open'), true, selector);
    assert.equal(ui.input(), '保留这份新目标草稿');
  }
  ui.outsidePointer();
  assert.equal(ui.node('#message-dock').classes.has('open'), false);
  assert.equal(ui.input(), '保留这份新目标草稿');
});

test('消息发送确认后缩回圆形，迟到应答不收起另一项目的新消息框', async () => {
  const pending = Promise.withResolvers(); const ui = await renderer(() => pending.promise);
  ui.openComposer(); ui.type('A 已发送'); const sending = ui.send();
  await ui.select(B); ui.type('B 新草稿');
  pending.resolve({ runId: 'run' }); await sending;
  assert.equal(ui.node('#message-dock').classes.has('open'), true);
  assert.equal(ui.input(), 'B 新草稿');
  await ui.select(A); ui.type('再次发送'); await ui.send();
  assert.equal(ui.node('#message-dock').classes.has('open'), false);
});

test('BUG-0043：迟到的成功应答只清理已发送项目，保留另一项目新草稿', async () => {
  const pending = Promise.withResolvers();
  const ui = await renderer(() => pending.promise);
  ui.type('A 已发送'); const sending = ui.send();
  await ui.select(B); ui.type('B 新草稿');
  pending.resolve({ runId: 'run' }); await sending;
  assert.equal(ui.input(), 'B 新草稿');
  await ui.select(A); assert.equal(ui.input(), '');
});

test('BUG-0043：发送期间同项目继续输入再改回原文，也不能被旧应答清空', async () => {
  const pending = Promise.withResolvers();
  const ui = await renderer(() => pending.promise);
  ui.openComposer();
  ui.type('原文'); const sending = ui.send(); ui.type('新内容'); ui.type('原文');
  pending.resolve({ runId: 'run' }); await sending;
  assert.equal(ui.input(), '原文');
  assert.equal(ui.node('#message-dock').classes.has('open'), true);
});

test('BUG-0043：发送失败不丢失提交项目及后来选中项目的草稿', async () => {
  const pending = Promise.withResolvers();
  const ui = await renderer(() => pending.promise);
  ui.type('A 失败草稿'); const sending = ui.send(); await ui.select(B); ui.type('B 新草稿');
  pending.reject(new Error('发送失败')); await sending;
  assert.equal(ui.input(), 'B 新草稿');
  await ui.select(A); assert.equal(ui.input(), 'A 失败草稿');
});

test('快速 A→B→A 后迟到的旧刷新不得重新应用旧项目详情', async () => {
  const ui = await renderer();
  const pending = Promise.withResolvers();
  const original = ui.bridge.getProject;
  let held = false;
  ui.bridge.getProject = id => {
    if (!held) { held = true; return pending.promise; }
    return original(id);
  };
  const refreshing = ui.refresh();
  await new Promise(resolve => setImmediate(resolve));
  await ui.select(B); await ui.select(A);
  pending.resolve({ id: A, name: '迟到的旧 A', busy: false, messages: [], taskGroups: [], agents: [{ ...ui.agents(A)[0], title: '迟到 Agent' }] });
  await refreshing; await new Promise(resolve => setImmediate(resolve));
  assert.ok(!ui.projectNames.includes('迟到的旧 A'));
  assert.ok(!ui.cardHtml().includes('迟到 Agent'));
  assert.ok(ui.cardHtml().includes('A Agent'));
  assert.equal(ui.selected(), A);
});

test('BUG-0047：认证 running 阶段仅 auth 内容变化也必须重绘供应商状态', async () => {
  const ui = await renderer();
  const before = ui.providerStates().length;
  ui.setAgentState({
    settings: { version: 3, agent: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 },
    catalog: [{ id: 'fixture', configured: true, models: [{ id: 'model' }] }],
    authProvider: 'fixture',
    auth: { state: 'running', message: '请在浏览器完成授权', url: 'https://example.invalid/auth', code: null, prompt: null },
    locked: true,
  });
  await ui.refresh();
  assert.ok(ui.providerStates().length > before);
  assert.equal(ui.providerStates().at(-1).auth.message, '请在浏览器完成授权');
});

test('BUG-0042：添加与删除项目也通过同一切换边界恢复草稿', async () => {
  const ui = await renderer();
  ui.type('A 草稿'); await ui.add();
  assert.equal(ui.selected(), 'new-project'); assert.equal(ui.input(), '');
  ui.type('新增项目草稿'); await ui.select(A); assert.equal(ui.input(), 'A 草稿');
  await ui.select(B); ui.type('B 草稿'); await ui.select('new-project'); await ui.remove();
  assert.equal(ui.selected(), A); assert.equal(ui.input(), 'A 草稿');
  await ui.select(B); assert.equal(ui.input(), 'B 草稿');
});

test('BUG-0051：Agent 数据不变时轮询或聊天事件保留卡片、操作焦点和滚动', async () => {
  const ui = await renderer();
  const card = ui.cards()[0], button = card.querySelector('[data-agent-action="exit"]');
  button.focus(); ui.node('#agent-area').scrollTop = 120;
  ui.bridge.getEvents = async () => [{ id: 1, agentId: card.dataset.agentId, runId: 'stream-run', kind: 'message', text: '新的流式消息' }];
  await ui.refresh();
  assert.equal(ui.cards()[0], card);
  assert.equal(ui.document.activeElement, button);
  assert.equal(ui.node('#agent-area').scrollTop, 120);
});

test('BUG-0051：Agent 更新保持相应操作焦点，其他卡片保持原 DOM；项目切换不继承焦点', async () => {
  const ui = await renderer();
  ui.agents(A).push({ ...ui.agents(A)[0], id: 'second-agent', title: '第二 Agent' }); await ui.refresh();
  const [first, second] = ui.cards(); first.querySelector('[data-agent-action="exit"]').focus();
  ui.node('#agent-area').scrollTop = 120;
  ui.agents(A)[0].action = '更新后的真实动作'; await ui.refresh();
  assert.equal(ui.cards()[0], first); assert.equal(ui.cards()[1], second);
  assert.match(first.innerHTML, /更新后的真实动作/);
  assert.equal(ui.document.activeElement, first.querySelector('[data-agent-action="exit"]'));
  assert.equal(ui.node('#agent-area').scrollTop, 120);
  await ui.select(B);
  assert.notEqual(ui.cards()[0], first);
  assert.notEqual(ui.document.activeElement, first.querySelector('[data-agent-action="exit"]'));
});

test('BUG-0010：执行详情摘要聚焦时，卡片更新保留展开状态和焦点', async () => {
  const ui = await renderer();
  const card = ui.cards()[0], summary = card.querySelector('.agent-execution > summary');
  card.querySelector('.agent-execution').open = true;
  summary.focus();
  ui.agents(A)[0].action = '执行详情打开时更新动作';
  await ui.refresh();
  assert.equal(ui.node('#app-error').hidden, true, ui.node('#app-error').textContent);
  assert.match(card.innerHTML, /执行详情打开时更新动作/);
  assert.equal(card.querySelector('.agent-execution').open, true);
  assert.equal(summary.isConnected, false);
  assert.equal(ui.document.activeElement, card.querySelector('.agent-execution > summary'));
});

test('BUG-0012：发送等待期间已收起消息框，迟到成功不夺走当前焦点', async () => {
  const pending = Promise.withResolvers(); const ui = await renderer(() => pending.promise);
  ui.openComposer(); ui.type('收起后等待发送确认'); const sending = ui.send();
  ui.escape(); ui.node('#open-settings').focus();
  pending.resolve({ runId: 'late-after-close' }); await sending;
  assert.equal(ui.node('#message-dock').classes.has('open'), false);
  assert.equal(ui.focused(), 'open-settings');
});

test('认证配置锁禁止发送，解锁后恢复；消息草稿保持', async () => {
  const ui = await renderer(); ui.type('等待认证完成后发送');
  const base = { settings: { version: 3, agent: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' }, timeoutMinutes: 5, maxTurns: 16 }, catalog: [{ id: 'fixture', configured: true, models: [{ id: 'model' }] }] };
  ui.setAgentState({ ...base, configurationLocked: true, auth: { state: 'running' } }); await ui.refresh();
  assert.equal(ui.node('#send').disabled, true); assert.equal(ui.input(), '等待认证完成后发送');
  ui.setAgentState({ ...base, configurationLocked: false, auth: { state: 'idle' } }); await ui.refresh();
  assert.equal(ui.node('#send').disabled, false); assert.equal(ui.input(), '等待认证完成后发送');
});

test('底部模型与思考等级只配置新目标，认证锁仍可禁用', () => {
  const nodes = new Map();
  const $ = selector => { if (!nodes.has(selector)) nodes.set(selector, { value: '', textContent: '', innerHTML: '', disabled: false, title: '', dataset: {}, setAttribute() {} }); return nodes.get(selector); };
  const state = { settings: { version: 3, agent: { provider: 'fixture', model: 'default', thinkingLevel: 'low' } }, catalog: [{ id: 'fixture', name: 'Fixture', configured: true, models: [
    { id: 'default', name: '新目标默认模型', thinkingLevels: ['low', 'medium'] },
  ] }], locked: false, configurationLocked: false };
  const context = vm.createContext({ $, escape: value => String(value), modelSavePending: false, settingsChoices: { sync() {} }, modelReady: () => true, activeModel: () => ({ provider: 'fixture', model: 'default', thinkingLevel: 'medium' }) });
  vm.runInContext(`let defaultModelSignature = '', modelListSignature = '', thinkingListSignature = '';
    ${source.slice(source.indexOf('function modelKey('), source.indexOf('function maybeAutoOpenProviderAuth('))}
    globalThis.show = renderModelSelector;`, context);
  context.show(state);
  assert.equal($('#agent-model-select').value, 'fixture/default');
  assert.equal($('#model-trigger-label').textContent, '新目标默认模型');
  assert.equal($('#thinking-trigger-value').textContent, '中');
  assert.equal($('#thinking-trigger').disabled, false);
  assert.match($('#model-list').innerHTML, /data-model="default" >/);
});

test('模型和思考菜单的迟到点击不得改写认证锁下的默认配置', async () => {
  const nodes = new Map(), calls = [];
  const $ = selector => { if (!nodes.has(selector)) nodes.set(selector, { events: {}, addEventListener(name, handler) { this.events[name] = handler; } }); return nodes.get(selector); };
  const state = { settings: { version: 3, agent: { provider: 'fixture', model: 'model', thinkingLevel: 'medium' } }, catalog: [{ id: 'fixture', configured: true, models: [{ id: 'model', thinkingLevels: ['low', 'medium'] }] }], configurationLocked: false };
  const context = vm.createContext({ $, window: { goallead: { selectModel: async value => { calls.push(value); return state; } } }, configurationBlockReason: state => state.locked || state.configurationLocked ? '配置锁定' : '', modelSavePending: false, setModelPickerOpen() {}, render() {}, toast() {}, openSettings() {} });
  vm.runInContext(`let modelState = ${JSON.stringify(state)};
    ${source.slice(source.indexOf("$('#model-list').addEventListener"), source.indexOf("$('#manage-providers').addEventListener"))}
    globalThis.lock = value => { modelState.configurationLocked = value; };`, context);
  const option = { dataset: { provider: 'fixture', model: 'model', thinkingLevel: 'low' } };
  const event = { target: { closest: selector => selector === '#connect-first-provider' ? null : option } };
  context.lock(true);
  await $('#model-list').events.click(event); await $('#thinking-list').events.click(event);
  assert.equal(calls.length, 0);
});
