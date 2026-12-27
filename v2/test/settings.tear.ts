import { choice, expect, host, test } from '@anomaly/tear/mbt';
import type { ModelSnapshot } from '../core/model.ts';
import type { SettingsResult } from '../core/settings.ts';
import { settingsSession } from '../main/settings-ipc.ts';

const providerId = 'openai';
const modelId = 'fixture';
const commands = {
  select: { type: 'select', selection: { providerId, modelId } },
  disable: { type: 'save-models', providerId, changes: [{ modelId, enabled: false }] },
  disconnect: { type: 'disconnect', providerId, confirm: true },
};
type Action = { op: keyof typeof commands | 'release' | 'navigate' | 'resolve' | 'reject' };
type State = { pending: 'current' | 'stale' | null; reply: string | null };

function fixture() {
  const owner = { id: 42, mainFrame: {} };
  const empty: ModelSnapshot = { revision: 0, selection: null, status: 'setup', providers: [], refreshing: [], saving: false };
  let started = Promise.withResolvers<void>();
  let gate = Promise.withResolvers<ModelSnapshot>();
  let pending: Promise<SettingsResult> | undefined;
  let reply: string | null = null;
  const session = settingsSession({
    owner: () => owner as Electron.WebContents,
    provide: async () => ({
      run() { started.resolve(); return gate.promise; },
      snapshot: () => empty,
      interrupt() {},
      shutdown: async () => ({ storageFailure: false }),
    }),
    send() {}, status() {}, quit() {},
  });

  return {
    observe: () => reply,
    async apply({ op }: Action) {
      reply = null;
      if (op === 'release') return session.release();
      if (op === 'navigate') { owner.mainFrame = {}; return; }
      if (op === 'resolve' || op === 'reject') {
        if (!pending) throw new Error('no pending request');
        if (op === 'resolve') gate.resolve(empty);
        else gate.reject(new Error('offline'));
        const result = await pending;
        reply = result.kind === 'error' ? result.error : result.kind;
        pending = undefined;
        return;
      }
      started = Promise.withResolvers<void>();
      gate = Promise.withResolvers<ModelSnapshot>();
      const event = { sender: owner, senderFrame: owner.mainFrame } as Electron.IpcMainInvokeEvent;
      pending = session.handle(event, commands[op]);
      const early = await Promise.race([started.promise, pending]);
      if (early) throw new Error('request did not reach service');
    },
    async close() { gate.resolve(empty); await pending; await session.shutdown(); },
  };
}

const settings = host<ReturnType<typeof fixture>, Action, void, string | null>({
  open: fixture,
  act: (app, action) => app.apply(action),
  observe: app => app.observe(),
  close: app => app.close(),
});

export default test<Action, State, { settings: typeof settings }>({
  id: 'v2-settings',
  hosts: { settings },
  maxSteps: 18,
  state: () => ({ pending: null, reply: null }),
  choices: ({ state }) => state.pending
    ? [choice({ op: 'release' }), choice({ op: 'navigate' }), choice({ op: 'resolve' }), choice({ op: 'reject' })]
    : [choice({ op: 'select' }), choice({ op: 'disable' }), choice({ op: 'disconnect' })],
  act({ hosts, state }, action) {
    hosts.settings.send(action);
    state.reply = null;
    switch (action.op) {
      case 'release': case 'navigate': state.pending = 'stale'; break;
      case 'resolve': case 'reject':
        state.reply = state.pending === 'stale' ? 'stale' : action.op === 'resolve' ? 'ready' : 'offline';
        state.pending = null;
        break;
      default: state.pending = 'current';
    }
  },
  check(w) {
    expect(w.snapshots.settings, 'only-current-window-receives-result').toEqual(w.state.reply);
  },
});
