import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { until, usage } from './home-fixtures.mjs';
import { homeFixture } from './home-host-fixture.mjs';
import { settingsSession } from '../main/settings-ipc.ts';
import { openTranscript } from '../pi/transcript.ts';

const selected = { providerId: 'anthropic', modelId: 'claude-sonnet-4-6', thinkingLevel: 'off' };

test('a locked database hides preferences without changing the saved caption choice', async t => {
  const f = await homeFixture(t, selected);
  f.app.preference('captions', true);
  const owner = { id: 21, mainFrame: {} };
  const settings = settingsSession({
    owner: () => owner, home: () => f.app, provide: async () => f.models,
    send() {}, status() {}, quit() {},
  });
  const read = () => settings.handle({ sender: owner, senderFrame: owner.mainFrame }, { type: 'read' });
  assert.equal((await read()).preferences.captions, true);
  const db = new DatabaseSync(join(f.root, 'home.sqlite'));
  db.exec('BEGIN EXCLUSIVE');
  try {
    const locked = await read();
    assert.equal(locked.kind, 'ready');
    assert.equal(locked.model.status, 'ready');
    assert.equal(locked.preferences, undefined);
    assert.equal(f.app.state().preferences.captions, false);
  } finally { db.exec('ROLLBACK'); db.close(); }
  assert.equal((await read()).preferences.captions, true);
  assert.equal(f.payloads.length, 0);
});

function seedLegacyUsage(root, home, run) {
  const db = new DatabaseSync(join(root, 'home.sqlite'));
  const legacyId = randomUUID();
  try {
    if (!db.prepare("SELECT name FROM pragma_table_info('home') WHERE name='keep_warm'").get()) {
      db.exec(`ALTER TABLE home ADD COLUMN keep_warm INTEGER NOT NULL DEFAULT 0;
        ALTER TABLE usage_records RENAME TO original_records;
        CREATE TABLE usage_records (
          request_id TEXT PRIMARY KEY, run_id TEXT NOT NULL REFERENCES executions(id),
          kind TEXT NOT NULL CHECK(kind IN ('answer','handoff','cache_warm')), usage TEXT NOT NULL, time INTEGER NOT NULL
        ) STRICT;
        INSERT INTO usage_records SELECT * FROM original_records;
        DROP TABLE original_records;`);
    }
    db.exec('UPDATE home SET keep_warm=1,voice=0,captions=1');
    db.prepare("INSERT INTO usage_records VALUES(?,?,'cache_warm',?,?)").run(legacyId, run, JSON.stringify(usage), Date.now());
  } finally { db.close(); }
  const entry = openTranscript(join(root, 'home'), home, true).appendUsage('cache_warm', 'wick-home', selected.modelId, usage);
  return { legacyId, entry };
}

test('publication revokes the lease and idle time never triggers a provider call, even on an opted-in legacy profile', async t => {
  const f = await homeFixture(t, selected);
  f.service.usage = { input_tokens: 280000, output_tokens: 1 };
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.now() });
  async function idle(count) {
    for (let n = 0; n < 2; n++) {
      t.mock.timers.tick(270_000);
      for (let i = 0; i < 80; i++) await new Promise(resolve => setImmediate(resolve));
    }
    assert.equal(f.payloads.length, count);
    assert.equal(f.completedCalls.length, count);
    assert.equal(f.published.length, count);
    assert.equal(f.rows().length, count * 2);
    assert.equal(f.app.state().blocked, null);
  }

  f.send('第一条');
  await until(() => f.published.length === 1);
  await idle(1);
  const home = f.store.home;
  const run = f.rows()[0].runId;
  await f.quit();

  const { legacyId, entry } = seedLegacyUsage(f.root, home, run);
  await f.start();
  await idle(1);
  const bind = t.mock.method(f.models, 'bind');
  f.send('第二条');
  await until(() => f.published.length === 2);
  const lease = bind.mock.calls[0].result;
  assert.equal(lease.valid(), false);
  await idle(2);
  assert.equal('promptCache' in lease.spec, false);
  assert.deepEqual(f.app.state().preferences, { voice: false, captions: true, inputCaptions: false, voiceKey: 'left_option' });
  assert.match(JSON.stringify(f.payloads[1].messages), /第一条.*第二条/);
  assert.match(JSON.stringify(f.payloads[1]), /cache_control/);
  f.app.preference('voice', true);
  await f.quit();
  await f.start();
  await idle(2);
  assert.deepEqual(f.app.state().preferences, { voice: true, captions: true, inputCaptions: false, voiceKey: 'left_option' });
  assert.deepEqual(openTranscript(join(f.root, 'home'), home, true).getEntry(entry.id), entry);
  const reader = new DatabaseSync(join(f.root, 'home.sqlite'), { readOnly: true });
  try {
    assert.equal(reader.prepare('SELECT keep_warm FROM home').get().keep_warm, 1);
    assert.equal(reader.prepare('SELECT usage FROM usage_records WHERE request_id=?').get(legacyId).usage, JSON.stringify(usage));
    assert.deepEqual(reader.prepare('SELECT kind FROM usage_records ORDER BY rowid').all().map(r => r.kind),
      ['answer', 'cache_warm', 'answer']);
  } finally { reader.close(); }
});

test('Home publishes a persisted voice key only after a successful write', async t => {
  const f = await homeFixture(t, selected);
  const changes = [];
  f.onChange = () => changes.push(f.app.state().preferences.voiceKey);
  f.app.setVoiceKey('right_shift');
  assert.throws(() => f.app.setVoiceKey('Escape'));
  assert.deepEqual(changes, ['right_shift']);
  assert.equal(f.app.readPreferences().voiceKey, 'right_shift');
  assert.equal(f.payloads.length, 0);
});
