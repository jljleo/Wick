import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';

const source = await readFile(new URL('../web/app.js', import.meta.url), 'utf8');
// Execute the production project/chat handlers and refresh loop. DOM and IPC are
// controlled here; the same interactions are also checked in real Electron.
const handlers = source.slice(0, source.indexOf('/* ---------- 设置 ---------- */')).replace(/^import .*;\n/gm, '');
const refresh = source.slice(source.indexOf('async function refresh()'), source.indexOf("$('#project-home').addEventListener"));
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

async function renderer(send = async () => ({ runId: 'run' })) {
  const nodes = new Map();
  const projectNames = [];
  const providerStates = [];
  let agentState = { settings: { provider: 'fixture', model: 'model' }, catalog: [{ id: 'fixture', configured: true, models: [{ id: 'model' }] }], auth: { state: 'idle' } };
  const document = { body: {}, activeElement: null,
    querySelector(selector) {
      if (selector === 'dialog[open]') return null;
      if (!nodes.has(selector)) nodes.set(selector, {
        id: selector.slice(1), value: '', textContent: '', innerHTML: '', disabled: false, dataset: {},
        scrollHeight: 100, scrollTop: 0, clientHeight: 100, events: {},
        classList: { toggle() {} }, setAttribute() {}, hidePopover() {}, matches: () => false, querySelectorAll: () => [],
        focus() { document.activeElement = this; },
        addEventListener(type, handler) { this.events[type] = handler; },
      });
      return nodes.get(selector);
    }, addEventListener() {},
  };
  const projects = [{ id: A, name: 'A', path: '/fixture/a', busy: false }, { id: B, name: 'B', path: '/fixture/b', busy: false }];
  const api = {
    getProjects: async () => projects,
    getProject: async id => ({ ...projects.find(p => p.id === id), messages: [], taskGroups: [{ id: `group-${id}`, title: `${id === A ? 'A' : 'B'} 任务`, createdAt: 'now', updatedAt: 'now', tasks: [] }] }),
    getEvents: async () => [],
    getAgentState: async () => agentState,
    sendManagerMessage: send,
    chooseProjectDirectory: async () => ({ selectionId: 'chosen' }),
    addProject: async () => {
      const added = { id: 'new-project', name: 'New', path: '/fixture/new', busy: false };
      projects.push(added); return added;
    },
    deleteProject: async ({ id }) => { projects.splice(projects.findIndex(p => p.id === id), 1); },
  };
  const switcher = document.querySelector('#project-switcher-name');
  Object.defineProperty(switcher, 'textContent', { set(value) { projectNames.push(value); } });
  const context = vm.createContext({ document, window: { codelead: api },
    localStorage: {}, loadUiSettings: () => ({ restoreLastProject: false }),
    icon: () => '', requestAnimationFrame: fn => fn(), setTimeout: () => 0, clearTimeout() {},
    renderProviders(state) { providerStates.push(state); }, renderModelSelector() {}, confirm: () => true,
  });
  vm.runInContext(`${handlers}\n${refresh}\nglobalThis.controls = {
    refresh, selected: () => selected,
    type(text) { const box = $('#message'); box.focus(); box.value = text; box.events.input(); },
    async select(id) { document.activeElement = $('#project-switcher');
      await $('#project-menu').events.click({ target: { closest: () => ({ dataset: { projectSelect: id } }) } }); },
    send() { return $('#chat-form').events.submit({ preventDefault() {} }); },
    add() { return $('#project-menu').events.click({ target: { closest: () => ({ dataset: { projectAdd: true } }) } }); },
    remove() { return $('#project-menu').events.click({ target: { closest: () => ({ dataset: { projectDelete: true } }) } }); },
    input: () => $('#message').value,
    taskHtml: () => $('#agent-grid').innerHTML,
  };`, context);
  await context.controls.refresh();
  return { ...context.controls, bridge: api, projectNames, setAgentState: state => { agentState = state; }, providerStates: () => providerStates };
}

test('BUG-0042：菜单焦点下切换恢复各项目草稿，轮询不覆盖正在输入的内容', async () => {
  const ui = await renderer();
  ui.type('A 的草稿'); await ui.select(B);
  assert.equal(ui.input(), '');
  ui.type('B 的草稿'); await ui.refresh(); assert.equal(ui.input(), 'B 的草稿');
  await ui.select(A); assert.equal(ui.input(), 'A 的草稿');
  await ui.select(B); assert.equal(ui.input(), 'B 的草稿');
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
  ui.type('原文'); const sending = ui.send(); ui.type('新内容'); ui.type('原文');
  pending.resolve({ runId: 'run' }); await sending;
  assert.equal(ui.input(), '原文');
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
  pending.resolve({ id: A, name: '迟到的旧 A', busy: false, messages: [], taskGroups: [{ id: 'late', title: '迟到任务', createdAt: 'now', updatedAt: 'now', tasks: [] }] });
  await refreshing; await new Promise(resolve => setImmediate(resolve));
  assert.ok(!ui.projectNames.includes('迟到的旧 A'));
  assert.ok(!ui.taskHtml().includes('迟到任务'));
  assert.ok(ui.taskHtml().includes('A 任务'));
  assert.equal(ui.selected(), A);
});

test('BUG-0047：认证 running 阶段仅 auth 内容变化也必须重绘供应商状态', async () => {
  const ui = await renderer();
  const before = ui.providerStates().length;
  ui.setAgentState({
    settings: { provider: 'fixture', model: 'model' },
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

function taskPanel() {
  const document = { body: {}, activeElement: null };
  const area = { scrollTop: 0 };
  const empty = {};
  let cards = [], html = '', writes = 0;
  const grid = {
    dataset: {},
    get innerHTML() { return html; },
    set innerHTML(value) {
      if (cards.some(card => card.summary === document.activeElement)) document.activeElement = document.body;
      html = value; writes++;
      cards = [...value.matchAll(/data-task-id="([^"]+)"/g)].map(match => {
        const card = { dataset: { taskId: match[1] } };
        card.details = { open: false, closest: () => card };
        card.summary = { matches: selector => selector === '.task-details > summary', closest: () => card,
          focus() { document.activeElement = this; } };
        card.querySelector = selector => selector === '.task-details' ? card.details : card.summary;
        return card;
      });
    },
    querySelectorAll(selector) {
      if (selector === '.task-card') return cards;
      if (selector === '.task-details[open]') return cards.filter(card => card.details.open).map(card => card.details);
      throw new Error(`Unexpected selector: ${selector}`);
    },
  };
  const context = vm.createContext({ document, $: selector => ({ '#agent-grid': grid, '#agent-empty': empty, '#agent-area': area })[selector],
    escape: value => String(value ?? ''),
  });
  vm.runInContext(`let current = null;
    ${source.slice(source.indexOf('function taskOrder('), source.indexOf('/* ---------- 渲染 ---------- */'))}
    globalThis.update = value => { current = value; renderTasks(); };`, context);
  const plan = (id = A, title = '初始标题') => ({ id, taskGroups: [{ id: 'group', title: '任务组', tasks: [
    { id: 'task', title, description: '说明', dependsOn: [], createdAt: 'now' },
  ] }] });
  return { update: context.update, plan, grid, area, document, card: () => cards[0], writes: () => writes };
}

test('BUG-0051：任务数据不变时轮询或聊天刷新保留详情节点、展开、焦点和滚动', () => {
  const ui = taskPanel();
  ui.update(ui.plan());
  const card = ui.card(); card.details.open = true; card.summary.focus(); ui.area.scrollTop = 120;
  const writes = ui.writes();
  ui.update({ ...ui.plan(), busy: true, messages: [{ text: '新的流式消息' }] });
  assert.equal(ui.writes(), writes);
  assert.equal(ui.card(), card);
  assert.equal(ui.card().details.open, true);
  assert.equal(ui.document.activeElement, card.summary);
  assert.equal(ui.area.scrollTop, 120);
});

test('BUG-0051：任务更新保留当前详情与焦点，切换项目不继承同 ID 展开状态', () => {
  const ui = taskPanel();
  ui.update(ui.plan()); ui.card().details.open = true; ui.card().summary.focus(); ui.area.scrollTop = 120;
  ui.update(ui.plan(A, '修改后的标题'));
  assert.ok(ui.grid.innerHTML.includes('修改后的标题'));
  assert.equal(ui.card().details.open, true);
  assert.equal(ui.document.activeElement, ui.card().summary);
  assert.equal(ui.area.scrollTop, 120);
  ui.update(ui.plan(B));
  assert.equal(ui.card().details.open, false);
  assert.equal(ui.document.activeElement, ui.document.body);
});
