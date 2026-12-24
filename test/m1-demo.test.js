import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { prepareDemo } from '../scripts/m1-demo.mjs';
import { createCodexPort } from '../src/codex/codex-port.ts';
import { resolveProject } from '../src/codex/project-resolver.ts';

test('本地页面所在的独立 Git 项目不会被父项目吞掉', { skip: process.platform !== 'darwin', timeout: 12000 }, async t => {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'wick-lookup-')));
  const cwd = await prepareDemo(root);
  const previous = process.env.CODEX_HOME;
  const server = spawn(process.execPath, ['server.mjs'], { cwd });
  t.after(async () => {
    if (previous === undefined) delete process.env.CODEX_HOME;
    else process.env.CODEX_HOME = previous;
    server.kill();
    await rm(root, { recursive: true, force: true });
  });
  const [line] = await once(server.stdout, 'data');
  const url = String(line).trim();
  process.env.CODEX_HOME = root;
  await writeFile(join(root, 'config.toml'), '[projects."' + root + '"]\n');
  const { paths, listeners } = await createCodexPort().knownProjects(Number(new URL(url).port));
  assert.deepEqual(listeners, [cwd]);
  const result = resolveProject('让 Codex 修复登录', [root], paths, '木屿登录 · ' + url, [], listeners);
  assert.deepEqual(result, { hasCandidates: true, candidates: [cwd], selected: undefined });
});

test('每次演示使用新的本地 Git 样例；初始点击样式失败，已修复样例不被重置', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wick-login-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  const run = cwd => spawnSync(process.execPath, ['--test', 'login.test.mjs'], {
    cwd, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined },
  });
  const first = await prepareDemo(root);
  assert.equal(git(first, 'status', '--porcelain'), '');
  assert.equal(git(first, 'remote'), '');
  const broken = run(first);
  assert.equal(broken.status, 1);
  assert.match(broken.stdout, /登录按钮不能接收点击/);
  const path = join(first, 'login.css');
  const fixed = (await readFile(path, 'utf8')).replace(/pointer-events:\s*none;/, '');
  await writeFile(path, fixed);
  assert.equal(run(first).status, 0);
  assert.equal(git(first, 'diff', '--name-only', 'HEAD'), 'login.css');
  const next = await prepareDemo(root);
  assert.notEqual(first, next);
  assert.equal(git(first, 'rev-parse', 'HEAD^{tree}'), git(next, 'rev-parse', 'HEAD^{tree}'));
  assert.equal(await readFile(path, 'utf8'), fixed);
  assert.equal(run(next).status, 1);
});

test('登录样例只在本机提供演示资源，实际建立会话，不暴露项目或接受陌生来源', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wick-server-'));
  const cwd = await prepareDemo(root);
  const { listen } = await import(join(cwd, 'server.mjs'));
  const { server, url } = await listen();
  t.after(async () => {
    server.close();
    await rm(root, { recursive: true, force: true });
  });
  assert.match(url, /^http:\/\/127\.0\.0\.1:\d+$/);
  for (const path of ['/.git/config', '/api.mjs', '/AGENTS.md', '/login.test.mjs']) {
    assert.equal((await fetch(url + path)).status, 404);
  }
  assert.equal((await fetch(url + '/api/me')).status, 401);
  const endpoint = url + '/api/session';
  assert.equal((await fetch(endpoint, { method: 'POST', headers: { origin: 'https://other.invalid' } })).status, 403);
  const response = await fetch(endpoint, { method: 'POST', headers: { origin: url } });
  assert.equal(response.status, 201);
  const cookie = response.headers.get('set-cookie').split(';')[0];
  assert.equal((await fetch(url + '/api/me', { headers: { cookie } })).status, 200);
  assert.equal((await fetch(url + '/api/me', { headers: { cookie: 'session=wrong' } })).status, 401);
});
