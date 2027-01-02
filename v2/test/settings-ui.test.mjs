import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';

const dom = new JSDOM('<!DOCTYPE html><body></body>', { url: 'https://fixture.invalid', pretendToBeVisual: true });
const { window } = dom;
globalThis.window = window;
for (const key of ['document', 'HTMLElement', 'Element', 'Node', 'KeyboardEvent', 'MouseEvent', 'MutationObserver',
  'getComputedStyle', 'requestAnimationFrame', 'cancelAnimationFrame', 'HTMLInputElement', 'ShadowRoot']) globalThis[key] = window[key];
window.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
window.HTMLElement.prototype.scrollIntoView = () => {};
const { render, fireEvent, waitFor, cleanup, act, within } = await import('@testing-library/react/pure.js');
registerHooks({ load(url, context, nextLoad) {
  if (url.endsWith('.svg?no-inline')) return { format: 'module', source: "export default 'providers.svg'", shortCircuit: true };
  if (url.endsWith('/icons/Pearl.png?no-inline')) return { format: 'module', source: "export default 'Pearl.png'", shortCircuit: true };
  if (!url.endsWith('.tsx')) return nextLoad(url, context);
  const compiled = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' });
  return { source: compiled.code, format: 'module', shortCircuit: true };
} });
const { Settings } = await import('../renderer/settings-app.tsx');
const { History, compactResult } = await import('../renderer/home.tsx');
const provider = { id: 'openai', name: 'OpenAI', methods: ['oauth', 'api_key'], models: [] };
const connected = { ...provider, method: 'api_key', models: [
  { name: 'GPT-5.4', id: 'gpt-5.4', levels: ['off', 'medium', 'high'] },
  { name: 'GPT-4.1', id: 'gpt-4.1', levels: [] },
] };
const selection = { providerId: 'openai', modelId: 'gpt-5.4', thinkingLevel: 'medium' };

async function screen(t, ready = false, extra = []) {
  t.after(cleanup);
  let sequence = 0, notify;
  const model = { revision: 0, providers: [ready ? connected : provider, ...extra], selection: ready ? selection : null,
    status: ready ? 'ready' : 'setup', saving: false, refreshing: [] };
  const preferences = { voice: true, captions: false, inputCaptions: false, voiceKey: 'left_option' };
  const view = () => ({ kind: 'ready', sequence: ++sequence, model: structuredClone(model), preferences: { ...preferences } });
  const calls = [];
  const gate = Promise.withResolvers();
  window.settings = {
    subscribe(next) { notify = next; return () => {}; },
    async run(command) {
      calls.push(command);
      if (command.type === 'voice-key-recording') return { kind: 'recording' };
      if (command.type === 'voice-key') preferences.voiceKey = command.value;
      if (command.type === 'preference') preferences[command.key] = command.value;
      if (command.type === 'start') model.auth = { ...command, operationId: crypto.randomUUID(), step: { kind: 'secret', id: crypto.randomUUID() } };
      if (command.type === 'select' && !extra.length) return { kind: 'error', error: 'storage' };
      if (command.type === 'select' || command.type === 'refresh') await gate.promise;
      if (command.type === 'answer' || command.type === 'test') await gate.promise;
      return view();
    },
  };
  const ui = render(createElement(Settings));
  await ui.findByRole('heading', { name: '默认模型' });
  return { ui, calls, gate, click: name => fireEvent.click(ui.getByRole('button', { name })),
    update: fields => act(() => { Object.assign(model, fields); notify(view()); }),
    missingPreferences: () => act(() => notify({ ...view(), preferences: undefined })),
    staleRead: () => act(() => notify({ kind: 'unreadable', sequence: 0 })),
    unreadable: () => act(() => notify({ kind: 'unreadable', sequence: ++sequence })) };
}

test('settings keeps one decorative Siamese cat next to Wick when switching pages', async t => {
  const { ui, click } = await screen(t, true);
  const brand = ui.getByText('Wick');
  assert.equal(brand.querySelectorAll('img').length, 1);
  const mark = brand.querySelector('img');
  assert.equal(mark.getAttribute('src'), 'Pearl.png');
  assert.equal(mark.getAttribute('alt'), '');
  assert.equal(mark.getAttribute('aria-hidden'), 'true');
  click('对话');
  assert.equal(ui.getByText('Wick').querySelector('img'), mark);
});

test('a temporary provider error offers retry without diagnosing a local network failure', async t => {
  const { ui, update } = await screen(t, true);
  update({ test: 'offline' });
  const alert = ui.getByRole('alert').textContent;
  assert.match(alert, /服务暂不可用，请稍后重试/);
  assert.doesNotMatch(alert, /网络不可用|凭据已失效/);
  assert.equal(ui.getByRole('button', { name: '重新测试' }).disabled, false);
});

test('secret input clears synchronously on submit, duplicate clicks cannot replay it, an unreadable view removes the dialog', async t => {
  const { ui, calls, gate, click, unreadable } = await screen(t);
  click(/连接第一个服务商/);
  fireEvent.click(ui.getByRole('option', { name: /OpenAI/ }));
  assert.equal(calls.filter(c => c.type === 'start').length, 0);
  fireEvent.click(ui.getByRole('radio', { name: 'API Key' }));
  const secret = await ui.findByLabelText('API Key');
  assert.equal(secret.type, 'password');
  fireEvent.input(secret, { target: { value: 'fixture-secret' } });
  click('连接');
  assert.equal(secret.value, '');
  fireEvent.submit(secret.form);
  assert.equal(calls.filter(c => c.type === 'answer').length, 1);
  unreadable();
  assert.equal(ui.queryByRole('dialog'), null);
  assert.equal(ui.queryByLabelText('API Key'), null);
  assert.equal(ui.queryByRole('button', { name: /退出 Wick V2/ }).disabled, false);
  await act(async () => gate.resolve());
  assert.equal(ui.queryByRole('dialog'), null);
});

const second = { ...connected, id: 'deepseek', name: 'DeepSeek', models: [
  { name: 'DeepSeek Flash', id: 'deepseek-flash', levels: ['high'] },
] };

test('a saved connection keeps the same focused finish action while the directory becomes available', async t => {
  const { ui, calls, gate, click, update } = await screen(t);
  click('连接第一个服务商');
  fireEvent.click(ui.getByRole('option', { name: /OpenAI/ }));
  await act(async () => fireEvent.click(ui.getByRole('radio', { name: 'API Key' })));
  fireEvent.input(ui.getByLabelText('API Key'), { target: { value: 'fixture-secret' } });
  click('连接');
  const { operationId, providerId } = calls.at(-1);
  await act(async () => gate.resolve());
  const pending = { ...connected, models: [] };
  update({ auth: undefined, connection: { operationId, providerId, state: 'saved' },
    providers: [pending], refreshing: [providerId] });
  const dialog = within(ui.getByRole('dialog'));
  const finish = dialog.getByRole('button', { name: '完成' });
  assert.ok(document.activeElement === finish && !finish.disabled);
  const choose = dialog.queryByRole('button', { name: '选择默认模型' });
  const waiting = choose?.disabled;
  update({ providers: [connected], refreshing: [] });
  assert.ok(document.activeElement === finish && finish.isConnected);
  assert.ok(waiting && choose.isConnected && !choose.disabled);
  assert.match(dialog.getByText(/已连接/).textContent, /API Key/);
  assert.equal(dialog.queryByText(/测试通过/), null);
  fireEvent.click(finish);
  assert.equal(ui.queryByRole('dialog'), null);
  assert.equal(calls.some(c => c.type === 'select' || c.type === 'cancel'), false);
});

test('after dismissing the saved connection a failed directory can be retried without another login', async t => {
  const { ui, calls, gate, click, update } = await screen(t);
  update({ providers: [{ ...connected, models: [], issue: 'offline' }] });
  const retry = ui.getByRole('button', { name: '重试获取模型', description: /OpenAI/ });
  fireEvent.click(retry);
  assert.deepEqual(calls.slice(1), [{ type: 'refresh', providerId: connected.id }]);
  update({ refreshing: [connected.id] });
  assert.ok(ui.getByRole('img', { name: '刷新中…' }));
  await act(async () => gate.resolve());
  update({ providers: [connected], refreshing: [] });
  assert.equal(ui.queryByRole('button', { name: '重试获取模型' }), null);
  click('选择默认模型');
  assert.equal(ui.getAllByRole('option').length, 2);
  assert.equal(ui.queryByRole('combobox', { name: '按服务商筛选' }), null);
});

test('first setup has one connection action and no empty provider list', async t => {
  const { ui } = await screen(t);
  const main = within(ui.getByRole('main'));
  assert.ok(main.getByRole('heading', { level: 1, name: '默认模型' }));
  assert.ok(main.getByRole('button', { name: '连接第一个服务商' }));
  assert.equal(ui.queryByRole('button', { name: '添加服务商' }), null);
  assert.equal(ui.queryByRole('heading', { name: '服务商' }), null);
  assert.equal(ui.queryByRole('list', { name: '服务商' }), null);
  const nav = within(ui.getByRole('navigation'));
  assert.ok(nav.getByRole('button', { name: '模型', current: 'page' }));
  fireEvent.click(nav.getByRole('button', { name: '对话' }));
  assert.ok(ui.getByRole('heading', { level: 1, name: '对话' }));
  assert.equal(ui.queryByRole('button', { name: '连接第一个服务商' }), null);
});

test('the model page keeps providers below the model controls as the default changes', async t => {
  const { ui, update } = await screen(t, true, [second, { ...provider, id: 'google', name: 'Google' }]);
  const main = within(ui.getByRole('main'));
  const connections = within(main.getByRole('region', { name: '服务商' }));
  assert.ok(connections.getByRole('heading', { level: 2, name: '服务商' }));
  assert.ok(main.getByRole('button', { name: /切换模型/ }));
  const testButton = main.getByRole('button', { name: '测试连接' });
  const add = connections.getByRole('button', { name: '添加服务商' });
  assert.ok(testButton.compareDocumentPosition(add) & Node.DOCUMENT_POSITION_FOLLOWING);
  assert.equal(main.queryByRole('switch'), null);
  assert.equal(within(ui.getByRole('navigation')).queryByRole('button', { name: /服务商|OpenAI|DeepSeek/ }), null);
  assert.equal(connections.getAllByRole('listitem').length, 2);
  const row = connections.getByRole('button', { name: /OpenAI.*当前默认/, current: true });
  row.focus();
  update({ selection: { providerId: second.id, modelId: second.models[0].id, thinkingLevel: 'high' } });
  assert.ok(document.activeElement === row);
  assert.ok(connections.getByRole('button', { name: /DeepSeek.*当前默认/, current: true }));
  assert.equal(connections.getAllByRole('button', { current: true }).length, 1);
  assert.doesNotMatch(row.textContent, /当前默认/);
  assert.ok(main.getByRole('button', { name: /DeepSeek Flash.*切换模型/ }));
});

function checkSessionError(container) {
  assert.match(container.textContent, /服务商未收到会话标识。请切换到其他服务商的模型。/);
  assert.doesNotMatch(container.textContent, /重试|重新连接|HTTP|MissingSessionID/);
  const button = within(container).getByRole('button', { name: '详情', expanded: false });
  fireEvent.click(button);
  assert.equal(button.getAttribute('aria-expanded'), 'true');
  assert.equal(document.getElementById(button.getAttribute('aria-controls')).textContent, 'HTTP 400 · MissingSessionID');
  fireEvent.click(button);
  assert.equal(button.getAttribute('aria-expanded'), 'false');
}

test('model test explains a missing session and discloses its technical reason on demand', async t => {
  const { ui, update, calls } = await screen(t, true);
  update({ test: 'missing-session' });
  checkSessionError(ui.getByRole('alert'));
  assert.deepEqual(calls, [{ type: 'read' }]);
});

test('only the current provider shows a failed text test instead of connected until recovery', async t => {
  const { ui, update } = await screen(t, true, [second]);
  const current = ui.getByRole('button', { name: /当前默认/ });
  const row = within(current);
  const other = within(ui.getByRole('button', { name: /DeepSeek/ }));
  for (const test of ['model', 'missing-session', 'bad-request', 'quota', 'rate-limit', 'service-error', 'model-not-found']) {
    update({ test });
    assert.equal(row.queryAllByRole('img', { name: '已连接' }).length, 0, test);
    assert.doesNotMatch(current.textContent, /已连接|已断开|凭据已失效/);
    assert.ok(row.getByText('测试未通过'));
    assert.equal(ui.getByRole('button', { name: /当前默认\s*测试未通过$/ }), current);
    assert.ok(other.getByText('已连接'));
    assert.ok(!other.queryByRole('img', { name: '已连接' }));
    assert.ok(!other.queryByText(/测试未通过/));
  }
  update({ providers: [{ ...connected, issue: 'reconnect' }, second], status: 'reconnect' });
  assert.ok(row.getByText('凭据已失效'));
  assert.doesNotMatch(current.textContent, /已连接|测试未通过/);
  update({ test: 'passed', providers: [connected, second], status: 'ready' });
  assert.ok(row.getByText('已连接'));
  assert.ok(!row.queryByText(/测试未通过/));
  assert.ok(!row.queryByRole('img', { name: '已连接' }));
  assert.ok(ui.getByRole('img', { name: '文字测试通过' }));
  assert.equal(ui.queryByRole('alert'), null);
});

test('model test explains provider responses without guessing a status or cause', async t => {
  const { ui, update } = await screen(t, true);
  for (const [test, summary, detail] of [
    ['bad-request', /服务商未接受本次请求.*切换模型/, 'HTTP 400'],
    ['quota', /额度不足.*切换服务商/, 'HTTP 429 · insufficient_quota'],
    ['rate-limit', /请求过于频繁.*稍后重试/, 'HTTP 429'],
    ['service-error', /服务暂不可用.*稍后重试/, 'HTTP 5xx'],
    ['model-not-found', /未找到模型或服务地址.*刷新.*目录/, 'HTTP 404'],
    ['limited', /请求受限.*检查额度或稍后重试/],
    ['model', /未收到有效回复.*切换模型/],
  ]) {
    update({ test });
    const alert = ui.getByRole('alert');
    assert.match(alert.textContent, summary);
    assert.doesNotMatch(alert.textContent, /HTTP|MissingSessionID/);
    const button = within(alert).queryByRole('button', { name: '详情' });
    if (detail) {
      assert.ok(button, test);
      fireEvent.click(button);
      assert.ok(within(alert).getByText(detail));
    } else assert.equal(button, null);
  }
});

test('bottom-aligned history hides a clipped last line without hiding the next message or moving the reader', t => {
  t.after(cleanup);
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  t.after(() => { delete globalThis.ResizeObserver; });
  const items = ['多行历史', '最新回答'].map((text, i) => ({
    id: String(i), runId: 'r', role: i ? 'assistant' : 'user', status: 'completed', text,
  }));
  const ui = render(createElement(History, { chat: { items }, visible: true }));
  const log = ui.getByRole('log');
  Object.defineProperties(log, { scrollHeight: { value: 300 }, clientHeight: { value: 200 } });
  const [old, latest] = ui.getAllByRole('article');
  Object.defineProperties(old, { offsetTop: { value: 14 }, offsetHeight: { value: 114 } });
  Object.defineProperties(latest, { offsetTop: { value: 140 }, offsetHeight: { value: 156 } });
  log.scrollTop = 100;
  fireEvent.scroll(log);
  assert.equal(log.style.getPropertyValue('--fragment'), '28px');
  assert.equal(log.scrollTop, 100);
  log.scrollTop = 93;
  fireEvent.scroll(log);
  assert.equal(log.style.getPropertyValue('--fragment'), '');
  assert.equal(log.scrollTop, 93);
});

test('history offers the same missing session details while compact status has no controls', t => {
  t.after(cleanup);
  const item = { id: 'm1', runId: 'r1', status: 'failed', role: 'user', text: '你好', error: 'missing-session' };
  const chat = { items: [item], notice: { marker: 'failed', runId: item.runId }, older() {} };
  let observed;
  globalThis.ResizeObserver = class {
    observe(list) { observed = list; }
    disconnect() { observed = undefined; }
  };
  t.after(() => { delete globalThis.ResizeObserver; });
  const ui = render(createElement(History, { chat, visible: true }));
  const log = ui.getByRole('log');
  assert.ok(observed === log);
  assert.equal(log.hasAttribute('data-fade-top'), false);
  log.scrollTop = 24;
  fireEvent.scroll(log);
  assert.equal(log.hasAttribute('data-fade-top'), true);
  log.scrollTop = 0;
  fireEvent.scroll(log);
  assert.equal(log.hasAttribute('data-fade-top'), false);
  checkSessionError(ui.getByRole('article'));
  ui.rerender(compactResult(chat));
  assert.equal(observed, undefined);
  assert.equal(ui.getByRole('status').textContent, '回答失败服务商未收到会话标识，请切换服务商。');
  assert.equal(ui.queryByRole('button'), null);
});

test('model search chooses the highlighted result, ignores IME keys and restores focus', async t => {
  const { ui, click, calls, gate } = await screen(t, true, [second]);
  const trigger = ui.getByRole('button', { name: /切换模型/ });
  trigger.focus();
  click(/切换模型/);
  const input = ui.getByLabelText('搜索模型');
  await waitFor(() => assert.equal(document.activeElement === input, true));
  fireEvent.input(input, { inputType: 'insertText', target: { value: 'GPT' } });
  const highlighted = () => document.getElementById(input.getAttribute('aria-activedescendant'))?.dataset.model;
  await waitFor(() => assert.equal(highlighted(), 'gpt-5.4'));
  fireEvent.keyDown(input, { key: 'Enter', isComposing: true });
  fireEvent.keyDown(input, { key: 'Escape', isComposing: true });
  assert.ok(ui.getByRole('dialog'));
  assert.equal(calls.length, 1);
  fireEvent.keyDown(input, { key: 'ArrowDown' });
  await waitFor(() => assert.equal(highlighted(), 'gpt-4.1'));
  fireEvent.keyDown(input, { key: 'Enter' });
  assert.deepEqual(calls.at(-1), { type: 'select', selection: { providerId: 'openai', modelId: 'gpt-4.1' } });
  await act(async () => gate.resolve());
  await waitFor(() => assert.equal(document.activeElement === trigger, true));
});

test('provider search accepts Enter and returns to the query before restoring focus on Escape', async t => {
  const { ui, click, calls } = await screen(t);
  const trigger = ui.getByRole('button', { name: /连接第一个服务商/ });
  trigger.focus();
  fireEvent.click(trigger);
  const search = () => ui.getByRole('combobox', { name: '搜索服务商' });
  await waitFor(() => assert.equal(document.activeElement === search(), true));
  fireEvent.input(search(), { inputType: 'insertText', target: { value: 'openai' } });
  fireEvent.keyDown(search(), { key: 'Enter' });
  assert.ok(ui.getByRole('radio', { name: '账号登录', checked: true }));
  assert.equal(calls.length, 1);
  click('返回');
  await waitFor(() => assert.equal(document.activeElement === search(), true));
  assert.equal(search().value, 'openai');
  fireEvent.keyDown(search(), { key: 'Escape' });
  await waitFor(() => assert.equal(document.activeElement === trigger, true));
  assert.equal(ui.queryByRole('dialog'), null);
});

test('provider filter closes before the picker and restricts same-id results to the chosen provider', async t => {
  const { ui, click, calls } = await screen(t, true, [{ ...second, models: connected.models }]);
  click(/切换模型/);
  const filter = ui.getByRole('combobox', { name: '按服务商筛选' });
  filter.focus();
  fireEvent.keyDown(filter, { key: 'ArrowDown' });
  const option = await ui.findByRole('option', { name: 'DeepSeek' });
  fireEvent.keyDown(option, { key: 'Escape' });
  await waitFor(() => assert.equal(filter.getAttribute('aria-expanded'), 'false'));
  assert.ok(ui.getByRole('dialog'));
  fireEvent.keyDown(filter, { key: 'ArrowDown' });
  const provider = await ui.findByRole('option', { name: 'DeepSeek' });
  fireEvent.pointerDown(provider, { pointerType: 'mouse' });
  fireEvent.click(provider);
  await waitFor(() => assert.equal(filter.textContent, 'DeepSeek'));
  assert.deepEqual(ui.getAllByRole('option').map(row => row.dataset.provider), ['deepseek', 'deepseek']);
  const input = ui.getByLabelText('搜索模型');
  fireEvent.change(input, { target: { value: 'absent' } });
  assert.match(ui.getByRole('status').textContent, /没有匹配的模型/);
  click('清空搜索');
  assert.equal(input.value, '');
  assert.ok(document.activeElement === input);
  assert.equal(filter.textContent, 'DeepSeek');
  assert.deepEqual(ui.getAllByRole('option').map(row => row.dataset.provider), ['deepseek', 'deepseek']);
  assert.equal(calls.length, 1);
});

test('refresh in an old panel cannot report success in another provider or block its own refresh', async t => {
  const { ui, click, gate, calls } = await screen(t, true, [second]);
  click(/当前默认/);
  click('刷新模型目录');
  click('关闭');
  click(/DeepSeek/);
  await act(async () => gate.resolve());
  assert.doesNotMatch(ui.getByRole('dialog').textContent, /目录已刷新/);
  click('刷新模型目录');
  await waitFor(() => assert.match(ui.getByRole('dialog').textContent, /目录已刷新/));
  assert.deepEqual(calls.filter(c => c.type === 'refresh').map(c => c.providerId), ['openai', 'deepseek']);
});

test('two providers may refresh independently while double-clicking each starts only one request', async t => {
  const { click, gate, calls } = await screen(t, true, [second]);
  click(/当前默认/);
  click('刷新模型目录');
  click('刷新模型目录');
  click('关闭');
  click(/DeepSeek/);
  click('刷新模型目录');
  assert.deepEqual(calls.filter(c => c.type === 'refresh').map(c => c.providerId), ['openai', 'deepseek']);
  await act(async () => gate.resolve());
});

test('an old selection finishing cannot dismiss a newer provider panel', async t => {
  const { ui, click, gate } = await screen(t, true, [second]);
  click(/切换模型/);
  fireEvent.click(ui.getByRole('option', { name: /DeepSeek Flash/ }));
  click('关闭');
  click(/当前默认/);
  await act(async () => gate.resolve());
  assert.equal(ui.getByRole('dialog').querySelector('h2').textContent, 'OpenAI');
});

test('model testing describes the request and cost before each send and keeps keyboard focus', async t => {
  const { ui, update } = await screen(t, true);
  const description = /仅发短文本.*推理和回复可能消耗额度/;
  const action = ui.getByRole('button', { name: '测试连接', description });
  action.focus();
  update({ test: 'running' });
  assert.ok(document.activeElement === ui.getByRole('button', { name: '取消测试' }));
  for (const test of ['passed', 'offline', 'cancelled']) {
    update({ test });
    assert.ok(document.activeElement === ui.getByRole('button', { name: '重新测试', description }));
  }
});

test('switching settings pages preserves the pending model test and lets the user cancel it', async t => {
  const { ui, calls, gate, click, update } = await screen(t, true);
  click('测试连接');
  update({ test: 'running' });
  click('对话');
  const nav = within(ui.getByRole('navigation'));
  assert.ok(nav.getByRole('button', { name: '对话', current: 'page' }));
  assert.equal(nav.getAllByRole('button', { current: 'page' }).length, 1);
  assert.equal(ui.queryByRole('button', { name: '取消测试' }), null);
  assert.equal(ui.queryByRole('list', { name: '服务商' }), null);
  assert.equal(ui.queryByRole('heading', { name: '默认模型' }), null);
  click('模型');
  assert.ok(nav.getByRole('button', { name: '模型', current: 'page' }));
  click('取消测试');
  update({ test: 'cancelled' });
  click('对话');
  click('模型');
  assert.equal(ui.getByRole('button', { name: '重新测试' }).disabled, true);
  await act(async () => gate.resolve());
  assert.equal(ui.getByRole('button', { name: '重新测试' }).disabled, false);
  assert.deepEqual(calls, [{ type: 'read' }, { type: 'test' }, { type: 'stop-test' }]);
});

test('pending renewal after cancellation cannot silently swallow a retry', async t => {
  const { ui, calls, gate, click, update } = await screen(t, true);
  click('测试连接');
  update({ test: 'running' });
  click('取消测试');
  update({ test: 'cancelled' });
  const label = '重新测试';
  assert.equal(ui.getByRole('button', { name: label }).disabled, true);
  assert.match(document.body.textContent, /正在结束/);
  assert.doesNotMatch(document.body.textContent, /已取消/);
  await act(async () => gate.resolve());
  assert.doesNotMatch(document.body.textContent, /已失效|正在结束/);
  assert.equal(ui.getByRole('button', { name: label }).disabled, false);
  assert.equal(calls.filter(c => c.type === 'test').length, 1);
  click(label);
  assert.equal(calls.filter(c => c.type === 'test').length, 2);
});

for (const partial of [true, false]) test('disconnect reconciles the open dialog after ' +
  (partial ? 'partial failure' : 'reopening during a save'), async t => {
  const { ui, gate, click, update } = await screen(t, true);
  const send = window.settings.run;
  window.settings.run = async command => {
    if (command.type !== 'disconnect') return send(command);
    await gate.promise;
    return partial ? { kind: 'error', error: 'storage' } : send(command);
  };
  ui.getByRole('button', { name: /当前默认/ }).focus();
  click(/当前默认/);
  click('断开连接');
  click('确认断开');
  update({ saving: true });
  if (!partial) {
    click('关闭');
    click(/当前默认/);
  }
  update({ saving: false, selection: partial ? selection : null, status: partial ? 'reconnect' : 'setup', providers: [provider] });
  await act(async () => gate.resolve());
  assert.equal(!!ui.queryByRole('dialog'), false);
  await waitFor(() => assert.equal(document.activeElement?.hasAttribute('data-default'), true));
  assert.doesNotMatch(document.body.textContent, /确认断开|账号登录 · 0/);
  if (partial) {
    assert.equal(ui.getAllByRole('alert').length, 1);
    assert.match(document.body.textContent, /已断开.*未能清除默认模型.*磁盘/);
  }
  else {
    assert.match(document.body.textContent, /连接第一个服务商/);
    assert.doesNotMatch(document.body.textContent, /已断开/);
  }
});

test('a stale read cannot clear a current storage warning', async t => {
  const { ui, staleRead } = await screen(t, true);
  fireEvent.click(ui.getByRole('radio', { name: '高' }));
  await waitFor(() => assert.match(ui.getByRole('alert').textContent, /保存/));
  staleRead();
  assert.equal(ui.queryAllByRole('alert').length, 1);
  assert.match(ui.getByRole('alert').textContent, /保存/);
});

test('cancelling disconnect retains selection, save failure restores radio and an in-flight test is single-use', async t => {
  const { ui, calls, gate, click } = await screen(t, true);
  const row = ui.getByRole('button', { name: /当前默认/ });
  row.focus();
  fireEvent.click(row);
  await waitFor(() => assert.equal(document.activeElement?.getAttribute('aria-label'), '关闭'));
  click('断开连接');
  click('取消');
  assert.equal(ui.queryByRole('dialog'), null);
  await waitFor(() => assert.ok(document.activeElement === row));
  assert.ok(!calls.some(c => c.type === 'disconnect'));
  fireEvent.click(ui.getByRole('radio', { name: '高' }));
  await waitFor(() => assert.match(ui.getByRole('alert').textContent, /保存/));
  assert.equal(ui.getByRole('radio', { name: '中' }).getAttribute('aria-checked'), 'true');
  assert.equal(ui.queryByRole('radio', { name: '默认' }), null);
  const button = ui.getByRole('button', { name: '测试连接' });
  fireEvent.click(button);
  fireEvent.click(button);
  assert.equal(calls.filter(c => c.type === 'test').length, 1);
  await act(async () => gate.resolve());
});

test('setup and ready cards focus on the next action without repeating image capability', async t => {
  const { update } = await screen(t);
  assert.doesNotMatch(document.body.textContent, /图片输入/);
  update({ providers: [connected], selection, status: 'ready' });
  assert.doesNotMatch(document.body.textContent, /图片输入/);
});

test('a directory timeout identifies the failed step and keeps the account connected', async t => {
  const { update, ui, click } = await screen(t, true);
  update({ providers: [{ ...connected, issue: 'timeout' }] });
  const row = ui.getByRole('button', { name: /当前默认/ });
  assert.match(row.textContent, /模型目录刷新超时.*已连接/);
  click(/当前默认/);
  assert.match(ui.getByRole('alert').textContent, /模型目录刷新超时/);
});

test('provider detail toggles available models and protects the default', async t => {
  const { ui, click, calls, update } = await screen(t, true);
  click(/当前默认/);
  const check = name => ui.getByRole('checkbox', { name });
  assert.equal(check(/GPT-5.4/).matches(':disabled,[aria-disabled=true]'), true);
  const save = () => ui.getByRole('button', { name: '保存' });
  assert.ok(save().disabled);
  fireEvent.click(check('GPT-4.1'));
  assert.equal(calls.length, 1);
  assert.equal(save().disabled, false);
  click('关闭');
  click(/当前默认/);
  assert.equal(check('GPT-4.1').getAttribute('aria-checked'), 'true');
  assert.ok(save().disabled);
  assert.deepEqual(calls, [{ type: 'read' }]);
  fireEvent.click(check('GPT-4.1'));
  await act(async () => click('保存'));
  assert.equal(ui.queryByRole('dialog'), null);
  assert.deepEqual(calls.at(-1), { type: 'save-models', providerId: 'openai', changes: [{ modelId: 'gpt-4.1', enabled: false }] });
  update({ providers: [{ ...connected, models: connected.models.slice(0, 1), disabledModels: connected.models.slice(1) }] });
  click(/当前默认/);
  assert.equal(check('GPT-4.1').getAttribute('aria-checked'), 'false');
  fireEvent.click(check('GPT-4.1'));
  await act(async () => click('保存'));
  assert.deepEqual(calls.at(-1), { type: 'save-models', providerId: 'openai', changes: [{ modelId: 'gpt-4.1', enabled: true }] });
});

const bulkNames = /^(全部启用|全部停用|全选|仅留默认|全不选)$/;

test('cancelling disconnect returns to an unsaved selection without saving or disconnecting', async t => {
  const { ui, click, calls } = await screen(t, true);
  const row = ui.getByRole('button', { name: /当前默认/ });
  row.focus();
  fireEvent.click(row);
  await waitFor(() => assert.equal(document.activeElement?.getAttribute('aria-label'), '关闭'));
  click('全部停用');
  for (const action of ['取消', 'Escape']) {
    click('断开连接');
    assert.match(ui.getByRole('dialog').textContent, /当前默认模型将被清空/);
    assert.ok(document.activeElement === ui.getByRole('button', { name: '取消' }));
    if (action === '取消') click('取消');
    else fireEvent.keyDown(document.activeElement, { key: 'Escape' });
    assert.ok(document.activeElement === ui.getByRole('button', { name: '断开连接' }));
    assert.ok(ui.getByRole('checkbox', { name: 'GPT-4.1', checked: false }));
    assert.equal(ui.getByRole('button', { name: '保存' }).disabled, false);
  }
  fireEvent.keyDown(document.activeElement, { key: 'Escape' });
  await waitFor(() => assert.ok(document.activeElement === row));
  fireEvent.click(row);
  assert.ok(ui.getByRole('checkbox', { name: 'GPT-4.1', checked: true }));
  assert.deepEqual(calls, [{ type: 'read' }]);
});

test('bulk selection edits a partial draft, supports closing without saving and saves only changes outside the default', async t => {
  const { ui, click, update, calls } = await screen(t, true);
  update({ providers: [{ ...connected, disabledModels: [{ name: 'GPT-5', id: 'gpt-5', levels: [] }] }] });
  click(/当前默认/);
  const bulk = () => ui.getByRole('button', { name: bulkNames });
  const initial = bulk();
  assert.equal(initial.disabled, false);
  click('全部启用');
  assert.ok(bulk() === initial);
  assert.equal(initial.textContent, '全部停用');
  assert.equal(initial.disabled, false);
  assert.ok(ui.getByText('已选 3 / 3 个模型'));
  click('关闭');
  click(/当前默认/);
  const toggle = bulk();
  assert.ok(ui.getByText('已选 2 / 3 个模型'));
  assert.ok(ui.getByRole('button', { name: '保存' }).disabled);
  click('全部启用');
  click('全部停用');
  assert.ok(bulk() === toggle);
  assert.equal(toggle.textContent, '全部启用');
  assert.equal(toggle.disabled, false);
  assert.ok(ui.getByText('已选 1 / 3 个模型'));
  assert.ok(ui.getByRole('checkbox', { checked: true }).matches('[aria-disabled=true],:disabled'));
  assert.deepEqual(calls, [{ type: 'read' }]);
  await act(async () => click('保存'));
  assert.deepEqual(calls.slice(1), [{ type: 'save-models', providerId: 'openai',
    changes: [{ modelId: 'gpt-4.1', enabled: false }] }]);
});

test('bulk selection can clear a different provider and re-enable all its disabled models in one batch', async t => {
  const { ui, click, calls } = await screen(t, true, [{ ...second, disabledModels: connected.models }]);
  click(/DeepSeek/);
  click('全部启用');
  click('全部停用');
  assert.ok(ui.getByText('已选 0 / 3 个模型'));
  assert.equal(ui.getByRole('button', { name: bulkNames }).disabled, false);
  click('全部启用');
  assert.equal(ui.getAllByRole('checkbox', { checked: true }).length, 3);
  assert.equal(calls.length, 1);
  await act(async () => click('保存'));
  assert.deepEqual(calls.slice(1), [{ type: 'save-models', providerId: 'deepseek',
    changes: [{ modelId: 'gpt-4.1', enabled: true }, { modelId: 'gpt-5.4', enabled: true }] }]);
});

test('bulk selection follows refresh, save and reconnect locks and the latest default', async t => {
  const { ui, click, update } = await screen(t, true);
  update({ selection: null, status: 'setup' });
  click(/OpenAI/);
  for (const name of ['全部停用', '全部启用']) {
    if (name === '全部启用') fireEvent.click(ui.getByRole('checkbox', { name: 'GPT-4.1' }));
    for (const lock of [{ refreshing: ['openai'] }, { saving: true }, { providers: [{ ...connected, issue: 'reconnect' }] }]) {
      update({ refreshing: [], saving: false, ...lock });
      assert.ok(ui.getByRole('button', { name }).disabled);
    }
    update({ providers: [connected] });
  }
  update({ providers: [connected], selection: { providerId: 'openai', modelId: 'gpt-4.1' }, status: 'ready' });
  assert.ok(ui.getByRole('button', { name: '保存' }).disabled);
  assert.ok(ui.getByRole('checkbox', { name: /当前默认/, checked: true }));
  click('全部停用');
  assert.ok(ui.getByRole('checkbox', { name: /GPT-4.1.*当前默认/, checked: true }));
  assert.ok(ui.getByRole('checkbox', { name: 'GPT-5.4', checked: false }));
  update({ providers: [{ ...connected, models: connected.models.slice(1) }] });
  assert.equal(ui.queryByRole('button', { name: bulkNames }), null);
});

test('bulk selection is omitted for a single editable model', async t => {
  const { ui, click } = await screen(t, true, [second]);
  click(/DeepSeek/);
  assert.equal(ui.queryByRole('button', { name: bulkNames }), null);
  fireEvent.click(ui.getByRole('checkbox'));
  assert.ok(ui.getByText('已选 0 / 1 个模型'));
});

test('seven disabled models remain accessible from provider detail when the picker is empty', async t => {
  const { ui, click, calls, update } = await screen(t, true);
  const disabledModels = Array.from({ length: 7 }, (_, i) => ({ id: 'm' + i, name: 'Model ' + i, levels: [] }));
  update({ selection: null, status: 'setup', providers: [{ ...connected, models: [], disabledModels }] });
  click(/选择默认模型/);
  assert.match(ui.getByRole('dialog').textContent, /模型均已停用/);
  assert.equal(ui.queryByRole('button', { name: '刷新模型目录' }), null);
  assert.equal(ui.queryByRole('combobox', { name: '按服务商筛选' }), null);
  click('管理模型 · OpenAI');
  assert.equal(ui.getAllByRole('checkbox', { checked: false }).length, 7);
  fireEvent.click(ui.getByRole('checkbox', { name: 'Model 3' }));
  click('关闭');
  click(/OpenAI/);
  assert.equal(ui.getAllByRole('checkbox', { checked: false }).length, 7);
  click('关闭');
  click('选择默认模型');
  click('管理模型 · OpenAI');
  fireEvent.click(ui.getByRole('checkbox', { name: 'Model 3' }));
  assert.deepEqual(calls, [{ type: 'read' }]);
  await act(async () => {
    click('保存');
    update({ providers: [{ ...connected, models: [disabledModels[3]], disabledModels: disabledModels.filter(m => m.id !== 'm3') }] });
  });
  assert.deepEqual(calls.slice(1), [{ type: 'save-models', providerId: 'openai', changes: [{ modelId: 'm3', enabled: true }] }]);
  assert.ok(ui.getByRole('option', { name: /Model 3/ }));
  await waitFor(() => assert.ok(document.activeElement === ui.getByLabelText('搜索模型')));
});

test('an empty picker opens the chosen provider without editing a different disabled catalog', async t => {
  const { ui, click, update, calls } = await screen(t);
  update({ providers: [connected, second].map(p => ({ ...p, models: [], disabledModels: p.models })) });
  click('选择默认模型');
  assert.ok(ui.getByRole('combobox', { name: '按服务商筛选' }));
  assert.ok(ui.getByRole('button', { name: '管理模型 · OpenAI' }));
  click('管理模型 · DeepSeek');
  assert.equal(ui.getAllByRole('checkbox').length, 1);
  assert.ok(ui.getByRole('checkbox', { name: 'DeepSeek Flash', checked: false }));
  assert.deepEqual(calls, [{ type: 'read' }]);
});

test('provider detail separates catalog refresh from account actions', async t => {
  const { ui, click } = await screen(t, true);
  click(/当前默认/);
  await waitFor(() => assert.equal(document.activeElement?.getAttribute('aria-label'), '关闭'));
  for (const dirty of [false, true]) {
    if (dirty) fireEvent.click(ui.getByRole('checkbox', { name: 'GPT-4.1' }));
    const actions = within(ui.getByRole('group', { name: '连接管理' }));
    assert.deepEqual(actions.getAllByRole('button').map(b => b.textContent), ['断开连接', '保存']);
    assert.equal(actions.getByRole('button', { name: '断开连接' }).disabled, false);
    assert.equal(actions.getByRole('button', { name: '保存' }).disabled, !dirty);
  }
  const refresh = ui.getByRole('button', { name: '刷新模型目录' });
  assert.ok(refresh.compareDocumentPosition(ui.getByRole('group', { name: '启用模型' })) & Node.DOCUMENT_POSITION_FOLLOWING);
  fireEvent.keyDown(document.activeElement, { key: 'Tab' });
  act(() => {
    document.activeElement.blur();
    refresh.focus();
  });
  assert.ok(document.activeElement === refresh);
  assert.equal((await ui.findByRole('tooltip')).textContent, '刷新模型目录');
});

test('catalog refresh stays icon-only during loading, success and failure', async t => {
  const { ui, click, gate, update } = await screen(t, true);
  click(/当前默认/);
  const refresh = ui.getByRole('button', { name: '刷新模型目录' });
  assert.equal(refresh.textContent, '');
  const idle = refresh.innerHTML;
  click('刷新模型目录');
  update({ refreshing: ['openai'] });
  assert.equal(refresh.disabled, true);
  assert.notEqual(refresh.innerHTML, idle);
  update({ refreshing: [] });
  await act(async () => gate.resolve());
  assert.notEqual(refresh.innerHTML, idle);
  assert.equal(ui.getByText('目录已刷新').className, 'sr-only');
  await waitFor(() => assert.equal(refresh.innerHTML, idle), { timeout: 3000 });
  update({ providers: [{ ...connected, issue: 'timeout' }] });
  await act(async () => click('刷新模型目录'));
  assert.equal(refresh.innerHTML, idle);
  assert.ok(ui.getByRole('alert'));
});

test('compact model actions keep accessible names, status icons and cost disclosure', async t => {
  const { ui, update, click } = await screen(t, true);
  const card = ui.getByRole('button', { name: /切换模型/ });
  fireEvent.keyDown(document.body, { key: 'Tab' });
  act(() => card.focus());
  assert.equal((await ui.findByRole('tooltip')).textContent, '切换模型');
  act(() => card.blur());
  assert.ok(card.querySelector('svg'));
  const row = ui.getByRole('button', { name: /当前默认.*已连接/ });
  assert.ok(within(row).getByText('已连接'));
  assert.ok(!row.querySelector('[aria-label="已连接"] svg'));
  update({ refreshing: ['openai'], test: 'running' });
  assert.ok(row.querySelector('[aria-label="刷新中…"] svg'));
  assert.ok(ui.getByRole('status').querySelector('svg'));
  update({ refreshing: [], test: 'passed' });
  assert.ok(ui.getByRole('status').querySelector('svg'));
  assert.match(ui.getByRole('status').textContent, /文字测试通过/);
  assert.match(document.body.textContent, /消耗额度/);
  update({ providers: [{ ...connected, issue: 'reconnect' }] });
  assert.doesNotMatch(row.textContent, /已连接/);
  click(/当前默认/);
  assert.ok(ui.getByRole('alert'));
});

test('provider search goes directly to results and retains the empty state', async t => {
  const { ui, click } = await screen(t);
  click(/连接第一个服务商/);
  const search = ui.getByRole('combobox', { name: '搜索服务商' });
  fireEvent.change(search, { target: { value: 'openai' } });
  assert.doesNotMatch(ui.getByRole('dialog').textContent, /搜索结果/);
  assert.ok(ui.getByRole('option', { name: /OpenAI/ }));
  fireEvent.change(search, { target: { value: 'absent' } });
  assert.match(ui.getByRole('dialog').textContent, /没有匹配/);
  assert.match(ui.getByRole('status').textContent, /没有匹配/);
  click('清空搜索');
  assert.equal(search.value, '');
  assert.ok(document.activeElement === search);
  assert.ok(ui.getByRole('option', { name: /OpenAI/ }));
});

test('failed batch save keeps all edits and allows retry', async t => {
  const { click, ui, update } = await screen(t, true);
  update({ selection: null, status: 'setup' });
  click(/OpenAI/);
  for (const box of ui.getAllByRole('checkbox')) fireEvent.click(box);
  const run = window.settings.run;
  let attempted;
  window.settings.run = async command => {
    attempted = command;
    return { kind: 'error', error: 'storage' };
  };
  await act(async () => click('保存'));
  assert.equal(attempted.changes.length, 2);
  assert.ok(ui.getByRole('alert'));
  assert.equal(ui.getAllByRole('checkbox', { checked: false }).length, 2);
  window.settings.run = run;
  await act(async () => click('保存'));
  assert.equal(ui.queryByRole('dialog'), null);
});

test('only an expired connection offers inline reauthorization, distinct from model detail', async t => {
  const { ui, click, update, calls } = await screen(t, true, [second]);
  const reconnect = () => ui.queryByRole('button', { name: '重新连接' });
  click(/当前默认/);
  assert.ok(!reconnect());
  click('关闭');
  for (const issue of ['offline', 'timeout', 'limited', 'denied', 'empty', 'storage']) {
    update({ providers: [{ ...connected, issue }, second] });
    assert.ok(!reconnect());
    assert.ok(ui.getByRole('button', { name: /当前默认/ }).querySelector('svg.warning'));
  }
  update({ providers: [connected, { ...second, issue: 'reconnect' }] });
  assert.ok(reconnect());
  assert.equal(reconnect().closest('[data-detail]'), null);
  click(/DeepSeek/);
  assert.ok(ui.getByRole('heading', { name: 'DeepSeek' }));
  click('关闭');
  await act(async () => click('重新连接'));
  assert.equal(calls.at(-1).providerId, second.id);
  assert.equal(calls.at(-1).method, 'api_key');
  assert.ok(ui.getByLabelText('API Key'));
});

test('settings follows system appearance changes until a manual override', async t => {
  const media = new window.EventTarget();
  media.matches = false;
  t.mock.method(window, 'matchMedia', () => media);
  const { ui, click } = await screen(t);
  const theme = () => ui.container.querySelector('.settings').dataset.theme;
  const set = matches => act(() => { media.matches = matches; media.dispatchEvent(new window.Event('change')); });
  set(true);
  assert.equal(theme(), 'dark');
  click('浅色外观');
  set(false);
  set(true);
  assert.equal(theme(), 'light');
});

test('unreadable conversation preferences do not show false opt-out or disable the model settings', async t => {
  const { ui, calls, click, missingPreferences } = await screen(t, true);
  click('对话');
  const toggle = () => ui.queryByRole('switch', { name: '回答字幕' });
  fireEvent.click(toggle());
  await waitFor(() => assert.equal(toggle().getAttribute('aria-checked'), 'true'));
  missingPreferences();
  assert.equal(toggle(), null);
  assert.match(ui.getByRole('alert').textContent, /无法读取对话设置/);
  click('模型');
  assert.ok(ui.getByRole('heading', { name: '默认模型' }));
  assert.ok(ui.getByRole('button', { name: '测试连接' }));
  assert.equal(ui.queryByRole('alert'), null);
  click('对话');
  assert.match(ui.getByRole('alert').textContent, /无法读取对话设置/);
  click('重新读取对话设置');
  await waitFor(() => assert.equal(toggle()?.getAttribute('aria-checked'), 'true'));
  assert.deepEqual(calls.at(-1), { type: 'read' });
  assert.equal(calls.filter(c => c.type === 'preference').length, 1);
});

test('voice, answer captions and input captions work independently in conversation preferences', async t => {
  const { ui, calls, click } = await screen(t, true);
  click('对话');
  const toggle = name => ui.queryByRole('switch', { name });
  assert.ok(!toggle('保持上下文缓存'));
  assert.ok(!ui.queryByText(/保温请求|再次发送给模型服务商/));
  assert.equal(ui.getAllByRole('switch').length, 3);
  assert.equal(toggle('语音回答').getAttribute('aria-checked'), 'true');
  assert.equal(toggle('回答字幕').getAttribute('aria-checked'), 'false');
  assert.ok(ui.getByRole('switch', { name: '回答字幕', description: /灵动岛收起时显示/ }));
  assert.equal(toggle('输入字幕').getAttribute('aria-checked'), 'false');
  assert.ok(ui.getByRole('switch', { name: '输入字幕', description: /^按住说话时显示最近识别的几个字，松开直接发送。$/ }));
  for (const name of ['语音回答','回答字幕','输入字幕']) {
    const checked = toggle(name).getAttribute('aria-checked') === 'true';
    fireEvent.click(toggle(name));
    await waitFor(() => assert.equal(toggle(name).getAttribute('aria-checked'), String(!checked)));
  }
  assert.deepEqual(calls.filter(c => c.type === 'preference'), [
    { type: 'preference', key: 'voice', value: false },
    { type: 'preference', key: 'captions', value: true },
    { type: 'preference', key: 'inputCaptions', value: true },
  ]);
  assert.ok(!toggle('保持上下文缓存'));
});

test('a failed preference save stays on the conversation page, including when another page is open', async t => {
  const { ui, click, gate } = await screen(t, true);
  const send = window.settings.run;
  window.settings.run = async command => {
    if (command.type !== 'preference') return send(command);
    await gate.promise;
    return { kind: 'error', error: 'storage' };
  };
  click('对话');
  fireEvent.click(ui.getByRole('switch', { name: '语音回答' }));
  click('模型');
  await act(async () => gate.resolve());
  assert.equal(ui.queryByRole('alert'), null);
  click('对话');
  assert.match(ui.getByRole('alert').textContent, /保存/);
  const voice = ui.getByRole('switch', { name: '语音回答' });
  assert.equal(voice.getAttribute('aria-checked'), 'true');
  window.settings.run = send;
  await act(async () => fireEvent.click(voice));
  assert.equal(voice.getAttribute('aria-checked'), 'false');
  assert.equal(ui.queryByRole('alert'), null);
});

test('voice key records a physical chord on release, a single right modifier and restores the default', async t => {
  const { ui, click, calls } = await screen(t, true);
  click('对话');
  const button = ui.getByRole('button', { name: '语音快捷键' });
  assert.equal(button.textContent, '左 Option');
  assert.equal(ui.queryByRole('button', { name: '恢复默认快捷键' }), null);
  click('语音快捷键');
  const begin = calls.at(-1);
  assert.equal(begin.type, 'voice-key-recording');
  assert.equal(begin.active, true);
  assert.match(ui.getByText(/Esc 取消/).textContent, /Esc 取消/);
  fireEvent.keyDown(window, { code: 'ControlLeft', ctrlKey: true });
  fireEvent.keyDown(window, { code: 'ShiftRight', shiftKey: true, ctrlKey: true });
  fireEvent.keyDown(window, { code: 'KeyV', key: 'Ж', shiftKey: true, ctrlKey: true });
  fireEvent.keyDown(window, { code: 'KeyV', repeat: true, shiftKey: true, ctrlKey: true });
  fireEvent.keyUp(window, { code: 'KeyV', shiftKey: true, ctrlKey: true });
  fireEvent.keyUp(window, { code: 'ShiftRight', ctrlKey: true });
  assert.equal(calls.at(-1), begin);
  fireEvent.keyUp(window, { code: 'ControlLeft' });
  await waitFor(() => assert.equal(button.textContent, '⌃⇧V'));
  assert.deepEqual(calls.slice(-2), [
    { type: 'voice-key', value: 'Control+Shift+V', id: begin.id }, { ...begin, active: false },
  ]);
  click('语音快捷键');
  fireEvent.keyDown(button, { code: 'AltRight', altKey: true });
  fireEvent.keyUp(button, { code: 'AltRight' });
  await waitFor(() => assert.equal(button.textContent, '右 Option'));
  click('恢复默认快捷键');
  await waitFor(() => assert.equal(button.textContent, '左 Option'));
  assert.equal(ui.queryByRole('button', { name: '恢复默认快捷键' }), null);
  assert.equal(calls.filter(command => command.type === 'voice-key').length, 3);
});

test('voice key rejects bare letters and reserved shortcuts without falling back to a modifier, displays conflicts', async t => {
  const { ui, click, calls } = await screen(t, true);
  click('对话');
  const send = window.settings.run;
  window.settings.run = async command => command.type === 'voice-key' ? { kind: 'error', error: 'busy' } : send(command);
  for (const metaKey of [false, true]) {
    click('语音快捷键');
    if (metaKey) fireEvent.keyDown(window, { code: 'MetaLeft', metaKey });
    fireEvent.keyDown(window, { code: 'KeyV', metaKey });
    fireEvent.keyUp(window, { code: 'KeyV', metaKey });
    if (metaKey) fireEvent.keyUp(window, { code: 'MetaLeft' });
    assert.match((await ui.findByRole('alert')).textContent, /不支持/);
    assert.equal(calls.at(-1).active, false);
  }
  click('语音快捷键');
  fireEvent.keyDown(window, { code: 'Space', altKey: true });
  fireEvent.keyUp(window, { code: 'Space' });
  assert.match((await ui.findByRole('alert')).textContent, /占用/);
  assert.equal(ui.getByRole('button', { name: '语音快捷键' }).textContent, '左 Option');
  assert.equal(calls.at(-1).active, false);
});

test('voice key cancels pending recordings on Escape, blur or unmount and ignores late replies', async t => {
  const { click, calls, gate, ui } = await screen(t, true);
  click('对话');
  const send = window.settings.run;
  window.settings.run = async command => {
    const result = send(command);
    if (command.active) await gate.promise;
    return result;
  };
  for (const cancel of [() => fireEvent.keyDown(window, { code: 'Escape', key: 'Escape' }),
    () => fireEvent.blur(window), () => click('模型')]) {
    click('语音快捷键');
    const start = calls.at(-1);
    fireEvent.keyDown(window, { code: 'AltLeft', altKey: true });
    cancel();
    fireEvent.keyUp(window, { code: 'AltLeft' });
    assert.deepEqual(calls.at(-1), { ...start, active: false });
  }
  await act(async () => gate.resolve());
  click('对话');
  assert.equal(ui.getByRole('button', { name: '语音快捷键' }).textContent, '左 Option');
  assert.equal(calls.filter(c => c.type === 'voice-key').length, 0);
});

test('only the first completed key is saved while waiting for recording acknowledgement', async t => {
  const { ui, calls, click, gate } = await screen(t, true);
  click('对话');
  const send = window.settings.run;
  window.settings.run = async command => {
    if (command.active) await gate.promise;
    return send(command);
  };
  click('语音快捷键');
  for (const code of ['ControlRight', 'AltRight']) {
    fireEvent.keyDown(window, { code });
    fireEvent.keyUp(window, { code });
  }
  await act(async () => gate.resolve());
  assert.deepEqual(calls.filter(c => c.type === 'voice-key').map(c => c.value), ['right_control']);
  assert.equal(ui.getByRole('button', { name: '语音快捷键' }).textContent, '右 Control');
});

test('voice key uses physical key positions and ends recording even when a bridge call fails', async t => {
  const { ui, calls, click } = await screen(t, true);
  click('对话');
  const button = ui.getByRole('button', { name: '语音快捷键' });
  click('语音快捷键');
  for (const code of ['ShiftRight', 'ControlLeft', 'Digit5']) fireEvent.keyDown(button, { code });
  for (const code of ['ControlLeft', 'ShiftRight', 'Digit5']) fireEvent.keyUp(button, { code });
  await waitFor(() => assert.equal(button.textContent, '⌃⇧5'));
  const run = window.settings.run;
  for (const failed of ['voice-key', 'voice-key-recording']) {
    window.settings.run = async command => {
      if (command.type === failed && command.active !== false) throw new Error('closed');
      return run(command);
    };
    click('语音快捷键');
    fireEvent.keyDown(button, { code: 'Fn' });
    fireEvent.keyUp(button, { code: 'Fn' });
    await ui.findByRole('alert');
    assert.equal(button.textContent, '⌃⇧5');
    assert.equal(calls.at(-1).active, false);
  }
});

test('录入 Control + 左 Option 时保留两侧键位，先松任一键都只保存一次', async t => {
  const { ui, calls, click } = await screen(t, true);
  click('对话');
  for (const [first, second] of [['ControlLeft', 'AltLeft'], ['AltLeft', 'ControlRight']]) {
    click('语音快捷键');
    for (const code of [first, second]) fireEvent.keyDown(window, { code });
    for (const code of [first, second]) fireEvent.keyUp(window, { code });
    await waitFor(() => assert.equal(calls.at(-1).active, false));
    assert.equal(ui.queryByRole('alert')?.textContent, undefined);
    assert.equal(ui.getByRole('button', { name: '语音快捷键' }).textContent,
      first === 'ControlLeft' ? '左⌃左⌥' : '右⌃左⌥');
  }
  assert.deepEqual(calls.filter(c => c.type === 'voice-key').map(c => c.value),
    ['left_control+left_option', 'right_control+left_option']);
});

test('松键后等待原生程序就绪时按 Esc，迟到的取消结果不显示保存失败', async t => {
  const { ui, click, gate } = await screen(t, true);
  click('对话');
  const started = Promise.withResolvers();
  const send = window.settings.run;
  window.settings.run = async command => {
    if (command.type !== 'voice-key') return send(command);
    started.resolve();
    await gate.promise;
    return { kind: 'error', error: 'stale' };
  };
  click('语音快捷键');
  for (const code of ['ControlLeft', 'AltLeft']) fireEvent.keyDown(window, { code });
  for (const code of ['ControlLeft', 'AltLeft']) fireEvent.keyUp(window, { code });
  await act(async () => started.promise);
  fireEvent.keyDown(window, { code: 'Escape' });
  await act(async () => gate.resolve());
  assert.equal(ui.getByRole('button', { name: '语音快捷键' }).textContent, '左 Option');
  assert.equal(ui.queryByRole('alert')?.textContent, undefined);
});
