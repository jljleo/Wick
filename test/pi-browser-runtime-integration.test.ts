import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fauxProvider, fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai';
import { createPiRuntime } from '../src/pi-agent.ts';
import { openPiSession } from '../src/pi-session.ts';
import { readDaemonRecord } from '../src/worker-local.ts';
import type { AgentOpen, PeerResult } from '../src/agent-contract.ts';
import type { AgentEvent } from '../src/domain.ts';

test('受控 Pi 工具回放驱动真实本地 Browser Use 并返回截图事件', async () => {
  const project = fileURLToPath(new URL('../workers/browser', import.meta.url));
  const page = fileURLToPath(new URL('./fixtures/browser-page.html', import.meta.url));
  const root = await mkdtemp(join(tmpdir(), 'goallead-pi-real-browser-'));
  const cwd = join(root, 'repo'); const directory = join(root, 'pi'); await mkdir(cwd);
  const agentId = crypto.randomUUID();
  const input: AgentOpen = { agentId, cwd, directory, browserProject: process.cwd(),
    sessionDirectory: join(root, 'agents', agentId, 'sessions'), sessionFile: null, instructions: '',
    settings: { provider: 'faux', model: 'faux-1', thinkingLevel: 'medium', timeoutMinutes: 5, maxTurns: 16 } };
  const runtime = await createPiRuntime(directory); const faux = fauxProvider();
  runtime.registerNativeProvider(faux.provider); await runtime.refresh({ allowNetwork: false });
  const noPeers = async (): Promise<PeerResult> => { throw new Error('unexpected peer request'); };
  const code = `import os\nnew_tab(${JSON.stringify(pathToFileURL(page).href)})\nwait_for_load()\nprint('PI_BROWSER_READY')\nprint(capture_screenshot(os.path.join(os.getcwd(), 'shot.png')))`;
  let toolContext = '';
  faux.setResponses([
    fauxAssistantMessage(fauxToolCall('browser_exec', { session: 'integration', code, timeoutMs: 60_000 }), { stopReason: 'toolUse' }),
    context => { toolContext = JSON.stringify(context); assert.ok(toolContext.includes('PI_BROWSER_READY')); return fauxAssistantMessage('真实本地浏览器步骤完成。'); },
  ]);
  const session = await openPiSession(input, noPeers, runtime);
  const workspace = join(root, 'agents', agentId, 'browser');
  let runtimeDirectory = '';
  let daemonPid: number | undefined;
  let closed = false;
  try {
    const events: AgentEvent[] = [];
    const result = await session.run({ text: '读取合成页面并截图', signal: new AbortController().signal, onEvent: event => events.push(event) });
    assert.equal(result.text, '真实本地浏览器步骤完成。');
    const browserEvents = events.filter(event => event.browser);
    assert.deepEqual(browserEvents.map(event => event.browser?.phase), ['started', 'finished']);
    assert.equal(browserEvents[0]!.browser?.executionId, browserEvents[1]!.browser?.executionId);
    assert.equal(browserEvents[1]!.browser?.outcome, 'completed', toolContext);
    const screenshot = browserEvents[1]!.browser!.screenshots[0]!;
    assert.equal(screenshot, `evidence/${browserEvents[1]!.browser!.executionId}/shot.png`);
    assert.ok((await stat(join(workspace, screenshot))).size > 0);
    const digest = createHash('sha256').update(`${await realpath(workspace)}\0integration`).digest('hex').slice(0, 20);
    runtimeDirectory = join('/tmp', `gw-${digest}`);
    const pid = (await readDaemonRecord(runtimeDirectory))?.pid;
    assert.ok(pid, `未读取到 ${runtimeDirectory}/bu.pid`);
    daemonPid = pid;
    await session.close(); closed = true;
    for (let i = 0; i < 100; i++) {
      try { process.kill(pid, 0); } catch { break; }
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    let stopped = false;
    try { process.kill(pid, 0); } catch { stopped = true; }
    assert.equal(stopped, true, `daemon ${pid} 在 session.close 后仍存活`);
  } finally {
    if (!closed) await session.close().catch(() => {});
    if (daemonPid) {
      let stopped = false;
      try { process.kill(daemonPid, 0); } catch { stopped = true; }
      if (!stopped) {
        const cleanup = spawn('uv', ['run', '--project', project, 'browser-use', '--reload'], {
          env: { PATH: process.env.PATH, HOME: process.env.HOME, ANONYMIZED_TELEMETRY: 'false', BU_NAME: 'integration', BH_RUNTIME_DIR: runtimeDirectory }, stdio: 'pipe',
        });
        cleanup.stdin.end(); await new Promise(resolve => cleanup.once('close', resolve));
      }
    }
    await rm(root, { recursive: true, force: true });
  }
});
