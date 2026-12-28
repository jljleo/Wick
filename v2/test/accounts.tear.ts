import { choice, expect, host, test } from '@anomaly/tear/mbt';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Accounts } from '../pi/accounts.ts';

const id = 'openai';
type Action = 'connect' | 'begin' | 'finish' | 'disconnect' | 'restart';
type State = { generation: number; active: number; pending: number; rotated: boolean };

async function fixture() {
  const dir = await mkdtemp(join(tmpdir(), 'wick-accounts-tear-'));
  await mkdir(join(dir, 'connections'));
  let accounts = new Accounts(dir);
  let generation = 0;
  let pending: ReturnType<Accounts['store']> | undefined;
  return {
    async apply(action: Action) {
      switch (action) {
        case 'connect':
          await accounts.store(id, true).modify(id, async () => ({
            type: 'oauth', access: String(++generation), refresh: 'fixture-only', expires: 1,
          }));
          break;
        case 'begin': pending = accounts.store(id); break;
        case 'finish':
          try {
            await pending!.modify(id, async old => {
              if (old?.type !== 'oauth') throw new Error('missing account');
              return { ...old, access: old.access.split('-')[0] + '-rotated' };
            });
          } catch (error) {
            if (!(error instanceof Error && error.message === 'cancelled')) throw error;
          }
          pending = undefined;
          break;
        case 'disconnect': await accounts.store(id).delete(id); break;
        case 'restart':
          accounts = new Accounts(dir);
          await accounts.load(id, ['oauth']);
          break;
      }
    },
    observe() {
      const entry = accounts.get(id)?.credential;
      return [entry?.type === 'oauth' ? entry.access : '', accounts.writeFailed];
    },
    close: () => rm(dir, { recursive: true, force: true }),
  };
}

const account = host({
  open: fixture,
  act: (app: Awaited<ReturnType<typeof fixture>>, action: Action) => app.apply(action),
  observe: app => app.observe(), close: app => app.close(),
});
export default test<Action, State, { account: typeof account }>({
  id: 'v2-credential-rotation', hosts: { account }, maxSteps: 14,
  state: () => ({ generation: 0, active: 0, pending: 0, rotated: false }),
  choices({ state: s }) {
    const options: Action[] = ['connect'];
    if (s.active) options.push('disconnect');
    if (s.pending) options.push('finish');
    else if (s.active) options.push('begin', 'restart');
    return options.map(op => choice(op));
  },
  act({ hosts, state: s }, action) {
    hosts.account.send(action);
    switch (action) {
      case 'connect': s.active = ++s.generation; s.rotated = false; break;
      case 'begin': s.pending = s.active; break;
      case 'finish':
        if (s.active === s.pending) s.rotated = true;
        s.pending = 0; break;
      case 'disconnect': s.active = 0; s.rotated = false; break;
    }
  },
  check({ state: s, snapshots }) {
    const token = s.active ? String(s.active) + (s.rotated ? '-rotated' : '') : '';
    expect(snapshots.account, 'late-renewal-cannot-revive-or-replace-account').toEqual([token, false]);
  },
});
