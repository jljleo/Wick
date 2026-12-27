import { throws } from 'node:assert/strict';
import { assert, choice, expect, host, test } from '@anomaly/tear/mbt';
import type { AuthPrompt } from '@earendil-works/pi-ai';
import { interaction } from '../pi/interaction.ts';

const login = { type: 'auth_url', url: 'https://claude.ai/oauth/authorize' } as const;
const select = {
  type: 'select', message: 'Login',
  options: [{ id: 'browser', label: 'Browser' }, { id: 'copy_code', label: 'Copy code' }],
} as const;
type Act = { op: 'start' | 'browser' | 'copy_code' | 'invalid' | 'code' | 'stale' | 'cancel' | 'restart' };
type Model = {
  phase: 'waiting' | 'select' | 'manual_code' | 'cancelled';
  results: string[];
  opens: number;
};

class Login {
  results: string[] = [];
  opened: string[] = [];
  rejectOpen?: (error: Error) => void;
  flow = this.begin();
  previous = this.flow.state.step.id;

  begin() {
    return interaction(1, 'anthropic', 'oauth', url => {
      this.opened.push(url);
      return new Promise<void>((_, reject) => { this.rejectOpen = reject; });
    }, () => {}, 300_000);
  }

  prompt(input: AuthPrompt) {
    void this.flow.io.prompt(input).then(
      value => this.results.push(value),
      error => this.results.push(`rejected:${error.message}`),
    );
  }

  act({ op }: Act) {
    const flow = this.flow;
    const id = flow.state.step.id;
    switch (op) {
      case 'start': return this.prompt(select);
      case 'invalid':
      case 'stale':
        if (op === 'invalid') throws(() => flow.answer(id, 'device-code'), { message: 'invalid' });
        else throws(() => flow.answer(this.previous, 'browser'), { message: 'stale' });
        return expect(flow.state.step.id, 'rejected-answer-keeps-step').toEqual(id);
      case 'browser':
      case 'copy_code':
        this.previous = id;
        flow.answer(id, op);
        expect(flow.state.step.kind, 'selection-complete').toEqual('waiting');
        flow.io.notify(login);
        return this.prompt({ type: 'manual_code', message: 'Code' });
      case 'code':
        this.previous = id;
        flow.answer(id, 'fixture-code');
        return throws(() => flow.answer(id, 'fixture-code'), { message: 'stale' });
      case 'cancel': return flow.cancel();
      case 'restart': {
        const rejectOld = this.rejectOpen;
        this.rejectOpen = undefined;
        this.flow = this.begin();
        assert(this.flow.state.operationId !== flow.state.operationId, 'fresh-operation');
        this.previous = id;
        this.prompt(select);
        throws(() => flow.answer(id, 'browser'), { message: 'stale' });
        throws(() => this.flow.answer(id, 'browser'), { message: 'stale' });
        flow.io.notify(login);
        rejectOld?.(new Error('late open failure'));
      }
    }
  }
}

const auth = host({
  open: () => new Login(),
  act: (app: Login, action: Act) => app.act(action),
  observe: (app: Login) => ({
    step: app.flow.state.step.kind, aborted: app.flow.signal.aborted,
    results: [...app.results], opened: [...app.opened],
  }),
  close: (app: Login) => app.flow.cancel(),
});

export default test<Act, Model, { auth: typeof auth }>({
  id: 'v2-auth-interaction', maxSteps: 16, hosts: { auth },
  state: () => ({ phase: 'waiting', results: [], opens: 0 }),
  choices({ state }) {
    switch (state.phase) {
      case 'waiting': return [choice({ op: 'start' }), choice({ op: 'cancel' })];
      case 'select': return [choice({ op: 'browser' }), choice({ op: 'copy_code' }),
        choice({ op: 'invalid' }), choice({ op: 'stale' }), choice({ op: 'cancel' })];
      case 'manual_code': return [choice({ op: 'code' }), choice({ op: 'stale' }), choice({ op: 'cancel' })];
      case 'cancelled': return [choice({ op: 'restart' })];
    }
  },
  act({ state, hosts }, action) {
    const { op } = action;
    if (op === 'start' || op === 'restart') state.phase = 'select';
    if (op === 'browser' || op === 'copy_code') {
      state.results.push(op);
      state.opens++;
      state.phase = 'manual_code';
    }
    if (op === 'code') {
      state.results.push('fixture-code');
      state.phase = 'waiting';
    }
    if (op === 'cancel') {
      if (state.phase !== 'waiting') state.results.push('rejected:cancelled');
      state.phase = 'cancelled';
    }
    hosts.auth.send(action);
  },
  check({ state, snapshots: { auth } }) {
    expect(auth.aborted, 'only-current-cancel-aborts').toEqual(state.phase === 'cancelled');
    if (state.phase !== 'cancelled') expect(auth.step, 'current-step').toEqual(state.phase);
    expect(auth.results, 'prompt-settles-once').toEqual([...state.results]);
    expect(auth.opened, 'only-active-login-opens').toEqual(Array(state.opens).fill(login.url));
  },
});
