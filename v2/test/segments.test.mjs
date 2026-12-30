import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { transformSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';

const { window } = new JSDOM('<!DOCTYPE html><body></body>', { pretendToBeVisual: true });
globalThis.window = window;
for (const key of ['document', 'HTMLElement', 'Element', 'Node', 'MutationObserver', 'getComputedStyle',
  'requestAnimationFrame', 'cancelAnimationFrame', 'HTMLInputElement', 'ShadowRoot']) globalThis[key] = window[key];
registerHooks({ load(url, context, nextLoad) {
  if (!url.endsWith('.tsx')) return nextLoad(url, context);
  const { code } = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' });
  return { format: 'module', source: code, shortCircuit: true };
} });
const { render, cleanup } = await import('@testing-library/react/pure.js');
const { Segments } = await import('../renderer/ui/controls.tsx');

test('the highlight follows the checked radio across unequal widths and wraps, snapping on relayout or new options', async t => {
  t.after(cleanup);
  const boxes = {
    中: [104, 44, 36, 28],
    极高: [142, 44, 52.5, 28],
    关闭: [104, 74, 90.5, 28],
  };
  t.mock.method(window.HTMLElement.prototype, 'getBoundingClientRect', function () {
    return new window.DOMRect(...(boxes[this.textContent] ?? [100, 40, 98.5, 66]));
  });
  const resize = new Map();
  globalThis.ResizeObserver = class {
    constructor(callback) { this.callback = callback; }
    observe(element) { resize.set(element, this.callback); }
    disconnect() { for (const [element, callback] of resize) if (callback === this.callback) resize.delete(element); }
  };
  t.after(() => { delete globalThis.ResizeObserver; });
  const group = (value, options = Object.keys(boxes)) =>
    createElement(Segments, { value, options, label: option => option, 'aria-label': '推理强度' });
  const ui = render(group('极高'));
  const indicator = () => ui.getByRole('radiogroup').querySelector('.segment-indicator');
  const highlight = () => {
    const element = indicator();
    return [element?.style.transform, element?.style.width, element?.style.height, element?.hasAttribute('data-slide')];
  };
  assert.deepEqual(highlight(), ['translate(42px, 4px)', '52.5px', '28px', false]);
  const original = indicator();
  assert.equal(original.getAttribute('aria-hidden'), 'true');
  ui.rerender(group('关闭'));
  await Promise.resolve();
  assert.equal(indicator(), original);
  assert.deepEqual(highlight(), ['translate(4px, 34px)', '90.5px', '28px', true]);
  resize.get(ui.getByRole('radiogroup'))();
  assert.equal(indicator().hasAttribute('data-slide'), true);
  ui.rerender(group('中'));
  await Promise.resolve();
  assert.equal(indicator(), original);
  assert.deepEqual(highlight(), ['translate(4px, 4px)', '36px', '28px', true]);
  boxes.中 = [104, 44, 62, 30];
  resize.get(ui.getByRole('radio', { name: '中' }))();
  assert.deepEqual(highlight(), ['translate(4px, 4px)', '62px', '30px', false]);
  ui.rerender(group('极高', ['中', '极高']));
  await Promise.resolve();
  assert.deepEqual(highlight(), ['translate(42px, 4px)', '52.5px', '28px', false]);
  ui.unmount();
  assert.equal(resize.size, 0);
});
