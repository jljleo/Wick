import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { readWebSource } from './web-source.ts';

const source = await readWebSource(new URL('../web/model-settings.js', import.meta.url));
const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
const escape = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);

function stateWith(selection = { provider: 'fixture', model: 'one', thinkingLevel: 'medium' }) {
  return {
    settings: { version: 3, agent: selection },
    catalog: [{ id: 'fixture', name: '合成供应商', configured: true, models: [
      { id: 'one', name: '模型一', thinkingLevels: ['low', 'medium', 'high'] },
      { id: 'two', name: '模型二', thinkingLevels: ['low', 'medium'] },
    ] }],
    auth: { state: 'idle' }, locked: false, configurationLocked: false,
  };
}

test('BUG-0018：设置页模型、思考等级和认证选项接入统一应用内选择器', () => {
  for (const id of ['agent-model-select', 'agent-thinking-select', 'provider-auth-select']) {
    const select = html.match(new RegExp(`<select[^>]*id="${id}"[^>]*>`))?.[0];
    assert.ok(select, `${id} 保留配置状态控件`);
    const prefix = html.slice(0, html.indexOf(select));
    assert.match(prefix.slice(prefix.lastIndexOf('<div'), prefix.length), /class="[^"]*settings-choice/, `${id} 使用共享选择器包装`);
    assert.match(select, /\shidden(?:\s|>)/, `${id} 的原生控件仅保存状态`);
  }
});

test('BUG-0020：模型未选择、无模型和原选择不可用分别显示，思考等级不出现英文 Off', () => {
  const nodes = new Map();
  const $ = selector => {
    if (!nodes.has(selector)) nodes.set(selector, { innerHTML: '', value: '', disabled: false, dataset: {}, setAttribute() {} });
    return nodes.get(selector);
  };
  const context = vm.createContext({ $, escape, modelSavePending: false, settingsChoices: { sync() {} } });
  vm.runInContext(source.slice(source.indexOf('function modelKey('), source.indexOf('function renderModelSelector(')), context);

  const unset = stateWith({ provider: '', model: '', thinkingLevel: '' });
  context.renderSettingsModelSelection(unset, 'agent', context.availableModels(unset));
  assert.match($('#agent-model-select').innerHTML, /尚未选择模型/);
  assert.equal($('#agent-model-select').value, '');

  const empty = stateWith({ provider: 'missing', model: 'gone', thinkingLevel: '' });
  empty.catalog = [];
  context.renderSettingsModelSelection(empty, 'agent', []);
  assert.match($('#agent-model-select').innerHTML, /无可用模型/);
  assert.doesNotMatch($('#agent-thinking-select').innerHTML, />Off</);

  const stale = stateWith({ provider: 'missing', model: 'removed', thinkingLevel: '' });
  context.renderSettingsModelSelection(stale, 'agent', context.availableModels(stale));
  assert.match($('#agent-model-select').innerHTML, /原选择不可用/);
  assert.match($('#agent-model-select').innerHTML, /missing\/removed/);
  assert.equal($('#agent-model-select').value, '');

  const single = stateWith();
  single.catalog[0].models = [{ id: 'one', name: '唯一模型', thinkingLevels: ['low'] }];
  context.renderSettingsModelSelection(single, 'agent', context.availableModels(single));
  assert.equal($('#agent-thinking-select').disabled, true, '单一思考等级在设置页同样不可操作');
});

test('BUG-0021：模型与思考等级保存失败在通用页显示，并恢复最后正确配置', async () => {
  for (const kind of ['model', 'thinking']) {
    const nodes = new Map();
    const $ = selector => {
      if (!nodes.has(selector)) nodes.set(selector, { value: '', textContent: '', hidden: true, disabled: false, dataset: {}, setAttribute() {} });
      return nodes.get(selector);
    };
    const state = stateWith();
    let savedState = state;
    const calls = [];
    const functions = source.slice(source.indexOf('async function updateSettingsModel('), source.indexOf("for (const role of ['agent'])"));
    const context = vm.createContext({
      $, modelState: state, calls, document: { activeElement: { getClientRects: () => [{}] } },
      window: { goallead: { selectModel: async value => { calls.push(value); throw new Error('合成保存失败'); } } },
      findConfiguredModel: value => value === 'fixture/two' ? { provider: 'fixture', model: 'two', levels: ['low', 'medium'] } : null,
      refresh: async () => {}, renderModelSelector() {
        $('#agent-model-select').value = 'fixture/one';
        $('#agent-thinking-select').value = 'medium';
      },
      configurationBlockReason: state => state.locked ? '任务进行中' : state.configurationLocked ? '设置进行中' : '',
      syncChoiceState(select, disabled, reason) { select.disabled = disabled; select.dataset.disabledReason = reason; },
      settingsChoices: { sync() {} },
      settingsError(message = '') { $('#settings-error').textContent = message; $('#settings-error').hidden = !message; },
      settingsModelError(message = '') { $('#settings-model-error').textContent = message; $('#settings-model-error').hidden = !message; },
    });
    vm.runInContext(`let defaultModelSignature = '', signature = '', modelSavePending = false;\n${functions}`, context);
    if (kind === 'model') {
      $('#agent-model-select').value = 'fixture/two';
      await context.updateSettingsModel('agent');
    } else {
      $('#agent-thinking-select').value = 'low';
      await context.updateSettingsThinking('agent');
    }
    assert.equal(calls.length, 1);
    assert.equal($('#settings-model-error').hidden, false, kind);
    assert.equal($('#settings-model-error').textContent, '合成保存失败', kind);
    assert.equal($('#settings-error').hidden, true, `${kind} 错误不写入供应商分类`);
    assert.equal($('#agent-model-select').value, 'fixture/one', `${kind} 保留正确模型`);
    assert.equal($('#agent-thinking-select').value, 'medium', `${kind} 保留正确思考等级`);
    assert.equal(savedState, state);
  }
});

function composerFixture(save = async value => value) {
  const nodes = new Map();
  const documentEvents = {};
  const windowEvents = {};
  const document = {
    activeElement: null,
    querySelector(selector) { return node(selector); },
    addEventListener(type, handler) { documentEvents[type] = handler; },
  };
  function node(selector) {
    if (selector && nodes.has(selector)) return nodes.get(selector);
    const value = {
      id: selector?.slice(1) ?? '', value: '', textContent: '', innerHTML: '', title: '', style: {}, dataset: {},
      hidden: selector?.endsWith('-popover') ?? false, disabled: false, events: {}, attributes: {}, children: [],
      addEventListener(type, handler) { this.events[type] = handler; },
      setAttribute(name, text) { this.attributes[name] = String(text); },
      getAttribute(name) { return this.attributes[name] ?? null; },
      removeAttribute(name) { delete this.attributes[name]; },
      focus() { if (!this.disabled) document.activeElement = this; },
      click() { return this.events.click?.({ target: this }); },
      contains(target) { return target === this || this.children.some(child => child.contains(target)); },
      getBoundingClientRect() { return { left: 100, right: 200, top: 500, bottom: 530, width: 100, height: 30 }; },
      querySelector() { return null; }, querySelectorAll() { return []; },
    };
    if (selector) nodes.set(selector, value);
    return value;
  }
  const $ = selector => document.querySelector(selector);
  const modelOptions = ['one', 'two'].map((id, index) => {
    const option = node(`#model-option-${index}`);
    option.dataset = { provider: 'fixture', model: id };
    option.closest = selector => selector === '[data-provider]' ? option : null;
    return option;
  });
  const thinkingOptions = ['low', 'medium', 'high'].map(level => {
    const option = node(`#thinking-option-${level}`);
    option.dataset = { thinkingLevel: level };
    option.closest = selector => selector === '[data-thinking-level]' ? option : null;
    return option;
  });
  for (const [list, options] of [[$('#model-list'), modelOptions], [$('#thinking-list'), thinkingOptions]]) {
    list.children = options;
    list.querySelectorAll = selector => selector.includes(':not(:disabled)') ? options.filter(option => !option.disabled) : options;
    list.querySelector = selector => selector.includes('.selected') ? options.find(option => option.classSelected) ?? options[0] : options[0];
  }
  $('#model-popover').children = [$('#model-search'), $('#model-list'), $('#manage-providers')];
  $('#thinking-popover').children = [$('#thinking-list')];
  modelOptions[0].classSelected = true;
  thinkingOptions[1].classSelected = true;
  for (const option of [...modelOptions, ...thinkingOptions]) {
    option.click = () => (option.dataset.provider ? $('#model-list') : $('#thinking-list')).events.click({ target: option });
  }
  let state = stateWith();
  const modelCalls = [];
  const context = vm.createContext({
    document,
    window: {
      goallead: { selectModel: async value => {
        modelCalls.push(value);
        const next = await save(value);
        state = next?.catalog ? next : { ...state, settings: value };
        return state;
      } },
      addEventListener(type, handler) { windowEvents[type] = handler; },
    },
    $, escape, innerWidth: 1024, innerHeight: 720, icon: () => '', toast() {}, openSettings() {}, confirm: () => true,
    activeModel: () => state.settings.agent,
    modelReady: selection => {
      const provider = state.catalog.find(item => item.id === selection?.provider);
      return !!provider?.configured && provider.models.some(model => model.id === selection?.model);
    },
    render() {}, refresh: async () => {}, settingsError() {}, settingsModelError() {},
    settingsChoices: { sync() {} }, renderProviderList: () => '', renderProviderMethods: () => '',
    renderProviderDisconnectDialog: () => '',
  });
  const modelRegion = source.slice(source.indexOf('function modelKey('), source.indexOf('\n\napplyUiSettings();'));
  vm.runInContext(`let modelState = ${JSON.stringify(state)};
    let providerPromptSignature = '', providerCardsSignature = '', providerMethodsSignature = '';
    let modelListSignature = '', thinkingListSignature = '', defaultModelSignature = '', signature = '';
    let providerDetailId = null, providerAuthObserved = false, providerConnecting = false, providerAutoOpenedAuthUrl = '';
    let modelSavePending = false;
    let composerSelection = modelState.settings.agent;
    ${modelRegion}
    render = () => renderModelSelector(modelState);
    globalThis.controls = {
      render() { renderModelSelector(modelState); },
      setModelPickerOpen, updateSettingsModel, updateSettingsThinking,
      state: () => modelState,
      selection: () => composerSelection,
    };`, context);
  context.controls.render();
  return { $, document, documentEvents, windowEvents, modelOptions, thinkingOptions, modelCalls, controls: context.controls };
}

function key(target, key, more = {}) {
  const event = { key, shiftKey: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, defaultPrevented: false, ...more };
  const handler = target.events.keydown;
  assert.equal(typeof handler, 'function', `${target.id} 应处理 ${key}`);
  handler(event);
  return event;
}

test('新建任务模型选择只更新本次草稿，不保存全局默认', async () => {
  const ui = composerFixture();
  const before = structuredClone(ui.controls.state().settings.agent);
  ui.modelOptions[1].focus();
  await ui.$('#model-list').events.click({ target: ui.modelOptions[1] });
  assert.equal(ui.controls.selection().model, 'two');
  assert.equal(ui.controls.state().settings.agent.provider, before.provider);
  assert.equal(ui.controls.state().settings.agent.model, before.model);
  assert.equal(ui.controls.state().settings.agent.thinkingLevel, before.thinkingLevel);
  assert.equal(ui.modelCalls.length, 0);
});

test('本次模型可用性决定新建按钮文案，不受失效全局默认干扰', () => {
  const ui = composerFixture();
  ui.controls.state().settings.agent = { provider: 'missing', model: 'gone', thinkingLevel: 'medium' };
  ui.controls.render();
  assert.doesNotMatch(ui.$('#model-trigger-label').textContent, /不可用/);
  assert.match(ui.$('#model-trigger-label').textContent, /模型一/);
});

test('BUG-0022/BUG-0025：成功提交恢复对应焦点，任一打开路径关闭另一个菜单', async () => {
  const ui = composerFixture();
  ui.$('#model-trigger').events.click();
  assert.equal(ui.$('#model-popover').hidden, false);
  ui.$('#thinking-trigger').events.click();
  assert.equal(ui.$('#model-popover').hidden, true);
  assert.equal(ui.$('#model-trigger').attributes['aria-expanded'], 'false');
  assert.equal(ui.$('#thinking-popover').hidden, false);

  ui.thinkingOptions[0].focus();
  await ui.$('#thinking-list').events.click({ target: ui.thinkingOptions[0] });
  assert.equal(ui.$('#thinking-popover').hidden, true);
  assert.equal(ui.document.activeElement, ui.$('#thinking-trigger'));

  ui.$('#model-trigger').events.click();
  ui.modelOptions[1].focus();
  await ui.$('#model-list').events.click({ target: ui.modelOptions[1] });
  assert.equal(ui.$('#model-popover').hidden, true);
  assert.equal(ui.document.activeElement, ui.$('#model-trigger'));

  ui.$('#model-trigger').events.click();
  ui.$('#thinking-trigger').events.click();
  assert.equal(ui.$('#model-popover').hidden, true);
  assert.equal(ui.$('#thinking-trigger').attributes['aria-expanded'], 'true');

  ui.$('#thinking-trigger').events.click();
  ui.$('#model-trigger').events.click();
  key(ui.$('#thinking-trigger'), 'Enter');
  assert.equal(ui.$('#model-popover').hidden, true, 'Enter 打开思考菜单时关闭模型菜单');
  assert.equal(ui.$('#thinking-popover').hidden, false);
});

test('BUG-0023：模型搜索与两个列表支持方向键、Home、End、Enter、Escape 和 Tab', async () => {
  const ui = composerFixture();
  ui.$('#model-trigger').events.click();
  assert.equal(ui.document.activeElement, ui.$('#model-search'));
  key(ui.$('#model-search'), 'ArrowDown');
  assert.equal(ui.document.activeElement, ui.modelOptions[0]);
  key(ui.$('#model-list'), 'ArrowDown');
  assert.equal(ui.document.activeElement, ui.modelOptions[1]);
  key(ui.$('#model-list'), 'Home');
  assert.equal(ui.document.activeElement, ui.modelOptions[0]);
  key(ui.$('#model-list'), 'End');
  assert.equal(ui.document.activeElement, ui.modelOptions[1]);
  key(ui.$('#model-list'), 'ArrowUp');
  assert.equal(ui.document.activeElement, ui.modelOptions[0]);
  key(ui.$('#model-list'), 'Enter');
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(ui.$('#model-popover').hidden, true);
  assert.equal(ui.document.activeElement, ui.$('#model-trigger'));

  ui.$('#thinking-trigger').events.click();
  assert.equal(ui.document.activeElement, ui.thinkingOptions[1]);
  key(ui.$('#thinking-list'), 'End');
  assert.equal(ui.document.activeElement, ui.thinkingOptions[2]);
  key(ui.$('#thinking-list'), 'Home');
  assert.equal(ui.document.activeElement, ui.thinkingOptions[0]);
  key(ui.$('#thinking-list'), 'ArrowDown');
  assert.equal(ui.document.activeElement, ui.thinkingOptions[1]);
  key(ui.$('#thinking-list'), 'Tab');
  assert.equal(ui.$('#thinking-popover').hidden, true);
  assert.equal(ui.document.activeElement, ui.$('#send'));

  ui.$('#model-trigger').events.click();
  key(ui.$('#model-search'), 'Escape');
  assert.equal(ui.$('#model-popover').hidden, true);
  assert.equal(ui.document.activeElement, ui.$('#model-trigger'));

  ui.$('#send').disabled = true;
  ui.$('#message').disabled = false;
  ui.$('#thinking-trigger').events.click();
  key(ui.$('#thinking-list'), 'Tab');
  assert.equal(ui.document.activeElement, ui.$('#message'), 'Tab 跳过禁用发送按钮');
});

test('BUG-0075：composer 搜索和菜单忽略输入法组合态方向键', () => {
  const ui = composerFixture();
  ui.$('#model-trigger').events.click();
  for (const event of [{ isComposing: true, keyCode: 40 }, { isComposing: false, keyCode: 229 }]) {
    ui.$('#model-search').focus();
    const composed = key(ui.$('#model-search'), 'ArrowDown', event);
    assert.equal(composed.defaultPrevented, false);
    assert.equal(ui.document.activeElement, ui.$('#model-search'));
    assert.equal(ui.$('#model-popover').hidden, false);
  }

  key(ui.$('#model-search'), 'ArrowDown');
  assert.equal(ui.document.activeElement, ui.modelOptions[0]);
  const composedMenu = key(ui.$('#model-list'), 'ArrowDown', { isComposing: true, keyCode: 40 });
  assert.equal(composedMenu.defaultPrevented, false);
  assert.equal(ui.document.activeElement, ui.modelOptions[0]);
});

test('BUG-0022：本次模型选择无需保存，外部点击关闭不抢新焦点', async () => {
  const ui = composerFixture();
  ui.$('#model-trigger').events.click();
  ui.modelOptions[1].focus();
  await ui.$('#model-list').events.click({ target: ui.modelOptions[1] });
  assert.equal(ui.$('#model-trigger').disabled, false, '本地选择不进入全局保存等待');
  assert.equal(ui.$('#model-popover').hidden, true);
  assert.equal(ui.document.activeElement, ui.$('#model-trigger'));
  assert.equal(ui.modelCalls.length, 0);

  ui.$('#model-trigger').events.click();
  const other = ui.$('#message');
  other.focus();
  ui.documentEvents.pointerdown({ target: { closest: () => null } });
  assert.equal(ui.$('#model-popover').hidden, true);
  assert.equal(ui.document.activeElement, other);
});

test('BUG-0026：任务运行、认证配置锁和保存等待统一禁用底部与设置配置控件', () => {
  const ui = composerFixture();
  const state = stateWith();
  state.locked = true;
  state.configurationLocked = false;
  // Use the production renderer with the same synthetic state at both entry points.
  ui.controls.state().locked = true;
  ui.controls.state().configurationLocked = false;
  ui.controls.render();
  assert.equal(ui.$('#model-trigger').disabled, true);
  assert.equal(ui.$('#thinking-trigger').disabled, true);
  assert.match(ui.$('#model-trigger').title, /任务.*进行中/);
  assert.equal(ui.$('#agent-model-select').disabled, true);
  assert.equal(ui.$('#agent-thinking-select').disabled, true);
});

test('BUG-0027：项目选择器提供完整可访问名称，动态项目名不进行硬截断', () => {
  assert.match(html, /id="project-trigger"[^>]*aria-haspopup="listbox"/);
  assert.match(html, /id="project-menu"[^>]*role="listbox"[^>]*aria-label="选择项目"/);
  assert.match(html, /<select id="project-filter" aria-label="筛选项目" hidden/);
  const renderer = readFile(new URL('../web/task-workspace.js', import.meta.url), 'utf8');
  return renderer.then(source => {
    assert.match(source, /data\.projects\.map\(project => /);
    assert.match(source, /escape\(project\.name\)/);
    assert.doesNotMatch(source, /project\.name\.slice\(/);
  });
});
