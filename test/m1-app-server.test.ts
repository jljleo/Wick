import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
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
