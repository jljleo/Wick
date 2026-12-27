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
const { render, fireEvent, waitFor, cleanup, act } = await import('@testing-library/react/pure.js');
registerHooks({ load(url, context, nextLoad) {
  if (url.endsWith('.svg?no-inline')) return { format: 'module', source: "export default 'providers.svg'", shortCircuit: true };
  if (!url.endsWith('.tsx')) return nextLoad(url, context);
  const compiled = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' });
  return { source: compiled.code, format: 'module', shortCircuit: true };
} });
const { Settings } = await import('../renderer/settings-app.tsx');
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
  const view = () => ({ kind: 'ready', sequence: ++sequence, model: structuredClone(model) });
  const calls = [];
  const gate = Promise.withResolvers();
  window.settings = {
    subscribe(next) { notify = next; return () => {}; },
    async run(command) {
      calls.push(command);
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
    staleRead: () => act(() => notify({ kind: 'unreadable', sequence: 0 })),
    unreadable: () => act(() => notify({ kind: 'unreadable', sequence: ++sequence })) };
}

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
  click(/当前默认/);
  click('断开连接');
  click('取消');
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

test('seven disabled models remain accessible from provider detail when the picker is empty', async t => {
  const { ui, click, update } = await screen(t, true);
  const disabledModels = Array.from({ length: 7 }, (_, i) => ({ id: 'm' + i, name: 'Model ' + i, levels: [] }));
  update({ selection: null, status: 'setup', providers: [{ ...connected, models: [], disabledModels }] });
  click(/选择默认模型/);
  assert.match(ui.getByRole('dialog').textContent, /请在服务商详情中启用模型/);
  click('关闭');
  click(/OpenAI/);
  assert.equal(ui.getAllByRole('checkbox', { checked: false }).length, 7);
});

test('provider detail separates catalog refresh from account actions', async t => {
  const { ui, click } = await screen(t, true);
  click(/当前默认/);
  const actions = ui.getByRole('group', { name: '连接管理' });
  assert.deepEqual([...actions.querySelectorAll('button')].map(b => b.textContent), ['断开连接', '保存']);
  const refresh = ui.getByRole('button', { name: '刷新模型目录' });
  assert.ok(refresh.compareDocumentPosition(ui.getByRole('group', { name: '启用模型' })) & Node.DOCUMENT_POSITION_FOLLOWING);
  await waitFor(() => assert.equal(document.activeElement?.getAttribute('aria-label'), '关闭'));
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
  assert.ok(row.querySelector('[aria-label="已连接"] svg'));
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
