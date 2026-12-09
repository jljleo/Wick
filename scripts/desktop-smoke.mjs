/**
 * Desktop-control smoke: real helper NDJSON handshake, then the isolated Electron visual walk.
 * The helper half proves `desktop_control`/`screen_capture` capabilities, permission probe,
 * in-memory ping and zero temp screenshots without touching real user apps.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') {
  console.log(JSON.stringify({ ok: true, skipped: 'desktop smoke is macOS only' }));
  process.exit(0);
}

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const binary = join(rootDir, 'dist/native/walla-helper');
if (!existsSync(binary)) {
  throw new Error('缺少 dist/native/walla-helper；请先运行 `npm run build`');
}

const tempShots = () => readdirSync(tmpdir()).filter(name => name.startsWith('walla-screen'));
const before = tempShots();

const child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'pipe'] });
child.stderr.resume();
const messages = [];
const waiters = [];
let buffer = '';
child.stdout.setEncoding('utf8');
child.stdout.on('data', chunk => {
  buffer += chunk;
  let index;
  while ((index = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, index).trim();
    buffer = buffer.slice(index + 1);
    if (!line) continue;
    let message;
    try { message = JSON.parse(line); } catch { continue; }
    messages.push(message);
    for (const waiter of waiters.splice(0)) waiter();
  }
});
const waitFor = (predicate, label) => new Promise((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error(`等待 ${label} 超时`)), 10_000);
  const check = () => {
    const hit = messages.find(predicate);
    if (!hit) return false;
    clearTimeout(timer);
    resolve(hit);
    return true;
  };
  if (!check()) waiters.push(check);
});
const request = async (id, cmd, extra = {}) => {
  child.stdin.write(`${JSON.stringify({ v: 1, id, cmd, ...extra })}\n`);
  return waitFor(message => message.kind === 'response' && message.id === id, `${cmd} 响应`);
};
const exit = new Promise((resolve, reject) => {
  child.once('error', reject);
  child.once('exit', code => resolve(code));
});

try {
  const ready = await waitFor(message => message.kind === 'event' && message.event === 'ready', 'ready');
  for (const capability of ['desktop_control', 'screen_capture']) {
    if (!ready.capabilities?.includes(capability)) throw new Error(`ready 缺少能力 ${capability}`);
  }
  const pong = await request('ping-1', 'ping');
  if (pong.ok !== true) throw new Error('ping 握手失败');
  const permissions = await request('permissions-1', 'get_desktop_permissions');
  if (permissions.ok !== true) throw new Error('权限探测失败');
  const { screenRecording, accessibility } = permissions.data ?? {};
  for (const status of [screenRecording, accessibility]) {
    if (!['granted', 'denied'].includes(status)) throw new Error(`权限状态非法: ${String(status)}`);
  }
  child.stdin.end();
  const code = await exit;
  if (code !== 0) throw new Error(`helper 退出码 ${code}`);
  const leaked = tempShots().filter(name => !before.includes(name));
  if (leaked.length > 0) throw new Error(`残留临时截图: ${leaked.join(', ')}`);
  console.log(JSON.stringify({ ok: true, capabilities: ready.capabilities, permissions: { screenRecording, accessibility } }));
} catch (error) {
  child.kill('SIGKILL');
  throw error;
}

const result = spawnSync(
  process.execPath,
  [join(rootDir, 'scripts/ui-smoke.mjs'), '--preset', 'settings', '--theme', 'dark', ...process.argv.slice(2)],
  { stdio: 'inherit' },
);
process.exit(result.status ?? 1);
