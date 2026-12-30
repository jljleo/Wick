import { choice, expect, host, test } from '@anomaly/tear/mbt';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Publication } from '../core/home-protocol.ts';
import { diskAnswer, inputBindings, openTranscript } from '../pi/transcript.ts';
import { homeDriver } from '../pi/home-driver.ts';

type Action = 'send' | 'candidate' | 'publish' | 'stop' | 'restart' | 'marker' | 'recover';
type State = { history: string[]; waiting: number; covered: number; candidate: boolean; restore: boolean };

async function fixture() {
  await import(new URL('../../test/bun-node-sqlite-preload.mjs', import.meta.url).href);
  const { openHomeStore } = await import('../main/home-store.ts');
  const root = await mkdtemp(join(tmpdir(), 'wick-home-tear-'));
  const folder = join(root, 'home');
  const owner = { selection: { providerId: 'openai', modelId: 'gpt-5.4' }, version: randomUUID() };
  const driver = homeDriver(folder, async () => { throw new Error('network'); }, () => { throw new Error('unexpected event'); });
  let store = openHomeStore(root);
  let session = openTranscript(folder, store.home, false);
  let live: string | undefined, candidate: Publication | undefined;
  const text = '相同的输入';
  const candidates = new Map<string, number>();
  return {
    async apply(action: Action) {
      if (action === 'send') {
        const id = live ?? randomUUID();
        const input = store.accept({ operationId: randomUUID(), text }, id, owner);
        live = id;
        session.appendCustomEntry('wick.delivery', { id: input.id, runId: id });
        session.appendMessage({ role: 'user', content: text, timestamp: 1 });
      } else if (action === 'candidate') {
        const inputs = inputBindings(session.getBranch(), live!);
        const request = { runId: live!, requestId: randomUUID(), kind: 'answer' as const,
          messages: [{ role: 'user' as const, text }], inputs };
        if (candidate && candidate.runId === live && candidate.inputs.length === inputs.length) {
          assert.throws(() => store.sent(request), /stale/);
          assert.deepEqual(diskAnswer(session, live!), candidate);
          return;
        }
        store.sent(request);
        session.appendMessage({ role: 'assistant', content: [{ type: 'text', text: '正式回答' }], timestamp: 2,
          usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2,
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
          api: 'openai-responses', provider: 'wick-home', model: 'fixture', stopReason: 'stop' });
        candidate = diskAnswer(session, live!);
        candidates.set(live!, (candidates.get(live!) ?? 0) + 1);
      } else if (action === 'publish') {
        if (store.publish(candidate!)) live = undefined;
      } else if (action === 'stop') {
        store.finish(live!, 'stopped');
        live = undefined;
      } else {
        if (action === 'restart') {
          store.close();
          store = openHomeStore(root);
          live = undefined;
        }
        await driver.close();
        const state = await driver.prepare(store.prepare());
        if (action !== 'marker') store.restored(state);
        session = openTranscript(folder, store.home, true);
        const messages = session.buildSessionContext().messages;
        const history = store.history().items;
        const answers = history.filter(m => m.role === 'assistant');
        assert.equal(messages.filter(m => m.role === 'user').length, history.length - answers.length);
        assert.equal(messages.filter(m => m.role === 'assistant').length,
          answers.reduce((n, m) => n + candidates.get(m.runId)!, 0));
      }
    },
    observe(): State {
      const items = store.history().items;
      const current = items.filter(m => m.status === 'running');
      return {
        history: items.map(m => m.role === 'assistant' ? 'answer' : m.status),
        waiting: current.length,
        covered: candidate && current[0]?.runId === candidate.runId ? candidate.inputs.length : 0,
        candidate: !!candidate, restore: store.hasPending(),
      };
    },
    async close() {
      await driver.close();
      store.close();
      await rm(root, { recursive: true, force: true });
    },
  };
}
const model = host<Awaited<ReturnType<typeof fixture>>, Action, void, State>({
  open: fixture, act: (app, action) => app.apply(action), observe: app => app.observe(), close: app => app.close(),
});
export default test<Action, State, { model: typeof model }>({
  id: 'v2-home', hosts: { model }, maxSteps: 16,
  state: () => ({ history: [], waiting: 0, covered: 0, candidate: false, restore: false }),
  choices({ state: s }) {
    const actions: Action[] = s.restore ? ['marker', 'recover', 'restart'] : ['send'];
    if (s.waiting) actions.push('stop', 'candidate');
    if (s.history.length && !s.restore) actions.push('restart');
    if (s.candidate) actions.push('publish');
    return actions.map(a => choice(a));
  },
  act({ hosts, state: s }, action) {
    hosts.model.send(action);
    if (action === 'send') {
      s.waiting++;
      s.history.push('running');
    } else if (action === 'candidate') {
      s.candidate = true;
      s.covered = s.waiting;
    } else if (action === 'stop' || action === 'restart' || (action === 'publish' && s.waiting && s.waiting === s.covered)) {
      const status = action === 'stop' ? 'stopped' : action === 'restart' ? 'interrupted' : 'completed';
      s.history = s.history.map(m => m === 'running' ? status : m);
      if (action === 'publish') s.history.push('answer');
      s.waiting = s.covered = 0;
      s.restore = action === 'stop';
    } else if (action === 'recover') s.restore = false;
  },
  check(w) {
    expect(w.snapshots.model, 'only-the-complete-live-execution-can-publish').toEqual({ ...w.state, history: [...w.state.history] });
  },
});
