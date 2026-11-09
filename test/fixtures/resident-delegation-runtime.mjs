import { app, utilityProcess } from 'electron';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'esbuild';
import { Store } from '../../src/store.ts';
import { Workbench } from '../../src/workbench.ts';
import { PiHost } from '../../src/pi-host.ts';
import { defaultPiSettings } from '../../src/pi-contract.ts';
import { readSavedSessionUsage } from '../../src/saved-session-usage.ts';
import { readDaemonRecord } from '../../src/worker-local.ts';
import { sessionProcessIds } from '../../scripts/browser-processes.ts';

const root = fileURLToPath(new URL('../../', import.meta.url));
const directory = process.argv[2];
const scenario = process.argv[3] ?? 'success';
app.setPath('userData', join(directory, 'profile'));
if (process.platform === 'darwin') app.setActivationPolicy('prohibited');

async function main() {
  await app.whenReady();
  const workerDirectory = join(root, 'work', `resident-delegation-${process.pid}`);
  const workerPath = join(workerDirectory, 'pi-worker.mjs');
  const children = new Set();
  const channels = new Map();
  let spawnCount = 0;
  let childStarted = false;
  let droppedUsage = null;
  let cancelOnRequest;
  let cancelledByEvent;
  let store;
  let lead;
  try {
    await mkdir(workerDirectory, { recursive: true });
    await build({ entryPoints: [join(root, 'src/pi-worker.ts')], outfile: workerPath, bundle: true,
      packages: 'external', platform: 'node', format: 'esm', target: 'node24',
      plugins: [{ name: 'faux-pi-runtime', setup(build) {
        build.onResolve({ filter: /^\.\/pi-agent(?:\.ts)?$/ }, args => args.importer.endsWith(join(root, 'src/pi-session.ts'))
          || args.importer.endsWith(join(root, 'src/pi-worker.ts'))
          ? { path: join(root, 'test/fixtures/pi-agent-faux.ts') } : undefined);
      } }] });
    const host = new PiHost({ directory: join(directory, 'data', 'pi'), browserProject: root,
      busy: () => lead?.isBusy() ?? false,
      spawn: marker => {
        spawnCount += 1;
        const child = utilityProcess.fork(workerPath, ['--goallead-agent', '--goallead-delegation-test', marker], {
          stdio: 'pipe', serviceName: 'GoalLead Resident Delegation Test',
        });
        children.add(child);
        child.once('spawn', () => {
          if (child.pid) appendFileSync(join(directory, 'processes.jsonl'), `${JSON.stringify({ pid: child.pid, marker })}\n`);
        });
        channels.set(marker, child);
        let output = '';
        child.stdout?.on('data', chunk => {
          output += String(chunk);
          if (output.includes('FAUX_CONTROL {"kind":"started","text":"子任务挂起"}')) childStarted = true;
        });
        child.stderr?.on('data', chunk => {
          const text = String(chunk);
          if (text.startsWith('FAUX_CONTROL ')) console.log(text.trimEnd());
        });
        child.once('exit', () => children.delete(child));
        return {
          send: message => child.postMessage(message),
          onMessage: listener => child.on('message', message => {
            if (['crash-app', 'cancel-child', 'failure-usage-missed'].includes(scenario) && !droppedUsage && message.kind === 'agent_event' && message.event.usage) {
              droppedUsage = message.event.usage;
              return;
            }
            listener(message);
            if (scenario === 'human-cancel-event' && !cancelledByEvent && message.kind === 'agent_event' && message.event.interaction?.phase === 'requested') {
              cancelledByEvent = cancelOnRequest();
            }
          }),
          onSpawn: listener => child.once('spawn', () => { if (child.pid) listener(child.pid); }),
          onExit: listener => child.once('exit', code => listener(code)),
          kill: () => child.kill(),
        };
      } });
    const settings = { ...defaultPiSettings(), agent: { provider: 'faux', model: 'faux-1', thinkingLevel: 'off' } };
    if (scenario === 'recover-crash') {
      const saved = JSON.parse(await readFile(join(directory, 'crash.json'), 'utf8'));
      store = new Store(join(directory, 'data', 'state.sqlite'));
      lead = new Workbench({ store, agent: host, directory: join(directory, 'data'), settings: () => settings, idleMs: 600000 });
      const before = lead.getTask(saved.taskId);
      const findDropped = () => {
        const database = new DatabaseSync(join(directory, 'data', 'state.sqlite'), { readOnly: true });
        try {
          return database.prepare('SELECT session_id, run_id, data FROM usage_records WHERE session_id=? AND entry_id=?')
            .get(saved.sessionId, saved.droppedUsage.entryId);
        } finally { database.close(); }
      };
      assert.equal(findDropped(), undefined, '故障注入的记录不能已在 SQLite 中');
      assert.equal(before.runs.length, 2);
      assert.ok(before.runs.every(run => run.status === 'running'));
      await lead.recover();
      const recovered = lead.getTask(saved.taskId);
      const usageAfter = store.workspace.usage({ taskId: saved.taskId });
      const restoredUsage = findDropped();
      assert.ok(restoredUsage);
      assert.equal(restoredUsage.session_id, saved.sessionId);
      assert.equal(restoredUsage.run_id, null);
      assert.deepEqual(JSON.parse(restoredUsage.data), saved.droppedUsage);
      assert.equal(usageAfter.entries, saved.usage.entries + 1, '恢复应补回唯一丢失的 SDK 用量');
      for (const field of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens']) {
        assert.equal(usageAfter.totals[field], saved.usage.totals[field] + saved.droppedUsage[field], `恢复应补回 ${field}`);
      }
      assert.equal(recovered.runs.length, 2);
      assert.ok(recovered.runs.every(run => run.status === 'interrupted'));
      assert.ok(store.agents.all().every(agent => agent.pid === null), '旧进程应已确认退出');
      for (const pid of saved.pids) {
        assert.throws(() => process.kill(pid, 0), error => error.code === 'ESRCH', `测试进程 ${pid} 应已退出`);
      }
      assert.equal(spawnCount, 0);
      await lead.recover();
      assert.equal(spawnCount, 0);
      assert.deepEqual(store.workspace.usage({ taskId: saved.taskId }), usageAfter, '重复恢复不得重复计数');
      assert.deepEqual(lead.getTask(saved.taskId).runs.map(run => run.status), recovered.runs.map(run => run.status));
      console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, interrupted: 2, restarted: 0 })}`);
      return;
    }
    await host.load();
    await host.configure(settings);
    store = new Store(join(directory, 'data', 'state.sqlite'));
    lead = new Workbench({ store, agent: host, directory: join(directory, 'data'), settings: () => settings, idleMs: 600000 });
    const repo = join(directory, 'repo');
    await mkdir(repo);
    await writeFile(join(repo, 'README.md'), 'controlled delegation fixture\n');
    const project = await lead.addProject({ path: repo, name: '隔离项目' });
    const task = lead.createTask({ projectId: project.id, title: '真实驻留委派', model: settings.agent });
    cancelOnRequest = () => {
      assert.equal(lead.getTask(task.id).task.pending.length, 1, '请求事件应已持久化');
      assert.equal(lead.workspace().busy, true, '宿主此时尚未进入人工等待');
      return lead.cancelTask(task.id);
    };

    if (scenario === 'human-budget') {
      lead.sendTaskMessage({ taskId: task.id, text: '验证人工预算' });
      const deadline = Date.now() + 10000;
      while (!lead.getTask(task.id).task.pending.length || lead.workspace().busy) {
        if (Date.now() > deadline) throw new Error('人工预算请求未就绪或执行资格未释放');
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      const pending = lead.getTask(task.id).task.pending[0];
      assert.ok(pending.request);
      lead.answerTaskRequest({ taskId: task.id, sessionId: pending.sessionId, requestId: pending.request.requestId, answer: { text: '公开来源' } });
      await lead.wait(task.primarySessionId);
      const result = lead.getTask(task.id);
      assert.equal(result.runs[0]?.status, 'succeeded');
      assert.equal(result.messages.at(-1)?.text, '人工回答后预算已重置。');
      console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
      return;
    }

    if (scenario === 'browser-screenshot') {
      const page = pathToFileURL(join(root, 'test/fixtures/browser-page.html')).href;
      lead.sendTaskMessage({ taskId: task.id, text: `browser:${page}` });
      await lead.wait(task.primarySessionId);
      const result = lead.getTask(task.id);
      assert.equal(result.runs[0]?.status, 'succeeded');
      assert.equal(result.messages.at(-1)?.text, '真实合成网页截图完成。');
      const event = result.events.find(item => item.browser?.phase === 'finished' && item.browser.screenshots.length > 0);
      assert.ok(event);
      assert.equal(event.browser.outcome, 'completed');
      const screenshot = event.browser.screenshots[0];
      const image = await lead.taskScreenshot({ taskId: task.id, sessionId: task.primarySessionId, eventId: event.id, path: screenshot });
      assert.match(image, /^data:image\/png;base64,/);
      await assert.rejects(lead.taskScreenshot({ taskId: task.id, sessionId: task.primarySessionId, eventId: event.id, path: 'unregistered.png' }), /截图/);
      const other = lead.createTask({ projectId: project.id, title: '隔离任务', model: settings.agent });
      await assert.rejects(lead.taskScreenshot({ taskId: other.id, sessionId: other.primarySessionId, eventId: event.id, path: screenshot }), /截图|事件|找不到/);
      const workspace = await realpath(join(directory, 'data', 'agents', task.primarySessionId, 'browser'));
      const digest = createHash('sha256').update(`${workspace}\0integration`).digest('hex').slice(0, 20);
      const daemon = await readDaemonRecord(join('/tmp', `gw-${digest}`));
      assert.ok(daemon?.pid);
      const processes = execFileSync('ps', ['-axo', 'pid=,ppid=,args='], { encoding: 'utf8' }).split('\n').flatMap(line => {
        const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
        return match ? [{ pid: Number(match[1]), parent: Number(match[2]), command: match[3] }] : [];
      });
      const owned = sessionProcessIds(processes, workspace, daemon.pid);
      assert.ok(owned.length > 1, '未找到本次浏览器进程树');
      await lead.shutdown();
      const deadline = Date.now() + 5000;
      while (true) {
        const alive = owned.filter(pid => {
          try { process.kill(pid, 0); return true; }
          catch (error) { if (error.code === 'ESRCH') return false; throw error; }
        });
        if (!alive.length) break;
        if (Date.now() > deadline) {
          const current = execFileSync('ps', ['-p', alive.join(','), '-o', 'pid=,ppid=,stat=,etime=,args='], { encoding: 'utf8' });
          throw new Error(`测试浏览器进程未退出：${current}`);
        }
        await new Promise(resolve => setTimeout(resolve, 50));
      }
      const reopened = new Store(join(directory, 'data', 'state.sqlite'));
      try {
        const restored = new Workbench({ store: reopened, agent: host, directory: join(directory, 'data'), settings: () => settings, idleMs: 600000 });
        const savedImage = await restored.taskScreenshot({ taskId: task.id, sessionId: task.primarySessionId, eventId: event.id, path: screenshot });
        assert.equal(savedImage, image);
        await restored.shutdown();
      } finally { reopened.close(); }
      console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
      return;
    }

    if (scenario === 'failure-usage' || scenario === 'failure-usage-missed') {
      lead.sendTaskMessage({ taskId: task.id, text: '受控模型失败' });
      await lead.wait(task.primarySessionId);
      assert.equal(lead.getTask(task.id).runs[0]?.status, 'failed');
      const usage = store.workspace.usage({ taskId: task.id });
      const missed = scenario === 'failure-usage-missed';
      assert.equal(usage.entries, missed ? 0 : 1);
      const agent = store.agents.get(project.id, task.primarySessionId);
      assert.ok(agent.sessionFile);
      const entries = await readSavedSessionUsage({ agentId: agent.id, sessionFile: agent.sessionFile,
        sessionDirectory: join(directory, 'data', 'agents', agent.id, 'sessions'), cwd: repo });
      assert.equal(entries.length, 1);
      if (missed) assert.deepEqual(droppedUsage, entries[0]);
      else for (const field of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens']) assert.equal(usage.totals[field], entries[0][field]);
      await lead.shutdown();
      const recovered = new Workbench({ store, agent: host, directory: join(directory, 'data'), settings: () => settings, idleMs: 600000 });
      await recovered.recover();
      const restoredUsage = store.workspace.usage({ taskId: task.id });
      assert.equal(restoredUsage.entries, 1);
      for (const field of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens']) assert.equal(restoredUsage.totals[field], entries[0][field]);
      await recovered.recover();
      assert.deepEqual(store.workspace.usage({ taskId: task.id }), restoredUsage);
      await recovered.shutdown();
      console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
      return;
    }

    if (scenario === 'shared-budget') {
      lead.sendTaskMessage({ taskId: task.id, text: '共享预算父' });
      await lead.wait(task.primarySessionId);
      const result = lead.getTask(task.id);
      assert.equal(result.messages.at(-1)?.text, '共享预算验证成功。');
      assert.equal(result.runs.length, 2);
      assert.ok(result.runs.every(run => run.status === 'succeeded'));
      console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
      return;
    }

    if (scenario === 'depth-limit') {
      const definitions = Array.from({ length: 4 }, (_, index) => lead.saveAgentDefinition({
        name: `深度 ${index + 1}`, role: 'manager', instructions: '', model: null, toolIds: ['delegate'], skillIds: [],
      }));
      lead.sendTaskMessage({ taskId: task.id, text: `depth:${JSON.stringify(definitions.map(definition => definition.id))}` });
      await lead.wait(task.primarySessionId);
      const result = lead.getTask(task.id);
      assert.equal(result.messages.at(-1)?.text, '深度验证：第五层已拒绝。');
      assert.equal(result.runs.length, 4);
      assert.equal(result.task.participants.length, 4, '被深度限制拒绝的目标不得加入任务');
      assert.equal(store.agents.all().length, 4, '被拒绝的目标不得创建孤立会话');
      assert.ok(result.runs.every(run => run.status === 'succeeded'));
      const reopened = new Store(join(directory, 'data', 'state.sqlite'));
      try {
        assert.equal(reopened.workspace.participants(task.id).length, 4);
        assert.equal(reopened.agents.all().length, 4);
      } finally { reopened.close(); }
      console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
      return;
    }

    if (scenario === 'peer-cycle') {
      lead.sendTaskMessage({ taskId: task.id, text: '验证跨参与者循环' });
      await lead.wait(task.primarySessionId);
      const result = lead.getTask(task.id);
      assert.equal(result.messages.at(-1)?.text, '父 Agent 已汇总 Research 结论。');
      assert.equal(result.task.participants.length, 2);
      assert.ok(result.messages.some(message => message.text === 'Research 结论：跨参与者循环已拒绝。'));
      assert.equal(result.runs.length, 2);
      console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
      return;
    }

    if (scenario === 'call-limit' || scenario === 'self-delegation') {
      lead.sendTaskMessage({ taskId: task.id, text: scenario === 'call-limit' ? '验证协作限额' : '验证循环委派' });
      await lead.wait(task.primarySessionId);
      const result = lead.getTask(task.id);
      assert.equal(result.messages.at(-1)?.text, scenario === 'call-limit' ? '协作调用上限已生效。' : '循环委派已被拒绝。');
      assert.equal(result.task.participants.length, 1);
      assert.equal(result.runs[0]?.status, 'succeeded');
      console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
      return;
    }

    if (scenario !== 'success') {
      const waitFor = async (predicate, description) => {
        const deadline = Date.now() + 10000;
        while (!predicate()) {
          if (Date.now() > deadline) throw new Error(`等待超时：${description}\n${JSON.stringify(lead.getTask(task.id))}`);
          await new Promise(resolve => setTimeout(resolve, 10));
        }
      };
      lead.sendTaskMessage({ taskId: task.id, text: ['human-wait', 'human-cancel', 'human-cancel-event'].includes(scenario) ? '请委派 Research 人工等待' : scenario === 'crash-app' ? '崩溃补录' : '请委派 Research 子任务挂起' });
      await waitFor(() => lead.getTask(task.id).task.participants.length === 2, '子会话已加入');
      const research = lead.getTask(task.id).task.participants.find(participant => participant.name === 'Research');
      assert.ok(research);
      if (scenario === 'human-cancel-event') {
        await waitFor(() => !!cancelledByEvent, '人工请求事件落库时取消');
        await cancelledByEvent;
        const stopped = lead.getTask(task.id);
        assert.equal(stopped.task.pending.length, 0);
        assert.equal(stopped.runs.length, 2);
        assert.ok(stopped.runs.every(run => run.status === 'cancelled'));
        console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
        return;
      }
      if (scenario === 'human-wait' || scenario === 'human-cancel') {
        await waitFor(() => lead.getTask(task.id).task.pending.length === 1 && !lead.workspace().busy, '子任务等待人工回答并释放执行资格');
        const pending = lead.getTask(task.id).task.pending[0];
        assert.ok(pending.request);
        const answer = { taskId: task.id, sessionId: pending.sessionId, requestId: pending.request.requestId, answer: { text: '公开来源' } };
        if (scenario === 'human-cancel') {
          await lead.cancelTask(task.id);
          const stopped = lead.getTask(task.id);
          assert.equal(stopped.task.pending.length, 0);
          assert.equal(stopped.runs.length, 2);
          assert.ok(stopped.runs.every(run => run.status === 'cancelled'));
          const reopened = new Store(join(directory, 'data', 'state.sqlite'));
          try {
            assert.equal(reopened.agents.pending(project.id).length, 0, '取消后 SQLite 持久化待办必须为零');
          }
          finally { reopened.close(); }
          assert.throws(() => lead.answerTaskRequest(answer), /失效|找不到/);
          assert.equal(lead.getTask(task.id).runs.length, 2);
          console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
          return;
        }
        const other = lead.createTask({ projectId: project.id, title: '竞争执行资格', model: settings.agent });
        lead.sendTaskMessage({ taskId: other.id, text: '子任务挂起' });
        await waitFor(() => childStarted, '另一任务实际运行');
        assert.throws(() => lead.answerTaskRequest(answer), /另一项任务/);
        assert.equal(lead.getTask(task.id).task.pending.length, 1);
        await lead.cancelTask(other.id);
        lead.answerTaskRequest(answer);
        await lead.wait(task.primarySessionId);
        assert.equal(lead.getTask(task.id).task.pending.length, 0);
        assert.equal(lead.getTask(task.id).messages.at(-1)?.text, '父 Agent 已汇总 Research 结论。');
        console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
        return;
      }
      await waitFor(() => childStarted, '子任务实际进入挂起');
      if (scenario === 'early-crash') {
        process.kill(process.pid, 'SIGKILL');
        return;
      }
      if (scenario === 'crash-app') {
        assert.equal(lead.getTask(task.id).runs.filter(run => run.status === 'running').length, 2);
        const agents = store.agents.all();
        const pids = agents.map(agent => agent.pid);
        assert.equal(pids.length, 2);
        assert.ok(pids.every(pid => Number.isInteger(pid) && pid > 0));
        const usage = store.workspace.usage({ taskId: task.id });
        assert.ok(usage.entries > 0, '崩溃前必须已有真实 SDK 用量记录');
        assert.ok(droppedUsage, '必须拦截一条已写入 SDK 会话的用量事件');
        await writeFile(join(directory, 'crash.json'), JSON.stringify({ taskId: task.id, sessionId: task.primarySessionId, pids, usage, droppedUsage }));
        process.kill(process.pid, 'SIGKILL');
        return;
      }
      if (['cancel-child', 'shutdown', 'pause-child', 'exit-child'].includes(scenario)) {
        await waitFor(() => lead.getTask(task.id).runs.some(run => run.agentId === research.sessionId), '子任务已启动');
        if (scenario === 'shutdown') await lead.shutdown();
        else if (scenario === 'pause-child') await lead.pauseTask(task.id);
        else if (scenario === 'exit-child') await lead.exitTask(task.id);
        else await lead.cancelTask(task.id);
        const cancelled = lead.getTask(task.id);
        assert.equal(cancelled.runs.length, 2);
        assert.ok(cancelled.runs.every(run => run.status === 'cancelled'));
        assert.equal(cancelled.task.paused, scenario === 'pause-child');
        if (scenario === 'pause-child') {
          assert.throws(() => lead.sendTaskMessage({ taskId: task.id, text: '普通发送' }), /暂停/);
          assert.equal(lead.getTask(task.id).runs.length, 2);
          lead.interveneTask({ taskId: task.id, text: '改为只看公开来源' });
          await lead.wait(task.primarySessionId);
          const resumed = lead.getTask(task.id);
          assert.equal(resumed.task.paused, false);
          assert.equal(resumed.runs.length, 3);
          assert.equal(resumed.runs.filter(run => run.status === 'cancelled').length, 2);
          assert.equal(resumed.messages.at(-1)?.text, '已按介入要求调整。');
        }
        if (scenario === 'exit-child') {
          assert.ok(store.agents.all().every(agent => agent.pid === null), '退出应等待父子驻留进程结束');
          assert.equal(lead.isBusy(), false);
        }
        if (scenario === 'cancel-child') {
          assert.ok(droppedUsage, '取消前必须拦截一条 SDK 用量');
          await lead.shutdown();
          const usageBefore = store.workspace.usage({ taskId: task.id });
          const recovered = new Workbench({ store, agent: host, directory: join(directory, 'data'), settings: () => settings, idleMs: 600000 });
          await recovered.recover();
          const usageAfter = store.workspace.usage({ taskId: task.id });
          assert.equal(usageAfter.entries, usageBefore.entries + 1);
          for (const field of ['input', 'output', 'cacheRead', 'cacheWrite', 'totalTokens']) {
            assert.equal(usageAfter.totals[field], usageBefore.totals[field] + droppedUsage[field]);
          }
          await recovered.recover();
          assert.deepEqual(store.workspace.usage({ taskId: task.id }), usageAfter);
          await recovered.shutdown();
        }
        if (scenario === 'shutdown') {
          const beforeRecovery = spawnCount;
          const usageBefore = store.workspace.usage({ taskId: task.id });
          assert.ok(usageBefore.entries > 0, '关闭前必须已有真实 SDK 用量记录');
          const recovered = new Workbench({ store, agent: host, directory: join(directory, 'data'), settings: () => settings, idleMs: 600000 });
          await recovered.recover();
          assert.deepEqual(recovered.getTask(task.id).runs.map(run => run.status), cancelled.runs.map(run => run.status));
          assert.deepEqual(store.workspace.usage({ taskId: task.id }), usageBefore, '恢复不得重复计算已记录用量');
          assert.equal(spawnCount, beforeRecovery, '恢复不得自动启动委派');
          await recovered.shutdown();
        }
      } else {
        const marker = join(directory, 'data', 'agents', scenario === 'crash-child' ? research.sessionId : task.primarySessionId,
          'sessions', `process-${scenario === 'crash-child' ? research.sessionId : task.primarySessionId}`);
        await waitFor(() => channels.has(marker), '目标 utilityProcess 已启动');
        const child = channels.get(marker);
        child.kill('SIGKILL');
        await waitFor(() => lead.getTask(task.id).runs.filter(run => run.status === 'running').length === 0, '活动链已结束');
        const failed = lead.getTask(task.id);
        assert.equal(failed.runs.find(run => run.agentId === (scenario === 'crash-child' ? research.sessionId : task.primarySessionId))?.status, 'failed');
        if (scenario === 'crash-child') {
          assert.equal(failed.runs.find(run => run.agentId === task.primarySessionId)?.status, 'succeeded');
          assert.equal(failed.messages.at(-1)?.text, 'Research 未完成，无法汇总结论。');
        } else {
          assert.equal(failed.runs.find(run => run.agentId === research.sessionId)?.status, 'cancelled');
          assert.ok(!failed.messages.some(message => message.text === '父 Agent 已汇总 Research 结论。'));
        }
        assert.ok(failed.runs.every(run => ['failed', 'succeeded', 'cancelled'].includes(run.status)));
        const activeRuns = store.activeRuns();
        assert.equal(activeRuns.length, 0);
        if (!lead.isBusy()) assert.ok(store.agents.all().every(agent => agent.pid === null));
      }
      console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ scenario, lifecycleVerified: true })}`);
      return;
    }

    lead.sendTaskMessage({ taskId: task.id, text: '请委派 Research 调查甲，收到结论后汇总。' });
    await lead.wait(task.primarySessionId);
    const first = lead.getTask(task.id);
    assert.equal(first.messages.at(-1)?.text, '父 Agent 已汇总 Research 结论。');
    assert.equal(first.task.participants.length, 2);
    const research = first.task.participants.find(participant => participant.definitionId === '10000000-0000-4000-8000-000000000003');
    assert.ok(research);
    assert.equal(lead.detail(project.id, research.sessionId).messages.at(-1)?.text, 'Research 结论：甲');

    lead.sendTaskMessage({ taskId: task.id, text: '再次委派 Research 调查乙，收到结论后汇总。' });
    await lead.wait(task.primarySessionId);
    const second = lead.getTask(task.id);
    assert.equal(second.task.participants.length, 2);
    assert.equal(second.task.participants.find(participant => participant.definitionId === research.definitionId)?.sessionId, research.sessionId);
    assert.equal(lead.detail(project.id, research.sessionId).messages.at(-1)?.text, 'Research 结论：乙');
    assert.equal(second.runs.filter(run => run.agentId === research.sessionId && run.status === 'succeeded').length, 2);
    const usage = store.workspace.usage({ taskId: task.id });
    assert.ok(usage.entries >= 4);
    assert.equal(usage.byAgent.length, 2);

    const reopened = new Store(join(directory, 'data', 'state.sqlite'));
    try {
      assert.equal(reopened.workspace.participants(task.id).length, 2);
      assert.equal(reopened.agents.messages(project.id, research.sessionId).at(-1)?.text, 'Research 结论：乙');
      assert.deepEqual(reopened.workspace.usage({ taskId: task.id }), usage);
    } finally { reopened.close(); }
    console.log(`RESIDENT_DELEGATION_RESULT ${JSON.stringify({ parentSummary: true, childReplies: 2,
      participantReused: true, sqlitePersisted: true, utilityProcesses: true })}`);
  } finally {
    try {
      if (lead) await lead.shutdown();
    } finally {
      store?.close();
      try {
        await Promise.all([...children].map(child => new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('测试子进程未能退出')), 5000);
          child.once('exit', () => { clearTimeout(timer); resolve(); });
          child.kill();
        })));
      } finally {
        await rm(workerDirectory, { recursive: true, force: true });
        app.quit();
      }
    }
  }
}

void main().catch(error => { console.error(error); app.exit(1); });
