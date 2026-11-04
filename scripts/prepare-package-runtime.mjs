import { execFileSync } from 'node:child_process';
import { access } from 'node:fs/promises';
import { cp, mkdir, readFile, readdir, rm, symlink, writeFile, chmod } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const runtimeRoot = join(root, 'work/package-runtime');
const browserRoot = join(runtimeRoot, 'workers/browser');
const pythonRoot = join(runtimeRoot, 'python');
const venvRoot = join(browserRoot, '.venv');
const isWindows = process.platform === 'win32';
if (isWindows) throw new Error('package:prepare 目前只支持 macOS；Windows venv 和 Chromium 布局尚未验证。');

async function exists(path) {
  try { await access(path); return true; } catch { return false; }
}

async function findUvPython() {
  const configured = process.env.UV_PYTHON_INSTALL_DIR;
  const base = configured ? resolve(configured) : join(homedir(), '.local/share/uv/python');
  let entries;
  try {
    entries = await readdir(base, { withFileTypes: true });
  } catch {
    throw new Error(`找不到 uv Python 目录 ${base}。请先运行：uv python install 3.12`);
  }
  const candidates = entries
    .filter(entry => entry.isDirectory() && entry.name.startsWith('cpython-3.12.'))
    .map(entry => join(base, entry.name))
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
  for (const candidate of candidates) {
    const python = isWindows ? join(candidate, 'python.exe') : join(candidate, 'bin/python3.12');
    if (await exists(python)) return candidate;
  }
  throw new Error(`找不到 uv Python 3.12（${base}）。请先运行：uv python install 3.12`);
}

async function findFile(directory, name) {
  let entries;
  try { entries = await readdir(directory, { withFileTypes: true }); } catch { return null; }
  for (const entry of entries) {
    if (entry.isFile() && entry.name === name) return join(directory, entry.name);
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const found = await findFile(join(directory, entry.name), name);
    if (found) return found;
  }
  return null;
}

async function findHeadlessShell() {
  const browsersPath = process.env.PLAYWRIGHT_BROWSERS_PATH;
  const cache = browsersPath && browsersPath !== '0'
    ? resolve(browsersPath)
    : process.platform === 'darwin'
      ? join(homedir(), 'Library/Caches/ms-playwright')
      : process.platform === 'win32'
        ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData/Local'), 'ms-playwright')
        : join(homedir(), '.cache/ms-playwright');
  const registry = JSON.parse(await readFile(join(root, 'node_modules/playwright-core/browsers.json'), 'utf8'));
  const revision = registry.browsers.find(browser => browser.name === 'chromium-headless-shell')?.revision;
  if (!revision) throw new Error('Playwright browsers.json 缺少 chromium-headless-shell 版本。');
  const directory = join(cache, `chromium_headless_shell-${revision}`);
  const executable = await findFile(directory, isWindows ? 'chrome-headless-shell.exe' : 'chrome-headless-shell');
  if (!executable) throw new Error(`找不到 headless Chromium（${directory}）。请先运行：npx playwright install chromium`);
  return dirname(executable);
}

async function prepare() {
  const uvPython = await findUvPython();
  const headlessShell = await findHeadlessShell();
  await rm(runtimeRoot, { recursive: true, force: true });
  await mkdir(browserRoot, { recursive: true });
  await cp(uvPython, pythonRoot, { recursive: true, force: true, verbatimSymlinks: true });
  await cp(join(root, 'workers/browser/.venv'), venvRoot, { recursive: true, force: true, verbatimSymlinks: true });
  for (const name of ['launcher.py', 'browser_use_cli.py', 'worker_logging.py', 'pyproject.toml', 'uv.lock']) {
    await cp(join(root, 'workers/browser', name), join(browserRoot, name));
  }
  const venvBin = join(venvRoot, isWindows ? 'Scripts' : 'bin');
  const venvPython = join(venvBin, isWindows ? 'python.exe' : 'python');
  await rm(venvPython, { force: true });
  if (!isWindows) await symlink('../../../../python/bin/python3.12', venvPython);
  let rewrittenScripts = 0;
  for (const entry of await readdir(venvBin, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const script = join(venvBin, entry.name);
    const content = await readFile(script, 'utf8');
    const newline = content.indexOf('\n');
    if (newline < 0 || !content.startsWith('#!') || !content.slice(0, newline).includes('/python')) continue;
    await writeFile(script, `#!/bin/sh\n'''exec' "$(dirname "$0")/python" "$0" "$@"\n' '''\n${content.slice(newline + 1)}`);
    rewrittenScripts++;
  }
  if (!rewrittenScripts) throw new Error(`未找到需要改写的 venv 控制台脚本：${venvBin}`);
  const pyvenv = join(venvRoot, 'pyvenv.cfg');
  const config = await readFile(pyvenv, 'utf8');
  const home = isWindows ? '..\\..\\..\\..\\python' : '../../../../python/bin';
  await writeFile(pyvenv, config.replace(/^home\s*=.*$/m, `home = ${home}`));
  const chromiumTarget = join(browserRoot, 'chromium', basename(headlessShell));
  await cp(headlessShell, chromiumTarget, { recursive: true, force: true });
  await chmod(join(chromiumTarget, isWindows ? 'chrome-headless-shell.exe' : 'chrome-headless-shell'), 0o755);
  if (!isWindows) {
    const check = execFileSync(venvPython, ['-c', 'import sys, browser_use, browser_harness; print(sys.base_prefix); print(browser_use.__file__)'], {
      cwd: runtimeRoot, env: { ...process.env, PYTHONNOUSERSITE: '1' }, encoding: 'utf8',
    });
    if (!check.includes(join(runtimeRoot, 'python'))) throw new Error(`打包 Python 自检失败：${check}`);
  }
  console.log(`Prepared runtime: ${runtimeRoot}`);
  console.log(`  Python: ${pythonRoot}`);
  console.log(`  Browser worker: ${browserRoot}`);
}

await prepare();
