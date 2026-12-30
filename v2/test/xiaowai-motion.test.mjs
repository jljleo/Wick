import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';

const { window } = new JSDOM('<!DOCTYPE html><body></body>');
globalThis.window = window;
globalThis.document = window.document;
const { act, render, cleanup } = await import('@testing-library/react/pure.js');
registerHooks({ load(url, context, nextLoad) {
  if (!url.endsWith('.tsx')) return nextLoad(url, context);
  const { code } = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' });
  return { format: 'module', source: code, shortCircuit: true };
} });
const { Xiaowai } = await import('../renderer/Xiaowai.tsx');
const icon = motion => createElement(Xiaowai, { motion });

function scene(t, motion, reduced = false) {
  let now = 0, id = 0;
  const frames = new Map();
  const media = Object.assign(new window.EventTarget(), { matches: reduced });
  window.matchMedia = query => {
    assert.equal(query, '(prefers-reduced-motion: reduce)');
    return media;
  };
  t.mock.method(window.performance, 'now', () => now);
  window.requestAnimationFrame = callback => { frames.set(++id, callback); return id; };
  window.cancelAnimationFrame = key => frames.delete(key);
  t.after(cleanup);
  const view = render(icon(motion));
  const svg = view.container.querySelector('svg');
  return {
    ...view, svg, media, frames,
    show(next) { view.rerender(icon(next)); },
    at(ms) {
      now = ms;
      assert.equal(frames.size, 1);
      const [tick] = frames.values();
      frames.clear();
      act(() => tick(now));
    },
  };
}

test('the island and settings share 28px artwork with separate paint servers and no pointer target', t => {
  const { svg } = scene(t, 'wake', true);
  const brand = render(icon('brand')).container.querySelector('svg');
  for (const element of [svg, brand]) {
    assert.ok(element.matches('.xiaowai[aria-hidden="true"][viewBox="0 0 100 100"][width="28"][height="28"]'));
    assert.equal(element.style.pointerEvents, 'none');
    assert.equal(element.style.overflow, 'visible');
    for (const node of element.querySelectorAll('[fill^="url"], use')) {
      const id = (node.getAttribute('href') ?? node.getAttribute('fill')).split('#')[1].replace(')', '');
      assert.ok(element.contains(document.getElementById(id)));
    }
  }
  assert.equal(svg.dataset.motion, 'wake');
  assert.equal(brand.dataset.motion, 'brand');
  assert.equal(svg.querySelector('.cloak').getAttribute('stroke'), '#aabbff');
  assert.equal(svg.querySelector('.cloak').getAttribute('stroke-width'), '3.6');
  assert.equal(svg.querySelector('.star use').getAttribute('fill'), '#bbc9ff');
  assert.equal(brand.querySelector('.star use').getAttribute('fill'), '#5767ef');
  assert.equal(brand.querySelector('.cloak').getAttribute('stroke-width'), '2.5');
});

const attr = (svg, selector, key = 'transform') => svg.querySelector(selector).getAttribute(key);
const opacity = (svg, selector) => Number(attr(svg, selector, 'opacity'));
const pair = (svg, selector) => attr(svg, selector).match(/^translate\(([^)]+)\)/)[1].split(' ').map(Number);

test('wake rises, blinks and settles once, then listening tilts and shows sound waves', t => {
  const { svg, frames, at, show } = scene(t, 'wake');
  assert.equal(opacity(svg, '.eye'), 0);
  at(430);
  assert.ok(pair(svg, '.flight')[1] < -5);
  assert.equal(opacity(svg, '.eye'), 1);
  show('wake');
  at(880);
  assert.equal(opacity(svg, '.lid'), 1);
  at(1320);
  assert.equal(opacity(svg, '.eye'), 1);
  show('wake');
  assert.equal(frames.size, 0);
  show('listen');
  at(1660);
  assert.equal(opacity(svg, '.echo'), 1);
  assert.match(attr(svg, '.tilt'), /^rotate\(15/);
  at(5520);
  assert.equal(frames.size, 0);
});

test('thinking sends a seven-dot trail behind the body and back out in front', t => {
  const { svg, at, frames } = scene(t, 'think');
  assert.ok(svg.querySelector('.back + .ghost + .front'));
  for (const side of ['.back', '.front']) assert.equal(svg.querySelectorAll(side + ' circle').length, 7);
  at(316);
  assert.equal(opacity(svg, '.front circle'), 1);
  assert.equal(opacity(svg, '.back circle'), 0);
  assert.ok(Number(attr(svg, '.front circle', 'cy')) > 66);
  at(740);
  assert.equal(opacity(svg, '.back circle'), 1);
  assert.equal(opacity(svg, '.front circle:last-child'), 1 - 6 * .145);
  at(1116);
  assert.equal(opacity(svg, '.back circle'), 1);
  assert.equal(opacity(svg, '.front circle'), 0);
  assert.ok(Number(attr(svg, '.back circle', 'cy')) < 44);
  at(5000);
  assert.equal(frames.size, 0);
});

test('braking interrupts the current orbit, rebounds, then completion jumps with smiling lids', t => {
  const { svg, at, show, frames } = scene(t, 'think');
  at(1116);
  const orbit = svg.innerHTML;
  show('stop');
  assert.equal(svg.innerHTML, orbit);
  at(1186);
  assert.ok(opacity(svg, '.back circle') > 0 && opacity(svg, '.back circle') < 1);
  at(1286);
  assert.ok(pair(svg, '.flight')[0] > 4);
  assert.equal(opacity(svg, '.back circle'), 0);
  at(1446);
  assert.ok(pair(svg, '.flight')[0] < -1);
  const braking = svg.innerHTML;
  show('complete');
  assert.equal(svg.innerHTML, braking);
  at(1926);
  assert.ok(pair(svg, '.flight')[1] < -11);
  assert.equal(opacity(svg, '.extra'), 1);
  assert.equal(opacity(svg, '.lid'), 1);
  assert.equal(attr(svg, '.lid', 'd'), 'M-6.8 1Q0 -11 6.8 1');
  at(3046);
  assert.equal(frames.size, 0);
  show('sleep');
  at(4846);
  assert.equal(frames.size, 0);
  assert.ok(pair(svg, '.flight')[1] > 8);
  assert.equal(opacity(svg, '.lid'), 1);
  assert.equal(attr(svg, '.lid', 'd'), 'M-6.8 1Q0 7 6.8 1');
});

test('reduced motion immediately settles active and subsequent poses, and unmount releases the frame', t => {
  const { svg, media, at, frames, show, unmount } = scene(t, 'listen');
  at(100);
  media.matches = true;
  act(() => media.dispatchEvent(new window.Event('change')));
  assert.equal(frames.size, 0);
  assert.equal(opacity(svg, '.echo'), 1);
  show('complete');
  assert.equal(opacity(svg, '.lid'), 1);
  assert.equal(pair(svg, '.flight')[1], 0);
  assert.equal(frames.size, 0);
  media.matches = false;
  act(() => media.dispatchEvent(new window.Event('change')));
  assert.equal(frames.size, 0);
  show('think');
  at(300);
  unmount();
  assert.equal(frames.size, 0);
  act(() => media.dispatchEvent(new window.Event('change')));
  assert.equal(frames.size, 0);
});

test('the settings brand blinks once on parent hover and never follows the pointer', t => {
  const { svg, container, frames, media, at, unmount } = scene(t, 'brand');
  const resting = svg.innerHTML;
  const hover = () => act(() => container.dispatchEvent(new window.Event('pointerenter')));
  assert.equal(frames.size, 0);
  hover();
  at(90);
  assert.equal(opacity(svg, '.lid'), 1);
  at(200);
  assert.equal(svg.innerHTML, resting);
  assert.equal(frames.size, 0);
  act(() => container.dispatchEvent(new window.MouseEvent('pointermove', { clientX: 1, clientY: 3 })));
  assert.equal(frames.size, 0);
  hover();
  at(290);
  media.matches = true;
  act(() => media.dispatchEvent(new window.Event('change')));
  hover();
  assert.equal(svg.innerHTML, resting);
  assert.equal(frames.size, 0);
  media.matches = false;
  unmount();
  hover();
  assert.equal(frames.size, 0);
});
