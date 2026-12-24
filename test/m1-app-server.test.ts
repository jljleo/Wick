import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { connectAppServer } from '../src/codex/codex-app-server.ts';

test('生产 stdio 握手后才投递，超时只结束对应请求，退出拒绝在途请求', async t => {
  const bin = await mkdtemp(join(tmpdir(), 'wick-stdio-'));
  t.after(() => rm(bin, { recursive: true, force: true }));
  await writeFile(join(bin, 'codex'), `#!${process.execPath}
const lines = require('node:readline').createInterface({ input: process.stdin });
const seen = [];
lines.on('line', line => {
  const { id, method } = JSON.parse(line);
  seen.push(method);
  if (method === 'initialized' || method === 'hang') return;
  if (method === 'exit') process.exit(1);
  console.log(JSON.stringify({ id, result: seen }));
});`, { mode: 0o700 });
  let drops = 0;
  const rpc = connectAppServer({ PATH: bin }, () => {}, () => drops++, 2000);
  t.after(() => rpc.close());
  assert.deepEqual(await rpc.startSession(bin), ['initialize','initialized','thread/start']);
  await assert.rejects(rpc.request('hang', {}), /超时/);
  await assert.rejects(rpc.request('exit', {}), /连接中断/);
  await rpc.close();
  assert.equal(drops, 1);
});

test('跨项目共享 Codex 连接，原样传递 cwd，保留原生信任记录和各自的投递、审批归属', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wick-projects-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const paths = await Promise.all(['one', 'two'].map(name => mkdtemp(join(root, name))));
  await writeFile(join(root, 'codex'), `#!${process.execPath}
const lines = require('node:readline').createInterface({ input: process.stdin });
const decisions = new Map();
let creating = false;
lines.on('line', line => {
  const { id, method, params, result } = JSON.parse(line);
  if (id == null) return;
  if (!method) return decisions.set(id, result ?? JSON.parse(line).error);
  if (method === 'thread/start') {
    if (!('cwd' in params)) return console.log(JSON.stringify({ id, result: { params } }));
    if (params.cwd === '/missing') return console.log(JSON.stringify({ id, error: { message: 'missing project' } }));
    require('node:fs').appendFileSync(process.env.CONFIG, '|' + params.cwd);
    if (creating) return console.log(JSON.stringify({ id, error: { message: 'overlapping thread/start' } }));
    creating = true;
    setTimeout(() => {
      creating = false;
      console.log(JSON.stringify({ id, result: { pid: process.pid, params } }));
    }, 25);
  } else console.log(JSON.stringify({ id, result: { threadId: params?.threadId, decision: decisions.get(params?.threadId) } }));
});`, { mode: 0o700 });
  const config = join(root, 'config.toml');
  await writeFile(config, 'original');
  const rpc = connectAppServer({ PATH: root, CONFIG: config }, () => {}, () => {});
  t.after(() => rpc.close());
  await assert.rejects(rpc.startSession('/missing'), /missing project/);
  assert.deepEqual(await rpc.startSession(), { params: {} });
  rpc.rejectRequest('unsupported');
  assert.deepEqual(await rpc.sendTurn({threadId:'unsupported',input:[]}), {
    threadId:'unsupported',decision:{code:-32601,message:'Unsupported Codex server request'},
  });
  const starts = await Promise.all(paths.map(path => rpc.startSession(path)));
  assert.deepEqual(starts, paths.map(cwd => ({ pid: (starts[0] as { pid: number }).pid, params: { cwd } })));
  for (const [index, threadId] of paths.entries()) {
    const decision = { decision: index ? 'accept' : 'decline' };
    rpc.respondApproval(threadId, decision);
    assert.deepEqual(await rpc.sendTurn({ threadId, input: [] }), { threadId, decision });
  }
  await rpc.close();
  assert.equal(await readFile(config, 'utf8'), ['original', ...paths].join('|'));
});

test('退出宿主立即断开，已受理轮次自然结束后回收进程，不为后续审批放行', async t => {
  const bin = await mkdtemp(join(tmpdir(), 'wick-drain-'));
  t.after(() => rm(bin, { recursive: true, force: true }));
  const log = join(bin, 'events');
  await writeFile(join(bin, 'codex'), `#!${process.execPath}
const record = value => require('node:fs').appendFileSync(process.env.LOG, value+'\\n');
const send = message => console.log(JSON.stringify(message));
const lines = require('node:readline').createInterface({input:process.stdin});
lines.on('line', line => {
  const {id,method,result,error} = JSON.parse(line);
  if (method === 'turn/start') {
    send({id:41,method:'item/fileChange/requestApproval',params:{threadId:'t'}});
    send({id,result:{turn:{id:'one'}}});
    setTimeout(()=>send({id:42,method:'item/commandExecution/requestApproval',params:{threadId:'t'}}),250);
  } else if (id === 41) {
    record(error?.code === -32000 ? 'pending denied' : 'unsafe');
  } else if (id === 42) {
    record(error || result?.decision === 'decline' ? 'denied' : 'unsafe');
    record('completed');
    send({method:'turn/completed',params:{threadId:'t',turn:{id:'one',status:'completed'}}});
  } else if (id != null) send({id,result:{thread:{id:'t'}}});
});
lines.on('close',()=>record('closed'));
`, {mode:0o700});
  const rpc = connectAppServer({PATH:bin, LOG:log}, () => {}, () => {});
  await rpc.startSession(bin);
  await rpc.sendTurn({threadId:'t',input:[]});
  await rpc.close();
  for (let i=0;i<60;i++) {
    const result = await readFile(log,'utf8').catch(()=>'');
    if (result.includes('closed')) break;
    await new Promise(r=>setTimeout(r,50));
  }
  assert.equal(await readFile(log,'utf8'), 'pending denied\ndenied\ncompleted\nclosed\n');
});

for (const tail of ['', 'null\n{"method":"turn/start"}\n{"id":']) {
  test('完成通知早于启动响应仍回收中继' + (tail ? '，忽略无效消息和残行' : ''), async t => {
    const bin = await mkdtemp(join(tmpdir(), 'wick-relay-'));
    t.after(() => rm(bin, { recursive: true, force: true }));
    await writeFile(join(bin, 'codex'), `#!${process.execPath}
const lines = require('node:readline').createInterface({input:process.stdin});
lines.on('line', line => {
  const {id,params} = JSON.parse(line);
  require('node:fs').appendFileSync(process.env.LOG,'start ');
  const turn = {id:'one',status:'completed'};
  console.log(JSON.stringify({method:'turn/completed',params:{threadId:params.threadId,turn}}));
  console.log(JSON.stringify({id,result:{turn:{id:'one',status:'inProgress'}}}));
});
lines.on('close',()=>require('node:fs').appendFileSync(process.env.LOG,'closed'));
`, {mode:0o700});
    const log = join(bin, 'log');
    const child = spawnSync(process.execPath, ['src/codex/codex-relay.ts'], {
      env: { PATH: bin, LOG: log }, encoding: 'utf8', timeout: 3000,
      input: '{"method":"turn/start","id":1,"params":{"threadId":"t"}}\n' + tail,
    });
    assert.equal(child.status, 0, child.error?.message ?? child.stderr);
    assert.equal(await readFile(log, 'utf8'), 'start closed');
  });
}

test('connectAppServer 早期断连不触发 unhandledRejection，且中继忽略 stdout null 行并受 drain 超时兜底', async t => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
  process.on('unhandledRejection', onUnhandled);
  t.after(() => process.off('unhandledRejection', onUnhandled));

  const dead = connectAppServer({ PATH: '/nonexistent' }, () => {}, () => {});
  await dead.close();
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.deepEqual(unhandled, [], '早期关闭不得触发 unhandledRejection');

  const bin = await mkdtemp(join(tmpdir(), 'wick-relay-guard-'));
  t.after(() => rm(bin, { recursive: true, force: true }));
  const log = join(bin, 'log');
  await writeFile(join(bin, 'codex'), `#!${process.execPath}
const lines = require('node:readline').createInterface({input:process.stdin});
lines.on('line', line => {
  const {id} = JSON.parse(line);
  console.log('null');
  console.log(JSON.stringify({id, result:{turn:{id:'stuck',status:'inProgress'}}}));
});
lines.on('close',()=>require('node:fs').appendFileSync(process.env.LOG,'closed'));
`, {mode:0o700});
  const child = spawnSync(process.execPath, ['src/codex/codex-relay.ts'], {
    env: { PATH: bin, LOG: log, WICK_CODEX_RELAY_DRAIN_MS: '150' }, encoding: 'utf8', timeout: 2500,
    input: '{"method":"turn/start","id":1,"params":{"threadId":"t"}}\n',
  });
  assert.equal(child.status, 0, child.error?.message ?? child.stderr);
  assert.equal(await readFile(log, 'utf8'), 'closed');
});
