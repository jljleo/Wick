import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { listen } from './server.mjs';

test('登录按钮可以接收鼠标事件', async () => {
  const css = await readFile(new URL('./login.css', import.meta.url), 'utf8');
  assert.doesNotMatch(css, /(?:\.sign-in|button)\s*\{[^}]*pointer-events:\s*none\b/, '登录按钮不能接收点击');
});

test('创建访客会话后才能读取用户信息', async t => {
  const { server, url } = await listen();
  t.after(() => server.close());
  assert.equal((await fetch(url + '/api/me')).status, 401);
  const response = await fetch(url + '/api/session', { method: 'POST', headers: { origin: url } });
  assert.equal(response.status, 201);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  const current = await fetch(url + '/api/me', { headers: { cookie } });
  assert.equal(current.status, 200);
  assert.deepEqual(await current.json(), { name: '访客' });
});
