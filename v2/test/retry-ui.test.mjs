import { test } from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import { JSDOM } from 'jsdom';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { conversation } from '../renderer/conversation.ts';

registerHooks({ load(url, context, nextLoad) {
  if (!url.endsWith('.tsx')) return nextLoad(url, context);
  const { code } = transformSync(readFileSync(new URL(url), 'utf8'), { loader: 'tsx', jsx: 'automatic', format: 'esm' });
  return { source: code, format: 'module', shortCircuit: true };
} });
const { History } = await import('../renderer/home.tsx');

test('only the latest failed question offers an explicit resend when the model is ready', async () => {
  const items = ['旧问题', '新问题'].map((text, i) => ({
    id: crypto.randomUUID(), runId: crypto.randomUUID(), seq: i + 1, time: i + 1,
    role: 'user', status: 'failed', text, error: 'service-error',
  }));
  const state = { running: null, blocked: null, recovering: false, speech: { playback: null } };
  const chat = conversation({ run: async () => ({ kind: 'view', state, page: { items, more: false } }) }, () => {});
  await chat.refresh();
  const actions = (modelReady = true, visible = true) => {
    const html = renderToStaticMarkup(createElement(History, { chat, visible, modelReady }));
    const log = JSDOM.fragment(html);
    return [...log.querySelectorAll('button')].filter(button => /重新发送/.test(button.textContent))
      .map(button => [button.closest('article').dataset.message, button.textContent]);
  };
  assert.deepEqual(actions(), [[items[1].id, '重新发送']]);
  assert.deepEqual(actions(false), []);
  assert.deepEqual(actions(true, false), []);
  items.push({ ...items[1], id: crypto.randomUUID(), seq: 3, text: '仅这条补充' });
  await chat.refresh();
  assert.deepEqual(actions(), [[items[2].id, '仅重新发送最后一条']]);
});
