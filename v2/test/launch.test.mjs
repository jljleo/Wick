import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, realpath, symlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import test from 'node:test';
import { openTranscript } from '../pi/transcript.ts';
import { isolated } from '../scripts/controlled-electron.mjs';
import { openApp } from '../scripts/open-app.mjs';
import { newProfile, usage } from './home-fixtures.mjs';

test('a seeded conversation reopens at the Home working directory when TMPDIR is a symlink', async t => {
  const root = await newProfile(t);
  const alias = join(root, 'alias');
  const target = join(root, 'private');
  await mkdir(target);
  await symlink(target, alias);
  const original = process.env.TMPDIR;
  process.env.TMPDIR = alias;
  let profile;
  try {
    profile = await isolated();
  } finally {
    if (original === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = original;
  }
  try {
    const home = randomUUID();
    const folder = join(profile.dir, 'home');
    const session = openTranscript(folder, home, false);
    session.appendMessage({ role: 'user', content: '第一问', timestamp: Date.now() });
    const entry = session.appendMessage({ role: 'assistant', content: [{ type: 'text', text: '回答' }],
      api: 'openai-responses', provider: 'wick-home', model: 'fixture', timestamp: Date.now(), stopReason: 'stop', usage });
    const reopened = openTranscript(await realpath(folder), home, true);
    assert.equal(reopened.getLeafId(), entry);
    assert.equal(dirname(profile.userData), alias);
    assert.equal(await realpath(profile.userData), profile.dir);
    await profile.verify();
  } finally {
    await profile.cleanup();
  }
});

const bundle = resolve('signed candidate/Wick V2.app');
test('daily launch sends the exact app to LaunchServices without Electron overrides', () => {
  const calls = [];
  const env = { ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--inspect', ELECTRON_NO_ASAR: '1', WICK_V2_SMOKE_ID: 'test' };
  openApp([bundle], (file, args, options) => calls.push({ file, args, env: options?.env }), { ...env });
  const launch = calls.at(-1);
  assert.equal(launch.file, '/usr/bin/open');
  assert.deepEqual(launch.args, [bundle]);
  for (const key of Object.keys(env)) assert.equal((launch.env ?? env)[key], undefined, key);
  assert.deepEqual(calls.map(c => c.file), ['/usr/bin/codesign', '/usr/bin/open']);
  assert.equal(calls[0].args.at(-1), bundle);
});

test('daily launch rejects raw executables, extra flags and invalid signatures', () => {
  const calls = [];
  for (const args of [[], [join(bundle, 'Contents/MacOS/Wick V2')], [bundle, '--wick-v2-smoke']]) {
    assert.throws(() => openApp(args, file => calls.push(file)), /Wick V2\.app/);
  }
  assert.deepEqual(calls, []);
  assert.throws(() => openApp([bundle], file => {
    calls.push(file);
    throw new Error('invalid signature');
  }), /invalid signature/);
  assert.deepEqual(calls, ['/usr/bin/codesign']);
});
