import { execFileSync } from 'node:child_process';
import { cp, mkdir, mkdtemp } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export async function prepareDemo(root) {
  await mkdir(root, { recursive: true });
  const folder = await mkdtemp(join(resolve(root), 'login-'));
  await cp(new URL('./m1-login/', import.meta.url), folder, { recursive: true });
  const git = (...args) => execFileSync('git', ['-c', 'core.hooksPath=/dev/null', ...args], {
    cwd: folder,
    env: { PATH: process.env.PATH, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
    stdio: 'pipe',
  });
  git('init', '-q', '-b', 'main');
  git('add', '--', '.');
  git('-c', 'user.name=Wick Demo', '-c', 'user.email=demo@example.invalid', 'commit', '-qm', '登录页初始状态');
  return folder;
}

if (import.meta.main) {
  const folder = await prepareDemo(process.argv[2] ?? join(homedir(), 'Wick-M1', 'runs'));
  process.chdir(folder);
  const { listen } = await import(pathToFileURL(join(folder, 'server.mjs')).href);
  const { url } = await listen();
  console.log(JSON.stringify({ folder, url }));
}
