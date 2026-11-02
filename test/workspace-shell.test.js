import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('首页A与独立任务、Agent、用量入口使用真实任务契约', async () => {
  const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
  for (const page of ['home', 'tasks', 'agents', 'usage']) assert.match(html, new RegExp(`data-page="${page}"`));
  for (const text of ['需要你处理', '正在进行', '最近成果', '任务群聊', '静态截图']) assert.ok(html.includes(text), text);
  assert.ok(!html.includes('workspace-chat'));
  const app = await readFile(new URL('../web/task-workspace.js', import.meta.url), 'utf8');
  assert.match(app, /getWorkspace/); assert.match(app, /sendTaskMessage/);
  assert.doesNotMatch(app, /sendAgentMessage|createAgent\(/);
});
