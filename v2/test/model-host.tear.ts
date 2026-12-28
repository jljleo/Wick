import { choice, expect, host, test } from '@anomaly/tear/mbt';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createModelHost } from '../main/model-host.ts';

const providerId = 'openai';
const modelId = 'gpt-5.4';
type Action = 'start' | 'replace' | 'cancel' | 'select' | 'toggle' | 'disconnect' | 'restart' | 'race';
type State = { connected: boolean; pending: boolean; selected: boolean; enabled: boolean };
async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'wick-host-tear-'));
  const open = () => createModelHost(dir, { changed() {}, async openExternal() { throw new Error('unexpected browser'); } });
  const connections = join(dir, 'pi', 'connections');
  await mkdir(connections, { recursive: true, mode: 0o700 });
  await writeFile(join(connections, 'openai.json'), JSON.stringify({
    version: randomUUID(), credential: { type: 'api_key', key: 'fixture-only' },
  }), { mode: 0o600 });
  let app = await open();
  const run = (cmd: object) => app.run(1, cmd);
  const start = () => run({ type: 'start', method: 'api_key', providerId });
  const cancel = () => run({ type: 'cancel', providerId, operationId: app.snapshot().auth!.operationId });
  const select = () => run({ type: 'select', selection: { providerId, modelId } });
  const enabled = () => app.snapshot().providers.find(p => p.id === providerId)!.models.some(m => m.id === modelId);
  const toggle = () => run({ type: 'save-models', providerId, changes: [{ modelId, enabled: !enabled() }] });
  return {
    async apply(action: Action) {
      switch (action) {
        case 'start': await start(); break;
        case 'replace': await Promise.all([cancel(), start()]); break;
        case 'cancel': await cancel(); break;
        case 'select': await select(); break;
        case 'toggle': await toggle(); break;
        case 'disconnect': await run({ type: 'disconnect', providerId, confirm: true }); break;
        case 'race': {
          const [saved, competing] = await Promise.allSettled([select(), toggle()]);
          if (saved.status !== 'fulfilled' || competing.status !== 'rejected' || competing.reason.message !== 'busy')
            throw new Error('selection did not own the write');
          break;
        }
        case 'restart':
          if ((await app.shutdown()).storageFailure) throw new Error('write failed');
          app = await open();
      }
    },
    observe() {
      const snap = app.snapshot();
      return { connected: !!snap.providers.find(p => p.id === providerId)?.method,
        pending: !!snap.auth, selected: snap.selection?.modelId === modelId, enabled: enabled() };
    },
    async close() {
      try { await app.shutdown(); } finally { await rm(dir, { recursive: true, force: true }); }
    },
  };
}

const model = host<Awaited<ReturnType<typeof fixture>>, Action, void, State>({
  open: fixture, act: (app, action) => app.apply(action), observe: app => app.observe(), close: app => app.close(),
});

export default test<Action, State, { model: typeof model }>({
  id: 'v2-model-host', hosts: { model }, maxSteps: 10,
  state: () => ({ connected: true, pending: false, selected: false, enabled: true }),
  choices({ state: s }) {
    const options: Action[] = ['restart'];
    if (s.pending) options.push('replace', 'cancel');
    else {
      options.push('start');
      if (s.connected) {
        options.push('disconnect');
        if (!s.selected) options.push('toggle');
        if (s.enabled) options.push('select', 'race');
      }
    }
    return options.map(op => choice(op));
  },
  act({ hosts, state }, action) {
    hosts.model.send(action);
    switch (action) {
      case 'replace': case 'start': state.pending = true; break;
      case 'cancel': case 'restart': state.pending = false; break;
      case 'select': case 'race': state.selected = true; break;
      case 'toggle': state.enabled = !state.enabled; break;
      case 'disconnect': state.connected = state.selected = state.enabled = false;
    }
  },
  check(w) { expect(w.snapshots.model, 'durable-selection-and-auth-owner').toEqual(w.state); },
});
