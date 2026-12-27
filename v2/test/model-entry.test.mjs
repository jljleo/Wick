import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { modelEntry, finishOnQuit, smokeProfile } from '../main/model-entry.ts';
import { modelAction } from '../core/island.ts';

test('a verified island can open settings and read model status without any system permission probe', async () => {
  const owner = { mainFrame: {} };
  const event = { sender: owner, senderFrame: owner.mainFrame };
  const seen = [];
  let state = 'setup';
  const entry = modelEntry(owner, {
    open: async () => { seen.push('opened'); return true; },
    status: async () => { seen.push('read'); return state; },
  });
  for (const attempt of [{ ...event, senderFrame: {} }, { ...event, sender: {} }, { ...event, senderFrame: null }]) {
    assert.equal(await entry.open(attempt), false);
    assert.equal(await entry.status(attempt), 'setup');
  }
  assert.equal(await entry.open(event, 'https://example.invalid'), false);
  assert.equal(await entry.status(event, {}), 'setup');
  assert.deepEqual(seen, []);
  assert.equal(await entry.open(event), true);
  for (const [status, title] of [['setup', '设置模型'], ['ready', '模型设置'], ['reconnect', '重新连接模型'], ['unavailable', '重新选择模型']]) {
    state = status;
    assert.equal(modelAction(await entry.status(event)), title);
  }
  state = { key: 'bad' };
  assert.equal(await entry.status(event), 'unavailable');
});

test('controlled restart only accepts private smoke folders made by the harness, never arbitrary paths', async t => {
  const root = await mkdtemp(join(tmpdir(), 'wick-v2-entry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const id = randomBytes(16).toString('hex');
  const owned = join(root, 'wick-v2-smoke-' + id);
  assert.notEqual(smokeProfile(root), smokeProfile(root));
  for (const bad of ['..', '', '/Users', 'a'.repeat(31), id]) assert.throws(() => smokeProfile(root, bad));
  await mkdir(owned, { mode: 0o700 });
  assert.throws(() => smokeProfile(root, id));
  await writeFile(join(owned, '.isolated'), id, { mode: 0o600 });
  assert.equal(smokeProfile(root, id), owned);
  const alt = randomBytes(16).toString('hex');
  await symlink(owned, join(root, 'wick-v2-smoke-' + alt));
  assert.throws(() => smokeProfile(root, alt));
});

test('quit drains once, waits for pending writes, reports failure, and only then permits native quit', async () => {
  const gate = Promise.withResolvers();
  const log = [];
  const listener = finishOnQuit(
    async () => { log.push('stop'); await gate.promise; return { storageFailure: true }; },
    async () => { log.push('warn'); }, () => log.push('exit'),
  );
  const attempt = () => listener({ preventDefault() { log.push('hold'); } });
  const first = attempt();
  await attempt();
  assert.deepEqual(log, ['hold', 'stop', 'hold']);
  gate.resolve();
  await first;
  await attempt();
  assert.deepEqual(log, ['hold', 'stop', 'hold', 'warn', 'exit']);
});
