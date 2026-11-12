import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { copyFile, mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { z } from 'zod';
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { createPiRuntime } from '../src/pi-agent.ts';
import { openPiSession } from '../src/pi-session.ts';
import type { AgentOpen, PeerResult } from '../src/agent-contract.ts';
import type { AgentEvent } from '../src/domain.ts';
import { readDaemonRecord } from '../src/worker-local.ts';
import { sessionProcessIds } from './browser-processes.ts';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const automatic = process.argv.slice(2).length === 1 && process.argv[2] === '--auto';
assert.ok(process.argv.length === 2 || automatic, '用法：node scripts/browser-acceptance.ts [--auto]');
assert.ok(automatic || process.stdin.isTTY, '请在终端交互运行；自检使用 --auto。');
assert.notEqual(process.platform, 'win32', '当前演示的进程检查仅支持 macOS/Linux；Windows 待单独验证。');
const parent = join(root, 'work', 'browser-acceptance');
await mkdir(parent, { recursive: true });
const directory = await mkdtemp(join(parent, 'run-'));
console.log(`ARTIFACTS=${directory}`);
const internal = join(directory, '.runtime');
const cwd = join(internal, 'browser-tasks', 'acceptance'); await mkdir(cwd, { recursive: true });
const shutdown = new AbortController();
const terminal = automatic ? null : createInterface({ input: process.stdin, output: process.stdout });
const stop = () => { shutdown.abort(); terminal?.close(); };
process.once('SIGINT', stop); process.once('SIGTERM', stop); terminal?.on('SIGINT', stop);
const pause = async (text: string) => {
  console.log(`\n${text}`);
  shutdown.signal.throwIfAborted();
  if (terminal) await terminal.question('按回车继续（Ctrl+C 退出并清理）：', { signal: shutdown.signal });
};
const runtime = await createPiRuntime(join(internal, 'pi'));
const faux = fauxProvider(); runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
const input: AgentOpen = { agentId: crypto.randomUUID(), cwd, directory: join(internal, 'pi'), browserRuntime: root,
  sessionDirectory: join(internal, 'sessions', 'demo'), sessionFile: null, instructions: '',
  settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 } };
const workspace = input.cwd;
const noPeers = async (): Promise<PeerResult> => { throw new Error('演示不使用同行协作。'); };
const session = await openPiSession(input, noPeers, runtime);
const resultSchema = z.object({ outcome: z.enum(['completed', 'failed', 'cancelled', 'timed_out', 'unavailable']),
  stdout: z.string(), stderr: z.string(), message: z.string().nullable(), screenshots: z.array(z.string()) });
const records: Array<{ step: string; evidence: string; images: string[] }> = [];
const events: AgentEvent[] = [];
const head = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const changes = execFileSync('git', ['status', '--short'], { cwd: root, encoding: 'utf8' }).trim();
let status = '执行中';
async function report() {
  await writeFile(join(directory, 'events.json'), JSON.stringify(events, null, 2));
  await writeFile(join(directory, 'report.md'), `# 浏览器能力人工验收\n\n提交：${head}\n\n工作区差异：\n\n\x60\x60\x60text\n${changes || '无'}\n\x60\x60\x60\n\n自动自检：${status}\n\n人工验收：待验收\n\n使用受控 Pi 回放和真实固定 Browser Use 环境，只访问合成页面，不调用真实模型。\n\n${records.map(record => `## ${record.step}\n\n${record.evidence}\n\n${record.images.map(image => `![${record.step}](${image})`).join('\n\n')}`).join('\n\n')}\n\n验收人、日期：\n\n人工结论与未覆盖范围：\n`);
}
async function run(code: string, current = session, signal = shutdown.signal) {
  let toolText = '';
  const turnEvents: AgentEvent[] = [];
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('browser_exec', { session: 'acceptance', code, timeoutMs: 300_000 }), { stopReason: 'toolUse' }),
    context => {
      const message = context.messages.findLast(message => message.role === 'toolResult' && message.toolName === 'browser_exec');
      assert.ok(message?.role === 'toolResult');
      toolText = message.content.filter(block => block.type === 'text').map(block => block.text).join('\n');
      return fauxAssistantMessage('受控回放步骤结束；请核对实际页面和工具结果。');
    },
  ]);
  await current.run({ text: '执行本地合成页面验收步骤', signal, onEvent: event => {
    if (event.browser) { events.push(event); turnEvents.push(event); console.log(`${event.text} (${event.browser.executionId})`); }
  } });
  assert.deepEqual(turnEvents.map(event => event.browser?.phase), ['started', 'finished']);
  assert.equal(turnEvents[0]?.browser?.executionId, turnEvents[1]?.browser?.executionId);
  return resultSchema.parse(JSON.parse(toolText));
}
async function page(step: string, before: string, value: string, image: string, navigate = '') {
  const result = await run(`import os\n${navigate}\nprint('BEFORE=' + js("document.querySelector('#goal').value"))\nfill_input('#goal', ${JSON.stringify(value)})\njs("document.querySelector('#submit').click()")\nprint('AFTER=' + js("document.querySelector('#output').textContent"))\nprint(capture_screenshot(os.path.join(os.getcwd(), ${JSON.stringify(image)})))`);
  assert.equal(result.outcome, 'completed', JSON.stringify(result));
  assert.ok(result.stdout.includes(`BEFORE=${before}`), result.stdout);
  assert.ok(result.stdout.includes(`AFTER=${value}`), result.stdout);
  const screenshot = result.screenshots.find(path => path.endsWith(`/${image}`));
  assert.ok(screenshot, JSON.stringify(result));
  await copyFile(join(workspace, screenshot), join(directory, image));
  records.push({ step, evidence: `页面值：${before} → ${value}；点击提交后结果为 ${value}。`, images: [image] });
  await report(); console.log(`核对截图：${join(directory, image)}`);
}
async function waiting(name: string, signal: AbortSignal) {
  const marker = join(workspace, name);
  const pending = run(`from pathlib import Path\nimport time\nPath(${JSON.stringify(marker)}).write_text('ready')\ntime.sleep(600)\nPath(${JSON.stringify(`${marker}.after`)}).write_text('unexpected')`, session, signal)
    .then(() => null, (error: unknown) => error);
  for (let attempt = 0; attempt < 200 && !existsSync(marker); attempt++) {
    shutdown.signal.throwIfAborted(); await delay(100);
  }
  assert.ok(existsSync(marker), 'Python 未进入等待阶段；查看 events.json 和执行异常。');
  return { pending, marker };
}
function alive(pid: number) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ESRCH') return false;
    throw error;
  }
}
async function testPids() {
  const digest = createHash('sha256').update(`${await realpath(workspace)}\0acceptance`).digest('hex').slice(0, 20);
  const daemon = (await readDaemonRecord(join('/tmp', `gw-${digest}`)))?.pid;
  assert.ok(daemon);
  const processes = execFileSync('ps', ['-axo', 'pid=,ppid=,args='], { encoding: 'utf8' }).split('\n').flatMap(line => {
    const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
    return match ? [{ pid: Number(match[1]), parent: Number(match[2]), command: match[3] ?? '' }] : [];
  });
  const owned = sessionProcessIds(processes, internal, daemon);
  assert.ok(owned.length > 1, '未找到本次测试的浏览器进程。');
  return owned;
}
try {
  await report();
  await pause('1. 页面操作：将 initial 改成 changed 并提交，保留截图。');
  const url = pathToFileURL(join(root, 'test', 'fixtures', 'browser-page.html')).href;
  await page('1. 页面操作', 'initial', 'changed', '01-input.png', `new_tab(${JSON.stringify(url)})\nwait_for_load()`);
  await pause('2. 继续同一个 session：核对上一张截图，再将 changed 改成 continued。');
  await page('2. 会话继续', 'changed', 'continued', '02-continue.png');
  await pause('3. 取消：将启动一个真实 Python 等待任务。');
  const cancel = new AbortController();
  const eventStart = events.length;
  const active = await waiting('cancel-ready', AbortSignal.any([shutdown.signal, cancel.signal]));
  await pause('Python 已进入等待。按回车发出取消（请在 5 分钟内操作）。');
  cancel.abort();
  assert.ok(await active.pending instanceof Error, '取消后 Pi turn 应报告停止。');
  assert.equal(events.slice(eventStart).at(-1)?.browser?.outcome, 'cancelled');
  assert.equal(existsSync(`${active.marker}.after`), false);
  records.push({ step: '3. 取消当前执行', evidence: 'Python 进入等待后发出取消；结束事件为 cancelled，后续标记未写入。', images: [] });
  await report();
  await pause('4. 取消后继续：应仍看到 continued，再将页面改成 resumed。');
  await page('4. 取消后继续', 'continued', 'resumed', '03-resume.png');
  await pause('5. 缺环境：使用一个全新、没有 .venv 的测试安装目录，现有安装不变。');
  const missingProject = join(internal, 'missing-project');
  const unavailableId = crypto.randomUUID();
  const unavailableSession = await openPiSession({ ...input, agentId: unavailableId, browserRuntime: missingProject,
    cwd: join(internal, 'browser-tasks', unavailableId), sessionDirectory: join(internal, 'sessions', unavailableId) }, noPeers, runtime);
  try {
    const forbidden = join(internal, 'unexpected-user-code');
    const result = await run(`from pathlib import Path\nPath(${JSON.stringify(forbidden)}).write_text('unexpected')`, unavailableSession);
    assert.equal(result.outcome, 'unavailable', JSON.stringify(result));
    assert.ok(result.message);
    assert.equal(existsSync(forbidden), false);
    assert.equal(existsSync(join(missingProject, 'workers', 'browser', '.venv')), false);
    assert.equal(existsSync(join(missingProject, 'workers', 'browser', 'uv.lock')), false);
    const evidence = `结果：unavailable。用户代码未执行，未创建环境或锁文件。诊断：${result.message}\n\n安装操作需另按 README 显式执行，本演示不运行安装器。`;
    records.push({ step: '5. 缺环境', evidence, images: [] }); console.log(evidence);
  } finally { await unavailableSession.close(); }
  await report();
  await pause('6. 退出清理：再次启动等待任务，然后关闭 Pi session，核对本次测试进程。');
  const closing = await waiting('close-ready', shutdown.signal);
  const pids = await testPids();
  await pause(`已记录本次测试 PID：${pids.join(', ')}。按回车关闭 session。`);
  const started = Date.now();
  await Promise.all([session.close(), session.close()]);
  assert.ok(await closing.pending instanceof Error, '关闭 session 应停止活动 turn。');
  // 浏览器辅助进程在浏览器主进程退出后异步收尾，固定 5 秒窗口会出现偶发误报。
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && pids.some(alive)) await delay(100);
  const remaining = pids.filter(alive);
  const commands = remaining.length
    ? execFileSync('ps', ['-p', remaining.join(','), '-o', 'command='], { encoding: 'utf8' }).trim()
    : '';
  assert.deepEqual(remaining, [], `测试进程在 session 关闭 30 秒后仍存活：${commands || remaining.join(', ')}`);
  records.push({ step: '6. 关闭与清理', evidence: `活动执行中重复关闭 session；所有记录的测试 PID 已退出：${pids.join(', ')}。关闭耗时 ${Date.now() - started}ms。此项不替代真实 Electron 应用退出验收。`, images: [] });
  status = '通过';
} catch (error) {
  status = '失败'; records.push({ step: '执行异常', evidence: error instanceof Error ? error.message : String(error), images: [] });
  process.exitCode = 1;
} finally {
  terminal?.close(); await session.close(); await rm(internal, { recursive: true, force: true });
  await report(); process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
  console.log(`\n验收报告：${join(directory, 'report.md')}\n人工验收仍待你的明确反馈。`);
}
