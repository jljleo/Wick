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

async function launch(t, { width = 88, height = 28, notch = false, history = false } = {}) {
  const { window } = new JSDOM('<div id="root"></div>', { pretendToBeVisual: true });
  t.after(() => window.close());
  for (const key of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'getComputedStyle']) {
    globalThis[key] = window[key];
  }
  globalThis.ResizeObserver = class { observe() {} disconnect() {} };
  const idle = new Map(), frames = new Map(), calls = [];
  let events, id = 0;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  window.setTimeout = globalThis.setTimeout;
  window.clearTimeout = globalThis.clearTimeout;
  window.requestIdleCallback = fn => { idle.set(++id, fn); return id; };
  window.cancelIdleCallback = key => idle.delete(key);
  window.requestAnimationFrame = fn => { frames.set(++id, fn); return id; };
  window.cancelAnimationFrame = key => frames.delete(key);
  window.island = {
    subscribe(next) { events = next; },
    hit() {},
    permissions: async () => history
      ? ['accessibility', 'screen', 'microphone'].map(id => ({ id, status: 'granted' })) : new Promise(() => {}),
    modelStatus: async () => 'setup',
  };
  window.home = {
    subscribe() {},
    async run(call) {
      calls.push(call);
      if (call.type !== 'read') return { kind: 'ok' };
      const item = { id: 'q1', runId: 'r1', seq: 1, role: 'user', text: 'Private history', status: 'completed' };
      return { kind: 'view', state: { speech: {} }, page: { items: [item], more: false } };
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
  return { main, idle, frames, calls, layout, tick, events, enter };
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
  assert.ok(layer.querySelector('svg radialGradient'));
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
  window.matchMedia = () => Object.assign(new window.EventTarget(), { matches: true });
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
