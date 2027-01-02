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

test('聆听声纹静止时保留五条长短不同的线，左侧文字和读屏提示独立', () => {
  const element = status({ marker: 'dictation', text: '录音中，点击取消', status: 'listening' });
  assert.equal(element.getAttribute('aria-label'), '录音中，点击取消');
  assert.equal(element.firstElementChild.textContent, '正在聆听');
  const bars = element.lastElementChild.querySelectorAll('rect');
  assert.deepEqual(Array.from(bars, bar => Number(bar.getAttribute('height'))), [6, 13, 18, 12, 7]);
});

for (const [chat, marker, label, visible, shape] of [
  [{ state: { running: true, speech: {} } }, 'thinking', '正在思考', '正在思考', 'circle'],
  [speech('playing'), 'playing', '正在播报', '正在回答', 'path'],
  [speech('playing', 'old'), 'earlier', '播报旧回答', '正在回答', 'path'],
]) {
  test(`收起时左侧文字「${visible}」，右侧图形，保留读屏名称「${label}」`, () => {
    const notice = compactState(chat);
    assert.equal(notice.text, label);
    const element = status(notice);
    assert.equal(element.dataset.marker, marker);
    assert.equal(element.getAttribute('aria-label'), label);
    assert.equal(element.childElementCount, 2);
    assert.ok(element.firstElementChild.matches('span[aria-hidden="true"]'));
    assert.equal(element.firstElementChild.textContent, visible);
    assert.ok(element.lastElementChild.matches('svg[aria-hidden="true"]'));
    assert.equal(element.lastElementChild.querySelectorAll(shape).length, 3);
  });
}

for (const [answerId, label] of [['current', '已回答'], ['old', '旧回答']]) {
  test(`合成时显示「正在回答」，读屏保留「${label}」，不提前提示播报`, () => {
    const notice = compactState(speech('synthesizing', answerId));
    assert.equal(notice.text, label);
    const element = status(notice);
    assert.equal(element.textContent, '正在回答');
    assert.equal(element.hasAttribute('data-motion'), false);
    assert.equal(element.getAttribute('aria-label'), label);
    assert.equal(element.querySelector('svg'), null);
    assert.equal(element.dataset.marker, answerId === 'old' ? 'earlier' : 'completed');
  });
}

test('等候展示、纯字幕、对话不可读时不显示播放图形', () => {
  for (const chat of [speech('waiting'), speech('captions'), { ...speech('playing'), readError: 'history' }]) {
    assert.equal(compactState(chat), undefined);
  }
});

test('主动停止后收起态恢复静息外观，读屏仍能听到已停止', () => {
  const element = status(compactState({ notice: { marker: 'stopped' } }));
  assert.equal(element.getAttribute('aria-label'), '已停止');
  assert.equal(element.textContent, '');
  assert.equal(element.childElementCount, 0);
  assert.equal(element.hasAttribute('data-marker'), false);
  assert.equal(element.hasAttribute('data-status'), false);
  assert.equal(element.hasAttribute('data-motion'), false);
});

test('正在停止、完成和中断提示保留读屏文字和短线标记', () => {
  for (const [chat, text, marker] of [
    [{ stopping: true, state: { running: true, speech: {} } }, '正在停止', 'stopping'],
    [{ notice: { marker: 'completed' } }, '已回答', 'completed'],
    [{ notice: { marker: 'interrupted' } }, '已中断', 'interrupted'],
  ]) {
    const element = status(compactState(chat));
    assert.equal(element.textContent, '');
    assert.equal(element.getAttribute('aria-label'), text);
    assert.equal(element.dataset.marker, marker);
    assert.equal(element.childElementCount, 0);
    assert.equal(element.hasAttribute('data-motion'), false);
  }
});
