import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

registerHooks({ load(url, context, nextLoad) {
  if (!url.endsWith('.tsx')) return nextLoad(url, context);
  const { code } = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' });
  return { format: 'module', source: code, shortCircuit: true };
} });
const { CompactStatus } = await import('../renderer/CompactStatus.tsx');
const { compactState } = await import('../renderer/home.tsx');

function speech(phase, answerId = 'current') {
  return { items: [{ id: 'current' }], state: { speech: { playback: { phase, answerId } } } };
}

function status(notice) {
  const view = JSDOM.fragment(renderToStaticMarkup(createElement(CompactStatus, { notice })));
  assert.equal(view.childElementCount, 1);
  const element = view.querySelector('span#island-status[role="status"]');
  assert.ok(element);
  return element;
}

for (const [chat, marker, label, short, motion] of [
  [{ state: { running: true, speech: {} } }, 'thinking', '正在思考', '思考', 'think'],
  [speech('synthesizing'), 'synthesizing', '正在合成语音', '合成', 'listen'],
  [speech('playing'), 'playing', '正在播报', '播报', 'listen'],
  [speech('playing', 'old'), 'earlier', '播报旧回答', '旧回答', 'listen'],
  [speech('synthesizing', 'old'), 'earlier', '播报旧回答', '旧回答', 'listen'],
]) {
  test(`收起时用小歪和短文字显示「${label}」，保留完整读屏名称`, () => {
    const notice = compactState(chat);
    assert.equal(notice.text, label);
    const element = status(notice);
    assert.equal(element.dataset.marker, marker);
    assert.ok(element.hasAttribute('data-companion'));
    assert.equal(element.getAttribute('aria-label'), label);
    assert.equal(element.childElementCount, 2);
    assert.ok(element.firstElementChild.matches(`svg.xiaowai[data-motion="${motion}"][aria-hidden="true"]`));
    assert.equal(element.lastElementChild.textContent, short);
  });
}

test('停止和结束提示保留原有文字和标记', () => {
  for (const [chat, text, marker] of [
    [{ stopping: true, state: { running: true, speech: {} } }, '正在停止', 'stopping'],
    [{ notice: { marker: 'stopped' } }, '已停止', 'stopped'],
    [{ notice: { marker: 'completed' } }, '已回答', 'completed'],
    [{ notice: { marker: 'interrupted' } }, '已中断', 'interrupted'],
  ]) {
    const element = status(compactState(chat));
    assert.equal(element.textContent, text);
    assert.equal(element.dataset.marker, marker);
    assert.equal(element.childElementCount, 0);
    assert.equal(element.hasAttribute('data-companion'), false);
  }
});
