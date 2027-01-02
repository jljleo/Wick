import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { JSDOM } from 'jsdom';

registerHooks({ load(url, context, nextLoad) {
  if (url.endsWith('.css') || url.endsWith('/embedded-font.ts')) {
    return { format: 'module', source: '', shortCircuit: true };
  }
  if (!url.includes('.tsx')) return nextLoad(url, context);
  const { code } = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' });
  return { format: 'module', source: code, shortCircuit: true };
} });

async function launch(t, { width = 88, height = 28, notch = false, history = false, voiceKey = 'left_option', dictation, running = null, playback = null } = {}) {
  const { window } = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  t.after(() => window.close());
  for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'getComputedStyle']) {
    globalThis[key] = window[key];
  }
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const idle = new Map(), frames = new Map(), calls = [];
  let events, changed, id = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  window.setTimeout = globalThis.setTimeout;
  window.clearTimeout = globalThis.clearTimeout;
  window.requestIdleCallback = fn => { idle.set(++id, fn); return id; };
  window.cancelIdleCallback = key => idle.delete(key);
  window.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
  window.cancelAnimationFrame = key => frames.delete(key);
  window.matchMedia = () => Object.assign(new window.EventTarget(), { matches: true });
  window.island = {
    subscribe(next) { events = next; },
    hit() {},
    permissions: async () => history
      ? ['accessibility', 'screen', 'microphone'].map(id => ({ id, status: 'granted' })) : new Promise(() => {}),
    modelStatus: async () => 'setup',
  };
  window.home = {
    subscribe(refresh) { changed = refresh; },
    async run(call) {
      calls.push(call);
      if (call.type !== 'read') return { kind: 'ok' };
      const item = { id: 'q1', runId: 'r1', seq: 1, role: 'user', text: 'Private history', status: 'completed' };
      return { kind: 'view', state: { speech: { playback }, dictation, running, preferences: { voiceKey } }, page: { items: [item], more: false } };
    },
  };
  await import('../renderer/index.tsx?' + encodeURIComponent(t.name));
  const main = document.querySelector('main');
  document.elementFromPoint = () => main.querySelector('#trigger');
  const enter = () => events.pointer({ x: window.innerWidth / 2, y: 14 });
  main.getBoundingClientRect = () => new window.DOMRect((window.innerWidth - width) / 2, notch ? 0 : 5, width, height);
  main.checkVisibility = () => true;
  const layout = () => events.layout({ notch, width, height });
  const tick = queue => {
    const batch = [...queue.values()];
    queue.clear();
    for (const callback of batch) callback(0);
  };
  const showDictation = async state => {
    dictation = state;
    changed();
    await new Promise(resolve => setImmediate(resolve));
  };
  return { main, idle, frames, calls, layout, tick, events, enter, showDictation };
}

test('first layout prepaints inert, synthetic content once behind the idle island and releases it', async t => {
  const { main, idle, frames, calls, layout, tick } = await launch(t, { history: true });
  assert.equal(idle.size, 0);
  layout();
  assert.equal(document.querySelector('.island-prepaint'), null);
  const thread = main.querySelector('#thread');
  assert.match(thread.textContent, /Private history/);
  thread.scrollTop = 56;
  const rest = main.outerHTML;
  const commands = [...calls];
  tick(idle);
  const layer = document.querySelector('.island-prepaint');
  assert.ok(layer?.matches('[inert][aria-hidden="true"]'), 'missing inert prepaint layer');
  assert.ok(!main.contains(layer));
  assert.ok(layer.querySelector('svg pattern circle'));
  assert.ok(layer.querySelector('svg path.moon'));
  assert.match(layer.textContent, /[\u4e00-\u9fff]/);
  assert.doesNotMatch(layer.textContent, /Private history/);
  assert.equal(layer.querySelector('button, textarea, article, [tabindex], [role], [style]'), null);
  assert.equal(main.outerHTML, rest);
  assert.equal(thread.scrollTop, 56);
  assert.deepEqual(calls, commands);
  assert.equal(document.activeElement, document.body);
  t.mock.timers.tick(16);
  assert.ok(layer.isConnected);
  t.mock.timers.tick(330);
  assert.ok(!layer.isConnected);
  layout();
  assert.equal(idle.size + frames.size, 0);
});

for (const stage of ['pending', 'painting']) {
  test(`a click opens immediately and cancels ${stage} prepaint`, async t => {
    const { main, idle, layout, tick } = await launch(t, { notch: true, width: 200, height: 32 });
    layout();
    if (stage === 'painting') {
      tick(idle);
      assert.ok(document.querySelector('.island-prepaint'));
    } else assert.equal(idle.size, 1);
    main.querySelector('#trigger').click();
    assert.equal(main.dataset.mode, 'pinned');
    assert.equal(idle.size, 0);
    assert.equal(document.querySelector('.island-prepaint'), null);
  });
}

test('the expanded conversation keeps settings without a collapse button', async t => {
  const { main, layout, events } = await launch(t, { history: true });
  layout();
  main.querySelector('#trigger').click();
  await new Promise(resolve => setImmediate(resolve));
  events.model('ready');
  assert.equal(main.dataset.mode, 'pinned');
  const section = main.querySelector('section:not([inert])');
  assert.equal(section.querySelector('header button').getAttribute('aria-label'), '设置');
  assert.equal(section.querySelectorAll('button[aria-label="收起 Wick"]').length, 0);
});

test('hover during prepaint opens after 400 ms without taking focus', async t => {
  const { main, idle, layout, tick, enter } = await launch(t);
  layout();
  tick(idle);
  assert.ok(document.querySelector('.island-prepaint'));
  enter();
  t.mock.timers.tick(399);
  assert.equal(main.dataset.mode, 'idle');
  t.mock.timers.tick(1);
  assert.equal(main.dataset.mode, 'hover');
  assert.equal(document.querySelector('.island-prepaint'), null);
  assert.equal(document.activeElement, document.body);
});

test('leaving during dwell and re-entering starts a fresh 400 ms wait', async t => {
  const { main, layout, events, enter } = await launch(t);
  layout();
  enter();
  t.mock.timers.tick(200);
  events.pointer(null);
  t.mock.timers.tick(50);
  enter();
  t.mock.timers.tick(399);
  assert.equal(main.dataset.mode, 'idle');
  t.mock.timers.tick(1);
  assert.equal(main.dataset.mode, 'hover');
});

test('clicking during dwell pins immediately and stays pinned past the deadline', async t => {
  const { main, layout, enter } = await launch(t);
  layout();
  enter();
  t.mock.timers.tick(200);
  main.querySelector('#trigger').click();
  assert.equal(main.dataset.mode, 'pinned');
  t.mock.timers.tick(400);
  assert.equal(main.dataset.mode, 'pinned');
});

test('a display change removes the layer before the island moves', async t => {
  const { idle, layout, tick } = await launch(t);
  layout();
  tick(idle);
  assert.ok(document.querySelector('.island-prepaint'));
  layout();
  assert.equal(document.querySelector('.island-prepaint'), null);
  assert.equal(idle.size, 0);
});

for (const [reason, options] of [
  ['narrow', { width: 48 }], ['short', { notch: true, height: 28 }], ['hidden', {}],
]) {
  test(`a ${reason} island cannot cover a prepaint layer`, async t => {
    const { main, idle, layout, tick } = await launch(t, options);
    if (reason === 'hidden') main.checkVisibility = () => false;
    layout();
    tick(idle);
    assert.equal(document.querySelector('.island-prepaint'), null);
    assert.equal(idle.size, 0);
  });
}

for (const [phase, text, prompt] of [
  ['starting', '', '准备中'], ['listening', '正在聆听', '录音中'],
  ['captured', '', '已识别，松开发送'], ['recognizing', '正在思考', '识别中'],
]) {
  test(`收起听写「${prompt}」可点击取消，仅聆听时有声纹，截图说明只供读屏`, async t => {
    const dictation = { phase, id: 'dictation-1' };
    const { main, calls, layout } = await launch(t, { history: true, dictation });
    layout();
    const trigger = main.querySelector('#trigger');
    assert.equal(trigger.getAttribute('aria-label'), '取消语音输入');
    assert.equal(document.querySelectorAll('#island-result').length, 0, '收起听写时岛下不应有结果胶囊');
    assert.equal(trigger.getAttribute('aria-describedby'), 'island-status window-notice');
    const status = trigger.querySelector('[role="status"]');
    assert.equal(status.textContent, text);
    assert.equal(status.getAttribute('aria-label'), prompt + '，点击取消');
    const notice = document.getElementById('window-notice');
    assert.equal(notice.hidden, true);
    assert.equal(notice.childElementCount, 0);
    assert.equal(notice.textContent, '松开左 Option 截屏，当前模型可按需查看，取消即丢弃');
    if (phase === 'listening') {
      assert.equal(status.firstElementChild.textContent, text);
      assert.equal(status.lastElementChild.querySelectorAll('rect').length, 5);
      assert.ok(status.lastElementChild.matches('svg[aria-hidden="true"]'));
    } else if (phase === 'recognizing') {
      assert.equal(status.querySelectorAll('svg[aria-hidden="true"] circle').length, 3);
      assert.equal(status.querySelector('rect'), null);
    } else {
      assert.equal(status.childElementCount, 0);
      assert.equal(status.hasAttribute('data-motion'), false);
      assert.equal(status.getAttribute('data-marker'), phase === 'captured' ? 'dictation' : null,
        '只在提前识别后显示短线，录音准备时保持静息外观');
    }
    trigger.click();
    assert.deepEqual(calls.at(-1), { type: 'cancel-dictation', id: dictation.id });
    assert.equal(main.dataset.mode, 'idle');
  });
}

for (const phase of [null, 'waiting', 'synthesizing', 'playing', 'captions']) {
  test(`Esc 只停止${phase ?? '当前执行'}，保留展开和焦点，组词与重复按键不触发`, async t => {
    const playback = phase && { phase, id: 'p1', answerId: 'a1', caption: null };
    const { main, calls, layout, events } = await launch(t, { history: true, running: 'r1', playback });
    layout();
    main.querySelector('#trigger').click();
    await new Promise(resolve => setImmediate(resolve));
    events.model('ready');
    const field = main.querySelector('textarea');
    field.focus();
    const escape = options => field.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', ...options }));
    calls.length = 0;
    escape({ isComposing: true });
    escape({ keyCode: 229 });
    assert.deepEqual(calls, []);
    escape();
    assert.deepEqual(calls, [{ type: 'escape', observed: phase ? { kind: 'playback', id: 'p1' } : { kind: 'execution', id: 'r1' } }]);
    assert.equal(main.dataset.mode, 'pinned');
    assert.equal(document.activeElement, field);
    await new Promise(resolve => setImmediate(resolve));
    calls.length = 0;
    escape({ repeat: true });
    escape({ altKey: true });
    assert.deepEqual(calls, []);
    assert.equal(main.dataset.mode, 'pinned');
  });
}

for (const [seen, live] of [
  ['execution', 'dictation'], ['idle', 'dictation'], ['idle', 'execution'], ['execution', 'playback'],
]) {
  test(`Esc 在状态回执迟到时按主进程当前状态中断：${seen} → ${live}`, async t => {
    const { homeIpc } = await import('../main/home-ipc.ts');
    const runId = crypto.randomUUID();
    const { main, layout, events } = await launch(t, { history: true, running: seen === 'execution' ? runId : null });
    layout();
    main.querySelector('#trigger').click();
    await new Promise(resolve => setImmediate(resolve));
    events.model('ready');
    const owner = { mainFrame: {} };
    const effects = [];
    const recording = live === 'dictation' ? { id: crypto.randomUUID(), phase: 'recognizing' } : null;
    const playback = live === 'playback' ? { id: crypto.randomUUID(), phase: 'synthesizing' } : null;
    const host = { running: playback ? null : runId, stop: id => effects.push(['execution', id]) };
    const handle = homeIpc(owner, () => host, () => true, assert.fail,
      { state: () => ({ playback }), stop: id => effects.push(['playback', id]) }, undefined,
      { state: () => recording, cancel: id => effects.push(['dictation', id]) });
    const event = { sender: owner, senderFrame: owner.mainFrame };
    window.home.run = async request => request.type === 'read' ? new Promise(() => {}) : handle(event, request);
    main.querySelector('textarea').dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(effects, [[live, recording?.id ?? playback?.id ?? runId]]);
    assert.equal(main.dataset.mode, 'pinned');
    if (recording) {
      assert.equal(handle(event, { type: 'stop', runId }).kind, 'ok');
      assert.deepEqual(effects.at(-1), ['execution', runId]);
    }
  });
}

test('思考时全局 Esc 冲突给出岛内停止提示，恢复后保留思考状态', async t => {
  const { main, layout, events } = await launch(t, { history: true, running: 'r1' });
  layout();
  events.escapeUnavailable(true);
  assert.match(document.getElementById('island-result')?.textContent ?? '', /全局 Esc 不可用.*停止执行/);
  assert.equal(main.querySelector('#island-status').textContent, '正在思考');
  events.escapeUnavailable(false);
  assert.equal(document.getElementById('island-result'), null);
  assert.equal(main.querySelector('#island-status').textContent, '正在思考');
});

test('展开时仅录音中显示五线声纹，状态切换保留焦点，Esc 取消后回到原对话', async t => {
  const { main, calls, layout, events, showDictation } = await launch(t, { history: true });
  layout();
  main.querySelector('#trigger').click();
  await new Promise(resolve => setImmediate(resolve));
  events.model('ready');
  const field = main.querySelector('textarea');
  field.focus();
  const hint = '发送文字或松开左 Option 时截取指针所在屏幕，当前模型可按需查看';
  assert.equal(main.querySelector('header .window-notice')?.textContent, hint);
  assert.equal(document.querySelector('#island-result'), null);
  const id = 'dictation-1';
  for (const [phase, prompt] of [
    ['starting', '准备中'], ['listening', '录音中'], ['captured', '已识别，松开发送'], ['recognizing', '识别中'],
  ]) {
    await showDictation({ phase, id });
    const cancel = main.querySelector('#cancel-dictation[aria-label="取消语音输入"]');
    assert.equal(cancel.querySelector('[role="status"]').textContent, prompt);
    assert.match(cancel.textContent, /取消$/);
    assert.equal(cancel.querySelectorAll('svg[aria-hidden="true"] rect').length, phase === 'listening' ? 5 : 0);
    const notice = main.querySelector('header > small[role="status"]');
    assert.equal(notice.hidden, false);
    assert.match(notice.textContent, /发文字或松键时截屏，当前模型可按需查看/);
    assert.ok(notice.querySelector('svg[aria-hidden="true"]'));
    assert.equal(document.activeElement, field);
  }
  window.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.deepEqual(calls.at(-1), { type: 'escape', observed: { kind: 'dictation', id } });
  await showDictation(null);
  assert.equal(main.dataset.mode, 'pinned');
  assert.equal(main.querySelector('header [role="status"], #cancel-dictation'), null);
  assert.equal(main.querySelector('header .window-notice').textContent, hint);
  assert.equal(document.activeElement, field);
});

for (const [reason, title, action] of [
  ['denied', '语音权限不足', /系统设置.*隐私与安全性.*Wick.*麦克风和语音识别/],
  ['offline', '本机中文识别不可用', /检查系统听写语言/],
  ['unavailable', '识别暂不可用', /按住左 Option 重试/],
  ['empty', '没听清', /按住左 Option 再说一次/],
  ['timeout', '语音输入超时', /按住左 Option 重试/],
  ['send', '语音未发送', /检查默认模型后重试/],
  ['shortcut', '左 Option 不可用', /检查辅助功能权限/],
]) {
  test(`语音错误「${title}」收起和展开均说明原因和恢复动作，保留设置入口`, async t => {
    const dictation = { phase: 'error', reason, id: 'dictation-1' };
    const { main, layout, events } = await launch(t, { history: true, dictation });
    layout();
    const trigger = main.querySelector('#trigger');
    assert.equal(trigger.getAttribute('aria-label'), '展开 Wick');
    assert.equal(trigger.getAttribute('aria-describedby'), 'island-result');
    const result = document.querySelector('#island-result[role="status"]');
    assert.equal(result.querySelector('strong')?.textContent, title);
    assert.ok(result.querySelector('strong svg[aria-hidden="true"]'));
    assert.match(result.textContent.slice(title.length), action);
    trigger.click();
    await new Promise(resolve => setImmediate(resolve));
    events.model('ready');
    const warning = main.querySelector('header [role="status"]');
    assert.ok(warning.querySelector('svg[aria-hidden="true"]'));
    assert.equal(warning.textContent, result.textContent);
    assert.equal(main.querySelector('header .window-notice')?.textContent, '发送文字时截屏');
    assert.match(main.querySelector('textarea').getAttribute('aria-description'), /截取指针所在屏幕/);
    assert.equal(warning.textContent.split(title).length, 2);
    assert.equal(document.querySelector('#island-result, #cancel-dictation, #island-status'), null);
    assert.ok(main.querySelector('header #models[aria-label="设置"]'));
  });
}

for (const notch of [true, false]) {
  test('收起输入字幕复用状态位，保留取消和聆听声纹，notch=' + notch, async t => {
    const dictation = { id: 'dictation-1', phase: 'listening', preview: '别显示前文这是最新四字' };
    const { main, layout, calls, showDictation } = await launch(t, { history: true, notch, dictation });
    layout();
    const trigger = main.querySelector('#trigger[aria-label="取消语音输入"]');
    const status = trigger.querySelector('#island-status');
    assert.equal(status.textContent, '最新四字');
    assert.equal(status.querySelectorAll('.listening-wave rect').length, 5);
    assert.equal(document.querySelector('#island-result, .subtitle'), null);
    assert.ok(document.querySelector('#window-notice').hidden);
    await showDictation({ ...dictation, phase: 'captured', preview: '最后识别结果' });
    assert.equal(status.textContent, '识别结果');
    assert.equal(status.querySelector('.listening-wave'), null);
    assert.ok(status.hasAttribute('data-status'), '刘海避让');
    await showDictation({ id: dictation.id, phase: 'listening' });
    assert.equal(status.textContent, '正在聆听');
    trigger.click();
    assert.deepEqual(calls.at(-1), { type: 'cancel-dictation', id: dictation.id });
  });
}

test('展开输入字幕保留截图说明、取消入口和草稿焦点，松开立即消失', async t => {
  const { main, layout, events, showDictation } = await launch(t, { history: true });
  layout();
  main.querySelector('#trigger').click();
  await new Promise(resolve => setImmediate(resolve));
  events.model('ready');
  const field = main.querySelector('textarea');
  field.focus();
  const id = 'dictation-1';
  await showDictation({ id, phase: 'listening', preview: '过长的文字'.repeat(16) + '最新四字' });
  const cancel = main.querySelector('#cancel-dictation[aria-label="取消语音输入"]');
  assert.match(cancel.textContent, /最新四字取消$/);
  assert.ok(cancel.textContent.length <= 10);
  assert.equal(cancel.querySelectorAll('.listening-wave rect').length, 5);
  assert.match(main.querySelector('.window-notice').textContent, /发文字或松键时截屏，当前模型可按需查看/);
  assert.equal(document.activeElement, field);
  assert.equal(field.value, '');
  assert.equal(main.querySelector('#island-status'), null);
  await showDictation({ id, phase: 'recognizing' });
  assert.equal(cancel.textContent, '识别中取消');
  assert.equal(document.activeElement, field);
});

test('语音快捷键同步更新收起读屏、展开截图说明与重试提示', async t => {
  const id = 'dictation-1';
  const { main, layout, events, showDictation } = await launch(t, {
    history: true, voiceKey: 'Control+Shift+V', dictation: { phase: 'listening', id },
  });
  layout();
  assert.equal(document.getElementById('window-notice').textContent, '松开⌃⇧V 截屏，当前模型可按需查看，取消即丢弃');
  await showDictation({ phase: 'error', reason: 'shortcut', id });
  assert.match(document.getElementById('island-result').textContent, /⌃⇧V 不可用/);
  await showDictation(null);
  main.querySelector('#trigger').click();
  await new Promise(resolve => setImmediate(resolve));
  events.model('ready');
  assert.equal(main.querySelector('.window-notice').textContent, '发送文字或松开⌃⇧V 时截取指针所在屏幕，当前模型可按需查看');
  await showDictation({ phase: 'error', reason: 'empty', id });
  assert.match(main.querySelector('.input-error').textContent, /按住⌃⇧V 再说一次/);
  assert.doesNotMatch(main.textContent, /左 Option/);
});
