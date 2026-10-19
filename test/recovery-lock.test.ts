import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Store } from '../src/store.ts';
import { Workbench } from '../src/workbench.ts';
import { git } from '../src/repository.ts';
import { runId, resultSchema } from '../src/domain.ts';

test('unconfirmed recovered process blocks every session and project and remains visible after restart', async () => {
  const root = await mkdtemp(join(tmpdir(), 'codelead-recovery-lock-'));
  const db = join(root, 'app.sqlite');
  let store = new Store(db);
  let invoked = 0;
  const agent = { async run() { invoked++; return resultSchema.parse({ kind: 'answer', title: '', message: 'ok',
    questions: [], plan: null, evidence: [], findings: [], checks: [], diagram: { nodes: [], edges: [] } }); } };
  let lead = new Workbench({ store, directory: root, agent });
  try {
    const projects = [];
    for (const name of ['first', 'second']) {
      const path = join(root, name); await mkdir(path); await git(path, ['init', '-q']);
      await writeFile(join(path, 'a'), 'a'); await git(path, ['add', '.']);
      await git(path, ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'a']);
      projects.push(await lead.addProject({ path }));
    }
    const [first, second] = projects;
    assert.ok(first && second);
    const origin = store.defaultSession(first.id);
    const another = lead.newSession(first.id, origin.workspaceId);
    const otherProjectSession = store.defaultSession(second.id);
    const interruptedRunId = runId.parse(randomUUID());
    store.updateSession(first.id, origin.id, session => session.runs.push({
      id: interruptedRunId, sessionId: origin.id, workspaceId: origin.workspaceId, phase: 'analysis', taskId: null,
      status: 'running', startedAt: new Date().toISOString(), finishedAt: null, error: null,
      // This test process is alive but never matches an SDK worker marker, so recovery must leave it alone.
      pid: process.pid,
    }));
    for (let restart = 0; restart < 2; restart++) {
      await lead.recover();
      assert.equal(store.session(first.id, origin.id).runs[0]?.status, 'interrupted');
      assert.equal(store.session(first.id, origin.id).runs[0]?.pid, process.pid);
      assert.equal(lead.isBusy(), true);
      assert.equal(lead.list().find(project => project.id === first.id)?.busy, true);
      assert.equal(lead.sessions(first.id, origin.workspaceId).find(session => session.id === origin.id)?.busy, true);
      await assert.rejects(lead.analyze({ id: first.id, sessionId: another.id, text: 'same project', intent: 'ask' }), /停止状态尚未确认/);
      await assert.rejects(lead.analyze({ id: second.id, sessionId: otherProjectSession.id, text: 'other project', intent: 'ask' }), /停止状态尚未确认/);
      assert.equal(invoked, 0);
      store.close(); store = new Store(db); lead = new Workbench({ store, directory: root, agent });
    }
    store.updateSession(first.id, origin.id, session => { session.runs[0]!.pid = null; });
    assert.equal(lead.isBusy(), false);
    await lead.analyze({ id: second.id, sessionId: otherProjectSession.id, text: 'safe to resume', intent: 'ask' });
    await lead.wait(second.id);
    assert.equal(invoked, 1);
  } finally { await lead.shutdown(); store.close(); await rm(root, { recursive: true, force: true }); }
});
