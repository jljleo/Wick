import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { PiHost } from '../src/pi-host.ts';
import type { SpawnPi } from '../src/pi-host.ts';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { git, snapshot } from '../src/repository.ts';

// Real inference against synthetic code only; credentials stay inside the SDK.
const flag = process.argv.indexOf('--directory');
const configuredDirectory = flag >= 0 ? process.argv[flag + 1] : undefined;
if (flag >= 0 && !configuredDirectory) throw new Error('--directory requires a path');
const directory = configuredDirectory ? resolve(configuredDirectory)
  : process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support', 'CodeLead', 'data', 'pi')
    : join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'CodeLead', 'data', 'pi');
const spawn: SpawnPi = marker => {
  const child = fork(new URL('../src/pi-worker.ts', import.meta.url), ['--codelead-agent', marker], { execArgv: [], stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  return { send: message => { child.send(message); }, onMessage: listener => { child.on('message', listener); },
    onExit: listener => { child.once('exit', listener); }, onSpawn: listener => { child.once('spawn', () => { if (child.pid) listener(child.pid); }); },
    kill: () => { child.kill('SIGKILL'); },
  };
};
const root = await mkdtemp(join(tmpdir(), 'codelead-agent-live-'));
const repo = join(root, 'repo'); const db = join(root, 'state.sqlite');
await mkdir(repo); await git(repo, ['init', '-q']);
const source = 'export const canEnterDemo = age => age >= 18 && age <= 60;\n';
await writeFile(join(repo, 'rule.js'), source);
const host = new PiHost({ directory, spawn, busy: () => false });
const store = new Store(db);
const lead = new Workbench({ store, directory: join(root, 'data'), agent: host });
try {
  await host.load();
  const modelFlag = process.argv.indexOf('--model');
  if (modelFlag >= 0) {
    const model = process.argv[modelFlag + 1];
    if (!model) throw new Error('--model requires an account model id');
    await host.configure({ ...host.snapshot().settings, model });
  }
  host.assertRunnable();
  const settings = host.snapshot().settings;
  console.log(JSON.stringify({ stage: 'connected', provider: settings.provider, model: settings.model }));
  const project = await lead.addProject({ path: repo, name: '只读模型验证' });
  const before = await snapshot(repo);
  await lead.analyze({ id: project.id, intent: 'ask', text: '这是虚构的演示入口规则。请读取 rule.js，解释 60 岁和 61 岁是否符合入口条件，引用实际代码和准确行号。只回答当前实现，不生成计划。' });
  await lead.wait(project.id);
  const current = lead.inspect(project.id);
  const run = current.runs[0]; assert.ok(run);
  if (run.status !== 'succeeded') throw new Error(run.error || `Run ${run.status}`);
  const answer = current.messages.at(-1); assert.equal(answer?.result?.kind, 'answer');
  assert.ok(answer.evidence.some(item => item.path === 'rule.js' && item.verification === 'verified'));
  assert.ok(answer.evidence.every(item => item.verification === 'verified'));
  assert.equal(await snapshot(repo), before); assert.equal(await readFile(join(repo, 'rule.js'), 'utf8'), source);
  assert.equal(current.tasks.length, 0);
  const reopened = new Store(db);
  try { assert.deepEqual(reopened.get(project.id).messages, current.messages); } finally { reopened.close(); }
  const runDirectory = join(root, 'data', 'runs', run.id);
  const sessionFile = (await readdir(runDirectory)).find(name => name.endsWith('.jsonl')); assert.ok(sessionFile);
  const entries = SessionManager.open(join(runDirectory, sessionFile)).getEntries();
  assert.ok(JSON.stringify(entries).includes('read_repo')); assert.ok(JSON.stringify(entries).includes('submit_plan'));
  console.log(JSON.stringify({ stage: 'passed', provider: settings.provider, model: settings.model,
    answer: answer.text, verifiedEvidence: answer.evidence.length, repositoryUnchanged: true,
    projectReopened: true, sdkSessionReopened: true, codingInvoked: false }));
} catch (error) {
  console.error(JSON.stringify({ stage: 'failed', message: error instanceof Error ? error.message : '模型验证失败' }));
  process.exitCode = 1;
} finally { await lead.shutdown(); await host.shutdown(); store.close(); await rm(root, { recursive: true, force: true }); }
